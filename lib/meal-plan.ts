import {useCallback, useState, useSyncExternalStore} from 'react';
import {householdFetch, reportSyncFailure, reportSyncSuccess} from './household-client';
import {settingsStore} from './settings';
import {ingredientsStore} from './ingredients';
import {addDays, parseLocalIso, toLocalIso} from './age';
import {checkedStore} from './shopping-checked';
import type {DayPlan, Meal} from './sample-data';
import type {MealPlanRequest, MealPlanResponse, MealReplacement, SlotKey, Weekday} from './meal-plan-schema';
import {readReferenceRecipesForPrompt} from './reference-recipe';

export type GeneratedPlan = {
  days: DayPlan[];
  tip: string;
  /** 못 먹는 재료가 결과에 들어간 것으로 보이는 곳 */
  warnings: string[];
  /** ISO 시각 */
  createdAt: string;
};

export type MealTarget = {weekday: Weekday; slot: SlotKey};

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

/** 부트스트랩에서 서버가 돌려준 모든 주로 캐시를 통째로 교체한다 */
export function hydrateMealPlans(plans: GeneratedPlan[]): void {
  cache = Object.fromEntries(plans.map(p => [p.days[0].date, p]));
  notify();
}

/** 이 주의 식단을 캐시에 낙관적으로 반영하고 서버에 저장한다. 저장이 실패해도 캐시는 되돌리지
 *  않는다 — createSyncedStore의 write()/putToServer와 동일한 계약: 캐시는 항상 최신 로컬 값을
 *  유지하고, 서버 저장 실패는 household-client의 전역 동기화 배너(reportSyncFailure)로만 알린다.
 *  AI 생성 자체는 이미 성공했으므로 이 실패가 generate()/regenerate()의 "식단을 짜지 못했어요"
 *  에러로 둔갑하면 안 된다. */
function saveMealPlan(plan: GeneratedPlan): void {
  cache = {...cache, [plan.days[0].date]: plan};
  notify();
  householdFetch('/api/household/meal-plan', {
    method: 'PUT',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(plan),
  })
    .then(res => {
      if (!res.ok) throw new Error(`동기화 실패 (${res.status})`);
      reportSyncSuccess();
    })
    .catch(() => reportSyncFailure());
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
        // 새 식단이라 지난주 장보기 체크 표시는 의미가 없다 (체크하며 냉장고에 넣었던
        // 재료는 fridge에 남아 있으니, 이번 주에도 필요하면 자동으로 "구매 불필요"로 잡힌다).
        checkedStore.write([]);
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
