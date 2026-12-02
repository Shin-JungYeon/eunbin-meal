import {useSyncExternalStore} from 'react';
import {householdFetch} from './household-client';
import type {ExtractedRecipe, ReferenceRecipeRequest, ReferenceRecipeResponse, SourceType} from './reference-recipe-schema';

// 참고 레시피: 사용자가 준 자료(글·사진·링크·유튜브)에서 뽑아낸 레시피를 household 서버에 저장해 둔다.
// 이 모듈은 설계상 "행 단위"(추가/삭제가 각각 하나씩)라, settings/ingredients/meal-plan처럼 전체를
// 한 블롭으로 주고받는 synced-store(createSyncedStore)를 쓰기 어렵다. 대신 모듈 클로저에 메모리
// 캐시를 두고, addReferenceRecipe/deleteReferenceRecipe가 각각 네트워크 호출 뒤 캐시를 한 건만
// 더하거나 뺀다. 전체 교체는 hydrateReferenceRecipes(부트스트랩 전용)로만 한다.

export const MAX_REFERENCE_RECIPES = 100;
export const MAX_PROMPT_RECIPES = 15;

export type ReferenceRecipeEntry = {
  id: string;
  createdAt: string;
  sourceType: SourceType;
  sourceText?: string;
  sourceUrl?: string;
  imageDataUrls?: string[];
  userNote?: string;
  extracted: ExtractedRecipe;
};

// 모듈 밖으로 내보내지 않고, 아래 함수들을 통해서만 접근한다.
// EMPTY는 getServerSnapshot(세 번째 인자)이 매번 같은 참조를 돌려주게 하기 위한 안정된 기본값이다
// (local-store.ts의 fallback과 같은 역할 — 매번 새 객체를 리터럴로 만들면 useSyncExternalStore가
// "getServerSnapshot should be cached" 경고와 함께 무한 루프 위험이 생긴다).
const EMPTY: Record<string, ReferenceRecipeEntry> = {};
let cache: Record<string, ReferenceRecipeEntry> = EMPTY;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(listener => listener());
}

function read(): Record<string, ReferenceRecipeEntry> {
  return cache;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function useValue(): Record<string, ReferenceRecipeEntry> {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

/** 최신순(만든 시각이 늦은 것부터)으로 정렬한다 */
export function sortByRecency(entries: ReferenceRecipeEntry[]): ReferenceRecipeEntry[] {
  return [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 최신 max개만 남긴다(오래된 것부터 잘림), 최신순으로 돌려준다 */
export function capEntries(entries: ReferenceRecipeEntry[], max: number): ReferenceRecipeEntry[] {
  return sortByRecency(entries).slice(0, max);
}

// ExtractedRecipeSchema(title/summary)에는 길이 제한이 없지만, MealPlanRequestSchema.referenceRecipes는
// title 80자/summary 200자로 제한한다. 여기서 잘라 두지 않으면 긴 AI 추출 제목/요약 하나 때문에
// 식단 생성 요청 전체가 스키마 검증에서 실패한다.
const PROMPT_TITLE_MAX = 80;
const PROMPT_SUMMARY_MAX = 200;

/** 연속된 공백/줄바꿈을 한 칸으로 합친다. 여러 줄짜리 AI 추출 요약이 `- title: summary` 한 줄짜리
 *  프롬프트 불릿 형식(lib/prompt.ts)을 깨뜨리지 않도록, 길이를 자르기 전에 먼저 적용한다. */
function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** 프롬프트에 넣을 수 있도록 최신 max개를 {title, summary}로 추려 준다 */
export function selectForPrompt(
  entries: ReferenceRecipeEntry[],
  max: number = MAX_PROMPT_RECIPES,
): {title: string; summary: string}[] {
  return capEntries(entries, max).map(e => ({
    title: collapseWhitespace(e.extracted.title).slice(0, PROMPT_TITLE_MAX),
    summary: collapseWhitespace(e.extracted.summary).slice(0, PROMPT_SUMMARY_MAX),
  }));
}

/** 저장된 참고 레시피를 최신순으로 돌려준다 */
export function useReferenceRecipes(): ReferenceRecipeEntry[] {
  const record = useValue();
  return sortByRecency(Object.values(record));
}

type HouseholdReferenceRecipeResponse =
  | {ok: true; entry: ReferenceRecipeEntry}
  | {ok: false; error?: string};

/** 자료를 보내 레시피를 추출하고, 성공하면 household 서버에 저장한다 */
export async function addReferenceRecipe(input: ReferenceRecipeRequest): Promise<void> {
  const res = await fetch('/api/reference-recipe', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => null)) as ReferenceRecipeResponse | null;
  if (!data || !data.ok) throw new Error(data?.error ?? `참고 레시피를 가져오지 못했어요 (${res.status}).`);

  const saveRes = await householdFetch('/api/household/reference-recipes', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      sourceType: input.sourceType,
      sourceText: input.sourceType === 'text' ? input.text : undefined,
      sourceUrl: input.sourceType === 'link' || input.sourceType === 'youtube' ? input.url : undefined,
      imageDataUrls: input.sourceType === 'image' ? input.imageDataUrls : undefined,
      userNote: input.note,
      extracted: data.recipe,
    }),
  });
  const saveData = (await saveRes.json().catch(() => null)) as HouseholdReferenceRecipeResponse | null;
  if (!saveData || !saveData.ok) {
    throw new Error(saveData?.error ?? `참고 레시피를 저장하지 못했어요 (${saveRes.status}).`);
  }

  // 서버(POST 라우트)가 가족당 MAX_REFERENCE_RECIPES개를 넘으면 가장 오래된 것부터 지우므로,
  // 캐시도 같은 규칙으로 맞춰 둔다(다음 부트스트랩을 기다리지 않고 화면이 서버와 일치하도록).
  const capped = capEntries([...Object.values(cache), saveData.entry], MAX_REFERENCE_RECIPES);
  cache = Object.fromEntries(capped.map(e => [e.id, e]));
  notify();
}

/** 참고 레시피 하나를 지운다. 서버 삭제가 확인된 뒤에만 캐시에서 제거한다(실패 시 되돌릴 방법이
 *  없으므로, 지우기 전에 미리 빼지 않는다). 호출자 입장에서는 fire-and-forget이라 반환은 즉시 끝난다. */
export function deleteReferenceRecipe(id: string): void {
  householdFetch(`/api/household/reference-recipes/${id}`, {method: 'DELETE'})
    .then(async res => {
      if (!res.ok) return;
      const next = {...cache};
      delete next[id];
      cache = next;
      notify();
    })
    .catch(() => {
      // 네트워크 오류 등으로 삭제가 실패하면 캐시를 그대로 둔다(서버 상태와 어긋나지 않도록).
    });
}

/** 부트스트랩 등에서 서버가 돌려준 전체 목록으로 캐시를 통째로 교체한다 */
export function hydrateReferenceRecipes(entries: ReferenceRecipeEntry[]): void {
  cache = Object.fromEntries(entries.map(e => [e.id, e]));
  notify();
}

/** 프롬프트에 넣을 참고 레시피 목록을 읽는다(컴포넌트 밖에서도 쓸 수 있게) */
export function readReferenceRecipesForPrompt(): {title: string; summary: string}[] {
  return selectForPrompt(Object.values(cache));
}

/** 프롬프트에 넣을 참고 레시피 목록을 구독한다 */
export function useReferenceRecipesForPrompt(): {title: string; summary: string}[] {
  const record = useValue();
  return selectForPrompt(Object.values(record));
}
