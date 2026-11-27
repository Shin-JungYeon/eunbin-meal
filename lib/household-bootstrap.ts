import {useSyncExternalStore} from 'react';
import {toLocalIso} from './age';
import {getHouseholdCode, householdFetch, reportSyncFailure} from './household-client';
import type {CachedRecipe} from './recipe';
import {hydrateRecipeCache} from './recipe';
import type {ReferenceRecipeEntry} from './reference-recipe';
import {hydrateReferenceRecipes} from './reference-recipe';
import {settingsStore} from './settings';
import {ingredientsStore} from './ingredients';
import {mealPlanStore} from './meal-plan';
import {onRefresh} from './synced-store';
import type {HouseholdIngredientsBody, HouseholdMealPlanBody, HouseholdSettingsBody} from './household-schema';

type HouseholdBootstrapResponse =
  | {
      ok: true;
      settings: HouseholdSettingsBody;
      ingredients: HouseholdIngredientsBody;
      mealPlan: HouseholdMealPlanBody | null;
      referenceRecipes: ReferenceRecipeEntry[];
      recipeCache: Record<string, CachedRecipe>;
    }
  | {ok: false; error: string};

/** 가족 코드가 없으면 throw. 서버에서 5개 스토어 전체를 받아와 그대로 hydrate한다. 실패하면 throw(스웜프하지 않음) */
export async function bootstrapHousehold(): Promise<void> {
  if (!getHouseholdCode()) throw new Error('household 코드가 없어요.');

  const today = toLocalIso(new Date());
  const res = await householdFetch('/api/household/bootstrap?today=' + today);
  const data = (await res.json().catch(() => null)) as HouseholdBootstrapResponse | null;
  if (!data || !data.ok) throw new Error(data?.error ?? `부트스트랩에 실패했어요 (${res.status}).`);

  settingsStore.hydrate(data.settings);
  ingredientsStore.hydrate(data.ingredients);
  mealPlanStore.hydrate(data.mealPlan);
  hydrateReferenceRecipes(data.referenceRecipes);
  hydrateRecipeCache(data.recipeCache);
}

export type BootstrapStatus = 'idle' | 'loading' | 'ready' | 'error';

// 최초 부트스트랩이 끝나기 전에는 화면 전체가 이 상태를 보고 로딩/에러를 표시해야 하므로,
// 특정 컴포넌트가 아니라 모듈 전역에 둔다(useBulkFetchStatus/useSyncFailed와 같은 패턴).
let status: BootstrapStatus = 'idle';
const statusListeners = new Set<() => void>();

function setStatus(next: BootstrapStatus) {
  status = next;
  statusListeners.forEach(listener => listener());
}

/** 지금 부트스트랩 상태(최초 로드 전용 — 포커스 재조회 실패는 이 값을 바꾸지 않는다) */
export function useBootstrapStatus(): BootstrapStatus {
  return useSyncExternalStore(
    listener => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    () => status,
    () => 'idle',
  );
}

// onRefresh 구독은 최초 성공 이후 한 번만 시작해야 한다(여러 번 구독하면 포커스마다 중복 호출됨).
let refreshSubscribed = false;

function startRefreshSubscription() {
  if (refreshSubscribed) return;
  refreshSubscribed = true;
  // 포커스 재조회 실패는 "이미 캐시된 값이 있는 상태"에서 벌어지는 일이라 전체 에러로 바꾸지
  // 않는다 — 배너(reportSyncFailure)만 띄우고 화면은 기존 값을 그대로 보여준다.
  onRefresh(() => {
    bootstrapHousehold().catch(() => reportSyncFailure());
  });
}

// startHouseholdSync(최초 호출)와 retryBootstrap(에러 상태에서 재시도)은 같은 로직을 쓴다:
// 로딩으로 바꾸고 bootstrapHousehold를 실행해 성공하면 ready + 포커스 재조회 구독 시작, 실패하면 error.
function loadAndSetStatus(): void {
  setStatus('loading');
  bootstrapHousehold()
    .then(() => {
      setStatus('ready');
      startRefreshSubscription();
    })
    .catch(() => {
      setStatus('error');
    });
}

/** 최초 호출 1회 — 로딩 후 성공하면 'ready' + 포커스 재조회 구독 시작, 실패하면 'error' */
export function startHouseholdSync(): void {
  loadAndSetStatus();
}

/** 최초 로드(또는 이전 retry)가 실패해 'error' 상태일 때 다시 시도한다. 성공하면 포커스 재조회 구독도 시작한다 */
export function retryBootstrap(): void {
  loadAndSetStatus();
}
