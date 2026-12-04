# 좋아하는 메뉴 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 레시피 상세 팝업에서 메인 메뉴·곁들임 각각에 하트 토글을 달아 "좋아요"를 기록하면, 그 순간의 레시피 내용(요약·재료·조리법)이 그대로 저장되고, 참고 레시피 화면 안의 새 탭("좋아하는 메뉴")에서 모아 볼 수 있으며, AI 식단 생성 프롬프트에 힌트로 들어간다.

**Architecture:** `reference_recipes`/`household_todos`와 동일한 "전용 테이블 + 행 단위 모듈 클로저 캐시" 패턴을 그대로 따른다. 새 `household_liked_menus` 테이블(행마다 "좋아요" 하나), `POST`/`DELETE` 라우트, `lib/liked-menu.ts` 클라이언트 모듈, 부트스트랩 포함, `RecipeDialog`의 하트 토글, `/recipes` 페이지의 탭 UI. 좋아요의 식별자(`itemKey`)는 레시피 캐시 키(`lib/recipe.ts`의 `cacheKey`)에 메인/곁들임 구분을 더한 뒤 짧은 해시로 줄인 값을 쓴다 — 같은 끼니의 같은 항목이 다시 나오면 같은 토글 상태를 보여주고, 곁들임이 달라진 "다른 인스턴스"는 독립적으로 꺼진 채 시작한다.

**Tech Stack:** Next.js (App Router), Drizzle ORM + Postgres, Zod, Vitest, Astryx 디자인 시스템(`@astryxdesign/core`), React 19.

**Spec:** `docs/superpowers/specs/2026-12-04-liked-menus-design.md`

## Global Constraints

- Astryx 컴포넌트만 사용한다. `<div>` 금지, 하드코딩 hex/px 금지.
- 모든 가구 공유 데이터는 `X-Household-Code` 헤더로 인증하고(`requireHousehold`) `householdId`로 스코프한다.
- 가구당 최대 `MAX_LIKED_MENUS = 100`개, 넘으면 오래된 것부터(`createdAt` 내림차순 기준 초과분) 자동 삭제 — `reference_recipes`의 `MAX_REFERENCE_RECIPES` eviction과 동일한 패턴.
- AI 프롬프트에 넣는 개수 상한은 최신 15개(`MAX_PROMPT_RECIPES`와 동일 기준), `{title, summary}`만 추려서 넣고 `lib/text.ts`의 `collapseWhitespace`+`truncateNatural`로 자연스러운 경계에서 자른다(이미 이 브랜치에 구현·테스트돼 있음, 추가 작업 없음).
- `itemKey`는 사람이 읽는 원본 문자열이 아니라 고정 16자 해시(`shortHash`, 설계 문서의 구현을 그대로 쓴다) — DB 컬럼은 `varchar(16)`, zod는 `z.string().length(16)`.
- 저장 스키마(`HouseholdLikedMenuBodySchema`)는 `summary`/`steps`/`ingredients`의 글자 수를 자르지 않는다(참고 레시피의 `ExtractedRecipeSchema`와 동일한 원칙 — 저장은 그대로, 프롬프트에 넣을 때만 자름). 배열 길이(개수)만 넉넉하게 제한한다.
- 이 코드베이스는 `app/api/household/**` 라우트와 `components/**`에 자동 테스트 전례가 없다(기존 계획 문서들에서 확인됨). 그 부분은 타입 체크 + `npm run build` + 수동 확인으로 검증하고, 새 테스트는 순수 함수(`lib/**`)에만 추가한다.

## Review Focus

- 같은 레시피 인스턴스(같은 `itemKey`)에 좋아요를 연타(중복 POST)해도 행이 중복되지 않고, 두 번째 호출도 같은 `id`를 가진 entry를 돌려주는지(`uniqueIndex` + `onConflictDoNothing`).
- 곁들임이 여러 개인 끼니에서, 한 곁들임에 좋아요를 눌러도 **다른 곁들임이나 메인 메뉴의 하트는 그대로**인지(itemKey가 서로 다른 값으로 독립적인지).
- 가구당 `MAX_LIKED_MENUS`(100)를 넘었을 때 오래된 것부터 잘리고, **클라이언트 캐시도 서버와 같은 기준으로** 잘리는지(새로고침 전/후 개수가 다르지 않은지).
- AI가 평소보다 긴 `summary`/`steps`를 생성해도 저장이 실패하지 않는지(저장 스키마에 길이 제한이 없는지).
- 좋아하는 메뉴가 0개일 때 AI 프롬프트에 "좋아했던 메뉴" 섹션 자체가 안 들어가는지(참고 레시피가 0개일 때와 같은 동작).

---

### Task 1: 데이터 모델 — 테이블 + 검증 스키마

**Files:**
- Modify: `lib/db/schema.ts`
- Modify: `lib/household-schema.ts`
- Modify (test): `lib/household-schema.test.ts`
- Create: drizzle migration (`npm run db:generate`로 자동 생성)

**Interfaces:**
- Produces: `householdLikedMenus`(drizzle table, `lib/db/schema.ts`), `HouseholdLikedMenuBodySchema`/`MAX_LIKED_MENUS`(`lib/household-schema.ts`) — Task 2가 그대로 가져다 쓴다.

- [ ] **Step 1: `lib/household-schema.test.ts`에 실패하는 테스트 추가**

```ts
import {HouseholdLikedMenuBodySchema} from './household-schema';

describe('HouseholdLikedMenuBodySchema', () => {
  const base = {
    itemKey: 'a'.repeat(16),
    kind: 'main' as const,
    name: '소고기 애호박죽',
    summary: '아이가 잘 먹는 부드러운 죽',
    ingredients: [{name: '소고기', amount: '30g'}],
    steps: ['재료를 손질한다', '끓인다'],
  };

  it('accepts a well-formed body', () => {
    expect(HouseholdLikedMenuBodySchema.safeParse(base).success).toBe(true);
  });

  it('rejects an itemKey that is not exactly 16 characters', () => {
    expect(HouseholdLikedMenuBodySchema.safeParse({...base, itemKey: 'short'}).success).toBe(false);
  });

  it('rejects a kind outside main/side', () => {
    expect(HouseholdLikedMenuBodySchema.safeParse({...base, kind: 'dessert'}).success).toBe(false);
  });

  it('does not reject a very long summary (storage is never truncated)', () => {
    const longSummary = '맛있는 메뉴입니다. '.repeat(100);
    expect(HouseholdLikedMenuBodySchema.safeParse({...base, summary: longSummary}).success).toBe(true);
  });
});
```

- [ ] **Step 2: 테스트 실행해서 실패 확인**

Run: `npm test -- household-schema`
Expected: FAIL (`HouseholdLikedMenuBodySchema`가 export되지 않음)

- [ ] **Step 3: `lib/household-schema.ts`에 스키마 추가**

설계 문서("검증 스키마" 절)에 적힌 그대로:

```ts
export const MAX_LIKED_MENUS = 100;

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

- [ ] **Step 4: 테스트 실행해서 통과 확인**

Run: `npm test -- household-schema`
Expected: PASS

- [ ] **Step 5: `lib/db/schema.ts`에 `householdLikedMenus` 테이블 추가**

`drizzle-orm/pg-core` import에 `uniqueIndex` 추가. 설계 문서("DB 스키마" 절)에 적힌 그대로 테이블을 추가한다(`itemKey: varchar('item_key', {length: 16})`, `uniqueIndex`로 `(householdId, itemKey)` 유니크 제약).

- [ ] **Step 6: 마이그레이션 생성**

Run: `npm run db:generate`
Expected: `drizzle/` 아래에 새 `.sql` 마이그레이션 파일(`household_liked_menus` 테이블 생성 포함)과 `drizzle/meta/` 갱신이 생김

- [ ] **Step 7: Commit**

```bash
git add lib/db/schema.ts lib/household-schema.ts lib/household-schema.test.ts drizzle/
git commit -m "feat: add household_liked_menus table and validation schema"
```

---

### Task 2: API 라우트

**Files:**
- Create: `app/api/household/liked-menus/route.ts`
- Create: `app/api/household/liked-menus/[id]/route.ts`

**Interfaces:**
- Consumes: `householdLikedMenus`, `HouseholdLikedMenuBodySchema`, `MAX_LIKED_MENUS`(Task 1), `errorJson`/`requireHousehold`(`lib/household-server.ts`)
- Produces: `POST /api/household/liked-menus` → `{ok: true, entry: {id, itemKey, kind, name, summary, ingredients, steps, createdAt}}`; `DELETE /api/household/liked-menus/[id]` → `{ok: true}` — Task 4(`lib/liked-menu.ts`)가 이 응답 모양을 그대로 소비한다.

이 프로젝트는 API 라우트에 자동 테스트를 두지 않는 관례(Global Constraints)이므로, 이 태스크의 검증은 타입 체크 + 수동 확인으로 한다.

- [ ] **Step 1: `app/api/household/liked-menus/route.ts` 작성 (POST)**

`app/api/household/reference-recipes/route.ts`와 같은 구조(인증 → zod parse → insert → overflow eviction → 응답)를 따르되, **같은 끼니의 같은 항목에 중복으로 좋아요를 눌러도(연타) 행이 늘어나지 않도록** `onConflictDoNothing`을 쓰고, 충돌이면 기존 행을 다시 조회해 돌려준다:

```ts
import {and, desc, eq, inArray} from 'drizzle-orm';
import {db} from '@/lib/db/client';
import {householdLikedMenus} from '@/lib/db/schema';
import {HouseholdLikedMenuBodySchema, MAX_LIKED_MENUS} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

export async function POST(request: Request) {
  const household = await requireHousehold(request);
  if (!household) return errorJson(401, '가족 코드가 올바르지 않아요.');

  let body;
  try {
    body = HouseholdLikedMenuBodySchema.parse(await request.json());
  } catch {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  const inserted = await db
    .insert(householdLikedMenus)
    .values({householdId: household.id, ...body})
    .onConflictDoNothing({target: [householdLikedMenus.householdId, householdLikedMenus.itemKey]})
    .returning();

  const row =
    inserted[0] ??
    (
      await db
        .select()
        .from(householdLikedMenus)
        .where(and(eq(householdLikedMenus.householdId, household.id), eq(householdLikedMenus.itemKey, body.itemKey)))
    )[0];

  // reference_recipes POST 라우트와 동일한 eviction: 가족당 MAX_LIKED_MENUS개 초과분을 오래된 것부터 지운다.
  const overflow = await db
    .select({id: householdLikedMenus.id})
    .from(householdLikedMenus)
    .where(eq(householdLikedMenus.householdId, household.id))
    .orderBy(desc(householdLikedMenus.createdAt), desc(householdLikedMenus.id))
    .offset(MAX_LIKED_MENUS);
  if (overflow.length > 0) {
    await db.delete(householdLikedMenus).where(
      and(eq(householdLikedMenus.householdId, household.id), inArray(householdLikedMenus.id, overflow.map(r => r.id))),
    );
  }

  return Response.json({
    ok: true,
    entry: {
      id: row.id,
      itemKey: row.itemKey,
      kind: row.kind,
      name: row.name,
      summary: row.summary,
      ingredients: row.ingredients,
      steps: row.steps,
      createdAt: row.createdAt.toISOString(),
    },
  });
}
```

- [ ] **Step 2: `app/api/household/liked-menus/[id]/route.ts` 작성 (DELETE)**

`app/api/household/reference-recipes/[id]/route.ts`의 가드 패턴(`householdId`+`id` 동시 조건, uuid 형식 검사)을 그대로 따른다:

```ts
import {and, eq} from 'drizzle-orm';
import {z} from 'zod';
import {db} from '@/lib/db/client';
import {householdLikedMenus} from '@/lib/db/schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

export async function DELETE(request: Request, {params}: {params: Promise<{id: string}>}) {
  const household = await requireHousehold(request);
  if (!household) return errorJson(401, '가족 코드가 올바르지 않아요.');

  const {id} = await params;
  if (!z.guid().safeParse(id).success) return errorJson(400, '요청 형식이 올바르지 않아요.');

  await db.delete(householdLikedMenus)
    .where(and(eq(householdLikedMenus.householdId, household.id), eq(householdLikedMenus.id, id)));

  return Response.json({ok: true});
}
```

- [ ] **Step 3: 타입 체크**

Run: `npx tsc --noEmit`
Expected: 에러 없음

- [ ] **Step 4: Commit**

```bash
git add app/api/household/liked-menus/
git commit -m "feat: add household liked-menus API routes"
```

---

### Task 3: 부트스트랩에 포함

**Files:**
- Modify: `app/api/household/bootstrap/route.ts`
- Modify: `lib/household-bootstrap.ts`

**Interfaces:**
- Consumes: `householdLikedMenus`(Task 1), `LikedMenuEntry`/`hydrateLikedMenus`(Task 4 — 이 태스크는 Task 4 이후에 실행한다)
- Produces: 부트스트랩 응답에 `likedMenus: LikedMenuEntry[]` 필드 추가 — Task 6/7의 UI가 전제하는 "앱 로드 시 좋아하는 메뉴가 채워져 있다"를 만족시킨다.

이 라우트/모듈도 자동 테스트 전례가 없으므로(Global Constraints), 검증은 타입 체크 + 수동 확인으로 한다.

- [ ] **Step 1: `app/api/household/bootstrap/route.ts` 수정**

`householdLikedMenus` import 추가, `Promise.all` 배열에 조회 추가(`eq(householdLikedMenus.householdId, household.id)`만 건다 — 좋아하는 메뉴도 할 일처럼 주 단위가 아니라 가구 전체 기간에 걸쳐 쌓인다), 응답에 추가:

```ts
const responseLikedMenus = likedMenuRows.map(row => ({
  id: row.id,
  itemKey: row.itemKey,
  kind: row.kind,
  name: row.name,
  summary: row.summary,
  ingredients: row.ingredients,
  steps: row.steps,
  createdAt: row.createdAt.toISOString(),
}));
// ...
return Response.json({ok: true, settings, ingredients, mealPlans, referenceRecipes: responseReferenceRecipes, recipeCache: responseRecipeCache, todos: responseTodos, likedMenus: responseLikedMenus});
```

- [ ] **Step 2: `lib/household-bootstrap.ts` 수정**

`hydrateLikedMenus`, `LikedMenuEntry` import 추가, `HouseholdBootstrapResponse` 타입에 `likedMenus: LikedMenuEntry[]` 추가, `bootstrapHousehold()` 끝에 `hydrateLikedMenus(data.likedMenus);` 추가.

- [ ] **Step 3: 타입 체크**

Run: `npx tsc --noEmit`
Expected: 에러 없음

- [ ] **Step 4: Commit**

```bash
git add app/api/household/bootstrap/route.ts lib/household-bootstrap.ts
git commit -m "feat: include liked menus in household bootstrap"
```

---

### Task 4: 클라이언트 모듈 (`lib/recipe.ts` cacheKey export + `lib/liked-menu.ts`)

**Files:**
- Modify: `lib/recipe.ts`
- Create: `lib/liked-menu.ts`
- Create: `lib/liked-menu.test.ts`

**Interfaces:**
- Consumes: `householdFetch`(`lib/household-client.ts`), `collapseWhitespace`/`truncateNatural`(`lib/text.ts`, 이미 이 브랜치에 있음)
- Produces:
  - `lib/recipe.ts`: `export function cacheKey(meal: Meal): string`(기존 로직 그대로, `export`만 추가)
  - `lib/liked-menu.ts`:
    ```ts
    export type LikedMenuKind = 'main' | 'side';
    export function likedMenuKey(mealCacheKey: string, kind: LikedMenuKind, name: string): string;
    export type LikedMenuEntry = {
      id: string; itemKey: string; kind: LikedMenuKind; name: string; summary: string;
      ingredients: {name: string; amount: string}[]; steps: string[]; createdAt: string;
    };
    export const MAX_PROMPT_LIKED_MENUS = 15;
    export function useIsLiked(itemKey: string): boolean;
    export function useLikedMenus(): LikedMenuEntry[]; // 최신순
    export async function likeMenu(input: Omit<LikedMenuEntry, 'id' | 'createdAt'>): Promise<void>;
    export function unlikeMenu(itemKey: string): void;
    export function hydrateLikedMenus(entries: LikedMenuEntry[]): void;
    export function selectLikedMenusForPrompt(max?: number): {title: string; summary: string}[];
    ```
  - Task 3(부트스트랩), Task 5(프롬프트), Task 6(UI)이 이 전체를 소비한다.

- [ ] **Step 1: `lib/liked-menu.test.ts`에 실패하는 테스트 작성**

```ts
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  hydrateLikedMenus,
  likedMenuKey,
  likeMenu,
  selectLikedMenusForPrompt,
  unlikeMenu,
  type LikedMenuEntry,
} from './liked-menu';

const HOUSEHOLD_CODE_KEY = 'eunbin-meal:household-code:v1';
function stubHouseholdCode(code: string | null) {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (k === HOUSEHOLD_CODE_KEY ? code : null),
    setItem: () => {},
    removeItem: () => {},
  });
}

describe('likedMenuKey', () => {
  it('returns a 16-character key, stable for the same inputs', () => {
    const a = likedMenuKey('menu|sides|stage|avoid', 'main', '');
    expect(a).toHaveLength(16);
    expect(likedMenuKey('menu|sides|stage|avoid', 'main', '')).toBe(a);
  });

  it('gives different keys for the main dish vs. a side of the same meal', () => {
    const main = likedMenuKey('menu|sides|stage|avoid', 'main', '');
    const side = likedMenuKey('menu|sides|stage|avoid', 'side', '사과');
    expect(main).not.toBe(side);
  });

  it('gives different keys for two different sides of the same meal', () => {
    const sideA = likedMenuKey('menu|sides|stage|avoid', 'side', '사과');
    const sideB = likedMenuKey('menu|sides|stage|avoid', 'side', '배');
    expect(sideA).not.toBe(sideB);
  });
});

function mk(overrides: Partial<LikedMenuEntry> = {}): LikedMenuEntry {
  return {
    id: 'id-1',
    itemKey: 'a'.repeat(16),
    kind: 'main',
    name: '소고기 애호박죽',
    summary: '아이가 잘 먹는 부드러운 죽',
    ingredients: [{name: '소고기', amount: '30g'}],
    steps: ['손질한다', '끓인다'],
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('likeMenu', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('stores the server-assigned entry on success', async () => {
    stubHouseholdCode('TESTCODE');
    const saved = mk();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ok: true, entry: saved}), {status: 200})));
    await expect(
      likeMenu({itemKey: saved.itemKey, kind: saved.kind, name: saved.name, summary: saved.summary, ingredients: saved.ingredients, steps: saved.steps}),
    ).resolves.toBeUndefined();
    expect(selectLikedMenusForPrompt().some(e => e.title === '소고기 애호박죽')).toBe(true);
  });
});

describe('unlikeMenu', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('removes the entry from the cache once the server confirms deletion', async () => {
    stubHouseholdCode('TESTCODE');
    hydrateLikedMenus([mk({itemKey: 'b'.repeat(16)})]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ok: true}), {status: 200})));
    unlikeMenu('b'.repeat(16));
    await new Promise(r => setTimeout(r, 0));
    expect(selectLikedMenusForPrompt().some(e => e.title === '소고기 애호박죽')).toBe(false);
  });
});

describe('selectLikedMenusForPrompt', () => {
  it('truncates a long summary at a natural boundary, not mid-character', () => {
    hydrateLikedMenus([mk({itemKey: 'c'.repeat(16), summary: '첫 문장입니다. '.repeat(30)})]);
    const [result] = selectLikedMenusForPrompt();
    expect(result.summary.endsWith('.')).toBe(true);
  });
});
```

- [ ] **Step 2: 테스트 실행해서 실패 확인**

Run: `npm test -- lib/liked-menu`
Expected: FAIL (`./liked-menu` 모듈이 없음)

- [ ] **Step 3: `lib/recipe.ts`에서 `cacheKey`를 export로 바꾼다**

`function cacheKey(meal: Meal) {` → `export function cacheKey(meal: Meal) {` (본문은 그대로).

- [ ] **Step 4: `lib/liked-menu.ts` 구현**

`lib/reference-recipe.ts`의 모듈 클로저 캐시 패턴(`EMPTY` 싱글톤, `listeners`, `notify`/`read`/`subscribe`/`useValue`)을 그대로 따르되, 캐시 키를 `id`가 아니라 **`itemKey`**로 둔다. `likedMenuKey`는 설계 문서의 `shortHash` 구현을 그대로 가져온다. `likeMenu`는 POST 성공 시 서버가 돌려준 `entry`로 `cache[entry.itemKey] = entry`만 갱신(참고 레시피처럼 `MAX_LIKED_MENUS` 기준 캡은 서버가 이미 하므로, 클라이언트 캐시도 부트스트랩 때 같은 기준으로 맞춰진다 — 행 단위 추가라 매번 전체를 다시 자를 필요는 없다). `unlikeMenu`는 `deleteReferenceRecipe`와 동일하게 DELETE 성공 후에만 캐시에서 제거. `selectLikedMenusForPrompt`는 (컴포넌트 밖에서도 테스트할 수 있게, `readReferenceRecipesForPrompt`처럼 훅이 아닌 일반 함수로) 모듈 캐시를 직접 읽어 최신 `max`개를 `{title: truncateNatural(collapseWhitespace(name), 80), summary: truncateNatural(collapseWhitespace(summary), 200)}`로 추린다(참고 레시피의 `selectForPrompt`와 같은 자리, 같은 길이 기준).

- [ ] **Step 5: 테스트 실행해서 통과 확인**

Run: `npm test -- lib/liked-menu`
Expected: PASS

- [ ] **Step 6: 타입 체크**

Run: `npx tsc --noEmit`
Expected: 에러 없음(이 시점엔 아직 라우트/부트스트랩이 안 쓰이지만 이 파일 자체는 에러 없어야 함)

- [ ] **Step 7: Commit**

```bash
git add lib/recipe.ts lib/liked-menu.ts lib/liked-menu.test.ts
git commit -m "feat: add lib/liked-menu client module"
```

---

### Task 5: AI 프롬프트 연동

**Files:**
- Modify: `lib/prompt.ts`
- Modify (test): `lib/prompt.test.ts`
- Modify: `lib/meal-plan-schema.ts`
- Modify: `lib/meal-plan.ts`
- Modify: `app/api/meal-plan/route.ts`

**Interfaces:**
- Consumes: `selectLikedMenusForPrompt`(Task 4)
- Produces: `buildMealPrompt`의 다섯 번째 매개변수로 `likedMenus?: {title: string; summary: string}[]` 추가; `MealPlanRequestSchema`에 `likedMenus` 필드 추가.

- [ ] **Step 1: `lib/prompt.test.ts`에 실패하는 테스트 추가**

```ts
describe('buildMealPrompt liked menus', () => {
  it('adds no liked-menu lines when omitted or empty', () => {
    expect(buildMealPrompt(DEFAULT_SETTINGS, null).some(l => l.includes('좋아했던 메뉴'))).toBe(false);
    expect(
      buildMealPrompt(DEFAULT_SETTINGS, null, undefined, undefined, []).some(l => l.includes('좋아했던 메뉴')),
    ).toBe(false);
  });

  it('appends a heading and one bullet per liked menu', () => {
    const lines = buildMealPrompt(DEFAULT_SETTINGS, null, undefined, undefined, [
      {title: '애호박죽', summary: '아이가 잘 먹는 부드러운 죽'},
    ]);
    expect(lines).toContain('아이가 좋아했던 메뉴 목록 (가능하면 자주 넣어 주세요):');
    expect(lines).toContain('- 애호박죽: 아이가 잘 먹는 부드러운 죽');
  });
});
```

- [ ] **Step 2: 테스트 실행해서 실패 확인**

Run: `npm test -- lib/prompt`
Expected: FAIL (다섯 번째 매개변수가 없음)

- [ ] **Step 3: `lib/prompt.ts`의 `buildMealPrompt`에 매개변수 추가**

`referenceRecipes` 블록 바로 뒤에 같은 모양으로 추가:

```ts
export function buildMealPrompt(
  settings: Settings,
  months: number | null,
  ingredients?: PromptIngredients,
  referenceRecipes?: {title: string; summary: string}[],
  likedMenus?: {title: string; summary: string}[],
): string[] {
  // ...기존 로직...
  if (likedMenus && likedMenus.length > 0) {
    lines.push('아이가 좋아했던 메뉴 목록 (가능하면 자주 넣어 주세요):');
    likedMenus.forEach(m => lines.push(`- ${m.title}: ${m.summary}`));
  }
  return lines;
}
```

- [ ] **Step 4: 테스트 실행해서 통과 확인**

Run: `npm test -- lib/prompt`
Expected: PASS

- [ ] **Step 5: `lib/meal-plan-schema.ts`의 `MealPlanRequestSchema`에 필드 추가**

`referenceRecipes` 필드 바로 뒤에 같은 모양으로:

```ts
likedMenus: z.array(z.object({title: shortText, summary: z.string().max(200)})).max(15).optional().default([]),
```

- [ ] **Step 6: `lib/meal-plan.ts`의 `buildBaseRequest`가 채워 넣도록 수정**

`readReferenceRecipesForPrompt()`를 부르는 자리 옆에 `selectLikedMenusForPrompt()`를 추가해 반환 객체에 `likedMenus: selectLikedMenusForPrompt()`를 넣는다.

- [ ] **Step 7: `app/api/meal-plan/route.ts`에서 `buildMealPrompt` 호출에 전달**

`buildMealPrompt(settings, months, body.ingredients, body.referenceRecipes)` → `buildMealPrompt(settings, months, body.ingredients, body.referenceRecipes, body.likedMenus)`.

- [ ] **Step 8: 타입 체크**

Run: `npx tsc --noEmit`
Expected: 에러 없음

- [ ] **Step 9: Commit**

```bash
git add lib/prompt.ts lib/prompt.test.ts lib/meal-plan-schema.ts lib/meal-plan.ts app/api/meal-plan/route.ts
git commit -m "feat: feed liked menus into the AI meal-plan prompt"
```

---

### Task 6: `RecipeDialog`에 하트 토글 추가

**Files:**
- Modify: `components/RecipeDialog.tsx`

**Interfaces:**
- Consumes: `cacheKey`(`lib/recipe.ts`, Task 4), `likedMenuKey`/`useIsLiked`/`likeMenu`/`unlikeMenu`(`lib/liked-menu.ts`, Task 4)

컴포넌트 테스트 전례가 없으므로(Global Constraints) 검증은 `npm run build` + 수동 확인으로 한다.

- [ ] **Step 1: `LikeToggle` 컴포넌트 작성**

```tsx
function LikeToggle({
  itemKey,
  label,
  onLike,
}: {
  itemKey: string;
  label: string; // 접근성 레이블, 예: "소고기 애호박죽 좋아요"
  onLike: () => Omit<LikedMenuEntry, 'id' | 'createdAt' | 'itemKey'>; // 누르는 순간 저장할 내용을 돌려준다(itemKey는 prop으로 이미 있음)
}) {
  const isLiked = useIsLiked(itemKey);
  return (
    <IconButton
      label={label}
      icon={<Icon icon={isLiked ? HeartSolidIcon : HeartOutlineIcon} color={isLiked ? 'error' : 'secondary'} />}
      variant="ghost"
      size="sm"
      onClick={() => (isLiked ? unlikeMenu(itemKey) : likeMenu({itemKey, ...onLike()}))}
    />
  );
}
```

`@heroicons/react/24/outline`의 `HeartIcon`을 `HeartOutlineIcon`으로, `@heroicons/react/24/solid`의 `HeartIcon`을 `HeartSolidIcon`으로 import(기존 `AppFrame.tsx`의 outline/solid 쌍 import 관례와 동일).

- [ ] **Step 2: 메인 메뉴 제목 옆에 추가**

`RecipeContent`가 `recipe`뿐 아니라 `meal: Meal`도 받도록 props를 넓히고(`RecipeBody`가 이미 `meal`을 들고 있으니 그대로 넘긴다), 제목(`<Text>{recipe.summary}</Text>` 바로 위, 또는 다이얼로그 헤더 영역)에 `LikeToggle`을 추가한다:

```tsx
<LikeToggle
  itemKey={likedMenuKey(cacheKey(meal), 'main', '')}
  label={`${meal.menu} 좋아요`}
  onLike={() => ({
    kind: 'main',
    name: meal.menu,
    summary: recipe.summary,
    ingredients: recipe.ingredients,
    steps: recipe.steps,
  })}
/>
```

- [ ] **Step 3: 곁들임 각 항목에 추가**

"곁들임" 섹션의 `ListItem`(`side.name`/`side.howTo`)에 `endContent`로 추가:

```tsx
<LikeToggle
  itemKey={likedMenuKey(cacheKey(meal), 'side', side.name)}
  label={`${side.name} 좋아요`}
  onLike={() => ({kind: 'side', name: side.name, summary: side.howTo, ingredients: [], steps: [side.howTo]})}
/>
```

- [ ] **Step 4: `npm run build` 실행**

Run: `npm run build`
Expected: 빌드 성공(타입 에러 없음)

- [ ] **Step 5: 수동 확인**

Run: `npm run dev`. 다음을 확인한다:
- 메뉴/곁들임 각각 하트를 눌러 켜짐/꺼짐이 독립적으로 동작하는지(한쪽을 눌러도 다른 쪽은 그대로인지 — Review Focus).
- 같은 끼니를 다시 열었을 때 상태가 유지되는지.
- 같은 하트를 빠르게 두 번 눌러도(연타) 에러 없이 한 번 좋아요로 처리되는지(Review Focus의 중복 POST 항목).

- [ ] **Step 6: Commit**

```bash
git add components/RecipeDialog.tsx
git commit -m "feat: add like toggles to the recipe detail dialog"
```

---

### Task 7: "좋아하는 메뉴" 탭 — `/recipes` 화면

**Files:**
- Modify: `app/recipes/page.tsx`

**Interfaces:**
- Consumes: `useLikedMenus`/`unlikeMenu`(`lib/liked-menu.ts`, Task 4)

컴포넌트 테스트 전례가 없으므로(Global Constraints) 검증은 `npm run build` + 수동 확인으로 한다.

- [ ] **Step 1: 상단 탭 추가**

`AppFrame.tsx`가 쓰는 `TabList`/`Tab` 패턴으로, 페이지 최상단에 탭 2개("좋아하는 메뉴" 먼저, "참고 레시피" 다음 — 기존 사용자 동선을 지키기 위해 기존 내용을 기본 탭으로 둔다)를 추가하고 `activeTab` state로 분기한다. 기존 참고 레시피 목록/다이얼로그는 그대로 두고 탭 안으로만 옮긴다(로직 변경 없음).

- [ ] **Step 2: "좋아하는 메뉴" 탭 목록**

`useLikedMenus()`로 받은 목록을 `List`로 보여준다(없으면 `Banner`로 빈 상태 안내). 항목을 누르면 상세(요약·재료·조리법)를 보여주는 간단한 다이얼로그를 띄우고, 삭제 버튼(`unlikeMenu(entry.itemKey)`)을 둔다 — `ReferenceRecipeDialog`의 구조(Section 나열 + 삭제 버튼 + `AlertDialog` 확인)를 참고하되 소스 자료 섹션은 없다(곁들임이면 `ingredients`가 빈 배열이라 "재료" 섹션은 생략).

- [ ] **Step 3: `npm run build` 실행**

Run: `npm run build`
Expected: 빌드 성공

- [ ] **Step 4: 수동 확인**

Run: `npm run dev`. 탭 전환이 되는지, 좋아요 누른 메뉴가 "좋아하는 메뉴" 탭에 바로 나타나는지, 상세 보기와 삭제가 되는지, "참고 레시피" 탭은 기존과 동일하게 동작하는지 확인.

- [ ] **Step 5: Commit**

```bash
git add app/recipes/page.tsx
git commit -m "feat: add a liked-menus tab to the recipes page"
```
