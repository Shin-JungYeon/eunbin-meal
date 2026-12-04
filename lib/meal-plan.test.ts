import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  buildAnchoredDays,
  hydrateMealPlans,
  isCurrentWeek,
  mergeReplacements,
  readMealPlan,
  saveMealPlan,
  snapshotMealPlanVersions,
  type GeneratedPlan,
} from './meal-plan';
import type {Weekday} from './meal-plan-schema';

const HOUSEHOLD_CODE_KEY = 'eunbin-meal:household-code:v1';
function stubHouseholdCode(code: string | null) {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (k === HOUSEHOLD_CODE_KEY ? code : null),
    setItem: () => {},
    removeItem: () => {},
  });
}

function mkPlan(weekStart: string): GeneratedPlan {
  return {
    days: [{weekday: '월', date: weekStart, breakfast: {menu: 'a', sides: []}, dinner: {menu: 'b', sides: []}}],
    tip: '',
    warnings: [],
    createdAt: 'x',
  };
}

const WEEKDAYS: Weekday[] = ['월', '화', '수', '목', '금', '토', '일'];

describe('buildAnchoredDays', () => {
  it('fills in dates sequentially from weekStart, Monday through Sunday', () => {
    const aiDays = WEEKDAYS.map(weekday => ({
      weekday,
      breakfast: {menu: 'a', sides: []},
      dinner: {menu: 'b', sides: []},
    }));

    const result = buildAnchoredDays(aiDays, '2026-12-07');

    expect(result.map(d => d.date)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
    expect(result[0].weekday).toBe('월');
  });
});

describe('mergeReplacements', () => {
  it('replaces only the targeted weekday+slot and leaves the rest untouched', () => {
    const days: GeneratedPlan['days'] = [
      {weekday: '월', date: '2026-12-07', breakfast: {menu: 'a', sides: []}, dinner: {menu: 'b', sides: []}},
      {weekday: '화', date: '2026-12-08', breakfast: {menu: 'c', sides: []}, dinner: {menu: 'd', sides: []}},
    ];

    const result = mergeReplacements(days, [{weekday: '월', slot: 'dinner', menu: 'new', sides: ['x']}]);

    expect(result[0].dinner).toEqual({menu: 'new', sides: ['x']});
    expect(result[0].breakfast).toEqual({menu: 'a', sides: []});
    expect(result[1]).toEqual(days[1]);
  });
});

describe('hydrateMealPlans / readMealPlan', () => {
  it("keys the cache by each plan's days[0].date and keeps weeks independent", () => {
    const planA: GeneratedPlan = {
      days: [{weekday: '월', date: '2026-12-07', breakfast: {menu: 'a', sides: []}, dinner: {menu: 'b', sides: []}}],
      tip: '',
      warnings: [],
      createdAt: 'x',
    };
    const planB: GeneratedPlan = {...planA, days: [{...planA.days[0], date: '2026-12-14'}]};

    hydrateMealPlans([planA, planB]);

    expect(readMealPlan('2026-12-07')).toEqual(planA);
    expect(readMealPlan('2026-12-14')).toEqual(planB);
    expect(readMealPlan('2026-12-21')).toBeNull();
  });
});

describe('isCurrentWeek', () => {
  it('is true when weekStart is the Monday of the week containing today', () => {
    expect(isCurrentWeek('2026-12-07', '2026-12-10')).toBe(true); // 목요일 → 그 주 월요일
  });

  it('is false for next week even when today is in this week', () => {
    expect(isCurrentWeek('2026-12-14', '2026-12-10')).toBe(false);
  });

  it('is false for a weekStart that is not a Monday at all', () => {
    expect(isCurrentWeek('2026-12-10', '2026-12-10')).toBe(false);
  });
});

describe('saveMealPlan', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('writes the plan into the cache immediately and bumps that week\'s version', () => {
    stubHouseholdCode('TESTCODE');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ok: true}), {status: 200})));
    const weekStart = '2027-01-04';
    const before = snapshotMealPlanVersions()[weekStart] ?? 0;

    saveMealPlan(mkPlan(weekStart));

    expect(readMealPlan(weekStart)).toEqual(mkPlan(weekStart));
    expect(snapshotMealPlanVersions()[weekStart]).toBe(before + 1);
  });
});

describe('hydrateMealPlans with sinceVersions (stale-GET guard)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the local plan when a write happened after the snapshot was taken', () => {
    stubHouseholdCode('TESTCODE');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ok: true}), {status: 200})));
    const weekStart = '2027-01-11';
    const sinceVersions = snapshotMealPlanVersions(); // 부트스트랩이 GET을 보내기 직전에 찍는 값
    const freshLocalPlan = mkPlan(weekStart);
    saveMealPlan(freshLocalPlan); // GET이 도는 동안 사용자가 새로 짠 식단
    const staleServerPlan: GeneratedPlan = {...mkPlan(weekStart), tip: 'stale'};

    hydrateMealPlans([staleServerPlan], sinceVersions);

    expect(readMealPlan(weekStart)).toEqual(freshLocalPlan);
  });

  it('applies the server plan when no local write happened since the snapshot', () => {
    const weekStart = '2027-01-18';
    const sinceVersions = snapshotMealPlanVersions();
    const serverPlan = mkPlan(weekStart);

    hydrateMealPlans([serverPlan], sinceVersions);

    expect(readMealPlan(weekStart)).toEqual(serverPlan);
  });
});

describe('hydrateMealPlans skips a week with an in-flight save', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("does not overwrite the cache while this week's PUT is still in flight", async () => {
    stubHouseholdCode('TESTCODE');
    const weekStart = '2027-02-01';
    const pending: {resolve: (() => void) | null} = {resolve: null};
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>(resolve => {
            pending.resolve = () => resolve(new Response(JSON.stringify({ok: true}), {status: 200}));
          }),
      ),
    );
    const localPlan = mkPlan(weekStart);
    saveMealPlan(localPlan); // PUT이 아직 응답을 기다리는 중(in-flight)
    const staleServerPlan: GeneratedPlan = {...mkPlan(weekStart), tip: 'stale'};

    hydrateMealPlans([staleServerPlan]); // sinceVersions 없이도 in-flight면 건너뛰어야 한다

    expect(readMealPlan(weekStart)).toEqual(localPlan);
    pending.resolve?.();
    await new Promise(r => setTimeout(r, 0));
  });
});

describe('hydrateMealPlans retries a previously-failed save', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('resends the cached plan once a later hydrate runs after a failed PUT', async () => {
    stubHouseholdCode('TESTCODE');
    const weekStart = '2027-02-08';
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ok: false}), {status: 500}));
    vi.stubGlobal('fetch', fetchMock);
    saveMealPlan(mkPlan(weekStart));
    await new Promise(r => setTimeout(r, 0)); // saveMealPlan의 PUT이 실패로 끝나길 기다림

    fetchMock.mockClear();
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ok: true}), {status: 200}));
    hydrateMealPlans([]); // 다른 주 없이도 실패했던 이 주를 재시도해야 한다
    await new Promise(r => setTimeout(r, 0));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('saveMealPlan sends same-week saves to the network in call order', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does not start the second PUT until the first one settles', async () => {
    stubHouseholdCode('TESTCODE');
    const weekStart = '2027-03-01';
    const sentTips: string[] = [];
    const pending: {resolve: (() => void) | null} = {resolve: null};
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      const body = JSON.parse(init!.body as string) as GeneratedPlan;
      sentTips.push(body.tip);
      if (sentTips.length === 1) {
        return new Promise<Response>(resolve => {
          pending.resolve = () => resolve(new Response(JSON.stringify({ok: true}), {status: 200}));
        });
      }
      return Promise.resolve(new Response(JSON.stringify({ok: true}), {status: 200}));
    });
    vi.stubGlobal('fetch', fetchMock);

    saveMealPlan({...mkPlan(weekStart), tip: 'first'});
    saveMealPlan({...mkPlan(weekStart), tip: 'second'});
    await new Promise(r => setTimeout(r, 0));

    expect(sentTips).toEqual(['first']); // 두 번째 저장은 첫 번째가 끝나기 전엔 네트워크로 안 나간다

    pending.resolve?.();
    await new Promise(r => setTimeout(r, 0));
    await new Promise(r => setTimeout(r, 0));

    expect(sentTips).toEqual(['first', 'second']);
  });
});
