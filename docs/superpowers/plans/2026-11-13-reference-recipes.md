# 참고 레시피 기능 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 텍스트·이미지·레시피 링크·유튜브 링크로 참고 레시피를 저장하고, 식단 생성 프롬프트에 반영하며, 전용 "참고 레시피" 탭에서 관리할 수 있게 한다.

**Architecture:** 기존 앱과 같은 패턴 — Claude 호출은 서버 API 라우트(`/api/reference-recipe`)에서만 하고, 결과는 브라우저 localStorage(`lib/reference-recipe.ts`)에 저장한다. 저장된 레시피의 제목·요약만 추려 `/api/meal-plan` 요청에 실어 보낸다.

**Tech Stack:** Next.js (App Router) API routes, `@anthropic-ai/sdk` (`messages.parse` + zod 구조화 출력), zod, React 19 + Astryx 컴포넌트. 이번에 vitest를 새로 도입해 순수 함수만 자동 테스트한다.

**Spec:** `docs/superpowers/specs/2026-11-13-reference-recipes-design.md`

## Global Constraints

- Claude 호출(`createClient()`, `MODEL`, `MAX_TOKENS`, `SAFETY_RULES`, `FALLBACK_OPTIONS`)은 `app/api/*/route.ts`에서만 한다. `ANTHROPIC_API_KEY`는 브라우저에 노출하지 않는다.
- 외부 URL 가져오기(레시피 링크 본문, 유튜브 메타데이터)도 서버에서 fetch한다.
- 새 화면 컴포넌트는 AGENTS.md의 Astryx 규칙을 따른다: `<div>` 금지, 레이아웃/간격은 컴포넌트가 처리, 색은 `var(--color-*)` 토큰만, raw hex/px 금지.
- 자동 테스트(vitest)는 순수 함수(zod 스키마, 문자열 가공, 프롬프트 조립)에만 쓴다. localStorage·네트워크·Claude 호출·Astryx UI 컴포넌트는 `npm run dev`로 띄운 브라우저에서 수동 확인한다.
- 이미지는 레시피 하나에 최대 4장, 참고 레시피는 저장소에 최대 100개(`MAX_REFERENCE_RECIPES`), 식단 프롬프트에는 최신 15개(`MAX_PROMPT_RECIPES`)까지만 넣는다.
- 참고 레시피 추가는 Claude 응답을 받을 때까지 다이얼로그가 닫히지 않는 블로킹 방식이며, 성공했을 때만 저장소에 기록한다(실패 시 아무것도 저장하지 않음).

## Review Focus

- 소스 타입별 필수 입력이 빠진 요청(예: `sourceType:'text'`인데 `text` 없음) — 서버가 모호하게 받아들이지 않고 400으로 명확히 거부해야 한다.
- 이미지 여러 장을 올렸을 때 요청 본문이 과도하게 커지는 경우 — 장당/전체 길이 상한으로 안전하게 거부돼야지, 서버가 멈추거나 알 수 없는 500을 내면 안 된다.
- 레시피 링크가 응답하지 않는 외부 사이트인 경우 — 무한정 기다리지 않고 일정 시간 후 타임아웃 에러로 끝나야 한다.
- 참고 레시피가 많이 쌓였을 때 식단 생성 프롬프트에 전부 들어가면 안 된다 — 최신 15개로 제한돼야 한다.
- 참고 레시피가 저장소 상한(100개)을 넘기면 가장 오래된 것부터 정리되어야지, 무한정 쌓이면 안 된다.

---

### Task 1: 참고 레시피 스키마 + vitest 도입

**Files:**
- Create: `lib/reference-recipe-schema.ts`
- Create: `lib/reference-recipe-schema.test.ts`
- Create: `vitest.config.ts`
- Modify: `package.json` (devDependency `vitest`, script `"test": "vitest run"`)

**Interfaces:**
- Produces:
  - `type SourceType = 'text' | 'image' | 'link' | 'youtube'`
  - `const SOURCE_TYPES: readonly SourceType[]`
  - `ExtractedRecipeSchema` (zod) / `type ExtractedRecipe` — `{title: string; summary: string; mainIngredients: string[]; steps: string[]; note: string}`
  - `ReferenceRecipeRequestSchema` (zod discriminated union on `sourceType`) / `type ReferenceRecipeRequest`
  - `type ReferenceRecipeResponse = {ok: true; recipe: ExtractedRecipe} | {ok: false; error: string}`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/reference-recipe-schema.test.ts
import {describe, expect, it} from 'vitest';
import {ExtractedRecipeSchema, ReferenceRecipeRequestSchema} from './reference-recipe-schema';

describe('ReferenceRecipeRequestSchema', () => {
  it('accepts a text source with text present', () => {
    expect(() =>
      ReferenceRecipeRequestSchema.parse({sourceType: 'text', text: '애호박을 볶는다'}),
    ).not.toThrow();
  });

  it('rejects a text source with no text', () => {
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'text'})).toThrow();
  });

  it('rejects an image source with no images', () => {
    expect(() =>
      ReferenceRecipeRequestSchema.parse({sourceType: 'image', imageDataUrls: []}),
    ).toThrow();
  });

  it('rejects an image source with more than 4 images', () => {
    const imageDataUrls = Array.from({length: 5}, () => 'data:image/jpeg;base64,abc');
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'image', imageDataUrls})).toThrow();
  });

  it('rejects a single image over 1,500,000 characters', () => {
    const imageDataUrls = ['data:image/jpeg;base64,' + 'a'.repeat(1_500_001)];
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'image', imageDataUrls})).toThrow();
  });

  it('rejects when the combined image length exceeds 4,000,000 characters', () => {
    const imageDataUrls = Array.from({length: 4}, () => 'data:image/jpeg;base64,' + 'a'.repeat(1_000_001));
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'image', imageDataUrls})).toThrow();
  });

  it('rejects a link source with no url', () => {
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'link'})).toThrow();
  });

  it('rejects a youtube source with no url', () => {
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'youtube'})).toThrow();
  });
});

describe('ExtractedRecipeSchema', () => {
  it('allows empty mainIngredients and steps', () => {
    const parsed = ExtractedRecipeSchema.parse({
      title: '애호박죽',
      summary: '요약',
      mainIngredients: [],
      steps: [],
      note: '',
    });
    expect(parsed.steps).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/reference-recipe-schema.test.ts`
Expected: FAIL (`lib/reference-recipe-schema` not found — install vitest first if the command itself errors)

- [ ] **Step 3: Install vitest and wire the script**

Run: `npm install -D vitest`. Add to `package.json` scripts: `"test": "vitest run"`.
Create `vitest.config.ts`:

```ts
import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {environment: 'node'},
});
```

- [ ] **Step 4: Implement `lib/reference-recipe-schema.ts`**

Use `z.discriminatedUnion('sourceType', [...])` with one object schema per source type, each requiring exactly the field that type needs (`text`, `imageDataUrls`, or `url`) plus an optional shared `note: z.string().max(300).optional()`. Per-image cap `z.string().max(1_500_000)`, array `.min(1).max(4)`, and a `.refine` on the image schema checking the combined length of all `imageDataUrls` is `<= 4_000_000`. `url: z.string().min(1).max(500)`. `text: z.string().min(1).max(4000)`.

`ExtractedRecipeSchema`: `title`/`summary`/`note` are `z.string()`, `mainIngredients`/`steps` are `z.array(z.string())` with no `.min(1)` (must allow empty).

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run lib/reference-recipe-schema.test.ts`
Expected: PASS (9 tests)

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json vitest.config.ts lib/reference-recipe-schema.ts lib/reference-recipe-schema.test.ts
git commit -m "feat: add reference recipe schema and vitest"
```

---

### Task 2: 텍스트/메타데이터 추출 helper

**Files:**
- Create: `lib/reference-recipe-extract.ts`
- Create: `lib/reference-recipe-extract.test.ts`

**Interfaces:**
- Consumes: none (pure + `fetch`, `AbortController` globals)
- Produces:
  - `stripHtmlToText(html: string, maxLength: number): string`
  - `extractMetaTagContent(html: string, property: string): string | null`
  - `parseDataUrl(dataUrl: string): {mediaType: string; data: string}` (throws `Error('이미지 형식을 읽을 수 없어요.')` if it doesn't match `data:<type>;base64,<data>`)
  - `fetchLinkText(url: string, timeoutMs?: number): Promise<string>` — fetches `url` with a `timeoutMs` (default `10_000`) abort timeout, throws if the response isn't ok, otherwise returns `stripHtmlToText(html, 6000)`
  - `fetchYoutubeMetadata(url: string): Promise<{title: string | null; description: string | null}>` — fetches oEmbed (`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`) for `title`; separately fetches the watch page HTML and runs `extractMetaTagContent(html, 'og:description')` for `description`; any individual failure yields `null` for that field only (never throws)

- [ ] **Step 1: Write the failing tests**

```ts
// lib/reference-recipe-extract.test.ts
import {describe, expect, it, vi} from 'vitest';
import {extractMetaTagContent, fetchLinkText, parseDataUrl, stripHtmlToText} from './reference-recipe-extract';

describe('stripHtmlToText', () => {
  it('removes script/style and tags, collapses whitespace', () => {
    const html =
      '<html><head><style>.a{}</style></head><body><script>var x=1;</script>' +
      '<p>애호박  죽</p>\n<p>맛있다</p></body></html>';
    expect(stripHtmlToText(html, 1000)).toBe('애호박 죽 맛있다');
  });

  it('truncates to maxLength', () => {
    const html = '<p>' + 'a'.repeat(50) + '</p>';
    expect(stripHtmlToText(html, 10)).toHaveLength(10);
  });
});

describe('extractMetaTagContent', () => {
  it('reads content when the property attribute comes first', () => {
    const html = '<meta property="og:description" content="맛있는 죽">';
    expect(extractMetaTagContent(html, 'og:description')).toBe('맛있는 죽');
  });

  it('reads content when the content attribute comes first', () => {
    const html = '<meta content="맛있는 죽" property="og:description">';
    expect(extractMetaTagContent(html, 'og:description')).toBe('맛있는 죽');
  });

  it('returns null when the tag is missing', () => {
    expect(extractMetaTagContent('<html></html>', 'og:description')).toBeNull();
  });
});

describe('parseDataUrl', () => {
  it('splits a data URL into media type and base64 data', () => {
    expect(parseDataUrl('data:image/jpeg;base64,abc123')).toEqual({
      mediaType: 'image/jpeg',
      data: 'abc123',
    });
  });

  it('throws on a non-data-URL string', () => {
    expect(() => parseDataUrl('https://example.com/a.jpg')).toThrow();
  });
});

describe('fetchLinkText timeout', () => {
  it('rejects if the fetch never resolves within the timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    );
    const pending = fetchLinkText('https://example.com', 10_000);
    const assertion = expect(pending).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(10_001);
    await assertion;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/reference-recipe-extract.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `lib/reference-recipe-extract.ts`**

`stripHtmlToText`: strip `<script>...</script>` and `<style>...</style>` blocks first, then all remaining tags, decode `&nbsp; &amp; &lt; &gt; &quot; &#39;`, collapse runs of whitespace to a single space, trim, then slice to `maxLength`.

`extractMetaTagContent`: match every `<meta ...>` tag, read its `property` (or `name`) and `content` attributes in either order, return the `content` of the first tag whose `property`/`name` equals the argument, or `null`.

`fetchLinkText`/`fetchYoutubeMetadata`: use `AbortController` + `setTimeout(() => controller.abort(), timeoutMs)` wrapped in `try/finally` (`clearTimeout` in `finally`) around `fetch(url, {signal: controller.signal})`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/reference-recipe-extract.test.ts`
Expected: PASS (7 tests)

- [ ] **Step 5: Commit**

```bash
git add lib/reference-recipe-extract.ts lib/reference-recipe-extract.test.ts
git commit -m "feat: add link/youtube text extraction helpers"
```

---

### Task 3: 참고 레시피 저장소 (`lib/reference-recipe.ts`)

**Files:**
- Create: `lib/reference-recipe.ts`
- Create: `lib/reference-recipe.test.ts`

**Interfaces:**
- Consumes: `createLocalStore` (`lib/local-store.ts`), `ExtractedRecipe`/`ReferenceRecipeRequest`/`ReferenceRecipeResponse`/`SourceType` (Task 1)
- Produces:
  - `const MAX_REFERENCE_RECIPES = 100`
  - `const MAX_PROMPT_RECIPES = 15`
  - `type ReferenceRecipeEntry = {id: string; createdAt: string; sourceType: SourceType; sourceText?: string; sourceUrl?: string; imageDataUrls?: string[]; userNote?: string; extracted: ExtractedRecipe}`
  - `sortByRecency(entries: ReferenceRecipeEntry[]): ReferenceRecipeEntry[]`
  - `capEntries(entries: ReferenceRecipeEntry[], max: number): ReferenceRecipeEntry[]`
  - `selectForPrompt(entries: ReferenceRecipeEntry[], max?: number): {title: string; summary: string}[]`
  - `useReferenceRecipes(): ReferenceRecipeEntry[]`
  - `addReferenceRecipe(input: ReferenceRecipeRequest): Promise<void>`
  - `deleteReferenceRecipe(id: string): void`
  - `readReferenceRecipesForPrompt(): {title: string; summary: string}[]`
  - `useReferenceRecipesForPrompt(): {title: string; summary: string}[]`

- [ ] **Step 1: Write the failing tests**

```ts
// lib/reference-recipe.test.ts
import {describe, expect, it} from 'vitest';
import {capEntries, selectForPrompt, type ReferenceRecipeEntry} from './reference-recipe';

function mk(createdAt: string, overrides: Partial<ReferenceRecipeEntry['extracted']> = {}): ReferenceRecipeEntry {
  return {
    id: createdAt,
    createdAt,
    sourceType: 'text',
    sourceText: '본문',
    extracted: {title: `제목-${createdAt}`, summary: `요약-${createdAt}`, mainIngredients: [], steps: [], note: '', ...overrides},
  };
}

describe('capEntries', () => {
  it('keeps only the most recent N entries, newest first', () => {
    const entries = [mk('2026-01-01'), mk('2026-01-03'), mk('2026-01-02')];
    expect(capEntries(entries, 2).map(e => e.createdAt)).toEqual(['2026-01-03', '2026-01-02']);
  });

  it('returns everything when max is larger than the list', () => {
    const entries = [mk('2026-01-01'), mk('2026-01-02')];
    expect(capEntries(entries, 10)).toHaveLength(2);
  });
});

describe('selectForPrompt', () => {
  it('maps to {title, summary} newest first', () => {
    const entries = [mk('2026-01-01'), mk('2026-01-02')];
    expect(selectForPrompt(entries, 10)).toEqual([
      {title: '제목-2026-01-02', summary: '요약-2026-01-02'},
      {title: '제목-2026-01-01', summary: '요약-2026-01-01'},
    ]);
  });

  it('defaults to at most 15 entries', () => {
    const entries = Array.from({length: 20}, (_, i) => mk(`2026-01-${String(i + 1).padStart(2, '0')}`));
    expect(selectForPrompt(entries)).toHaveLength(15);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/reference-recipe.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `lib/reference-recipe.ts`**

- `referenceRecipeStore = createLocalStore<Record<string, ReferenceRecipeEntry>>('eunbin-meal:reference-recipes:v1', {}, raw => (raw && typeof raw === 'object' ? raw as Record<string, ReferenceRecipeEntry> : {}))`. Do not export this store itself — see spec's "향후 DB 연동 대비".
- `sortByRecency`/`capEntries`/`selectForPrompt` as described in Interfaces (pure, mirrors the trim-oldest-first pattern already used by `saveRecipe` in `lib/recipe.ts`).
- `useReferenceRecipes()`: `const [record] = referenceRecipeStore.useValue(); return sortByRecency(Object.values(record));`
- `addReferenceRecipe(input)`: `POST /api/reference-recipe` with `input` as the JSON body; on `!data.ok` throw `new Error(data?.error ?? ...)`; on success build a `ReferenceRecipeEntry` (id via `` `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` ``, `createdAt: new Date().toISOString()`, the matching `sourceText`/`sourceUrl`/`imageDataUrls`/`userNote` pulled from `input` by its `sourceType`) and write `Object.fromEntries(capEntries([...Object.values(current), entry], MAX_REFERENCE_RECIPES).map(e => [e.id, e]))`.
- `deleteReferenceRecipe(id)`: read, omit the key, write.
- `readReferenceRecipesForPrompt()` / `useReferenceRecipesForPrompt()` as described.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/reference-recipe.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add lib/reference-recipe.ts lib/reference-recipe.test.ts
git commit -m "feat: add reference recipe local store"
```

---

### Task 4: 서버 라우트 `/api/reference-recipe`

**Files:**
- Create: `app/api/reference-recipe/route.ts`

**Interfaces:**
- Consumes: `ReferenceRecipeRequestSchema`/`ExtractedRecipeSchema`/`ReferenceRecipeResponse` (Task 1); `stripHtmlToText`/`extractMetaTagContent`/`parseDataUrl`/`fetchLinkText`/`fetchYoutubeMetadata` (Task 2); `MODEL`/`MAX_TOKENS`/`FALLBACK_OPTIONS`/`checkStop`/`createClient`/`errorJson`/`handleClaudeError`/`missingKeyResponse` (existing `lib/ai-server.ts`)
- Produces: `POST` handler returning `ReferenceRecipeResponse`

- [ ] **Step 1: Implement the route**

Follow the structure of `app/api/recipe/route.ts`: `missingKeyResponse()` guard, `ReferenceRecipeRequestSchema.parse(await request.json())` in a try/catch returning `errorJson(400, '요청 형식이 올바르지 않아요.')` on failure, then build the Claude `messages` content by `sourceType`:
  - `'text'`: one text block — `레시피 정리 요청:\n\n${input.text}` plus `보호자 메모: ${note}` line if `note` is set.
  - `'image'`: one text block with the instruction below, followed by one `{type: 'image', source: {type: 'base64', media_type, data}}` block per `imageDataUrls` entry (via `parseDataUrl`), noting in the instruction that multiple images are one recipe.
  - `'link'`: `await fetchLinkText(input.url)`; on throw, return `errorJson(502, '페이지를 가져오지 못했어요. 메모를 직접 입력해 텍스트로 추가해 보세요.')`; otherwise one text block with the extracted text.
  - `'youtube'`: `await fetchYoutubeMetadata(input.url)`; if both `title` and `description` are `null` and no `note` was given, return `errorJson(400, '영상 정보를 가져오지 못했어요. 메모를 적어서 다시 시도해 주세요.')`; otherwise build a text block from whatever is available and instruct Claude to fill `note` with something like "영상 설명만으로 추정한 레시피예요" when `description` is missing.

  System prompt (exact copy):
  ```
  당신은 한국 가정의 영유아 식사를 돕는 요리 선생님입니다.
  보호자가 보내는 레시피 자료(글, 사진, 링크 본문, 영상 정보)를 보고 레시피를 정리합니다.

  지켜야 할 것:
  - 알 수 있는 정보만 정리합니다. 재료나 단계가 분명하지 않으면 빈 배열로 둡니다.
  - 자료가 부족해서 추측한 부분이 있으면 note에 짧게 남깁니다 (예: "영상 설명만으로 추정한 레시피예요").
  - 여러 장의 사진이 함께 오면 한 레시피의 여러 부분(재료 사진, 조리 과정 사진 등)으로 보고 하나로 정리합니다.
  ```
  Call `client.beta.messages.parse({model: MODEL, max_tokens: MAX_TOKENS, output_config: {effort: 'low', format: betaZodOutputFormat(ExtractedRecipeSchema)}, ...FALLBACK_OPTIONS, system: SYSTEM_PROMPT, messages: [{role: 'user', content}]})`, then `checkStop(response.stop_reason, '참고 레시피')`, then return `{ok: true, recipe: response.parsed_output}` or `errorJson(502, 'AI 응답 형식이 올바르지 않아요. 다시 시도해 주세요.')` if `parsed_output` is missing. Wrap the Claude call in try/catch → `handleClaudeError(error, 'reference-recipe')`.

- [ ] **Step 2: Manually verify the `text` path**

Start the dev server (`npm run dev`) and run:

```bash
curl -s -X POST http://localhost:3000/api/reference-recipe \
  -H 'Content-Type: application/json' \
  -d '{"sourceType":"text","text":"애호박을 강판에 갈아 다진 소고기와 함께 끓인 죽입니다."}'
```

Expected: JSON with `"ok":true` and a `recipe` object with a non-empty `title` and `summary` (requires `ANTHROPIC_API_KEY` set in `.env.local`).

- [ ] **Step 3: Commit**

```bash
git add app/api/reference-recipe/route.ts
git commit -m "feat: add /api/reference-recipe route"
```

---

### Task 5: 식단 생성 프롬프트에 참고 레시피 반영

**Files:**
- Modify: `lib/prompt.ts`
- Create: `lib/prompt.test.ts`
- Modify: `lib/meal-plan-schema.ts`
- Create: `lib/meal-plan-schema.test.ts`
- Modify: `lib/meal-plan.ts`
- Modify: `app/api/meal-plan/route.ts`
- Modify: `app/settings/page.tsx`

**Interfaces:**
- Consumes: `readReferenceRecipesForPrompt`/`useReferenceRecipesForPrompt` (Task 3)
- Produces: `buildMealPrompt(settings: Settings, months: number | null, ingredients?: PromptIngredients, referenceRecipes?: {title: string; summary: string}[]): string[]` (new 4th parameter; existing 3-arg callers keep compiling since it's optional)

- [ ] **Step 1: Write the failing tests**

```ts
// lib/prompt.test.ts
import {describe, expect, it} from 'vitest';
import {buildMealPrompt, DEFAULT_SETTINGS} from './prompt';

describe('buildMealPrompt reference recipes', () => {
  it('adds no reference-recipe lines when omitted or empty', () => {
    expect(buildMealPrompt(DEFAULT_SETTINGS, null).some(l => l.includes('참고 레시피'))).toBe(false);
    expect(buildMealPrompt(DEFAULT_SETTINGS, null, undefined, []).some(l => l.includes('참고 레시피'))).toBe(
      false,
    );
  });

  it('appends a heading and one bullet per reference recipe', () => {
    const lines = buildMealPrompt(DEFAULT_SETTINGS, null, undefined, [
      {title: '애호박죽', summary: '아이가 좋아하는 부드러운 죽'},
    ]);
    expect(lines).toContain('참고 레시피 목록 (가능하면 이 중에서 메뉴를 고르거나 활용해 주세요):');
    expect(lines).toContain('- 애호박죽: 아이가 좋아하는 부드러운 죽');
  });
});
```

```ts
// lib/meal-plan-schema.test.ts
import {describe, expect, it} from 'vitest';
import {MealPlanRequestSchema} from './meal-plan-schema';

const base = {
  today: '2026-11-13',
  settings: {childName: '은빈', birthDate: null, conditions: [], extraNote: ''},
  ingredients: {fridge: [], avoid: []},
};

describe('MealPlanRequestSchema referenceRecipes', () => {
  it('defaults to an empty array when omitted', () => {
    expect(MealPlanRequestSchema.parse(base).referenceRecipes).toEqual([]);
  });

  it('rejects more than 15 reference recipes', () => {
    const referenceRecipes = Array.from({length: 16}, (_, i) => ({title: `메뉴${i}`, summary: '요약'}));
    expect(() => MealPlanRequestSchema.parse({...base, referenceRecipes})).toThrow();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run lib/prompt.test.ts lib/meal-plan-schema.test.ts`
Expected: FAIL (`buildMealPrompt` doesn't accept a 4th argument yet / `referenceRecipes` not in schema)

- [ ] **Step 3: Implement the prompt change**

In `lib/prompt.ts`, add the 4th parameter to `buildMealPrompt` and, when `referenceRecipes` is non-empty, push `'참고 레시피 목록 (가능하면 이 중에서 메뉴를 고르거나 활용해 주세요):'` followed by one `` `- ${title}: ${summary}` `` line per entry, in order, at the end of the returned lines.

In `lib/meal-plan-schema.ts`, add to `MealPlanRequestSchema`: `referenceRecipes: z.array(z.object({title: shortText, summary: z.string().max(200)})).max(15).optional().default([])`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/prompt.test.ts lib/meal-plan-schema.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 5: Wire the rest of the request path**

- `lib/meal-plan.ts`: in `buildBaseRequest`, add `referenceRecipes: readReferenceRecipesForPrompt()` to the returned object.
- `app/api/meal-plan/route.ts`: pass `body.referenceRecipes` as the 4th argument to every `buildMealPrompt(settings, months, body.ingredients)` call.
- `app/settings/page.tsx`: call `useReferenceRecipesForPrompt()` and pass its result as the 4th argument to the "프롬프트 미리보기" card's `buildMealPrompt(...)` call.

- [ ] **Step 6: Manually verify**

(Full manual check happens at the end of Task 9, once a reference recipe can actually be added through the UI — note it here, don't block this task on it.)

- [ ] **Step 7: Commit**

```bash
git add lib/prompt.ts lib/prompt.test.ts lib/meal-plan-schema.ts lib/meal-plan-schema.test.ts lib/meal-plan.ts app/api/meal-plan/route.ts app/settings/page.tsx
git commit -m "feat: include reference recipes in meal-plan prompt"
```

---

### Task 6: 이미지 리사이즈 helper

**Files:**
- Create: `lib/image-resize.ts`

**Interfaces:**
- Produces: `resizeImageToDataUrl(file: File, maxDimension: number, quality: number): Promise<string>`

No automated test: this uses browser-only APIs (`Image`, `<canvas>`, `FileReader`) with no DOM in the vitest `node` environment. Verified manually in Task 7.

- [ ] **Step 1: Implement `resizeImageToDataUrl`**

Read `file` via `FileReader.readAsDataURL`, load it into an `Image`, compute a target size that caps the longer side at `maxDimension` (keeping aspect ratio, never upscaling), draw it into a `<canvas>` at that size, and return `canvas.toDataURL('image/jpeg', quality)`.

- [ ] **Step 2: Commit**

```bash
git add lib/image-resize.ts
git commit -m "feat: add client-side image resize helper"
```

---

### Task 7: 참고 레시피 추가 다이얼로그

**Files:**
- Create: `components/AddReferenceRecipeDialog.tsx`

**Interfaces:**
- Consumes: `SOURCE_TYPES`/`SourceType` (Task 1), `addReferenceRecipe` (Task 3), `resizeImageToDataUrl` (Task 6)
- Produces: `<AddReferenceRecipeDialog isOpen: boolean onOpenChange: (open: boolean) => void onAdded?: () => void />`

- [ ] **Step 1: Implement the component**

Use `SegmentedControl`/`SegmentedControlItem` (`@astryxdesign/core/SegmentedControl`) over `SOURCE_TYPES` to pick the source type, each with its own input, matching the design doc:
  - `text`: `TextArea` (required, non-empty)
  - `image`: `FileInput` (`isMultiple`, `accept="image/*"`, `maxFiles={4}`) feeding a row of `Thumbnail`s (`@astryxdesign/core/Thumbnail`) with `onRemove` per image; at least one image required
  - `link`: `TextInput` for the URL (required)
  - `youtube`: `TextInput` for the URL (required) + optional `TextArea` for a note
  All four get an optional `note`/memo field except `text` (its content already is the note) — follow the design doc's exact field list per type.

  Disable the submit button until the selected type's required input is present (same pattern as `IngredientField`'s `isDisabled={!draft.trim()}`).

  On submit: for `image`, run every selected `File` through `resizeImageToDataUrl(file, 1024, 0.75)` first; build the matching `ReferenceRecipeRequest` shape and call `addReferenceRecipe(input)`. While the promise is pending, disable dismissing the dialog (no backdrop/Esc close — mirror `isGenerating`-style disabling elsewhere) and show a spinner with the text `"닫지 말고 기다려 주세요. AI가 레시피를 정리하고 있어요. 최대 1분 정도 걸릴 수 있어요."`. On success, call `onAdded?.()` and `onOpenChange(false)`. On failure, show a `Banner status="error"` with the thrown message inside the still-open dialog, keep all inputs as-is.

- [ ] **Step 2: Manually verify in the browser**

With `npm run dev` running, open the dialog (temporarily render it from any page if Task 9's entry point isn't wired yet) and confirm:
- `text`: submit a short recipe description → dialog closes, no console errors.
- `image`: pick 2 photos (e.g. a recipe card split across two screenshots) → both resize and submit together → dialog closes.
- `link`: paste a real recipe blog URL → submit succeeds, or fails with the Korean error message if the site blocks fetching.
- `youtube`: paste a real cooking video URL → submit succeeds.
- Error path: submit a `link` with an obviously invalid URL (e.g. `https://thisdoesnotexist.invalid`) → dialog stays open with an error banner, input preserved.

- [ ] **Step 3: Commit**

```bash
git add components/AddReferenceRecipeDialog.tsx
git commit -m "feat: add AddReferenceRecipeDialog"
```

---

### Task 8: 참고 레시피 상세 다이얼로그

**Files:**
- Create: `components/ReferenceRecipeDialog.tsx`

**Interfaces:**
- Consumes: `ReferenceRecipeEntry` (Task 3), `deleteReferenceRecipe` (Task 3)
- Produces: `<ReferenceRecipeDialog entry: ReferenceRecipeEntry | null onClose: () => void />`

- [ ] **Step 1: Implement the component**

Mirror `components/RecipeDialog.tsx`'s `BottomSheet`/`Dialog` split via `useMediaQuery(SHEET_QUERY)`. Body shows, in order: `extracted.summary`, a `mainIngredients` list (plain `List`/`ListItem`, no amounts), a `steps` ordered `List` (skip the section if empty), an info `Banner` for `extracted.note` when non-empty (same pattern as `RecipeDialog`'s `childTips` banner), `userNote` as plain text when present, the original source (`imageDataUrls` as a row of `Thumbnail`s with no `onRemove`, or `sourceText` in a `Text`, or an `href`/`ClickableCard`-style link-out for `sourceUrl`), and a delete button that opens an `AlertDialog` (same confirm pattern as the ingredients page's "전체 삭제") before calling `deleteReferenceRecipe(entry.id)` and `onClose()`.

- [ ] **Step 2: Manually verify in the browser**

(Needs at least one saved entry — do this alongside Task 9's manual check.)

- [ ] **Step 3: Commit**

```bash
git add components/ReferenceRecipeDialog.tsx
git commit -m "feat: add ReferenceRecipeDialog detail view"
```

---

### Task 9: 참고 레시피 목록 페이지 + 탐색 탭

**Files:**
- Create: `app/recipes/page.tsx`
- Modify: `components/AppFrame.tsx`

**Interfaces:**
- Consumes: `useReferenceRecipes` (Task 3), `AddReferenceRecipeDialog` (Task 7), `ReferenceRecipeDialog` (Task 8)

- [ ] **Step 1: Add the nav tab**

In `components/AppFrame.tsx`, add a 4th entry to `TABS`: `{href: '/recipes', label: '참고 레시피', subtitle: '직접 추가한 레시피 모음', icon: BookOpenIcon, selectedIcon: BookOpenSolid}`. Import `BookOpenIcon` from `@heroicons/react/24/outline`, and `BookOpenIcon as BookOpenSolid` from `@heroicons/react/24/solid` — the same `<Name>Icon as <Name>Solid` aliasing already used for the other three tabs.

- [ ] **Step 2: Implement the list page**

`app/recipes/page.tsx`: a `List` of `ListItem`s (one per `useReferenceRecipes()` entry, newest first — already sorted), each with `label={entry.extracted.title}`, `description={entry.extracted.summary}`, a `startContent` icon by `sourceType` (`DocumentTextIcon` text, `PhotoIcon` image, `LinkIcon` link, `PlayCircleIcon` youtube — all `@heroicons/react/24/outline`), `onClick` opening `ReferenceRecipeDialog` for that entry. Empty state: a `Text`/`Banner` saying there are no saved recipes yet. A "레시피 추가" `Button` (icon `PlusIcon`) opens `AddReferenceRecipeDialog`.

- [ ] **Step 3: Manually verify the full flow end to end**

With `npm run dev` running:
1. Open the "참고 레시피" tab (new nav entry) — list is empty.
2. Add a `text` recipe → it appears in the list with its AI-generated title/summary.
3. Tap it → detail dialog shows summary/ingredients/steps and a working delete button.
4. Add an `image` recipe with 2 photos → appears correctly, detail shows both thumbnails.
5. Go to 설정 → "프롬프트 미리보기" now includes a "참고 레시피 목록" block listing the saved recipes (confirms Task 5's wiring).
6. Go to 주간 식단 → "AI로 이번 주 식단 짜기" still completes without errors (confirms `referenceRecipes` reaches `/api/meal-plan` without breaking the existing flow).
7. Delete all added recipes from the list; confirm the list returns to its empty state.

- [ ] **Step 4: Commit**

```bash
git add app/recipes/page.tsx components/AppFrame.tsx
git commit -m "feat: add reference recipes list page and nav tab"
```
