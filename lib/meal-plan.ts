import {useCallback, useState, useSyncExternalStore} from 'react';
import {householdFetch, reportSyncFailure, reportSyncSuccess} from './household-client';
import {settingsStore} from './settings';
import {ingredientsStore} from './ingredients';
import {addDays, mondayOf, parseLocalIso, toLocalIso} from './age';
import {checkedStore} from './shopping-checked';
import type {DayPlan, Meal} from './sample-data';
import type {MealPlanRequest, MealPlanResponse, MealReplacement, SlotKey, Weekday} from './meal-plan-schema';
import {readReferenceRecipesForPrompt} from './reference-recipe';
import {selectLikedMenusForPrompt} from './liked-menu';

export type GeneratedPlan = {
  days: DayPlan[];
  tip: string;
  /** 못 먹는 재료가 결과에 들어간 것으로 보이는 곳 */
  warnings: string[];
  /** ISO 시각 */
  createdAt: string;
};

export type MealTarget = {weekday: Weekday; slot: SlotKey};

/** weekStart가 today가 속한 주(실제 "이번 주")의 월요일인지 */
export function isCurrentWeek(weekStart: string, today: string): boolean {
  return weekStart === toLocalIso(mondayOf(today));
}

/** AI가 돌려준 요일별 메뉴(weekday+breakfast+dinner)에 weekStart를 기준으로 실제 날짜를 채워 넣는다.
 *  정확히 7개, 월~일 순서라고 가정한다(서버가 이미 그 순서로 정렬해 돌려준다). */
export function buildAnchoredDays(
  days: {weekday: Weekday; breakfast: Meal; dinner: Meal}[],
  weekStart: string,
): DayPlan[] {
  const monday = parseLocalIso(weekStart);
  return days.map((day, i) => ({...day, date: addDays(monday, i)}));
}

/** 바꿔 달라고 한 끼니만 교체하고 나머지는 그대로 둔다 */
export function mergeReplacements(days: DayPlan[], replacements: MealReplacement[]): DayPlan[] {
  return days.map(day => {
    const next = {...day};
    for (const r of replacements) {
      if (r.weekday === day.weekday) next[r.slot] = {menu: r.menu, sides: r.sides};
    }
    return next;
  });
}

// --- 주별 식단 캐시 (행 단위: reference-recipe.ts/todo.ts와 동일한 모듈 클로저 캐시 패턴).
// household_meal_plans가 이미 (householdId, weekStart) 복합키라 여러 주가 동시에 쌓이므로,
// 단일 블롭을 주고받는 synced-store 대신 주(weekStart)마다 독립적으로 저장한다.
const EMPTY: Record<string, GeneratedPlan> = {};
let cache: Record<string, GeneratedPlan> = EMPTY;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(listener => listener());
}

export function readMealPlan(weekStart: string): GeneratedPlan | null {
  return cache[weekStart] ?? null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 특정 주(weekStart)의 식단을 구독한다 */
export function useMealPlan(weekStart: string): GeneratedPlan | null {
  return useSyncExternalStore(subscribe, () => readMealPlan(weekStart), () => null);
}

// 주별 "로컬이 서버보다 최신일 수 있는" 상태 — synced-store.ts의 dirty/version 가드와 같은
// 목적을 주(weekStart)마다 독립적으로 추적한다. AI 생성이 30~60초 걸리는 동안 포커스 복귀로
// 백그라운드 부트스트랩(GET)이 겹쳐 들어오면, 그 응답은 방금 저장한 식단보다 오래된 값일 수
// 있다 — 그 주가 dirty(진행 중/실패한 PUT이 있음)이거나 GET 이후 새 write가 있었으면 건너뛴다.
let version: Record<string, number> = {};
let inFlight: Record<string, number> = {};
let lastPutFailed: Record<string, boolean> = {};
// 주(weekStart)별 PUT 체인 — 같은 주를 짧은 시간에 두 번 저장해도 네트워크에는 호출 순서대로
// 나가게 한다(synced-store.ts의 pendingPut과 같은 목적). 체인이 없으면 두 PUT이 동시에 나가
// 응답이 역전될 때(나중에 보낸 게 먼저 도착) 서버에 더 오래된 값이 남을 수 있다.
let putChain: Record<string, Promise<void>> = {};

function isDirty(weekStart: string): boolean {
  return (inFlight[weekStart] ?? 0) > 0 || lastPutFailed[weekStart] === true;
}

/** 부트스트랩이 GET을 보내기 직전에 찍어 두는 값. hydrateMealPlans(plans, 이 값)으로 넘긴다 */
export function snapshotMealPlanVersions(): Record<string, number> {
  return {...version};
}

function putMealPlan(plan: GeneratedPlan): void {
  const weekStart = plan.days[0].date;
  inFlight[weekStart] = (inFlight[weekStart] ?? 0) + 1;
  const previous = putChain[weekStart] ?? Promise.resolve();
  putChain[weekStart] = previous.then(() =>
    householdFetch('/api/household/meal-plan', {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(plan),
    })
      .then(res => {
        if (!res.ok) throw new Error(`동기화 실패 (${res.status})`);
        lastPutFailed[weekStart] = false;
        reportSyncSuccess();
      })
      .catch(() => {
        lastPutFailed[weekStart] = true;
        reportSyncFailure();
      })
      .finally(() => {
        inFlight[weekStart] = Math.max(0, (inFlight[weekStart] ?? 1) - 1);
      }),
  );
}

/** 부트스트랩에서 서버가 돌려준 주들로 캐시를 교체한다. dirty한 주(아직 서버에 반영되지 않은
 *  로컬 변경이 있는 주)나, GET을 보낸 뒤 그 주에 새 write가 있었던 주(sinceVersions와 다름)는
 *  건너뛴다 — 그 서버 값은 로컬보다 오래된 것이기 때문이다. 그 다음, 마지막 저장이 실패한 채로
 *  멈춰 있던 주가 있으면(그리고 지금 진행 중인 PUT이 없으면) 이 기회에 다시 보낸다. */
export function hydrateMealPlans(plans: GeneratedPlan[], sinceVersions?: Record<string, number>): void {
  let next = cache;
  let changed = false;
  for (const plan of plans) {
    const weekStart = plan.days[0].date;
    if (isDirty(weekStart)) continue;
    if (sinceVersions && (sinceVersions[weekStart] ?? 0) !== (version[weekStart] ?? 0)) continue;
    next = {...next, [weekStart]: plan};
    changed = true;
  }
  if (changed) {
    cache = next;
    notify();
  }
  for (const weekStart of Object.keys(lastPutFailed)) {
    if (lastPutFailed[weekStart] && (inFlight[weekStart] ?? 0) === 0) {
      const plan = cache[weekStart];
      if (plan) putMealPlan(plan);
    }
  }
}

/** 이 주의 식단을 캐시에 낙관적으로 반영하고 서버에 저장한다. 저장이 실패해도 캐시는 되돌리지
 *  않는다 — createSyncedStore의 write()와 동일한 계약: 캐시는 항상 최신 로컬 값을 유지하고,
 *  서버 저장 실패는 household-client의 전역 동기화 배너(reportSyncFailure)로만 알린다(다음
 *  hydrateMealPlans 호출 때 재시도된다). AI 생성 자체는 이미 성공했으므로 이 실패가
 *  generate()/regenerate()의 "식단을 짜지 못했어요" 에러로 둔갑하면 안 된다. */
export function saveMealPlan(plan: GeneratedPlan): void {
  const weekStart = plan.days[0].date;
  cache = {...cache, [weekStart]: plan};
  version[weekStart] = (version[weekStart] ?? 0) + 1;
  notify();
  putMealPlan(plan);
}

function buildBaseRequest(today: string): MealPlanRequest {
  const settings = settingsStore.read();
  return {
    today,
    settings: {
      childName: settings.childName,
      birthDate: settings.birthDate,
      conditions: settings.conditions.map(({id, label}) => ({id, label})),
    },
    ingredients: ingredientsStore.read(),
    referenceRecipes: readReferenceRecipesForPrompt(),
    likedMenus: selectLikedMenusForPrompt(),
  };
}

async function postMealPlan(body: MealPlanRequest) {
  const res = await fetch('/api/meal-plan', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as MealPlanResponse | null;
  if (!data || !data.ok) {
    throw new Error(data?.error ?? `식단을 짜지 못했어요 (${res.status}).`);
  }
  return data;
}

export function useGenerateMealPlan() {
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (task: () => Promise<void>): Promise<boolean> => {
    setIsGenerating(true);
    setError(null);
    try {
      await task();
      return true;
    } catch (e) {
      setError(
        e instanceof TypeError
          ? '네트워크 오류로 식단을 짜지 못했어요. 연결을 확인해 주세요.'
          : e instanceof Error
            ? e.message
            : '식단을 짜지 못했어요.',
      );
      return false;
    } finally {
      setIsGenerating(false);
    }
  }, []);

  /** weekStart(그 주의 월요일)의 일주일 전체를 새로 짠다. 나이 계산 등에 쓰는 today는 항상 실제 오늘이다. */
  const generate = useCallback(
    (weekStart: string) =>
      run(async () => {
        const today = toLocalIso(new Date());
        const data = await postMealPlan(buildBaseRequest(today));
        if (data.mode !== 'full') throw new Error('AI 응답 형식이 올바르지 않아요.');
        saveMealPlan({
          days: buildAnchoredDays(data.plan.days, weekStart),
          tip: data.plan.tip,
          warnings: data.warnings,
          createdAt: new Date().toISOString(),
        });
        // 실제 "이번 주"를 다시 짰을 때만 장보기 체크를 초기화한다 (체크하며 냉장고에 넣었던
        // 재료는 fridge에 남아 있으니, 다음에도 필요하면 자동으로 "구매 불필요"로 잡힌다).
        // 다른 주(예: 다음 주)를 다시 짜는 건 이번 주 장보기와 무관하므로 체크를 건드리지 않는다.
        if (isCurrentWeek(weekStart, today)) checkedStore.write([]);
      }),
    [run],
  );

  /** weekStart 주의 식단에서 고른 끼니만 새로 짠다 */
  const regenerate = useCallback(
    (targets: MealTarget[], weekStart: string) =>
      run(async () => {
        const plan = readMealPlan(weekStart);
        if (!plan) throw new Error('먼저 AI로 이 주 식단을 짜 주세요.');
        const data = await postMealPlan({
          ...buildBaseRequest(toLocalIso(new Date())),
          regenerate: {
            currentWeek: plan.days.map(({weekday, breakfast, dinner}) => ({
              weekday: weekday as Weekday,
              breakfast,
              dinner,
            })),
            targets,
          },
        });
        if (data.mode !== 'partial') throw new Error('AI 응답 형식이 올바르지 않아요.');
        // 응답을 기다리는 동안 바뀌었을 수 있으니 최신 식단에 덮어쓴다
        const latest = readMealPlan(weekStart) ?? plan;
        saveMealPlan({
          ...latest,
          days: mergeReplacements(latest.days, data.replacements),
          warnings: data.warnings,
          createdAt: new Date().toISOString(),
        });
      }),
    [run],
  );

  return {generate, regenerate, isGenerating, error};
}
