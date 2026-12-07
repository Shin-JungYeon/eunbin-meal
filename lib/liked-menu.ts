import {useSyncExternalStore} from 'react';
import {householdFetch, reportSyncFailure} from './household-client';
import {collapseWhitespace, truncateNatural} from './text';

// 좋아하는 메뉴: 레시피 상세 팝업의 하트로 표시한 메인/곁들임 레시피를 household 서버에 저장해 둔다.
// 참고 레시피와 같은 이유(개별 추가/삭제 단위)로, settings/ingredients/meal-plan처럼 전체를
// 한 블롭으로 주고받는 synced-store가 아니라 모듈 클로저에 메모리 캐시를 두고, likeMenu/unlikeMenu가
// 각각 네트워크 호출 뒤 캐시를 한 건만 더하거나 뺀다. 전체 교체는 hydrateLikedMenus(부트스트랩 전용)로만 한다.

export type LikedMenuKind = 'main' | 'side';

export type LikedMenuEntry = {
  id: string;
  itemKey: string;
  kind: LikedMenuKind;
  name: string;
  summary: string;
  ingredients: {name: string; amount: string}[];
  steps: string[];
  createdAt: string;
};

export const MAX_PROMPT_LIKED_MENUS = 15;
const PROMPT_TITLE_MAX = 80;
const PROMPT_SUMMARY_MAX = 200;

/** cacheKey(meal)은 menu+sides+stage+avoid까지 합쳐질 수 있어 수천 자에 이를 수 있다. DB 컬럼·zod
 *  검증·unique index에 그대로 쓰기엔 너무 길고 무거우므로, 사람이 읽을 수 있는 원본 문자열이 아니라
 *  짧고 고정 길이인 해시로 줄인다. 암호학적 안전성은 필요 없다(공격 대상이 아니라 그저 "같은 레시피
 *  인스턴스" dedup 키일 뿐이고, 가구 단위로만 unique하면 되므로 충돌 영향도 작다) — 동기(sync)
 *  처리가 되는 간단한 해시로 충분하다. */
function shortHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

/** 메인 메뉴는 끼니 하나에 하나뿐이라 name이 필요 없고, 곁들임은 한 끼니에 여럿이라 이름까지
 *  식별자에 넣는다. 항상 16자 고정 길이. */
export function likedMenuKey(mealCacheKey: string, kind: LikedMenuKind, name: string): string {
  const raw = kind === 'main' ? `${mealCacheKey}|main` : `${mealCacheKey}|side:${name}`;
  return shortHash(raw);
}

// 모듈 밖으로 내보내지 않고, 아래 함수들을 통해서만 접근한다.
const EMPTY: Record<string, LikedMenuEntry> = {};
let cache: Record<string, LikedMenuEntry> = EMPTY;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(listener => listener());
}

function read(): Record<string, LikedMenuEntry> {
  return cache;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function useValue(): Record<string, LikedMenuEntry> {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

/** 지금 이 레시피 인스턴스(itemKey)가 좋아요 상태인지 */
export function useIsLiked(itemKey: string): boolean {
  const record = useValue();
  return itemKey in record;
}

/** 최신순으로 정렬한 전체 목록 (화면용) */
export function useLikedMenus(): LikedMenuEntry[] {
  const record = useValue();
  return Object.values(record).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

type HouseholdLikedMenuResponse = {ok: true; entry: LikedMenuEntry} | {ok: false; error?: string};

/** 좋아요를 추가한다. 서버가 돌려준 entry로 캐시를 갱신한다(MAX_LIKED_MENUS 기준 eviction은 서버가
 *  이미 처리하므로, 부트스트랩 때 같은 기준으로 맞춰진다 — 행 단위 추가라 매번 전체를 다시 자를
 *  필요는 없다). */
export async function likeMenu(input: Omit<LikedMenuEntry, 'id' | 'createdAt'>): Promise<void> {
  const res = await householdFetch('/api/household/liked-menus', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => null)) as HouseholdLikedMenuResponse | null;
  if (!data || !data.ok) {
    throw new Error(data?.error ?? `좋아요를 저장하지 못했어요 (${res.status}).`);
  }

  cache = {...cache, [data.entry.itemKey]: data.entry};
  notify();
}

/** likeMenu를 호출하되, 실패해도 처리되지 않은 rejection을 남기지 않는다 — 호출하는 쪽(하트 토글)은
 *  반환값을 기다리지 않고 "그냥 실행"만 하면 된다. 실패는 전역 동기화 실패 배너(reportSyncFailure,
 *  AppFrame.tsx의 useSyncFailed)로만 알린다. 하트 하나 실패했다고 별도 에러 UI를 추가하기엔
 *  무겁고, 이 앱의 다른 백그라운드 저장 실패(meal-plan 저장 등)도 같은 배너를 쓴다. */
export function likeMenuSafely(input: Omit<LikedMenuEntry, 'id' | 'createdAt'>): void {
  likeMenu(input).catch(() => reportSyncFailure());
}

/** 좋아요 하나를 지운다. 서버 삭제가 확인된 뒤에만 캐시에서 제거한다(참고 레시피의
 *  deleteReferenceRecipe와 동일한 이유 — 실패 시 되돌릴 방법이 없으므로 미리 빼지 않는다). */
export function unlikeMenu(itemKey: string): void {
  const entry = cache[itemKey];
  if (!entry) return;

  householdFetch(`/api/household/liked-menus/${entry.id}`, {method: 'DELETE'})
    .then(async res => {
      if (!res.ok) return;
      const next = {...cache};
      delete next[itemKey];
      cache = next;
      notify();
    })
    .catch(() => {
      // 네트워크 오류 등으로 삭제가 실패하면 캐시를 그대로 둔다(서버 상태와 어긋나지 않도록).
    });
}

/** 부트스트랩에서 서버가 돌려준 전체 목록으로 캐시를 통째로 교체한다 */
export function hydrateLikedMenus(entries: LikedMenuEntry[]): void {
  cache = Object.fromEntries(entries.map(e => [e.itemKey, e]));
  notify();
}

/** 프롬프트에 넣을 수 있도록 최신 max개를 {title, summary}로 추려 준다(참고 레시피의
 *  selectForPrompt와 같은 자리, 같은 길이 기준 — collapseWhitespace로 한 줄로 만든 뒤
 *  truncateNatural로 자연스러운 경계에서 자른다). 좋아요는 끼니(occurrence)마다 독립적으로
 *  저장되므로, 자주 나오는 같은 이름(예: 바나나)을 여러 번 좋아요 누르면 같은 이름이 여러 행으로
 *  쌓일 수 있다 — 자르기 전에 이름 기준으로 중복을 제거(최신 것만 유지)해, 한 이름이 프롬프트의
 *  제한된 자리를 여러 칸 차지해 다른 메뉴를 밀어내지 않게 한다. */
export function selectLikedMenusForPrompt(max: number = MAX_PROMPT_LIKED_MENUS): {title: string; summary: string}[] {
  const sorted = Object.values(cache).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const seenNames = new Set<string>();
  const deduped: LikedMenuEntry[] = [];
  for (const entry of sorted) {
    const normalizedName = collapseWhitespace(entry.name);
    if (seenNames.has(normalizedName)) continue;
    seenNames.add(normalizedName);
    deduped.push(entry);
  }

  return deduped.slice(0, max).map(e => ({
    title: truncateNatural(collapseWhitespace(e.name), PROMPT_TITLE_MAX),
    summary: truncateNatural(collapseWhitespace(e.summary), PROMPT_SUMMARY_MAX),
  }));
}

/** selectLikedMenusForPrompt를 구독형으로 쓴다(설정 화면의 프롬프트 미리보기처럼 캐시가 바뀔 때
 *  마다 다시 계산해야 하는 화면용). 참고 레시피의 useReferenceRecipesForPrompt와 같은 자리. */
export function useLikedMenusForPrompt(max: number = MAX_PROMPT_LIKED_MENUS): {title: string; summary: string}[] {
  useValue();
  return selectLikedMenusForPrompt(max);
}
