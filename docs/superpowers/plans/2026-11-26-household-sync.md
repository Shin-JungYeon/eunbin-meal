# 여러 기기 동기화(가족 코드 + Neon DB) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 로그인 없이 가족 공유 코드 하나로 여러 기기가 설정/재료/식단/참고 레시피/레시피 캐시를 공유하게 만든다(서버 DB 도입).

**Architecture:** Neon(Postgres) + Drizzle ORM로 `/api/household/*` 라우트를 새로 추가하고, 기존 5개 localStorage 스토어(`lib/{settings,ingredients,meal-plan,reference-recipe,recipe}.ts`)의 내부만 "서버와 동기화된 메모리 캐시"로 교체한다. 가족 코드는 기기별 localStorage 값으로 남고, 이 코드로 인증한 요청만 해당 household의 데이터를 읽고 쓴다. 기존 AI 호출 라우트(`/api/recipe`, `/api/reference-recipe`, `/api/meal-plan`)는 변경하지 않는다.

**Tech Stack:** Next.js(App Router) API 라우트, Drizzle ORM, `@neondatabase/serverless`, zod, 기존 vitest(environment: node).

**Spec:** `docs/superpowers/specs/2026-11-26-household-sync-design.md`

## Global Constraints

- `DATABASE_URL`(Neon 연결 문자열)은 `.env.local`에만 두고 서버 코드에서만 쓴다 — 브라우저로 노출하지 않는다.
- 기존 AI 호출 라우트(`/api/recipe`, `/api/reference-recipe`, `/api/meal-plan`)는 수정하지 않는다.
- 새 화면(가족 코드 온보딩, 설정 화면 추가 섹션)은 AGENTS.md의 Astryx 워크플로를 따른다: `<div>` 금지, 레이아웃/간격은 컴포넌트가 처리, 색은 토큰만, 정확한 컴포넌트는 구현 시 `astryx search`/`astryx component`로 확인.
- 자동 테스트(vitest, `environment: 'node'`)는 순수 함수(가족 코드 포맷, zod 스키마 파싱)만 덮는다. DB 접근, 네트워크, 브라우저 저장소(localStorage/fetch/focus 이벤트), UI는 기존 프로젝트 관행대로 curl/수동 브라우저 확인으로 검증한다.
- 기존에 훅이 아니라 일반 함수에서 동기적으로 스토어 값을 읽는 호출부(`lib/meal-plan.ts`의 `buildBaseRequest`, `lib/recipe.ts`의 `cacheKey`)가 깨지지 않도록, 각 스토어의 `.read()`는 항상 메모리 캐시를 동기로 돌려주는 모양을 유지한다.
- 가족 코드는 10자, Crockford base32 계열 알파벳(`0123456789ABCDEFGHJKMNPQRSTVWXYZ`, 혼동되는 I/L/O/U 제외)이고 화면에는 `XXXX-XXXX-XX` 형식으로 보여준다.
- `household_meal_plans`는 `(household_id, week_start)` 복합키로 **주 단위로 누적**된다(덮어쓰지 않음) — `week_start`는 `GeneratedPlan.days[0].date`에서 서버가 가져다 쓴다.
- `POST /api/household/import`는 해당 household에 이미 `household_settings`/`household_ingredients` 행이 있으면 거부하고(멱등 가드), 모든 insert를 하나의 트랜잭션으로 묶는다.
- 포커스/가시성 재조회 실패는 전체 화면 에러가 아니라 작은 배너로만 처리한다 — 전체 화면 에러는 "메모리 캐시가 아직 한 번도 채워지지 않은 최초 부트스트랩 실패"일 때만.
- DB 드라이버는 `@neondatabase/serverless`(HTTP 기반)로 고정 — 배포 환경(서버리스/상시 구동)에 무관하게 동작해야 한다.

## Review Focus

- 가족 코드를 오탈자·소문자·대시 유무로 다르게 입력해도 같은 코드로 인식되는지, 완전히 틀린 코드는 명확한 에러로 거부되는지.
- `X-Household-Code` 헤더가 없거나 존재하지 않는 코드로 보호된 라우트를 호출할 때, 라우트마다 빠짐없이 일관되게 401을 돌려주는지.
- `today`/`weekStart` 관련 날짜 값이 비어 있거나 형식이 틀렸을 때(`bootstrap`, `meal-plan` PUT) 500 대신 명확한 400으로 응답하는지.
- `POST /api/household/import`를 이미 데이터가 있는 household에 대고 두 번 호출했을 때 실제로 거부되는지(멱등 가드가 코드에 반영됐는지).
- 가족 코드가 아직 없는 상태에서 `/`, `/recipes`, `/settings` 등 기존 경로에 직접 들어가도 온보딩 게이트가 전부 적용되는지(한 페이지만 게이트하고 나머지는 우회되는 실수 방지).

---

## Task 1: 가족 코드 유틸리티

**Files:**
- Create: `lib/household-code.ts`
- Test: `lib/household-code.test.ts`

**Interfaces:**
- Produces: `generateHouseholdCode(): string` (10자, 대시 없는 canonical 형태), `normalizeHouseholdCode(input: string): string`, `isValidHouseholdCode(code: string): boolean`, `formatHouseholdCodeForDisplay(code: string): string` ("XXXX-XXXX-XX"), `HOUSEHOLD_CODE_ALPHABET: string`, `HOUSEHOLD_CODE_LENGTH: number`

- [ ] **Step 1: Write the failing tests**

```ts
import {describe, expect, it} from 'vitest';
import {
  HOUSEHOLD_CODE_ALPHABET,
  HOUSEHOLD_CODE_LENGTH,
  formatHouseholdCodeForDisplay,
  generateHouseholdCode,
  isValidHouseholdCode,
  normalizeHouseholdCode,
} from './household-code';

describe('generateHouseholdCode', () => {
  it('returns a 10-char code using only alphabet characters', () => {
    const code = generateHouseholdCode();
    expect(code).toHaveLength(HOUSEHOLD_CODE_LENGTH);
    expect([...code].every(c => HOUSEHOLD_CODE_ALPHABET.includes(c))).toBe(true);
  });
});

describe('normalizeHouseholdCode', () => {
  it('uppercases, strips dashes and whitespace', () => {
    expect(normalizeHouseholdCode('abcd-efgh-jk')).toBe('ABCDEFGHJK');
    expect(normalizeHouseholdCode(' ABCD EFGH JK ')).toBe('ABCDEFGHJK');
  });

  it('strips characters outside the alphabet', () => {
    expect(normalizeHouseholdCode('AB!!CD')).toBe('ABCD');
  });
});

describe('isValidHouseholdCode', () => {
  it('accepts a normalized 10-char alphabet string', () => {
    expect(isValidHouseholdCode('ABCDEFGHJK')).toBe(true);
  });

  it('rejects wrong length or disallowed characters (e.g. O, I, L, U)', () => {
    expect(isValidHouseholdCode('ABCDEFGHJ')).toBe(false); // 9자
    expect(isValidHouseholdCode('ABCDEFGHJO')).toBe(false); // O는 알파벳에 없음
  });
});

describe('formatHouseholdCodeForDisplay', () => {
  it('groups a canonical code as 4-4-2', () => {
    expect(formatHouseholdCodeForDisplay('ABCDEFGHJK')).toBe('ABCD-EFGH-JK');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run lib/household-code.test.ts`
Expected: FAIL with "Cannot find module './household-code'"

- [ ] **Step 3: Implement `lib/household-code.ts`**

`HOUSEHOLD_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'` (Crockford base32, I/L/O/U 없음), `HOUSEHOLD_CODE_LENGTH = 10`. `generateHouseholdCode`는 `crypto.getRandomValues`(또는 Node `crypto.randomInt`)로 알파벳에서 10자를 뽑는다. `normalizeHouseholdCode`는 대문자화 후 알파벳에 없는 문자를 전부 제거한다. `isValidHouseholdCode`는 길이와 전 문자가 알파벳에 속하는지 확인한다. `formatHouseholdCodeForDisplay`는 4-4-2로 끊어 `-`로 합친다(입력이 정확히 10자라고 가정).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run lib/household-code.test.ts`
Expected: PASS (all tests)

- [ ] **Step 5: Commit**

```bash
git add lib/household-code.ts lib/household-code.test.ts
git commit -m "feat: add household code generation/validation helpers"
```

---

## Task 2: 가족/household API zod 스키마

**Files:**
- Create: `lib/household-schema.ts`
- Test: `lib/household-schema.test.ts`

**Interfaces:**
- Consumes: `SOURCE_TYPES`, `ExtractedRecipeSchema` from `@/lib/reference-recipe-schema`; `AiRecipeSchema` from `@/lib/recipe-schema`
- Produces: `HouseholdJoinRequestSchema`, `HouseholdSettingsBodySchema` (+ `type HouseholdSettingsBody`), `HouseholdIngredientsBodySchema` (+ `type HouseholdIngredientsBody`), `HouseholdMealPlanBodySchema` (+ `type HouseholdMealPlanBody`), `HouseholdReferenceRecipeBodySchema` (+ `type HouseholdReferenceRecipeBody`), `HouseholdRecipeCacheBodySchema` (+ `type HouseholdRecipeCacheBody`), `HouseholdImportRequestSchema` (+ `type HouseholdImportRequest`)

- [ ] **Step 1: Write the failing tests**

```ts
import {describe, expect, it} from 'vitest';
import {
  HouseholdIngredientsBodySchema,
  HouseholdJoinRequestSchema,
  HouseholdMealPlanBodySchema,
  HouseholdRecipeCacheBodySchema,
  HouseholdReferenceRecipeBodySchema,
  HouseholdSettingsBodySchema,
} from './household-schema';

describe('HouseholdJoinRequestSchema', () => {
  it('accepts a non-empty code string', () => {
    expect(HouseholdJoinRequestSchema.safeParse({code: 'ABCDEFGHJK'}).success).toBe(true);
  });
  it('rejects a missing code', () => {
    expect(HouseholdJoinRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe('HouseholdSettingsBodySchema', () => {
  it('accepts a well-formed settings object', () => {
    const body = {childName: '은빈', birthDate: '2025-03-15', conditions: [{id: 'a', label: 'b'}], extraNote: ''};
    expect(HouseholdSettingsBodySchema.safeParse(body).success).toBe(true);
  });
  it('accepts birthDate: null', () => {
    const body = {childName: '은빈', birthDate: null, conditions: [], extraNote: ''};
    expect(HouseholdSettingsBodySchema.safeParse(body).success).toBe(true);
  });
  it('rejects a malformed birthDate', () => {
    const body = {childName: '은빈', birthDate: 'not-a-date', conditions: [], extraNote: ''};
    expect(HouseholdSettingsBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('HouseholdIngredientsBodySchema', () => {
  it('accepts fridge/avoid/pantry string arrays', () => {
    const body = {fridge: ['당근'], avoid: ['땅콩'], pantry: ['소금']};
    expect(HouseholdIngredientsBodySchema.safeParse(body).success).toBe(true);
  });
});

describe('HouseholdMealPlanBodySchema', () => {
  const day = {weekday: '월', date: '2026-11-09', breakfast: {menu: '죽', sides: ['사과']}, dinner: {menu: '밥', sides: []}};
  it('accepts exactly 7 days', () => {
    const body = {days: Array(7).fill(day), tip: '팁', warnings: [], createdAt: '2026-11-09T00:00:00.000Z'};
    expect(HouseholdMealPlanBodySchema.safeParse(body).success).toBe(true);
  });
  it('rejects a week with the wrong number of days', () => {
    const body = {days: Array(6).fill(day), tip: '팁', warnings: [], createdAt: '2026-11-09T00:00:00.000Z'};
    expect(HouseholdMealPlanBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('HouseholdReferenceRecipeBodySchema', () => {
  it('accepts a text-sourced entry without id/createdAt', () => {
    const body = {
      sourceType: 'text',
      sourceText: '레시피 본문',
      extracted: {title: '제목', summary: '요약', mainIngredients: [], steps: [], note: ''},
    };
    expect(HouseholdReferenceRecipeBodySchema.safeParse(body).success).toBe(true);
  });
});

describe('HouseholdRecipeCacheBodySchema', () => {
  it('accepts a cacheKey + AiRecipe-shaped recipe', () => {
    const body = {
      cacheKey: 'menu|sides|stage|avoid',
      recipe: {
        summary: 's', cookMinutes: 10, servings: '1인분',
        ingredients: [], steps: [], childTips: [], sides: [],
      },
    };
    expect(HouseholdRecipeCacheBodySchema.safeParse(body).success).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run lib/household-schema.test.ts`
Expected: FAIL with "Cannot find module './household-schema'"

- [ ] **Step 3: Implement `lib/household-schema.ts`**

각 스키마는 아래 타입을 그대로 zod로 옮긴 것이다(필드/길이 제한은 `lib/meal-plan-schema.ts`의 `MealPlanRequestSchema.settings`/`.ingredients`와 같은 상한을 맞춘다: `childName` max 40, `extraNote` max 300, `conditions` max 30, `fridge` max 80/`avoid` max 40/`pantry` max 60, 각 문자열 max 40):
- `HouseholdSettingsBodySchema`: `Settings`(`lib/prompt.ts`) 모양 — `childName`, `birthDate`(YYYY-MM-DD 또는 null), `conditions: {id,label}[]`, `extraNote`.
- `HouseholdIngredientsBodySchema`: `Ingredients`(`lib/ingredients.ts`) 모양 — `fridge`, `avoid`, `pantry` 문자열 배열.
- `HouseholdMealPlanBodySchema`: `GeneratedPlan`(`lib/meal-plan.ts`) 모양 — `days`는 정확히 7개(`weekday`, `date`: YYYY-MM-DD, `breakfast`/`dinner`: `{menu, sides(max 6)}`), `tip`, `warnings: string[]`, `createdAt`.
- `HouseholdReferenceRecipeBodySchema`: `ReferenceRecipeEntry`(`lib/reference-recipe.ts`)에서 `id`/`createdAt`을 뺀 모양 — `sourceType: z.enum(SOURCE_TYPES)`, `sourceText?`, `sourceUrl?`, `imageDataUrls?`(max 4), `userNote?`, `extracted: ExtractedRecipeSchema`.
- `HouseholdRecipeCacheBodySchema`: `{cacheKey: string, recipe: AiRecipeSchema}`.
- `HouseholdJoinRequestSchema`: `{code: z.string().min(1).max(32)}`.
- `HouseholdImportRequestSchema`: `{settings: HouseholdSettingsBodySchema, ingredients: HouseholdIngredientsBodySchema, mealPlan: HouseholdMealPlanBodySchema.nullable(), referenceRecipes: z.array(HouseholdReferenceRecipeBodySchema.and(z.object({createdAt: z.string()}))).max(100), recipeCache: z.record(z.string(), HouseholdRecipeCacheBodySchema.omit({cacheKey: true}).extend({savedAt: z.string()}))}`.

각 스키마 아래 `export type X = z.infer<typeof XSchema>`도 내보낸다.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run lib/household-schema.test.ts`
Expected: PASS (all tests)

- [ ] **Step 5: Commit**

```bash
git add lib/household-schema.ts lib/household-schema.test.ts
git commit -m "feat: add zod schemas for household API payloads"
```

---

## Task 3: Neon + Drizzle 셋업

**Files:**
- Create: `lib/db/schema.ts`, `lib/db/client.ts`, `drizzle.config.ts`
- Modify: `package.json` (scripts + dependencies), `.env.example`

**Interfaces:**
- Produces: `db`(Drizzle 인스턴스) from `@/lib/db/client`; 테이블 객체 `households`, `householdSettings`, `householdIngredients`, `householdMealPlans`, `referenceRecipes`, `recipeCache` from `@/lib/db/schema` (스키마 코드는 스펙 문서 "데이터 모델" 섹션의 코드 블록을 그대로 옮긴다 — 이미 확정됨)

> **사람이 해야 하는 전제 작업**: 이 태스크를 시작하기 전에, 사용자가 Neon(https://neon.tech)에 프로젝트를 만들고 연결 문자열을 알려줘야 한다 — 계정 생성과 이메일 인증은 에이전트가 대신 할 수 없으므로, 이 단계에서 작업을 멈추고 사용자에게 Neon 프로젝트 생성 + `DATABASE_URL` 값을 요청한다.

- [ ] **Step 1: 사용자에게 Neon 연결 문자열을 요청한다**

받은 값을 `.env.local`의 `DATABASE_URL=`에 넣는다(이미 있으면 덮어쓰지 않고 확인만).

- [ ] **Step 2: 의존성 설치**

```bash
npm install drizzle-orm @neondatabase/serverless
npm install -D drizzle-kit
```

- [ ] **Step 3: `lib/db/schema.ts` 작성**

스펙 문서(`docs/superpowers/specs/2026-11-26-household-sync-design.md`) "데이터 모델" 섹션의 Drizzle 코드 블록을 그대로 옮긴다(6개 테이블: `households`, `householdSettings`, `householdIngredients`, `householdMealPlans`, `referenceRecipes`, `recipeCache`).

- [ ] **Step 4: `lib/db/client.ts` 작성**

```ts
import {neon} from '@neondatabase/serverless';
import {drizzle} from 'drizzle-orm/neon-http';
import * as schema from './schema';

export const db = drizzle(neon(process.env.DATABASE_URL!), {schema});
```

- [ ] **Step 5: `drizzle.config.ts` 작성**

```ts
import {defineConfig} from 'drizzle-kit';

export default defineConfig({
  schema: './lib/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {url: process.env.DATABASE_URL!},
});
```

- [ ] **Step 6: `package.json`에 스크립트 추가**

```json
"db:generate": "drizzle-kit generate",
"db:migrate": "drizzle-kit migrate"
```

- [ ] **Step 7: `.env.example`에 `DATABASE_URL=` 한 줄 추가**

- [ ] **Step 8: 마이그레이션 생성 및 적용 (수동 검증)**

Run: `npm run db:generate`
Expected: `drizzle/` 아래 새 `.sql` 마이그레이션 파일 생성

Run: `npm run db:migrate`
Expected: 콘솔에 성공 메시지, Neon 콘솔(또는 `psql`)에서 `households`, `household_settings`, `household_ingredients`, `household_meal_plans`, `reference_recipes`, `recipe_cache` 6개 테이블이 보임

- [ ] **Step 9: Commit**

```bash
git add lib/db/schema.ts lib/db/client.ts drizzle.config.ts package.json package-lock.json .env.example drizzle
git commit -m "feat: add Neon/Drizzle setup for household persistence"
```

---

## Task 4: household 생성/참여 라우트 + 인증 헬퍼

**Files:**
- Create: `lib/household-server.ts`, `app/api/household/route.ts`, `app/api/household/join/route.ts`

**Interfaces:**
- Consumes: `db`, `households` from `@/lib/db/schema`/`@/lib/db/client`; `generateHouseholdCode`, `normalizeHouseholdCode`, `isValidHouseholdCode` from `@/lib/household-code`; `HouseholdJoinRequestSchema` from `@/lib/household-schema`
- Produces: `errorJson(status: number, error: string)`, `findHouseholdByCode(code: string): Promise<{id: string; code: string} | null>`, `requireHousehold(request: Request): Promise<{id: string; code: string} | null>` from `@/lib/household-server` (이후 모든 `/api/household/*` 보호 라우트가 이걸 가져다 쓴다)

- [ ] **Step 1: `lib/household-server.ts` 작성**

`errorJson`은 `lib/ai-server.ts`의 것과 같은 모양(`Response.json({ok:false, error}, {status})`)으로 이 파일 안에 따로 둔다(AI 전용 모듈에 DB 라우트가 의존하지 않도록). `findHouseholdByCode(code)`는 `normalizeHouseholdCode`로 정규화한 뒤 `db.select().from(households).where(eq(households.code, normalized))`로 한 행을 찾아 `{id, code}` 또는 `null`을 돌려준다. `requireHousehold(request)`는 `request.headers.get('X-Household-Code')`가 없거나 `isValidHouseholdCode`를 통과 못 하면 `null`, 아니면 `findHouseholdByCode`의 결과를 그대로 돌려준다 — 호출한 라우트는 `null`이면 `errorJson(401, '가족 코드가 올바르지 않아요.')`를 돌려준다.

- [ ] **Step 2: `app/api/household/route.ts` 작성 (`POST`)**

바디 없음. `generateHouseholdCode()`로 코드를 만들고(충돌 시 재시도 — `findHouseholdByCode`로 이미 존재하는지 확인 후 있으면 최대 5회까지 다시 생성), `households`에 insert, `Response.json({ok: true, code})`로 응답.

- [ ] **Step 3: `app/api/household/join/route.ts` 작성 (`POST`)**

`HouseholdJoinRequestSchema.parse(await request.json())`로 `code`를 받고, `findHouseholdByCode`로 찾는다. 없으면 `errorJson(404, '코드를 찾을 수 없어요.')`. 있으면 `Response.json({ok: true, code: household.code})`.

- [ ] **Step 4: 수동 검증 (curl)**

Run: `curl -s -X POST localhost:3000/api/household`
Expected: `{"ok":true,"code":"..."}` (10자 코드), 응답의 `code`를 아래에서 `$CODE`로 사용

Run: `curl -s -X POST localhost:3000/api/household/join -H 'Content-Type: application/json' -d '{"code":"$CODE"}'`
Expected: `{"ok":true,"code":"$CODE"}`

Run: `curl -s -X POST localhost:3000/api/household/join -H 'Content-Type: application/json' -d '{"code":"없는코드없는코드"}'`
Expected: `{"ok":false,"error":"코드를 찾을 수 없어요."}` (HTTP 404)

Run: `curl -s -X POST localhost:3000/api/household/join -H 'Content-Type: application/json' -d '{"code":"abcd efgh jk"}'` (대/소문자·공백 섞어서, `$CODE`를 소문자+공백으로 바꿔 재시도)
Expected: `{"ok":true,...}` — `normalizeHouseholdCode`가 흡수함을 확인 (Review Focus 1번)

- [ ] **Step 5: Commit**

```bash
git add lib/household-server.ts app/api/household/route.ts app/api/household/join/route.ts
git commit -m "feat: add household create/join routes"
```

---

## Task 5: household 데이터 이전(import) 라우트

**Files:**
- Create: `app/api/household/import/route.ts`

**Interfaces:**
- Consumes: `requireHousehold`, `errorJson` from `@/lib/household-server`; `HouseholdImportRequestSchema` from `@/lib/household-schema`; `db`, `householdSettings`, `householdIngredients`, `householdMealPlans`, `referenceRecipes`, `recipeCache` from `@/lib/db/{client,schema}`

- [ ] **Step 1: `app/api/household/import/route.ts` 작성 (`POST`)**

`requireHousehold`로 household를 찾고(없으면 401). `HouseholdImportRequestSchema.parse(body)`로 검증. `db.transaction`으로 묶어서: (a) 이미 `householdSettings`에 이 `household_id` 행이 있으면 트랜잭션 안에서 바로 `errorJson(409, '이미 데이터가 있는 가족이라 가져오기를 할 수 없어요.')`로 중단(멱등 가드), (b) 없으면 `householdSettings`/`householdIngredients`를 insert, `mealPlan`이 있으면 `householdMealPlans`에 `weekStart = mealPlan.days[0].date`로 insert, `referenceRecipes` 배열을 각각 insert(`id`는 DB가 발급), `recipeCache` 레코드의 각 엔트리를 `recipeCache` 테이블에 insert.

- [ ] **Step 2: 수동 검증 (curl)**

새 household를 하나 만들고(Task 4 방식) 그 코드로:

Run: `curl -s -X POST localhost:3000/api/household/import -H 'X-Household-Code: $CODE' -H 'Content-Type: application/json' -d '{"settings":{"childName":"은빈","birthDate":"2025-03-15","conditions":[],"extraNote":""},"ingredients":{"fridge":[],"avoid":[],"pantry":[]},"mealPlan":null,"referenceRecipes":[],"recipeCache":{}}'`
Expected: `{"ok":true}` (또는 응답 형식에 맞게)

Run: 같은 요청을 **한 번 더** 반복
Expected: `{"ok":false,"error":"이미 데이터가 있는 가족이라 가져오기를 할 수 없어요."}` (HTTP 409) — Review Focus 4번(멱등 가드) 확인

Run: `X-Household-Code` 헤더 없이 같은 요청
Expected: HTTP 401

- [ ] **Step 3: Commit**

```bash
git add app/api/household/import/route.ts
git commit -m "feat: add household import route with idempotency guard"
```

---

## Task 6: household 부트스트랩 라우트

**Files:**
- Create: `app/api/household/bootstrap/route.ts`

**Interfaces:**
- Consumes: `requireHousehold`, `errorJson` from `@/lib/household-server`; 6개 테이블(`db`/`schema`)
- Produces: 응답 타입 `HouseholdBootstrapResponse = {ok: true; settings: HouseholdSettingsBody; ingredients: HouseholdIngredientsBody; mealPlan: HouseholdMealPlanBody | null; referenceRecipes: (HouseholdReferenceRecipeBody & {id: string; createdAt: string})[]; recipeCache: Record<string, {recipe: AiRecipe; savedAt: string}>} | {ok: false; error: string}` (이후 Task 16의 `lib/household-bootstrap.ts`가 이 모양을 그대로 소비한다)

- [ ] **Step 1: `app/api/household/bootstrap/route.ts` 작성 (`GET`)**

`requireHousehold`로 household 확인(401 가드). 쿼리 파라미터 `today`를 읽어 `/^\d{4}-\d{2}-\d{2}$/`로 검증하고, 없거나 형식이 틀리면 `errorJson(400, 'today 날짜 형식이 올바르지 않아요.')`(Review Focus 3번). 그 외엔 `mondayOf(today)` 계산 — 이 시점엔 아직 `lib/meal-plan.ts`가 `mondayOf`를 export하지 않으므로(Task 13에서 export로 바뀜), 지금은 같은 로직을 이 라우트 파일 안에 그대로 복사해 두고, Task 13에서 `lib/meal-plan.ts`의 export로 교체한다. `households.id` 기준으로 `householdSettings`/`householdIngredients`를 각 한 행, `householdMealPlans`에서 `week_start = mondayOf(today)` 한 행(없으면 `mealPlan: null`), `referenceRecipes`/`recipeCache`는 전체를 조회해 위 응답 모양으로 돌려준다(없으면 각각 기본값: `ingredients`는 `lib/ingredients.ts`의 `DEFAULT_INGREDIENTS`와 같은 모양, `settings`는 `lib/prompt.ts`의 `DEFAULT_SETTINGS` — 이 라우트는 두 모듈의 기본값 상수를 그대로 import해서 재사용한다).

- [ ] **Step 2: 수동 검증 (curl)**

Task 5에서 데이터를 넣은 household의 `$CODE`로:

Run: `curl -s 'localhost:3000/api/household/bootstrap?today=2026-11-26' -H 'X-Household-Code: $CODE'`
Expected: `{"ok":true,"settings":{...},"ingredients":{...},"mealPlan":null,"referenceRecipes":[],"recipeCache":{}}`

Run: `curl -s 'localhost:3000/api/household/bootstrap' -H 'X-Household-Code: $CODE'` (today 생략)
Expected: HTTP 400

Run: `curl -s 'localhost:3000/api/household/bootstrap?today=2026-11-26'` (헤더 없음)
Expected: HTTP 401

- [ ] **Step 3: Commit**

```bash
git add app/api/household/bootstrap/route.ts
git commit -m "feat: add household bootstrap route"
```

---

## Task 7: 설정/재료 PUT 라우트

**Files:**
- Create: `app/api/household/settings/route.ts`, `app/api/household/ingredients/route.ts`

**Interfaces:**
- Consumes: `requireHousehold`, `errorJson`; `HouseholdSettingsBodySchema`, `HouseholdIngredientsBodySchema`; `db`, `householdSettings`, `householdIngredients`

- [ ] **Step 1: 두 라우트 작성 (`PUT`)**

각각 `requireHousehold` 가드(401) → 해당 zod 스키마로 `request.json()` 검증(실패 시 400) → `db.insert(table).values({householdId, data: body, updatedAt: new Date()}).onConflictDoUpdate({target: table.householdId, set: {data: body, updatedAt: new Date()}})` → `Response.json({ok: true})`.

- [ ] **Step 2: 수동 검증 (curl)**

Run: `curl -s -X PUT localhost:3000/api/household/settings -H 'X-Household-Code: $CODE' -H 'Content-Type: application/json' -d '{"childName":"은빈","birthDate":"2025-03-15","conditions":[],"extraNote":"메모"}'`
Expected: `{"ok":true}`

Run: 위 bootstrap curl을 다시 호출
Expected: `settings.extraNote`가 `"메모"`로 바뀌어 있음(업데이트 확인)

Run: `curl -s -X PUT localhost:3000/api/household/settings -H 'X-Household-Code: $CODE' -H 'Content-Type: application/json' -d '{"childName":"은빈"}'` (필드 누락)
Expected: HTTP 400

Run: `curl -s -X PUT localhost:3000/api/household/settings -H 'Content-Type: application/json' -d '{"childName":"은빈","birthDate":null,"conditions":[],"extraNote":""}'` (헤더 없음), 같은 걸 `/api/household/ingredients`로도
Expected: 둘 다 HTTP 401 (Review Focus 2번 — 보호된 라우트 전체에서 일관되게)

- [ ] **Step 3: Commit**

```bash
git add app/api/household/settings/route.ts app/api/household/ingredients/route.ts
git commit -m "feat: add household settings/ingredients PUT routes"
```

---

## Task 8: 식단 PUT 라우트 (주 단위 누적)

**Files:**
- Create: `app/api/household/meal-plan/route.ts`

**Interfaces:**
- Consumes: `requireHousehold`, `errorJson`; `HouseholdMealPlanBodySchema`; `db`, `householdMealPlans`

- [ ] **Step 1: `app/api/household/meal-plan/route.ts` 작성 (`PUT`)**

`requireHousehold` 가드 → `HouseholdMealPlanBodySchema.parse(body)`(실패 시 400) → `weekStart = body.days[0].date` → `db.insert(householdMealPlans).values({householdId, weekStart, data: body, updatedAt: new Date()}).onConflictDoUpdate({target: [householdMealPlans.householdId, householdMealPlans.weekStart], set: {data: body, updatedAt: new Date()}})` → `Response.json({ok: true})`.

- [ ] **Step 2: 수동 검증 (curl)**

Run: 7일치 `days`(각 `weekStart`가 `2026-11-09`인 `GeneratedPlan` 모양)로 PUT 호출
Expected: `{"ok":true}`

Run: 같은 `$CODE`로 bootstrap(`today=2026-11-09`) 재호출
Expected: 방금 넣은 `mealPlan` 그대로 반환

Run: 같은 주(`days[0].date` 동일)로 한 번 더 PUT(다른 메뉴로) 후 bootstrap 재호출
Expected: 행이 늘지 않고 내용만 바뀜(덮어쓰기 — `updatedAt` 갱신 확인)

Run: `days[0].date`를 다음 주 월요일로 바꿔 PUT 후, Neon 콘솔(또는 `psql`)에서 `select week_start from household_meal_plans where household_id = ...`
Expected: 두 개의 서로 다른 `week_start` 행이 보임(누적 확인, 이전 주 행이 지워지지 않음)

Run: `days[0].date`를 `"2026-13-99"`처럼 형식이 틀린 값으로 바꿔 PUT 호출
Expected: HTTP 400 (zod 검증 실패, Review Focus 3번)

Run: 헤더 없이 PUT 호출
Expected: HTTP 401 (Review Focus 2번)

- [ ] **Step 3: Commit**

```bash
git add app/api/household/meal-plan/route.ts
git commit -m "feat: add household meal-plan PUT route with weekly accumulation"
```

---

## Task 9: 참고 레시피 / 레시피 캐시 라우트

**Files:**
- Create: `app/api/household/reference-recipes/route.ts`, `app/api/household/reference-recipes/[id]/route.ts`, `app/api/household/recipe-cache/route.ts`

**Interfaces:**
- Consumes: `requireHousehold`, `errorJson`; `HouseholdReferenceRecipeBodySchema`, `HouseholdRecipeCacheBodySchema`; `db`, `referenceRecipes`, `recipeCache`
- Produces: `POST /api/household/reference-recipes` 응답 `{ok: true; entry: {id: string; createdAt: string} & HouseholdReferenceRecipeBody}`

- [ ] **Step 1: `app/api/household/reference-recipes/route.ts` (`POST`)**

`requireHousehold` 가드 → `HouseholdReferenceRecipeBodySchema.parse(body)` → `db.insert(referenceRecipes).values({householdId, data: body}).returning()`로 생성된 `id`/`createdAt`을 받아 `{ok: true, entry: {...body, id, createdAt}}` 응답.

- [ ] **Step 2: `app/api/household/reference-recipes/[id]/route.ts` (`DELETE`)**

`requireHousehold` 가드 → `db.delete(referenceRecipes).where(and(eq(referenceRecipes.householdId, household.id), eq(referenceRecipes.id, params.id)))` → `Response.json({ok: true})`.

- [ ] **Step 3: `app/api/household/recipe-cache/route.ts` (`PUT`)**

`requireHousehold` 가드 → `HouseholdRecipeCacheBodySchema.parse(body)` → `db.insert(recipeCache).values({householdId, cacheKey: body.cacheKey, recipe: body.recipe, savedAt: new Date()}).onConflictDoUpdate({target: [recipeCache.householdId, recipeCache.cacheKey], set: {recipe: body.recipe, savedAt: new Date()}})` → `Response.json({ok: true})`.

- [ ] **Step 4: 수동 검증 (curl)**

Run: `POST /api/household/reference-recipes`에 `{"sourceType":"text","sourceText":"본문","extracted":{"title":"t","summary":"s","mainIngredients":[],"steps":[],"note":""}}`
Expected: `{"ok":true,"entry":{"id":"...","createdAt":"...","sourceType":"text",...}}`

Run: 위에서 받은 `id`로 `DELETE /api/household/reference-recipes/<id>`
Expected: `{"ok":true}`, 이후 bootstrap에서 `referenceRecipes`에 안 보임

Run: `PUT /api/household/recipe-cache`에 `{"cacheKey":"k1","recipe":{...AiRecipe 모양...}}` 두 번 연속(같은 `cacheKey`)
Expected: 둘 다 `{"ok":true}`, bootstrap의 `recipeCache`에 `k1` 행이 하나만 있고 두 번째 값으로 덮여 있음(upsert 확인)

Run: 세 엔드포인트 모두 `X-Household-Code` 헤더 없이 호출
Expected: 전부 HTTP 401 (Review Focus 2번)

- [ ] **Step 5: Commit**

```bash
git add app/api/household/reference-recipes app/api/household/recipe-cache
git commit -m "feat: add household reference-recipes and recipe-cache routes"
```

---

## Task 10: 클라이언트 동기화 인프라 (`household-client.ts`, `synced-store.ts`)

**Files:**
- Create: `lib/household-client.ts`, `lib/synced-store.ts`

**Interfaces:**
- Produces:
  - `lib/household-client.ts`: `getHouseholdCode(): string | null`, `setHouseholdCode(code: string): void`, `clearHouseholdCode(): void`, `householdFetch(path: string, init?: RequestInit): Promise<Response>`(코드가 있으면 `X-Household-Code` 헤더를 자동으로 붙임, 없으면 throw), `useSyncFailed(): boolean` + `reportSyncFailure(): void` / `reportSyncSuccess(): void`(전역 모듈 상태 + `useSyncExternalStore`, `lib/recipe.ts`의 `useBulkFetchStatus` 패턴과 동일한 모양)
  - `lib/synced-store.ts`: `createSyncedStore<T>(fallback: T, parse: (raw: unknown) => T, config: {put: string}): {read(): T; write(next: T): boolean; useValue(): readonly [T, (next: T) => void]; hydrate(next: T): void}`, `onRefresh(callback: () => void): () => void`(모듈 전역 — `visibilitychange`/`focus` 10초 디바운스 구독 등록, 해제 함수 반환)

- [ ] **Step 1: `lib/household-client.ts` 작성**

코드 저장 키는 `eunbin-meal:household-code:v1`(기존 `createLocalStore` 패턴이 아니라 단순 `localStorage.getItem/setItem`으로 직접 구현 — 이 값은 동기화 대상이 아니므로 스토어로 감쌀 필요가 없다). `householdFetch`는 코드가 없으면 즉시 reject하고, 있으면 `fetch(path, {...init, headers: {...init?.headers, 'X-Household-Code': code}})`를 그대로 돌려준다. `reportSyncFailure`/`reportSyncSuccess`는 모듈 전역 boolean + 리스너 Set으로 `useBulkFetchStatus`와 같은 모양(구독/해제, `useSyncExternalStore`)으로 구현한다.

- [ ] **Step 2: `lib/synced-store.ts` 작성**

`read()`는 메모리 캐시(모듈 클로저 변수, 초기값은 `fallback`)를 그대로 돌려준다. `hydrate(next)`는 `parse`로 한 번 거른 뒤 메모리 캐시를 교체하고 구독자에게 알린다(PUT은 보내지 않음 — 부트스트랩 전용).

**같은 브라우저 다른 탭 동기화**: 더 이상 localStorage에 값을 쓰지 않으므로(서버가 원본), 기존처럼 브라우저가 공짜로 주는 `storage` 이벤트를 쓸 수 없다. 대신 `config.put`마다 `BroadcastChannel('eunbin-meal-sync:' + config.put)`를 하나 만들어, 다른 탭에 즉시 알리는 수단으로 쓴다(스펙의 "같은 브라우저 다른 탭 구독은 그대로 둔다"를 BroadcastChannel로 구현 — 메커니즘만 `storage` 이벤트에서 바뀌고, 사용자가 보는 즉시성은 동일하게 유지).

`write(next)`는 메모리 캐시를 즉시 갱신하고 구독자에게 알린 뒤(동기 반환은 항상 `true`), (a) `channel.postMessage(next)`로 같은 브라우저의 다른 탭에 새 값을 바로 알리고, (b) `householdFetch(config.put, {method:'PUT', headers:{'Content-Type':'application/json'}, body: JSON.stringify(next)})`를 백그라운드로 보내 성공하면 `reportSyncSuccess()`, 실패(네트워크 오류 또는 비-2xx)하면 `reportSyncFailure()`를 호출한다. `channel.onmessage`(다른 탭이 보낸 메시지)를 받으면 `parse`로 한 번 거른 뒤 메모리 캐시를 교체하고 구독자에게 알린다(이 경로는 PUT을 다시 보내지 않는다 — 이미 그 탭이 서버에 썼으므로).

`useValue()`는 `lib/local-store.ts`의 `useValue`와 같은 모양(`useSyncExternalStore` + `useCallback`으로 감싼 `write`). `subscribe`(내부, `useValue`/구독자 등록용)는 리스너 Set 등록/해제와 더해 `channel.onmessage` 리스너를 붙이고 뗀다. 포커스/가시성 기반 **다른 기기** 재조회는 이 모듈이 직접 하지 않는다 — 대신 `onRefresh(callback: () => void): () => void`(모듈 전역에 하나, `visibilitychange`/`focus`에 10초 디바운스를 건 구독 등록 함수)를 내보내서, Task 16의 `household-bootstrap.ts`가 한 번만 구독해 모든 스토어를 한꺼번에 refetch하게 한다(스토어마다 포커스 리스너를 중복으로 달지 않기 위함).

- [ ] **Step 3: 수동 브라우저 검증**

Run: `npm run dev` 기동 후 브라우저 콘솔에서 `window.localStorage.setItem('eunbin-meal:household-code:v1','ABCDEFGHJK')` 실행
Expected: 이후 임시로 추가한 테스트 호출(`await (await fetch('/api/household/bootstrap?today=2026-11-26', {headers:{'X-Household-Code':'ABCDEFGHJK'}})).json()`)이 정상 JSON을 돌려줌(아직 synced-store를 쓰는 화면은 없으므로, 이 단계는 household-client의 fetch 래퍼가 헤더를 올바르게 붙이는지만 콘솔에서 직접 확인)

- [ ] **Step 4: Commit**

```bash
git add lib/household-client.ts lib/synced-store.ts
git commit -m "feat: add client-side household sync infrastructure"
```

---

## Task 11: `lib/settings.ts`를 synced store로 전환

**Files:**
- Modify: `lib/settings.ts`

**Interfaces:**
- Consumes: `createSyncedStore` from `@/lib/synced-store`
- Produces: `settingsStore`(기존과 같은 이름, `.hydrate(data: Settings)` 추가), `useSettings()`(시그니처 그대로)

- [ ] **Step 1: `createLocalStore('eunbin-meal:settings:v1', ...)` 호출을 `createSyncedStore(DEFAULT_SETTINGS, parseSettings, {put: '/api/household/settings'})`로 교체**

`useSettings`, `export * from './prompt'`는 그대로 둔다.

- [ ] **Step 2: 수동 브라우저 검증**

Run: 가족 코드가 설정된 상태에서(Task 10 Step 3처럼 localStorage에 코드 넣기) `/settings` 페이지를 열고 이름을 바꾼 뒤 새로고침
Expected: 바뀐 값이 유지됨(네트워크 탭에서 `PUT /api/household/settings` 호출이 보임), Neon에서 `household_settings` 행이 갱신됐는지 확인

- [ ] **Step 3: Commit**

```bash
git add lib/settings.ts
git commit -m "refactor: switch settings store to server-synced storage"
```

---

## Task 12: `lib/ingredients.ts`를 synced store로 전환

**Files:**
- Modify: `lib/ingredients.ts`

**Interfaces:**
- Consumes: `createSyncedStore`
- Produces: `ingredientsStore`(`.hydrate` 추가), `useIngredients()`(시그니처 그대로)

- [ ] **Step 1: `createLocalStore` 호출을 `createSyncedStore(DEFAULT_INGREDIENTS, parse, {put: '/api/household/ingredients'})`로 교체**

기존 `parse`(두 번째 인자로 넘기던 익명 함수)는 그대로 재사용한다.

- [ ] **Step 2: 수동 브라우저 검증**

Run: `/ingredients`(재료 관리) 페이지에서 재료를 추가하고 새로고침
Expected: 유지됨, `PUT /api/household/ingredients` 호출 확인

- [ ] **Step 3: Commit**

```bash
git add lib/ingredients.ts
git commit -m "refactor: switch ingredients store to server-synced storage"
```

---

## Task 13: `lib/meal-plan.ts`를 synced store로 전환

**Files:**
- Modify: `lib/meal-plan.ts`
- Modify: `app/api/household/bootstrap/route.ts:`(Task 6에서 인라인으로 복사해 둔 `mondayOf`를 `lib/meal-plan.ts`의 export로 교체)

**Interfaces:**
- Consumes: `createSyncedStore`
- Produces: `mealPlanStore`(`.hydrate` 추가), `mondayOf(todayIso: string): Date`를 export로 변경(기존엔 모듈 내부 함수), `useGenerateMealPlan()`(시그니처 그대로)

- [ ] **Step 1: `createLocalStore` 호출을 `createSyncedStore(null, parse, {put: '/api/household/meal-plan'})`로 교체**

기존 `parse`(두 번째 인자) 로직은 그대로 재사용한다. `function mondayOf` 앞에 `export`를 붙인다.

- [ ] **Step 2: `app/api/household/bootstrap/route.ts`가 인라인 복사본 대신 `import {mondayOf} from '@/lib/meal-plan'`을 쓰도록 수정**

- [ ] **Step 3: 수동 브라우저 검증**

Run: "AI로 이번 주 식단 짜기" 실행 후 새로고침
Expected: 식단 유지, `PUT /api/household/meal-plan` 호출 확인, Neon에서 해당 주 `week_start` 행 확인(Task 8의 누적 확인을 실제 화면 흐름으로 재확인)

- [ ] **Step 4: Commit**

```bash
git add lib/meal-plan.ts app/api/household/bootstrap/route.ts
git commit -m "refactor: switch meal-plan store to server-synced storage"
```

---

## Task 14: `lib/reference-recipe.ts`를 서버 저장으로 전환

**Files:**
- Modify: `lib/reference-recipe.ts`

**Interfaces:**
- Consumes: `householdFetch` from `@/lib/household-client`
- Produces: `hydrateReferenceRecipes(entries: ReferenceRecipeEntry[]): void`(신규 export, 모듈 내부 메모리 캐시에 직접 쓰고 구독자에게 알림), `addReferenceRecipe`/`deleteReferenceRecipe`/`useReferenceRecipes`/`readReferenceRecipesForPrompt`/`useReferenceRecipesForPrompt`(시그니처 그대로)

- [ ] **Step 1: 내부 저장소를 `createLocalStore` 대신 모듈 클로저 변수(`Record<string, ReferenceRecipeEntry>`) + 구독자 Set으로 바꾼다**

(이 모듈은 설계상 처음부터 "행 단위"라 `synced-store.ts`의 블롭형 `write`를 그대로 쓰기 어렵다 — `hydrate`로 전체를 교체하는 것과, `addReferenceRecipe`/`deleteReferenceRecipe`가 각각 개별 네트워크 호출 뒤 캐시에 한 건만 더하거나 빼는 것, 두 가지 쓰기 경로만 있으면 된다.)

- [ ] **Step 2: `addReferenceRecipe`가 추출 후 저장하는 부분을 `householdFetch('/api/household/reference-recipes', {method:'POST', ..., body: JSON.stringify({sourceType, sourceText, sourceUrl, imageDataUrls, userNote, extracted: data.recipe})})`로 교체**

응답의 `entry`(서버가 발급한 `id`/`createdAt` 포함)를 그대로 캐시에 추가한다(클라이언트에서 `id`를 직접 만들던 코드는 제거).

- [ ] **Step 3: `deleteReferenceRecipe`를 `householdFetch('/api/household/reference-recipes/' + id, {method:'DELETE'})`로 교체**

응답 성공 시에만 캐시에서 제거한다.

- [ ] **Step 4: `hydrateReferenceRecipes(entries)` 추가**

캐시를 `Object.fromEntries(entries.map(e => [e.id, e]))`로 통째로 교체하고 구독자에게 알린다.

- [ ] **Step 5: 기존 테스트(`lib/reference-recipe.test.ts`) 재실행해서 `capEntries`/`selectForPrompt` 등 순수 함수 테스트가 여전히 통과하는지 확인**

Run: `npx vitest run lib/reference-recipe.test.ts`
Expected: PASS (로직 자체는 안 바뀌었으므로 그대로 통과해야 함)

- [ ] **Step 6: 수동 브라우저 검증**

Run: `/recipes`에서 텍스트로 참고 레시피 하나 추가 후 새로고침
Expected: 유지됨, `POST /api/household/reference-recipes` 호출 확인, Neon `reference_recipes`에 행 확인. 삭제도 확인(`DELETE` 호출 + 행 제거).

- [ ] **Step 7: Commit**

```bash
git add lib/reference-recipe.ts
git commit -m "refactor: switch reference recipes to row-level server storage"
```

---

## Task 15: `lib/recipe.ts`를 서버 저장으로 전환

**Files:**
- Modify: `lib/recipe.ts`

**Interfaces:**
- Consumes: `householdFetch` from `@/lib/household-client`
- Produces: `hydrateRecipeCache(cache: Record<string, CachedRecipe>): void`(신규 export), 나머지(`useRecipe`, `useCachedRecipes`, `fetchMissingRecipes`, `useBulkFetchStatus`, `useIsRecipeCached`)는 시그니처 그대로

- [ ] **Step 1: 내부 `recipeStore`(`createLocalStore`)를 Task 14와 같은 모양(클로저 변수 + 구독자 Set)으로 교체**

- [ ] **Step 2: `saveRecipe(key, recipe)`가 로컬에만 쓰던 것을, 캐시 갱신은 그대로 두고 추가로 `householdFetch('/api/household/recipe-cache', {method:'PUT', ..., body: JSON.stringify({cacheKey: key, recipe})})`를 백그라운드로 보내도록 수정**

(실패해도 캐시 자체는 이미 갱신돼 있으므로 사용자 경험엔 영향 없음 — 스펙의 "레시피 캐시 쓰기 실패는 전역 배너 대상에서 뺀다"를 그대로 따른다, 실패를 별도로 보고하지 않는다.)

- [ ] **Step 3: `hydrateRecipeCache(cache)` 추가**

캐시를 통째로 교체하고 구독자에게 알린다.

- [ ] **Step 4: 수동 브라우저 검증**

Run: 아직 안 열어본 끼니의 레시피를 한 번 열기
Expected: 정상 표시, `PUT /api/household/recipe-cache` 호출 확인, Neon `recipe_cache`에 행 확인. 같은 끼니를 다시 열면(캐시 히트) 네트워크 호출 없이 바로 보임(기존 동작 유지 확인).

- [ ] **Step 5: Commit**

```bash
git add lib/recipe.ts
git commit -m "refactor: switch recipe cache to server-synced storage"
```

---

## Task 16: 부트스트랩 오케스트레이션

**Files:**
- Create: `lib/household-bootstrap.ts`

**Interfaces:**
- Consumes: `householdFetch`, `getHouseholdCode` from `@/lib/household-client`; `onRefresh` from `@/lib/synced-store`; `settingsStore.hydrate`, `ingredientsStore.hydrate`, `mealPlanStore.hydrate` from 각 모듈; `hydrateReferenceRecipes`, `hydrateRecipeCache`
- Produces: `bootstrapHousehold(): Promise<void>`(실패하면 throw), `type BootstrapStatus = 'idle' | 'loading' | 'ready' | 'error'`, `useBootstrapStatus(): BootstrapStatus`, `retryBootstrap(): void`, `startHouseholdSync(): void`(최초 1회 `bootstrapHousehold` 실행 + `onRefresh`로 포커스 재조회 구독 시작 — 포커스 재조회 실패는 상태를 바꾸지 않고 `reportSyncFailure()`만 호출)

- [ ] **Step 1: `bootstrapHousehold()` 구현**

`getHouseholdCode()`가 없으면 즉시 throw. 있으면 `householdFetch('/api/household/bootstrap?today=' + 오늘날짜)`를 호출하고, 실패(네트워크 오류 또는 `ok:false`)하면 throw. 성공하면 5개 스토어의 `hydrate`를 전부 호출한다.

- [ ] **Step 2: `BootstrapStatus` 전역 상태 + `useBootstrapStatus`/`retryBootstrap` 구현**

`lib/recipe.ts`의 `useBulkFetchStatus`와 같은 모듈 전역 + `useSyncExternalStore` 패턴. `retryBootstrap`은 상태를 `'loading'`으로 바꾸고 `bootstrapHousehold()`를 다시 실행.

- [ ] **Step 3: `startHouseholdSync()` 구현**

최초 호출 시 상태를 `'loading'`으로 바꾸고 `bootstrapHousehold()`를 실행해 성공하면 `'ready'`, 실패하면 `'error'`로 바꾼다. 성공 이후엔 `onRefresh(() => { bootstrapHousehold().catch(() => reportSyncFailure()) })`로 포커스 재조회를 구독한다(이 재조회의 실패는 `BootstrapStatus`를 건드리지 않고 `reportSyncFailure()`만 호출 — 스펙의 "최초 실패 vs 포커스 재조회 실패" 구분을 그대로 구현).

- [ ] **Step 4: 수동 브라우저 검증**

Run: 가족 코드가 있는 상태로 앱 로드
Expected: 잠깐 로딩 후 정상 화면, 5개 스토어 전부 서버 값으로 채워짐

Run: DevTools로 네트워크를 오프라인으로 바꾼 뒤 새로고침
Expected: 전체 화면 에러 + 재시도 버튼

Run: 온라인으로 되돌리고 "재시도" 클릭
Expected: 정상 로드

Run: 정상 로드된 상태에서 네트워크를 잠깐 껐다가(포커스 변화 없이) 다시 켠 뒤 탭을 전환했다 돌아오기
Expected: 화면이 전체 에러로 안 바뀌고, (끈 상태로 포커스가 돌아왔다면) 작은 배너만 보이거나 조용히 복구됨

- [ ] **Step 5: Commit**

```bash
git add lib/household-bootstrap.ts
git commit -m "feat: add household bootstrap orchestration and focus refresh"
```

---

## Task 17: 가족 코드 온보딩 게이트 화면

**Files:**
- Create: `components/HouseholdGate.tsx`
- Modify: `app/layout.tsx`(또는 현재 공통 루트 레이아웃 파일 — 모든 페이지를 감싸는 지점)

**Interfaces:**
- Consumes: `getHouseholdCode`, `setHouseholdCode` from `@/lib/household-client`; `startHouseholdSync`, `useBootstrapStatus`, `retryBootstrap` from `@/lib/household-bootstrap`
- Produces: `<HouseholdGate>{children}</HouseholdGate>` — 가족 코드가 없거나 부트스트랩이 끝나지 않았으면 `children`을 렌더하지 않고 온보딩/로딩/에러 화면을 대신 보여준다. `/`, `/recipes`, `/settings` 등 **모든** 페이지가 이 컴포넌트 안에서 렌더되도록 루트에서 한 번만 감싼다(Review Focus 5번).

- [ ] **Step 1: `astryx build "가족 코드 입력/발급 온보딩 화면"`로 시작할 템플릿 확인, `astryx template <name> app/household-gate-template`로 스캐폴드(설계 문서 제약에 따름)**

- [ ] **Step 2: `components/HouseholdGate.tsx` 구현**

상태 머신: (a) `getHouseholdCode()`가 없으면 "새로 시작하기"/"기존 코드로 참여하기" 두 버튼이 있는 온보딩 화면 — "새로 시작하기"는 `POST /api/household` 호출 → 받은 코드로 `setHouseholdCode` → 로컬에 기존 데이터가 있으면 `POST /api/household/import`(없으면 생략) → `startHouseholdSync()` 호출. "기존 코드로 참여하기"는 코드 입력 필드 + `POST /api/household/join` 호출 → 성공하면 `setHouseholdCode` + `startHouseholdSync()`, 실패하면 에러 메시지. (b) 코드는 있지만 `useBootstrapStatus() !== 'ready'`면: `'loading'`→ 로딩 화면, `'error'`→ 전체 화면 에러 + `retryBootstrap()` 버튼. (c) `'ready'`면 `children`을 렌더.

- [ ] **Step 3: 루트 레이아웃에서 기존 children을 `<HouseholdGate>`로 감싼다**

- [ ] **Step 4: `npx astryx doctor --built app` 실행, 실패하면 고친다**

- [ ] **Step 5: 수동 브라우저 검증**

Run: 시크릿 창(코드 없음)으로 `/recipes`에 직접 진입
Expected: 온보딩 화면이 보임(식단 목록이 아니라) — "새로 시작하기"로 코드 발급 후 화면이 정상적으로 바뀌는지 확인

Run: 다른 기기(또는 다른 브라우저 프로필)에서 "기존 코드로 참여하기"로 같은 코드 입력
Expected: 첫 기기와 같은 데이터가 보임(수동 다기기 동기화 확인)

- [ ] **Step 6: Commit**

```bash
git add components/HouseholdGate.tsx app/layout.tsx
git commit -m "feat: add household code onboarding gate"
```

---

## Task 18: 설정 화면 가족 코드 섹션 + 전역 동기화 배너

**Files:**
- Modify: `app/settings/page.tsx`, `components/AppFrame.tsx`

**Interfaces:**
- Consumes: `getHouseholdCode` from `@/lib/household-client`; `formatHouseholdCodeForDisplay` from `@/lib/household-code`; `useSyncFailed` from `@/lib/household-client`

- [ ] **Step 1: `astryx component`로 복사 버튼에 쓸 컴포넌트 확인 후, 설정 페이지에 "가족 코드" 섹션 추가**

`formatHouseholdCodeForDisplay(getHouseholdCode())`를 보여주고 클립보드 복사 버튼을 둔다(코드 재발급/변경 UI는 비목표이므로 만들지 않는다).

- [ ] **Step 2: `AppFrame.tsx` 상단에 `useSyncFailed()`가 `true`일 때만 보이는 작은 배너 추가**

문구: "동기화가 안 됐어요. 네트워크를 확인해 주세요." (스펙의 "쓰기 실패"/"포커스 재조회 실패" 공통 배너)

- [ ] **Step 3: `npx astryx doctor --built app` 실행, 실패하면 고친다**

- [ ] **Step 4: 수동 브라우저 검증**

Run: 설정 페이지에서 코드 복사 버튼 클릭
Expected: 클립보드에 `XXXX-XXXX-XX` 형식으로 복사됨

Run: 네트워크를 끄고 설정값을 하나 바꾼 뒤 화면 확인
Expected: 값은 즉시 반영(낙관적 업데이트)되고, 상단에 동기화 안 됨 배너가 보임. 네트워크를 다시 켜고 포커스를 주면 배너가 사라짐.

- [ ] **Step 5: Commit**

```bash
git add app/settings/page.tsx components/AppFrame.tsx
git commit -m "feat: add household code display and sync-failure banner"
```
