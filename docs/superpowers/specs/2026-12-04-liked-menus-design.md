# 좋아하는 메뉴 — 설계 문서

## 의도 / 왜

식단표에 AI가 매주 새 메뉴를 짜 주지만, 아이가 유독 잘 먹었던 메뉴를 기억해 뒀다가 자주 해주고 싶다는 요구가 있다. 지금은 식단 데이터에 "잘 먹었다/안 먹었다" 같은 신호가 전혀 없어서, 사용자가 직접 표시해 둬야 한다. "참고 레시피"가 이미 "사용자가 저장해 둔 레시피를 AI 프롬프트에 힌트로 넣어주는" 거의 동일한 구조를 갖고 있으므로, 그 패턴을 그대로 따라간다.

## 목표 (Goals)

- 식단표의 레시피 상세 팝업(`RecipeDialog`)에서, 메인 메뉴와 곁들임 각각에 하트 토글을 달아 "좋아요"를 기록/해제할 수 있다.
- 좋아요를 누르는 시점에 이미 불러온 레시피 내용(요약·재료·조리법 또는 곁들임의 만드는 법)을 그대로 저장해 둔다 — 나중에 AI가 같은 메뉴 이름으로 다시 짜도 곁들임이 달라지면 상세 레시피가 바뀔 수 있으므로, "그때 그 레시피"를 다시 보고 싶으면 저장해 둔 걸 보면 된다.
- "참고 레시피" 화면(`/recipes`) 안에 상단 탭을 둬서 "좋아하는 메뉴" / "참고 레시피"를 구분해서 보여준다.
- 저장된 좋아하는 메뉴는 AI 식단 생성 프롬프트에 "아이가 좋아했던 메뉴" 힌트로 들어간다.
- 가족(household) 단위로 기기 간 동기화되고, 주(week)가 지나도 사라지지 않는다.

## 비목표 (Non-goals)

- "싫어하는 메뉴"(AI가 피하게 할 목록) — 이번 범위에서는 만들지 않는다. 나중에 같은 구조로 추가할 수 있다.
- 식단표의 끼니 칸(캐러셀 안 요일 그리드)에 직접 하트를 다는 것 — 상세 팝업 안에서만 가능하다.
- 지나간 주(2주 창 밖으로 밀려난 과거 식단)의 메뉴에 새로 좋아요를 누르는 것 — 그 식단 자체가 더 이상 화면 어디에도 안 보이므로 애초에 누를 방법이 없다.
- "좋아하는 메뉴" 개수 제한 없는 무한 누적 방지 — 참고 레시피와 같은 상한을 둔다(아래 제약 참고).

## 안티목표 (Anti-goals)

- 레시피 상세 팝업이 복잡해져서 장보기 목록처럼 가볍게 못 쓰게 되는 것 — 하트 아이콘 하나만 추가한다.
- "좋아요 = 항상 똑같은 레시피가 재현됨"이라는 잘못된 기대를 주는 것 — 정확히는 "그 순간 레시피를 기억해 둔 것 + AI에게 이 이름을 자주 써 달라는 힌트"일 뿐임을 UI 문구로 분명히 한다.

## 제약 (Constraints)

- Astryx 디자인 시스템만 사용(`<div>` 금지, 하드코딩 hex/px 금지).
- 모든 가구 공유 데이터는 `householdId`로 스코프되고 `X-Household-Code` 헤더로 인증한다(`requireHousehold`).
- `reference_recipes`/`household_todos`와 동일한 "전용 테이블 + 행 단위 모듈 캐시" 패턴을 따른다(기존 코드베이스 관례).
- 가구당 최대 개수 상한: `MAX_LIKED_MENUS = 100`(참고 레시피와 동일한 기준), 넘으면 오래된 것부터 자동 삭제.
- AI 프롬프트에 넣는 개수 상한: 최신 15개(참고 레시피의 `MAX_PROMPT_RECIPES`와 동일한 기준), `{title, summary}`만 추려서 넣는다. 길이를 자를 땐 `lib/text.ts`의 `collapseWhitespace`+`truncateNatural`을 쓴다 — 단순히 글자 수로 뚝 자르면 문장·단어 중간에서 끊길 수 있어서(사용자 확인 후 개선), 문장부호나 공백 같은 자연스러운 경계에서 끊도록 공용 유틸로 뽑아 뒀다(참고 레시피의 `selectForPrompt`도 이 유틸을 쓰도록 같이 고쳤다).

## 검토한 방식 (Approaches)

### 저장 범위: 메뉴 이름만 저장할지, 레시피 내용까지 저장할지
1. **이름만 저장** — 가볍지만, 다음에 그 메뉴가 다시 나와도 곁들임이 달라지면 상세 레시피가 바뀔 수 있어 "그때 그 레시피"를 다시 볼 방법이 없다.
2. **좋아요 누르는 순간의 레시피 내용까지 통째로 저장** — **채택**(사용자 선택). 하트는 레시피 상세 팝업 안에만 있어서, 누를 수 있는 시점엔 이미 레시피가 로드돼 있다(저장할 내용이 없는 경우가 생기지 않음, 사용자가 직접 확인).

### "좋아요" 식별 단위: 메뉴 이름 기준 중복 제거 vs 발생(occurrence) 기준 개별 저장
1. **메뉴 이름으로 중복 제거** — 장보기 체크처럼 이름 하나당 하나만 남김. 그런데 레시피 내용을 통째로 저장하기로 했으므로, 같은 이름이 나중에 다른 곁들임으로 다시 나와 다시 좋아요를 누르면 이전 저장 내용을 덮어쓰게 돼 "그때 그 레시피"가 사라진다 — 목표와 충돌.
2. **그 끼니(레시피 캐시 키 기준)마다 독립적으로 좋아요 상태를 가진다** — **채택**. `lib/recipe.ts`의 레시피 캐시 키(메뉴+곁들임+월령 단계+못 먹는 재료)에 "메인/어느 곁들임"까지 더한 걸 식별자로 써서, 하트를 누른 그 레시피 인스턴스 하나하나가 독립적으로 켜짐/꺼짐을 가진다. 같은 이름이 다른 곁들임 조합으로 다시 나오면 완전히 별개의 하트(기본 꺼짐)로 시작한다. 하트 아이콘이 "지금 보고 있는 이 레시피가 좋아요 상태인지"를 정확히 반영할 수 있는 유일한 방식이다.

## 빌더체크에서 나온 수정사항 (제가 직접 판단해 반영함)

- **itemKey 길이**: `cacheKey(meal)`은 실제로 수천 자까지 길어질 수 있어(못 먹는 재료를 여러 개 등록한 가구는 특히) 원래 적어 둔 300자 상한을 항상 넘길 수 있었습니다. 사람이 읽는 원본 문자열 대신 고정 16자 해시로 줄이도록 바꿨습니다(암호학적 보안이 필요한 값이 아니라 그냥 dedup 키라 간단한 해시로 충분합니다).
- **저장 시점 길이 제한**: summary/steps/ingredients에 걸어 둔 글자 수 상한이 "그대로 저장한다"는 목표와 충돌할 수 있었습니다(AI가 만드는 레시피 자체엔 길이 제한이 없어서). 참고 레시피가 이미 쓰고 있는 원칙(저장은 안 자르고, 프롬프트에 넣을 때만 자른다)을 그대로 따르도록 고쳤습니다.

둘 다 사용자가 보는 결과(기능 자체)는 바뀌지 않는 구현 디테일이라 바로 반영했습니다.

## 결정된 설계

### 식별자 (itemKey)

```ts
// lib/recipe.ts: cacheKey를 export하도록 바꾼다(지금은 파일 내부 비공개 함수)
export function cacheKey(meal: Meal): string; // 기존 로직 그대로, export만 추가

// lib/liked-menu.ts
export type LikedMenuKind = 'main' | 'side';

/** cacheKey(meal)은 menu(≤80자)+sides(최대 6×80자)+avoid(최대 40×40자)까지 합쳐질 수 있어
 *  수천 자에 이를 수 있다(빌더체크에서 확인됨). DB 컬럼·zod 검증·unique index에 그대로 쓰기엔
 *  너무 길고 무거우므로, 사람이 읽을 수 있는 원본 문자열이 아니라 짧고 고정 길이인 해시로 줄인다.
 *  암호학적 안전성은 필요 없다(공격 대상이 아니라 그저 "같은 레시피 인스턴스" dedup 키일 뿐이고,
 *  가구 단위로만 unique하면 되므로 충돌 영향도 작다) — 동기(sync) 처리가 되는 간단한 해시로 충분하다. */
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

export function likedMenuKey(mealCacheKey: string, kind: LikedMenuKind, name: string): string {
  const raw = kind === 'main' ? `${mealCacheKey}|main` : `${mealCacheKey}|side:${name}`;
  return shortHash(raw); // 항상 16자 고정 길이
}
```

메인 메뉴는 끼니 하나에 하나뿐이라 `name`이 필요 없고, 곁들임은 한 끼니에 여럿이라 이름까지 식별자에 넣는다. `itemKey`는 해시된 값만 저장하므로(사람이 못 읽음), 화면에 보여줄 이름/내용은 항상 `name`/`summary` 등 별도 컬럼에서 읽는다(디버깅용으로 원본 문자열을 읽어야 할 일은 없다 — 애초에 "같은 레시피 인스턴스인지" 구분하는 내부 키일 뿐).

### DB 스키마 (`lib/db/schema.ts`에 추가)

```ts
export const householdLikedMenus = pgTable('household_liked_menus', {
  id: uuid('id').primaryKey().defaultRandom(),
  householdId: uuid('household_id').notNull()
    .references(() => households.id, {onDelete: 'cascade'}),
  itemKey: varchar('item_key', {length: 16}).notNull(), // likedMenuKey(...) 결과 — 항상 16자 해시
  kind: varchar('kind', {length: 10}).notNull(), // 'main' | 'side'
  name: text('name').notNull(),
  summary: text('summary').notNull(),
  ingredients: jsonb('ingredients').notNull(), // {name, amount}[] (곁들임은 [])
  steps: jsonb('steps').notNull(), // string[] (곁들임은 [howTo] 하나)
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, t => ({
  // 같은 끼니의 같은 항목에 두 번 좋아요를 누르면(연타 등) 행이 중복되지 않게.
  uniqueItem: uniqueIndex('household_liked_menus_household_item_key').on(t.householdId, t.itemKey),
}));
```

### 검증 스키마 (`lib/household-schema.ts`에 추가)

```ts
export const MAX_LIKED_MENUS = 100;

// 참고 레시피(ExtractedRecipeSchema)와 같은 원칙: 저장 시점엔 길이를 자르지 않는다 — "좋아요 누르는
// 순간의 레시피 내용을 그대로 저장한다"는 목표와, AI가 생성하는 summary/steps/ingredients
// (AiRecipeSchema)에 애초에 길이 제한이 없다는 점 때문에, 저장 스키마에 짧은 상한을 걸면 정상적인
// 저장이 실패할 수 있다(빌더체크에서 확인됨). 길이 제한은 프롬프트에 넣을 때만(selectLikedMenusForPrompt,
// 참고 레시피의 selectForPrompt와 동일한 자리) 적용한다. 다만 개수(배열 길이)는 과도한 요청을
// 막기 위해 넉넉하게 제한한다.
export const HouseholdLikedMenuBodySchema = z.object({
  itemKey: z.string().length(16),
  kind: z.enum(['main', 'side']),
  name: z.string().min(1),
  summary: z.string(),
  ingredients: z.array(z.object({name: z.string(), amount: z.string()})).max(60),
  steps: z.array(z.string()).max(40),
});
export type HouseholdLikedMenuBody = z.infer<typeof HouseholdLikedMenuBodySchema>;
```

### API 라우트

- `POST /api/household/liked-menus` — `reference-recipes` POST 라우트와 같은 구조(인증 → zod parse → insert(onConflictDoNothing, uniqueItem 충돌 시 기존 행 반환) → `MAX_LIKED_MENUS` 초과분 오래된 것부터 삭제 → `{ok, entry}` 응답). AI 호출이 없다는 점만 참고 레시피와 다르다(브라우저가 이미 가진 레시피 내용을 그대로 보낸다).
- `DELETE /api/household/liked-menus/[id]` — `reference-recipes`의 `[id]` DELETE와 동일한 가드(householdId+id 동시 조건).

### 부트스트랩

`app/api/household/bootstrap/route.ts`/`lib/household-bootstrap.ts`에 `likedMenus: HouseholdLikedMenuBody[]`(또는 id/createdAt 포함한 응답 모양) 추가 — 참고 레시피와 동일한 패턴.

### 클라이언트 모듈 (`lib/liked-menu.ts`)

`reference-recipe.ts`와 똑같은 모듈 클로저 캐시 패턴. 캐시 키는 `id`가 아니라 **itemKey**로 둔다(그래야 "이 레시피 인스턴스가 지금 좋아요 상태인지"를 바로 조회할 수 있다).

```ts
export type LikedMenuEntry = {
  id: string;
  itemKey: string;
  kind: 'main' | 'side';
  name: string;
  summary: string;
  ingredients: {name: string; amount: string}[];
  steps: string[];
  createdAt: string;
};

export function useIsLiked(itemKey: string): boolean; // cache[itemKey] 존재 여부
export function useLikedMenus(): LikedMenuEntry[]; // 최신순, 화면 목록용
export async function likeMenu(input: Omit<LikedMenuEntry, 'id' | 'createdAt'>): Promise<void>;
export function unlikeMenu(itemKey: string): void; // 캐시에서 id 찾아 DELETE(참고 레시피의 deleteReferenceRecipe와 동일하게 fire-and-forget, 서버 확인 후 캐시 반영)
export function hydrateLikedMenus(entries: LikedMenuEntry[]): void;
export function selectLikedMenusForPrompt(max?: number): {title: string; summary: string}[]; // lib/text.ts의 collapseWhitespace+truncateNatural로 자연스럽게 자름(selectForPrompt와 동일한 자리)
```

### 프롬프트 (`lib/prompt.ts`)

`buildMealPrompt`에 `likedMenus?: {title: string; summary: string}[]` 매개변수 추가, 참고 레시피 블록 뒤에 별도 블록으로:

```
아이가 좋아했던 메뉴 목록 (가능하면 자주 넣어 주세요):
- <name>: <summary>
```

`lib/meal-plan-schema.ts`의 `MealPlanRequestSchema`에 `likedMenus` 필드 추가(참고 레시피와 동일한 길이 제한), `lib/meal-plan.ts`의 `buildBaseRequest`가 `selectLikedMenusForPrompt()`로 채워 넣는다. `/api/meal-plan` 라우트가 받아서 `buildMealPrompt`에 그대로 전달한다.

### UI

**`RecipeDialog.tsx`**:
- 제목 옆(메인 메뉴): `LikeToggle` — `itemKey = likedMenuKey(cacheKey(meal), 'main')`. 눌러서 켜면 `likeMenu({itemKey, kind:'main', name: recipe.summary 등...})`를 호출하되, 저장 내용은 `{name: meal.menu, summary: recipe.summary, ingredients: recipe.ingredients, steps: recipe.steps}`.
- "곁들임" 섹션의 각 `ListItem`(`side.name`/`side.howTo`) `endContent`에 같은 `LikeToggle` — `itemKey = likedMenuKey(cacheKey(meal), 'side', side.name)`, 저장 내용은 `{name: side.name, summary: side.howTo, ingredients: [], steps: [side.howTo]}`.
- `LikeToggle`은 `useIsLiked(itemKey)`로 채워진 하트/빈 하트를 보여주고, 누르면 `likeMenu`/`unlikeMenu`를 토글 호출.

**`app/recipes/page.tsx`**:
- 상단에 `TabList`(이미 `AppFrame.tsx`에서 쓰는 패턴)로 "좋아하는 메뉴" / "참고 레시피" 두 탭.
- "좋아하는 메뉴" 탭: `useLikedMenus()` 목록을 `List`로, 항목을 누르면 요약·재료·조리법을 보여주는 간단한 상세 보기(참고 레시피 상세 다이얼로그와 비슷하지만 더 단순 — 재료/조리법만 있으면 됨), 삭제 버튼(`unlikeMenu`).
- "참고 레시피" 탭: 지금 있는 내용을 그대로(코드 이동만).

## 남겨둔 결정 (빌더가 정해도 되는 것들)

- 하트 아이콘 자체(outline/solid heroicons 중 어떤 걸 쓸지), 탭 순서(좋아하는 메뉴가 먼저인지 참고 레시피가 먼저인지 — 기존 사용자 동선을 안 바꾸려면 참고 레시피를 먼저 두는 편을 추천).
- "좋아하는 메뉴" 상세 보기를 별도 다이얼로그로 만들지, 리스트에서 펼쳐 보이는 정도로 할지.
- 좋아요 추가/삭제 네트워크 실패 시 에러 노출 방식(참고 레시피의 추가 실패 배너, 할 일의 조용한 무시 중 어느 쪽에 더 가까운 패턴을 따를지는 빌더가 기존 두 관례 중 더 가까운 쪽을 보고 정한다).
