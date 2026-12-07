import {useSyncExternalStore} from 'react';
import {toLocalIso} from './age';
import {getHouseholdCode, householdFetch, reportSyncFailure, reportSyncSuccess} from './household-client';
import type {CachedRecipe} from './recipe';
import {hydrateRecipeCache} from './recipe';
import type {ReferenceRecipeEntry} from './reference-recipe';
import {hydrateReferenceRecipes} from './reference-recipe';
import {settingsStore} from './settings';
import {ingredientsStore} from './ingredients';
import {hydrateMealPlans, snapshotMealPlanVersions} from './meal-plan';
import type {LikedMenuEntry} from './liked-menu';
import {hydrateLikedMenus} from './liked-menu';
import {onRefresh} from './synced-store';
import type {TodoEntry} from './todo';
import {hydrateTodos} from './todo';
import type {HouseholdIngredientsBody, HouseholdMealPlanBody, HouseholdSettingsBody} from './household-schema';

type HouseholdBootstrapResponse =
  | {
      ok: true;
      settings: HouseholdSettingsBody;
      ingredients: HouseholdIngredientsBody;
      mealPlans: HouseholdMealPlanBody[];
      referenceRecipes: ReferenceRecipeEntry[];
      recipeCache: Record<string, CachedRecipe>;
      todos: TodoEntry[];
      likedMenus: LikedMenuEntry[];
    }
  | {ok: false; error: string};

/** 가족 코드가 없으면 throw. 서버에서 5개 스토어 전체를 받아와 hydrate한다(서버에 아직 반영 안 된 로컬 변경이 있는 스토어는 건너뜀). 실패하면 throw(스웜프하지 않음) */
export async function bootstrapHousehold(): Promise<void> {
  if (!getHouseholdCode()) throw new Error('household 코드가 없어요.');

  // GET을 보내기 전의 각 스토어 write 버전을 찍어 둔다. 응답을 기다리는 사이 사용자가 값을 바꿨다면
  // 이 응답은 그 변경 이전의 서버 상태일 수 있으므로 hydrate가 그 스토어는 건너뛴다(synced-store.ts 참고).
  const settingsVersion = settingsStore.snapshotVersion();
  const ingredientsVersion = ingredientsStore.snapshotVersion();
  const mealPlanVersions = snapshotMealPlanVersions();

  const today = toLocalIso(new Date());
  const res = await householdFetch('/api/household/bootstrap?today=' + today);
  const data = (await res.json().catch(() => null)) as HouseholdBootstrapResponse | null;
  if (!data || !data.ok) throw new Error(data?.error ?? `부트스트랩에 실패했어요 (${res.status}).`);

  settingsStore.hydrate(data.settings, settingsVersion);
  ingredientsStore.hydrate(data.ingredients, ingredientsVersion);
  hydrateMealPlans(data.mealPlans, mealPlanVersions);
  hydrateReferenceRecipes(data.referenceRecipes);
  hydrateRecipeCache(data.recipeCache);
  hydrateTodos(data.todos);
  hydrateLikedMenus(data.likedMenus);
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
  // 않는다 — 배너(reportSyncFailure)만 띄우고 화면은 기존 값을 그대로 보여준다. 반대로 한 번
  // 실패해 배너가 떠 있어도 그 다음 재조회가 성공하면 reportSyncSuccess로 꺼준다(synced-store.ts의
  // write()가 PUT 성공/실패마다 이미 하는 것과 같은 짝).
  onRefresh(() => {
    bootstrapHousehold().then(reportSyncSuccess, reportSyncFailure);
  });
}

// startHouseholdSync/retryBootstrap가 겹쳐 호출될 수 있다(예: React StrictMode가 마운트 effect를
// 두 번 실행하는 경우). 두 호출이 각자 bootstrapHousehold를 실행하면, 먼저 시작한 쪽이 더 늦게
// 끝나면서 그 결과로 status를 덮어쓸 수 있다 — "나중에 시작한 호출"의 결과만 반영되도록 세대
// 번호로 추적한다. 순서대로(겹치지 않게) 호출하는 경우엔 항상 자신이 최신 세대이므로 평소처럼 동작한다.
let generation = 0;

// startHouseholdSync(최초 호출)와 retryBootstrap(에러 상태에서 재시도)은 같은 로직을 쓴다:
// 로딩으로 바꾸고 bootstrapHousehold를 실행해 성공하면 ready + 포커스 재조회 구독 시작, 실패하면 error.
function loadAndSetStatus(): void {
  const myGeneration = ++generation;
  setStatus('loading');
  bootstrapHousehold()
    .then(() => {
      if (myGeneration !== generation) return; // 그 사이 더 최신 호출이 시작됐으면 이 결과는 무시
      setStatus('ready');
      startRefreshSubscription();
    })
    .catch(() => {
      if (myGeneration !== generation) return;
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
