# 여러 기기 동기화를 위한 DB 연동 설계

## 의도 / 왜

지금 식단/재료/참고 레시피/설정/레시피 캐시는 전부 이 브라우저의 localStorage에만 있어서,
폰에서 보던 식단이 PC에서는 안 보인다. 가족이 여러 기기(부모 각자의 폰, 거실 PC 등)에서
같은 데이터를 보고 고치게 하려면 서버 DB가 있어야 한다.

로그인 계정을 만드는 대신(사용자 결정), **가족 전용 코드 하나로 기기를 연결**하는 가벼운
방식을 쓴다. 코드를 아는 기기는 모두 같은 "가족(household)"의 데이터를 읽고 쓴다.

현재 서버(API 라우트)는 Claude만 호출하고 아무것도 저장하지 않는 구조다
(`app/api/{recipe,reference-recipe,meal-plan}/route.ts`). 이 설계는 그 바깥에
새로운 영속 계층(`app/api/household/*` + Neon Postgres)을 더하는 것이고, 기존 AI 호출
라우트는 건드리지 않는다.

## 목표

- 가족 코드 하나로 여러 기기가 같은 설정/재료/식단/참고 레시피/레시피 캐시를 공유한다.
- 처음 쓰는 기기는 새 가족 코드를 발급받거나, 이미 있는 코드를 입력해 합류한다.
- 코드를 처음 발급받을 때, 그 기기에 이미 있던 localStorage 데이터(샘플이 아니라 직접
  입력/생성한 데이터)를 잃지 않고 새 가족 데이터로 옮긴다.
- 기존 화면·컴포넌트는 거의 그대로 둔다 — 저장 계층(`lib/*.ts`의 스토어들)만 교체하고,
  각 스토어가 지금 내보내는 함수/훅(`useSettings`, `useIngredients`,
  `useGenerateMealPlan`, `useReferenceRecipes`, `useRecipe` 등)의 시그니처는 최대한
  유지한다.
- 다른 기기에서 바뀐 내용은, 지금 켜져 있는 화면으로 돌아오거나(포커스) 새로고침하면
  반영된다 — "몇 초 안에 즉시"는 이번 범위가 아니다.
- 주간 식단은 새 주를 짤 때마다 이전 주를 지우지 않고 **쌓아 둔다** — 나중에 과거 식단을
  AI 토큰 절감(추천/재사용)에 활용할 수 있도록 데이터부터 누적해 둔다(사용자 결정,
  2차 변경). 이번 범위는 "지우지 않고 쌓는 것"까지이고, 그걸 실제로 어떻게 활용할지는
  비목표로 남긴다.

## 비목표 / 안티골

- 이메일/비밀번호 로그인, 세션 관리, 사용자별 권한 — 하지 않는다. 코드 하나 = 그 가족
  전체 접근.
- 여러 가족을 관리하는 운영자 도구(코드 재발급 UI, 기기 차단/강제 로그아웃 등) — 범위 밖.
  설정 화면에 "내 가족 코드 보기/복사" 정도만 둔다.
- 실시간 푸시 동기화(웹소켓, Supabase Realtime 등) — 포커스/진입 시 재조회로 충분하다고
  보고 하지 않는다. 필요해지면 나중에 Realtime 가능한 서비스로 바꾸는 확장 지점으로
  남긴다.
- 오프라인 큐잉/충돌 해결 — 네트워크가 있다고 가정한다. 쓰기 실패 시 재시도는 하되,
  기기가 오래 오프라인이었다가 돌아왔을 때의 정교한 병합 로직은 만들지 않는다
  (아래 "에러 처리" 참고).
- 참고 레시피 이미지용 오브젝트 스토리지(S3 등) 전환 — 이번엔 지금처럼 리사이즈된
  data URL을 그대로 DB 컬럼(jsonb)에 둔다. 용량이 실제로 문제될 때 다룬다.
- 본격적인 요청 속도 제한(IP 차단 등) — 가족 코드의 엔트로피로 충분하다고 보고,
  별도 rate limiting 인프라는 두지 않는다.
- **저장된 과거 식단을 실제로 재사용/추천해서 AI 호출을 줄이는 로직** — 사용자가 고민
  중이라 이번 범위에서는 하지 않는다. 이번엔 과거 식단을 지우지 않고 DB에 쌓아 두는
  것까지만 한다(아래 "데이터 모델"). 활용 방식(코드가 먼저 재사용 vs AI에게 참고자료로
  주기 등)은 다음 설계에서 따로 다룬다.
- 과거 식단을 보여주는 조회 화면(지난주 식단 보기 등) — 누적만 해두고, 화면에서 과거
  식단을 들여다보는 기능은 이번 범위가 아니다.
- 과거 식단 보관 기간 제한(오래된 것 자동 삭제) — 이번엔 상한 없이 보관한다. 텍스트
  위주라 용량이 금방 문제될 규모가 아니라고 본다.

## 제약

- `DATABASE_URL`(Neon 연결 문자열)은 `.env.local`에만 두고 서버 코드(API 라우트)에서만
  쓴다. 브라우저로 노출하지 않는다 — 기존 `ANTHROPIC_API_KEY`와 같은 원칙.
- 기존 AI 호출 라우트(`/api/recipe`, `/api/reference-recipe`, `/api/meal-plan`)는
  수정하지 않는다. 저장은 전부 새 `/api/household/*` 라우트가 맡는다.
- 새 화면(가족 코드 온보딩)은 AGENTS.md의 Astryx 워크플로를 따른다: `<div>` 금지,
  템플릿에서 시작, 정확한 컴포넌트는 구현 시 `astryx search`/`astryx component`로 확인.
- vitest로 순수 함수(가족 코드 포맷 검증, 새 zod 스키마)는 자동 테스트로 덮고, 실제 DB
  접근과 기기 간 동기화는 기존 프로젝트 관행대로 수동(브라우저) 확인으로 검증한다 —
  참고 레시피 기능 때도 네트워크/외부 호출은 자동 테스트 대상에서 제외했다.
- 지금 `settingsStore.read()`/`ingredientsStore.read()`처럼 **훅이 아니라 일반 함수에서
  동기적으로 값을 읽는 호출**(`lib/meal-plan.ts`의 `buildBaseRequest`, `lib/recipe.ts`의
  `cacheKey`)이 여러 곳에 있다. DB로 바뀌어도 이 호출들은 동기 함수로 남아야 하므로,
  "메모리 캐시를 서버와 동기화해 두고 `.read()`는 항상 그 메모리 캐시를 즉시 읽는다"는
  지금 구조(`createLocalStore`)의 모양을 그대로 유지해야 한다 (아래 "클라이언트" 참고).

## 검토한 접근 (사용자와 합의)

**기기 식별 방식** — 이미 합의됨: 로그인 없이 가족 공유 코드. (QR 페어링, 계정 로그인은
검토했지만 2~3인 가족 도구치고 과하거나 구현 범위가 커서 기각.)

**DB/스택** — 이미 합의됨: Neon(서버리스 Postgres) + Drizzle ORM, 기존 API 라우트를
확장하는 방식. (Supabase는 로그인 없는 구조에서 행 단위 보안을 직접 설계해야 해서
과함, Firebase는 NoSQL이라 지금 구조화된 데이터 모델과 안 맞고 스택이 완전히
바뀌어서 기각.)

**스키마: 완전 정규화 vs JSONB 블롭** — 이번에 새로 검토.
- 설정/재료/식단마다 컬럼을 쪼갠 정규화 테이블: 나중에 서버 쪽에서 식단 통계·검색 같은
  기능을 만들기 쉽지만, 지금은 그런 기능이 계획에 없고 마이그레이션/구현 비용만 커진다.
- **JSONB 블롭(채택)**: 지금 클라이언트가 이미 "객체 하나를 통째로 `JSON.stringify`해서
  저장"하는 패턴(`createLocalStore`)과 1:1로 대응된다. DB 쪽 테이블은 `household_id` +
  `data jsonb` 한 컬럼이면 되고, 클라이언트의 기존 타입(`Settings`, `Ingredients`,
  `GeneratedPlan`)을 그대로 왕복시킬 수 있어 변환 코드가 거의 없다. 참고 레시피만은
  지금도 `Record<id, entry>`로 개별 추가/삭제하는 단위이므로, 블롭 하나가 아니라
  **행(row) 단위**(`reference_recipes` 테이블, id별 한 줄)로 둔다.

**동기화 신선도: 실시간 vs 포커스 시 재조회** — 이미 합의됨(설계 메시지에서 제안,
이견 없음): 포커스/진입 시 재조회로 시작. 데이터량이 작아(식단표+레시피 텍스트 수준)
전체를 매번 다시 받아도 가볍다.

## 데이터 모델 (서버, Drizzle 스키마)

```ts
// lib/db/schema.ts
export const households = pgTable('households', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', {length: 16}).notNull().unique(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 설정/재료/식단: 기존 클라이언트 타입을 그대로 JSON으로 왕복 — 가족당 한 행
export const householdSettings = pgTable('household_settings', {
  householdId: uuid('household_id').primaryKey()
    .references(() => households.id, {onDelete: 'cascade'}),
  data: jsonb('data').notNull(), // Settings
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const householdIngredients = pgTable('household_ingredients', {
  householdId: uuid('household_id').primaryKey()
    .references(() => households.id, {onDelete: 'cascade'}),
  data: jsonb('data').notNull(), // Ingredients
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 주마다 한 행씩 쌓인다(덮어쓰지 않음) — weekStart는 그 주의 월요일(YYYY-MM-DD),
// 지금 클라이언트가 이미 계산하는 `mondayOf(today)`/`GeneratedPlan.days[0].date`와 같은 값.
export const householdMealPlans = pgTable('household_meal_plans', {
  householdId: uuid('household_id').notNull()
    .references(() => households.id, {onDelete: 'cascade'}),
  weekStart: date('week_start').notNull(),
  data: jsonb('data').notNull(), // GeneratedPlan (그 주 전체)
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, t => ({pk: primaryKey({columns: [t.householdId, t.weekStart]})}));

// 참고 레시피: 지금도 개별 추가/삭제 단위이므로 행 단위로 둔다. id는 서버에서 발급.
export const referenceRecipes = pgTable('reference_recipes', {
  id: uuid('id').primaryKey().defaultRandom(),
  householdId: uuid('household_id').notNull()
    .references(() => households.id, {onDelete: 'cascade'}),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  data: jsonb('data').notNull(), // sourceType/sourceText/sourceUrl/imageDataUrls/userNote/extracted
});

// 레시피 캐시: cacheKey별 한 행 (지금 recipe.ts의 Record<cacheKey, CachedRecipe>와 대응)
export const recipeCache = pgTable('recipe_cache', {
  householdId: uuid('household_id').notNull()
    .references(() => households.id, {onDelete: 'cascade'}),
  cacheKey: text('cache_key').notNull(),
  recipe: jsonb('recipe').notNull(),
  savedAt: timestamp('saved_at').notNull().defaultNow(),
}, t => ({pk: primaryKey({columns: [t.householdId, t.cacheKey]})}));
```

## 가족 코드 / 온보딩

- **코드 형식**: 사람이 타이핑하기 쉬운 10자(예: `ABCD-EFGH-JK`, Crockford base32 계열로
  0/O, 1/I 같은 헷갈리는 문자는 뺀다) — 약 50비트 엔트로피로, 개인 가족 데이터(식단·
  아이 이름·생년월일 수준의 민감하지 않은 정보) 보호 목적엔 충분하다고 본다. 더 민감한
  정보를 다루게 되면 이 가정을 다시 봐야 한다.
- **처음 쓰는 기기** (가족 코드 로컬 저장값이 없을 때): 전체 화면 온보딩 게이트를 보여준다.
  - "새로 시작하기" → `POST /api/household` → 코드 발급 → 이 기기 localStorage에 코드
    저장(`eunbin-meal:household-code:v1` — 이 값 하나만은 기기별로 남는 "이 기기가 어느
    가족인지"의 식별자이므로 동기화 대상이 아니다, 아래 "클라이언트" 참고). 이 기기에
    이미 5개 스토어의 로컬 데이터가 있었다면 `POST /api/household/import`로 그 데이터를
    한 번에 올린다(아래 "마이그레이션").
  - "기존 코드로 참여하기" → 코드 입력 → `POST /api/household/join` → 유효하면 코드를
    저장하고 그 가족의 서버 데이터로 부트스트랩한다. 이 기기에 이미 의미 있는 로컬
    데이터가 있으면("새로 시작하기"와 달리 여기선 올리지 않고 버림) "이 기기 데이터
    대신 가족 데이터를 보여드려요"라고 한 번 확인한다.
- **설정 화면**에 "가족 코드" 섹션 추가: 코드 표시 + 복사 버튼. 코드 재발급이나 다른
  코드로 바꾸는 고급 기능은 범위 밖(비목표).

## 서버: `/api/household/*` 라우트

- `POST /api/household` — 새 코드 발급, 빈 household 생성.
- `POST /api/household/join` — body `{code}`. 없으면 404 + "코드를 찾을 수 없어요."
- `POST /api/household/import` — body에 5개 블롭(settings/ingredients/mealPlan/
  referenceRecipes 배열/recipeCache 레코드) 전부. 새로 만든 household에 한 번만 쓴다.
- `GET /api/household/bootstrap?today=YYYY-MM-DD` — 가족 코드를 헤더(`X-Household-Code`)로
  받아 4개 도메인 데이터를 한 응답으로 돌려준다(설정/재료/참고 레시피/레시피 캐시 +
  **이번 주** 식단 하나). `today`는 클라이언트의 로컬 날짜(지금 `toLocalIso(new Date())`로
  이미 계산하는 값)를 그대로 보낸다 — 서버가 자기 시간대로 "이번 주"를 잘못 판단하지
  않도록, 지금 식단 생성 요청(`MealPlanRequest.today`)과 같은 원칙이다. 서버는
  `mondayOf(today)`를 계산해 그 `weekStart`의 `household_meal_plans` 행만 찾아 돌려준다
  (없으면 `null` — 지금 "아직 식단을 안 짰을 때"와 같은 상태). 앱 시작 시 한 번, 그리고
  포커스 재조회 때마다 이걸 다시 부른다.
- `PUT /api/household/settings`, `PUT /api/household/ingredients` — 블롭 통째로 upsert.
  지금 `write()`가 객체 전체를 저장하는 것과 동일한 단위.
- `PUT /api/household/meal-plan` — body는 `GeneratedPlan` 통째로. `weekStart`는 별도
  필드로 받지 않고 `data.days[0].date`(그 주의 월요일, 지금 클라이언트가 이미 그렇게
  채워 보냄)에서 서버가 그대로 가져다 쓴다. `(household_id, week_start)`가 있으면
  업데이트, 없으면 insert — 새 주가 시작되면 자연히 새 행이 생기고, 지난 주 행은
  덮어써지지 않고 그대로 남는다(= 위 "데이터 모델"의 누적 목표).
- `POST /api/household/reference-recipes` (행 추가, id는 서버가 발급해 응답에 포함),
  `DELETE /api/household/reference-recipes/:id`.
- `PUT /api/household/recipe-cache` — body `{cacheKey, recipe}` 한 행 upsert
  (`saveRecipe`의 "오래된 것부터 자르기"는 지금처럼 서버에 쓰기 전 클라이언트가
  최신 `MAX_CACHED`개로 추려 보내는 식으로 유지해도 되고, 구현 시 서버 쪽에서 잘라도
  된다 — 구현자 재량).
- 모든 라우트는 `X-Household-Code` 헤더를 검사해 해당 household가 없으면 401.

## 클라이언트: 스토어를 "서버와 동기화된 메모리 캐시"로

핵심 아이디어: `createLocalStore`가 가진 **"읽기는 항상 동기, 메모리 캐시를 쓰고,
`subscribe`로 바뀐 걸 알린다"** 는 모양을 그대로 유지한 채, 뒤에서 읽고 쓰는 대상만
localStorage에서 서버로 바꾼다. 그러면 `settings.ts`/`ingredients.ts`/`meal-plan.ts`/
`reference-recipe.ts`/`recipe.ts`는 거의 안 바뀌고, `buildBaseRequest`나 `cacheKey`
같은 동기 호출부도 그대로 쓸 수 있다.

`lib/local-store.ts`를 대체(또는 나란히 추가)할 `lib/synced-store.ts` 하나를 만들어,
다섯 스토어가 모두 이걸로 갈아탄다:

- **부트스트랩**: 앱 루트에서(가족 코드가 있을 때) `GET /api/household/bootstrap` 한
  번 호출해 다섯 스토어의 메모리 캐시를 전부 채운다. 이게 끝나기 전에는 `.read()`가
  지금처럼 `fallback`을 돌려준다(지금도 SSR/하이드레이션 전엔 fallback을 쓰므로 같은
  모양의 로딩 화면이 자연스럽게 하나 더 생기는 셈). 부트스트랩이 끝나기 전엔 메인 화면
  대신 로딩 화면을 보여준다 — 그래야 `buildBaseRequest`처럼 동기로 읽는 코드가 빈 값을
  보고 잘못 동작하는 걸 막는다.
- **`write(next)`**: 지금처럼 메모리를 먼저 갱신하고 구독자에게 즉시 알린 뒤(낙관적
  업데이트, 화면은 즉시 반응), 해당 스토어의 `PUT`/`POST`를 백그라운드로 보낸다. 실패하면
  전역으로 "동기화 안 됨" 상태를 켠다(아래 "에러 처리").
- **`subscribe(listener)`**: 지금의 `storage` 이벤트(같은 브라우저 다른 탭) 구독은 **그대로
  둔다** — 같은 기기 안 탭 간 즉시 반영은 이미 잘 되고 있으므로 없앨 이유가 없다. 거기에
  더해 `visibilitychange`/`focus` 이벤트에서 디바운스를 두고 `GET /api/household/bootstrap`을
  다시 불러 메모리 캐시를 갱신하고 구독자에게 알리는 걸 **추가**한다 — 이게 "다른 기기
  변경사항 반영"의 메커니즘이다.
- 가족 코드(`eunbin-meal:household-code:v1`)는 이 동기화 대상에서 **제외**한다 — 이
  값은 "이 기기가 어느 가족인지"를 가리키는 기기별 식별자이지, 가족이 공유하는 데이터가
  아니다. 지금처럼 순수 localStorage(`createLocalStore` 그대로 또는 더 단순하게)에
  남긴다.

각 스토어 파일에서 바뀌는 건 사실상 `createLocalStore(key, fallback, parse)` 호출을
`createSyncedStore(fallback, parse, {bootstrapField: 'settings', put: '/api/household/settings'})`
같은 호출로 바꾸는 선언 한 줄 정도이고, 나머지(`useSettings`, `useIngredients`,
`useGenerateMealPlan`의 `buildBaseRequest`, `recipe.ts`의 `cacheKey`/`saveRecipe` 등)는
그대로 둘 수 있을 것으로 본다. 참고 레시피만 `addReferenceRecipe`/`deleteReferenceRecipe`가
블롭 전체 재작성 대신 행 단위 `POST`/`DELETE`를 호출하도록 내부만 바뀐다(함수 시그니처는
그대로).

## 마이그레이션 (기존 localStorage → 새 household)

"새로 시작하기"를 누른 순간에만 일어나는 일회성 동작: 그 기기의 기존
`eunbin-meal:{settings,ingredients,meal-plan,reference-recipes,recipes}:v1` 값을 읽어
`POST /api/household/import`로 한 번에 올린다. 값이 기본값(샘플 데이터)뿐이면 올릴
내용이 없는 셈이라 빈 household로 시작해도 무방하다 — 구현 시 "기본값과 다른 게 있을
때만 올리기"처럼 정교하게 할지, 그냥 매번 다 올릴지는 구현자 재량(틀려도 데이터 손실
없음).

**재시도로 인한 중복 삽입 방지**: 이 엔드포인트는 (다른 `PUT`들과 달리) 참고 레시피를
행 단위로 새로 insert하므로, 같은 요청이 두 번 들어가면(응답을 못 받아 클라이언트가
재시도하는 경우 등) 참고 레시피가 중복 저장될 수 있다. 막 생성된 household는 정의상
아직 아무 데이터도 없으므로, 서버는 **해당 household에 이미 settings/ingredients 행이
있으면 import 요청을 거부**한다(한 household당 최대 한 번만 성공하는 멱등 가드) — 그리고
한 번의 import 안에서 하는 모든 insert는 하나의 트랜잭션으로 묶어, 중간에 실패해도 일부만
들어가는 일이 없게 한다.

## 동기화 신선도 / 에러 처리

- 신선도: 앱 진입 시 + 창 포커스 시 재조회. "몇 초 내 즉시 반영"은 비목표이므로, 다른
  기기에서 막 바뀐 값이 지금 보던 화면에 바로 나타나진 않을 수 있다(화면 전환하거나
  돌아오면 반영).
- 쓰기 실패(네트워크 끊김 등): 메모리 값은 유지(이번 세션 동안은 계속 쓸 수 있음),
  전역으로 작은 "동기화 안 됨, 네트워크를 확인해 주세요" 배너를 띄운다(`recipe.ts`의
  `useBulkFetchStatus`처럼 모듈 전역 상태 + 훅 패턴을 재사용). 다음 성공적인 재조회나
  재시도에서 다시 맞춰진다. 긴 오프라인 뒤의 정교한 병합은 하지 않는다(비목표).
- **부트스트랩 실패는 두 경우를 구분한다** (둘 다 같은 `GET /api/household/bootstrap`을
  쓰지만 실패했을 때 보여주는 건 달라야 한다):
  - **앱을 막 열었을 때의 최초 부트스트랩**이 실패하면(코드가 서버에서 지워졌거나
    네트워크 문제로 메모리 캐시가 아직 한 번도 안 채워진 상태) 재시도 버튼이 있는
    전체 화면 에러를 보여준다 — 샘플 데이터로 조용히 대체하면 "데이터가 사라졌나?"
    하는 오해를 만들기 때문이다.
  - **이미 화면을 쓰고 있다가 포커스 재조회**가 실패하면(와이파이 일시 끊김 등) 메모리에
    이미 있는 값을 그대로 보여주면서 위 "쓰기 실패"와 같은 작은 배너만 띄운다. 멀쩡히
    보고 있던 화면을 전체 화면 에러로 덮어씌우지 않는다 — 이미 채워진 캐시가 있는 한
    "최초 부트스트랩 실패" 취급을 하지 않는다.
- 레시피 캐시 쓰기 실패는 위 전역 배너 대상에서 뺀다 — 캐시일 뿐이라 잃어도 다시 열면
  AI가 다시 만들어 주므로 치명적이지 않다.

## 구현자에게 남기는 것

- 가족 코드의 정확한 문자셋/구분자 포맷, 재조회 디바운스 간격(예: 포커스 복귀 후
  10~30초 이내 중복 호출 무시).
- `lib/db/schema.ts` 작성 후 Drizzle 마이그레이션 생성/적용 커맨드를 `package.json`
  스크립트로 추가할지(`db:generate`, `db:migrate` 등).
- 새 의존성: `drizzle-orm`, `@neondatabase/serverless`, devDependency로 `drizzle-kit`.
  `.env.example`에 `DATABASE_URL=` 추가. 배포 환경(서버리스 함수로 돌릴지, 상시 구동
  서버로 돌릴지)이 아직 정해지지 않았으므로 `pg`의 상시 커넥션 풀 대신
  `@neondatabase/serverless`(HTTP 기반, 요청마다 커넥션을 새로 맺고 끝남)를 쓴다 — 이
  드라이버는 서버리스 함수에서도, 상시 구동 Node 서버에서도 똑같이 잘 동작해서 나중에
  배포 방식이 정해져도 바꿀 필요가 없다. (우리 트래픽 규모에서 커넥션 풀의 성능 이점은
  의미가 없다.)
- 전역 "동기화 안 됨" 배너의 정확한 문구/위치(`components/AppFrame.tsx` 상단 등).
- 가족 코드 온보딩 화면의 정확한 Astryx 컴포넌트 선택(세그먼트/탭, 코드 입력 필드)은
  구현 시 `astryx search`/`astryx component`로 확인.
- "기존 코드로 참여하기"에서 이 기기의 기존 로컬 데이터가 "의미 있는 변경"인지 판단하는
  기준(완전히 기본값과 같으면 확인 없이 진행해도 됨) — 정확한 판단 로직은 구현 중 정한다.
- `recipe_cache`의 `MAX_CACHED`(60개) 상한을 서버/클라이언트 중 어디서 자를지.
