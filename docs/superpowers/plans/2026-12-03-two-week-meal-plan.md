# 2주치 식단 + 카드 배너 전환 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 식단표가 "이번 주"에 더해 "다음 주"까지 정확히 2장을 보여주고, 카드 배너처럼 좌우 스와이프(+ 점 페이지네이션)로 전환한다. "골라서/전체 다시 짜기"와 "장보기 목록"은 항상 지금 보고 있는 주에만 적용된다. 할 일 목록(`lib/todo.ts`)은 원래부터 주 단위가 아니므로 변경하지 않는다.

**Architecture:** DB(`household_meal_plans`)는 이미 `(householdId, weekStart)` 복합키라 변경 불필요. 클라이언트의 `mealPlanStore`(`createSyncedStore`, 단일 블롭)를 `reference_recipes`/`todo.ts`와 동일한 "행 단위 모듈 클로저 캐시"(`Record<weekStart, GeneratedPlan>`)로 교체한다. 부트스트랩이 이번 주/다음 주 두 행을 함께 내려준다. 화면은 `Carousel`(`hasSnap={useSnapPaging()}`) + `Pagination(variant="dots")`로 전환하고, 각 카드는 `ResizeObserver`로 측정한 폭을 가져 정확히 한 화면에 한 장만 보이게 한다. 지금 보고 있는 카드는 `scrollsnapchange` 이벤트(미지원 브라우저는 `IntersectionObserver` 폴백)로 추적한다.

**Tech Stack:** Next.js (App Router), Drizzle ORM + Postgres, Zod, Vitest, Astryx 디자인 시스템(`@astryxdesign/core`), React 19.

**Spec:** `docs/superpowers/specs/2026-12-03-two-week-meal-plan-design.md`

## Global Constraints

- 날짜는 전부 `YYYY-MM-DD` 로컬 ISO 문자열.
- Astryx 컴포넌트만 사용한다. `<div>` 금지, 하드코딩 hex/px 금지(측정된 캐러셀 폭을 컴포넌트의 `width` 숫자 prop에 넘기는 것은 토큰 우회가 아니라 반응형 레이아웃 값이라 허용 — AGENTS.md의 "no raw hex/px"는 디자인 매직 넘버를 막는 규칙이다).
- `new Date(isoString)`로 날짜 문자열을 직접 파싱하지 않는다(UTC로 해석돼 타임존에 따라 하루 밀릴 수 있음) — 항상 `parseLocalIso`/`mondayOf`처럼 연-월-일을 분해해 로컬 `Date`를 만드는 기존 패턴을 따른다.
- 이 코드베이스는 `app/api/household/**` 라우트와 `components/**`에 자동 테스트 전례가 없다(기존 계획 문서들에서 확인됨). 그 부분은 타입 체크 + `npm run build` + 수동 확인으로 검증하고, 새 테스트는 순수 함수(`lib/**`)에만 추가한다.
- `household_meal_plans`/`PUT /api/household/meal-plan`/`HouseholdMealPlanBodySchema`는 이미 주 단위 row라 **변경하지 않는다**.

## Review Focus

- "다음 주" 카드에 아직 식단이 없을 때(샘플 데이터 상태) "골라서/전체 다시 짜기"를 누르면 그 카드(다음 주)만 생성되고 "이번 주" 카드는 그대로인지.
- 스와이프 중(아직 snap 되기 전)에는 이전 `activeIndex`가 유지되어, 장보기 목록 버튼이 전환 애니메이션 중간에 잘못된 주를 가리키지 않는지(스냅이 끝나야 바뀌는 것은 의도된 지연).
- 부트스트랩이 "다음 주" 행이 아직 없을 때(한 번도 생성한 적 없음) `mealPlans` 배열에 그 주가 아예 빠져도 화면이 깨지지 않고 샘플 데이터로 보이는지.
- `생성 → PUT 실패`(네트워크 끊김) 상황에서 캐시는 낙관적으로 새 식단을 유지하고 전역 동기화 배너(`useSyncFailed`)만 뜨는지(이 메일플랜 저장 실패가 "식단을 짜지 못했어요" 에러로 잘못 표시되지 않아야 함 — AI 호출 자체는 성공했으므로).
- Safari/Firefox(`scrollsnapchange` 미지원)에서 `IntersectionObserver` 폴백으로도 점 페이지네이션과 장보기 목록 대상이 스와이프에 맞춰 바뀌는지.

---

### Task 1: `lib/age.ts` — 공유 날짜 유틸 추가

**Files:**
- Modify: `lib/age.ts`
- Create: `lib/age.test.ts`

**Interfaces:**
- Produces: `export function addDays(date: Date, days: number): string`, `export function parseLocalIso(iso: string): Date` — Task 2/3/7이 사용.

- [ ] **Step 1: `lib/age.test.ts`에 실패하는 테스트 작성**

```ts
import {describe, expect, it} from 'vitest';
import {addDays, parseLocalIso} from './age';

describe('addDays', () => {
  it('adds days and formats as local YYYY-MM-DD', () => {
    expect(addDays(new Date(2026, 11, 1), 7)).toBe('2026-12-08');
  });
  it('rolls over a month boundary', () => {
    expect(addDays(new Date(2026, 11, 28), 5)).toBe('2027-01-02');
  });
});

describe('parseLocalIso', () => {
  it('parses to local midnight on the given calendar date (no UTC shift)', () => {
    const date = parseLocalIso('2026-12-01');
    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(11);
    expect(date.getDate()).toBe(1);
  });
});
```

- [ ] **Step 2: 테스트 실행해서 실패 확인**

Run: `npm test -- lib/age`
Expected: FAIL (`addDays`/`parseLocalIso`가 export되지 않음)

- [ ] **Step 3: `lib/age.ts`에 구현 추가**

`lib/meal-plan.ts`에 있던 `addDays`(지금은 파일 내부 비공개 함수)를 그대로 옮긴다. `parseLocalIso`는 `mondayOf`가 이미 쓰는 "`split('-').map(Number)` 후 `new Date(y, m-1, d)`" 패턴을 함수로 뽑은 것.

- [ ] **Step 4: 테스트 실행해서 통과 확인**

Run: `npm test -- lib/age`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/age.ts lib/age.test.ts
git commit -m "feat: add addDays/parseLocalIso date helpers"
```

---

### Task 2: `lib/sample-data.ts` — `buildSampleWeek`이 명시적 weekStart를 받도록 변경

**Files:**
- Modify: `lib/sample-data.ts`

**Interfaces:**
- Consumes: `parseLocalIso`(Task 1)
- Produces: `export function buildSampleWeek(weekStartIso: string): DayPlan[]` (기존 시그니처 `(todayIso: string | null)`를 대체) — Task 3(간접) · Task 7이 사용.

이 파일엔 테스트 전례가 없으므로(기존에도 없었음) 새 테스트는 추가하지 않는다. 검증은 Task 7의 빌드로 한다.

- [ ] **Step 1: 시그니처 변경**

"오늘이 아직 없으면 폴백 날짜를 쓴다"는 처리를 호출자(Task 7의 `app/page.tsx`)로 옮긴다. 함수 본문은 `mondayOf(todayIso ?? fallback)` 대신 `parseLocalIso(weekStartIso)`로 시작하고, 나머지(7일 순회해 `date` 채우기)는 그대로 둔다. 기존 주석(72-63행 근처, "서버 렌더에서는…" 설명)도 "weekStart는 호출자가 이미 계산해 넘긴다"로 갱신한다.

- [ ] **Step 2: Commit**

```bash
git add lib/sample-data.ts
git commit -m "feat: make buildSampleWeek take an explicit weekStart"
```

---

### Task 3: `lib/meal-plan.ts` — 주 단위 모듈 캐시로 교체

**Files:**
- Modify: `lib/meal-plan.ts`
- Create: `lib/meal-plan.test.ts`

**Interfaces:**
- Consumes: `addDays`/`parseLocalIso`(Task 1), `householdFetch`/`reportSyncFailure`/`reportSyncSuccess`(`lib/household-client.ts`, 기존)
- Produces:
  ```ts
  export type GeneratedPlan = {days: DayPlan[]; tip: string; warnings: string[]; createdAt: string}; // 변경 없음
  export type MealTarget = {weekday: Weekday; slot: SlotKey}; // 변경 없음
  export function buildAnchoredDays(days: {weekday: Weekday; breakfast: Meal; dinner: Meal}[], weekStart: string): DayPlan[];
  export function mergeReplacements(days: DayPlan[], replacements: MealReplacement[]): DayPlan[];
  export function readMealPlan(weekStart: string): GeneratedPlan | null;
  export function useMealPlan(weekStart: string): GeneratedPlan | null;
  export function hydrateMealPlans(plans: GeneratedPlan[]): void;
  export function useGenerateMealPlan(): {
    generate(weekStart: string): Promise<boolean>;
    regenerate(targets: MealTarget[], weekStart: string): Promise<boolean>;
    isGenerating: boolean;
    error: string | null;
  };
  ```
  `mealPlanStore`와 `mondayOf` 재노출은 삭제한다(`mondayOf` 재노출은 외부에서 쓰는 곳이 없음 — `grep -rn "from '@/lib/meal-plan'"` 확인 완료). Task 4(부트스트랩)가 `hydrateMealPlans`를, Task 7(`app/page.tsx`)이 전부를 사용한다.

- [ ] **Step 1: `lib/meal-plan.test.ts`에 실패하는 테스트 작성**

```ts
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  buildAnchoredDays,
  hydrateMealPlans,
  mergeReplacements,
  readMealPlan,
  useGenerateMealPlan,
  type GeneratedPlan,
} from './meal-plan';
import {renderHook, act} from '@testing-library/react'; // Step 1-1 참고

const HOUSEHOLD_CODE_KEY = 'eunbin-meal:household-code:v1';
function stubHouseholdCode(code: string | null) {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (k === HOUSEHOLD_CODE_KEY ? code : null),
    setItem: () => {},
    removeItem: () => {},
  });
}

describe('buildAnchoredDays', () => {
  it('fills in dates sequentially from weekStart, Monday through Sunday', () => {
    const aiDays = ['월', '화', '수', '목', '금', '토', '일'].map(weekday => ({
      weekday: weekday as 'Weekday',
      breakfast: {menu: 'a', sides: []},
      dinner: {menu: 'b', sides: []},
    }));
    const result = buildAnchoredDays(aiDays as never, '2026-12-07');
    expect(result.map(d => d.date)).toEqual([
      '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13',
    ]);
  });
});

describe('mergeReplacements', () => {
  it('replaces only the targeted weekday+slot and leaves the rest untouched', () => {
    const days: GeneratedPlan['days'] = [
      {weekday: '월', date: '2026-12-07', breakfast: {menu: 'a', sides: []}, dinner: {menu: 'b', sides: []}},
      {weekday: '화', date: '2026-12-08', breakfast: {menu: 'c', sides: []}, dinner: {menu: 'd', sides: []}},
    ];
    const result = mergeReplacements(days, [{weekday: '월', slot: 'dinner', menu: 'new', sides: ['x']}]);
    expect(result[0].dinner).toEqual({menu: 'new', sides: ['x']});
    expect(result[0].breakfast).toEqual({menu: 'a', sides: []});
    expect(result[1]).toEqual(days[1]);
  });
});

describe('hydrateMealPlans / readMealPlan', () => {
  it('keys the cache by each plan\'s days[0].date and keeps weeks independent', () => {
    const planA: GeneratedPlan = {days: [{weekday: '월', date: '2026-12-07', breakfast: {menu: 'a', sides: []}, dinner: {menu: 'b', sides: []}}], tip: '', warnings: [], createdAt: 'x'};
    const planB: GeneratedPlan = {...planA, days: [{...planA.days[0], date: '2026-12-14'}]};
    hydrateMealPlans([planA, planB]);
    expect(readMealPlan('2026-12-07')).toEqual(planA);
    expect(readMealPlan('2026-12-14')).toEqual(planB);
    expect(readMealPlan('2026-12-21')).toBeNull();
  });
});
```

- [ ] **Step 1-1: 훅 테스트 의존성 확인**

`useGenerateMealPlan`은 React 훅(내부에 `useState`)이라 컴포넌트 밖에서 직접 호출할 수 없다. 이 프로젝트엔 `@testing-library/react` 같은 훅 테스트 도구가 없다(package.json 확인 완료). **새 의존성을 추가하지 않는다** — 대신 `generate`/`regenerate`의 네트워크 흐름(AI 호출 → `saveMealPlan`)은 테스트하지 않고, 위 테스트처럼 그 흐름이 의존하는 순수 함수(`buildAnchoredDays`, `mergeReplacements`)와 캐시 함수(`hydrateMealPlans`/`readMealPlan`)만 테스트한다. 위 테스트 블록에서 `renderHook`/`@testing-library/react` import 줄은 **지운다** — 실제로 작성할 테스트 파일에는 포함하지 않는다(이 단계 설명을 위해서만 적어 둔 것).

- [ ] **Step 2: 테스트 실행해서 실패 확인**

Run: `npm test -- lib/meal-plan.test`
Expected: FAIL (`buildAnchoredDays`/`mergeReplacements`/`hydrateMealPlans` 미존재)

- [ ] **Step 3: `lib/meal-plan.ts` 재작성**

- `mealPlanStore = createSyncedStore(...)`와 `export {mondayOf}` 삭제.
- `buildAnchoredDays`/`mergeReplacements`를 export(기존 `generate`/`regenerate` 안에 인라인이던 로직을 그대로 뽑은 것).
- `reference-recipe.ts`와 동일한 모듈 클로저 캐시(`EMPTY`, `cache`, `listeners`, `notify`/`subscribe`)를 추가하고 `readMealPlan`/`useMealPlan`/`hydrateMealPlans`를 그 위에 구현.
- 비공개 `saveMealPlan(plan: GeneratedPlan): void`: `cache = {...cache, [plan.days[0].date]: plan}` 낙관적 갱신 후 `notify()`, 그 다음 `householdFetch('/api/household/meal-plan', {method:'PUT', ...})`를 실패해도 되돌리지 않고 `reportSyncSuccess`/`reportSyncFailure`만 호출(synced-store.ts의 `putToServer`와 동일 계약, 디바운스 없음).
- `useGenerateMealPlan`의 `generate`/`regenerate`는 Interfaces 블록의 시그니처(`weekStart` 매개변수 추가)로 바꾸고, 본문은 `buildAnchoredDays`/`mergeReplacements`/`saveMealPlan`/`readMealPlan`을 쓰도록 고친다(날짜 앵커는 `weekStart`, 나이 계산용 `today`는 지금처럼 항상 실제 오늘).

- [ ] **Step 4: 테스트 실행해서 통과 확인**

Run: `npm test -- lib/meal-plan.test`
Expected: PASS

- [ ] **Step 5: 타입 체크**

Run: `npx tsc --noEmit`
Expected: 에러 없음(이 시점엔 아직 호출자(`app/page.tsx` 등)를 안 고쳤으므로 **이 파일 자체**에선 에러가 없어야 하고, 호출자 쪽 에러는 Task 6/7에서 해소된다 — 전체 에러 없음을 요구하지 않고 `lib/meal-plan.ts` 관련 에러가 없는지만 확인)

- [ ] **Step 6: Commit**

```bash
git add lib/meal-plan.ts lib/meal-plan.test.ts
git commit -m "feat: key meal plans by week in a row-based client cache"
```

---

### Task 4: 부트스트랩 — 이번 주 + 다음 주 둘 다 반환

**Files:**
- Modify: `app/api/household/bootstrap/route.ts`
- Modify: `lib/household-bootstrap.ts`

**Interfaces:**
- Consumes: `addDays`(Task 1), `hydrateMealPlans`(Task 3)
- Produces: 부트스트랩 응답 필드를 `mealPlan: HouseholdMealPlanBody | null` → `mealPlans: HouseholdMealPlanBody[]`로 변경.

라우트/부트스트랩 모듈 모두 자동 테스트 전례가 없으므로(Global Constraints) 검증은 타입 체크 + 수동 확인.

- [ ] **Step 1: `app/api/household/bootstrap/route.ts` 수정**

`import {and, eq}` → `import {and, eq, inArray}`로, `import {mondayOf, toLocalIso}` → `import {addDays, mondayOf, toLocalIso}`로 바꾼다. `weekStart` 단일 변수 대신:

```ts
const monday = mondayOf(today);
const weekStarts = [toLocalIso(monday), addDays(monday, 7)];
```

그리고 `mealPlanRows` 쿼리의 `eq(householdMealPlans.weekStart, weekStart)`를 `inArray(householdMealPlans.weekStart, weekStarts)`로 바꾼다. 응답 구성에서:

```ts
const mealPlans = mealPlanRows.map(row => row.data as HouseholdMealPlanBody);
// ...
return Response.json({ok: true, settings, ingredients, mealPlans, referenceRecipes: responseReferenceRecipes, recipeCache: responseRecipeCache, todos: responseTodos});
```

(`const mealPlan = ...?? null;` 줄은 삭제)

- [ ] **Step 2: `lib/household-bootstrap.ts` 수정**

`import {mealPlanStore} from './meal-plan';` → `import {hydrateMealPlans} from './meal-plan';`. `HouseholdBootstrapResponse` 타입의 `mealPlan: HouseholdMealPlanBody | null` → `mealPlans: HouseholdMealPlanBody[]`. `const mealPlanVersion = mealPlanStore.snapshotVersion();` 줄 삭제. `mealPlanStore.hydrate(data.mealPlan, mealPlanVersion);` → `hydrateMealPlans(data.mealPlans);`로 교체(다른 스토어의 `snapshotVersion`/`hydrate(..., version)` 호출은 그대로 둔다).

- [ ] **Step 3: 타입 체크**

Run: `npx tsc --noEmit`
Expected: 에러 없음

- [ ] **Step 4: Commit**

```bash
git add app/api/household/bootstrap/route.ts lib/household-bootstrap.ts
git commit -m "feat: bootstrap this week and next week's meal plans together"
```

---

### Task 5: `ShoppingListDialog`에 주 라벨 추가

**Files:**
- Modify: `components/ShoppingListDialog.tsx`

**Interfaces:**
- Produces: `ShoppingListDialog` props에 `weekLabel?: string`(기본값 `'이번 주'`) 추가 — Task 7이 `weekLabel={activeLabel}`로 사용.

- [ ] **Step 1: 제목을 동적으로 바꾼다**

`const TITLE = '이번 주 장보기 목록';` 상수를 지우고, `ShoppingListDialog` 컴포넌트 안에서 `const title = `${weekLabel ?? '이번 주'} 장보기 목록`;`로 계산해 두 군데(`BottomSheet label`/`Heading`, `DialogHeader title`)에서 `TITLE` 대신 `title`을 쓴다.

- [ ] **Step 2: Commit**

```bash
git add components/ShoppingListDialog.tsx
git commit -m "feat: let ShoppingListDialog's title follow the viewed week"
```

---

### Task 6: `app/ingredients/page.tsx` — generate 호출에 주 전달

**Files:**
- Modify: `app/ingredients/page.tsx`

**Interfaces:**
- Consumes: `mondayOf`/`toLocalIso`(`@/lib/date`), `generate(weekStart)`(Task 3)

- [ ] **Step 1: import와 호출부 수정**

`import {useGenerateMealPlan} from '@/lib/meal-plan';` 아래에 `import {mondayOf, toLocalIso} from '@/lib/date';` 추가. `handleGenerate` 안의 `await generate()`를 `await generate(toLocalIso(mondayOf(toLocalIso(new Date()))))`로 바꾼다(이 화면엔 "보고 있는 주" 개념이 없으므로 항상 실제 이번 주).

- [ ] **Step 2: 타입 체크**

Run: `npx tsc --noEmit`
Expected: 에러 없음

- [ ] **Step 3: Commit**

```bash
git add app/ingredients/page.tsx
git commit -m "fix: pass this week's start to generate() from the ingredients page"
```

---

### Task 7: `app/page.tsx` — 카드 배너 스와이프 UI

**Files:**
- Modify: `app/page.tsx`

**Interfaces:**
- Consumes: `useMealPlan`/`useGenerateMealPlan`/`MealTarget`(Task 3), `buildSampleWeek(weekStartIso)`(Task 2), `ShoppingListDialog`의 `weekLabel`(Task 5), `addDays`/`mondayOf`/`toLocalIso`(`@/lib/date`)

기존 `WeeklyPlanPage`의 본문 대부분(배너, 생성 버튼 그룹, `WeekColumnHeader`, `DayRow`, `MealCell`)은 그대로 두되, 한 주 전체를 `WeekCard`라는 하위 컴포넌트로 옮기고 `WeeklyPlanPage`는 그 두 장을 `Carousel`로 감싼다.

- [ ] **Step 1: 최상단 상수/weekStarts 계산**

```ts
const SSR_FALLBACK_TODAY = '2026-11-09'; // 기존 lib/sample-data.ts에 있던 값 그대로 이전
const WEEK_LABELS = ['이번 주', '다음 주'] as const;
```

```ts
const weekStarts = useMemo(() => {
  const monday = mondayOf(today ?? SSR_FALLBACK_TODAY);
  return [toLocalIso(monday), addDays(monday, 7)] as const;
}, [today]);
```

- [ ] **Step 2: 캐러셀 폭 측정 + 활성 인덱스 추적**

```ts
const carouselRootRef = useRef<HTMLDivElement | null>(null);
const carouselHandleRef = useRef<CarouselHandle>(null);
const snapPaging = useSnapPaging();
const [pageWidth, setPageWidth] = useState(0);
const [activeIndex, setActiveIndex] = useState(0);

useEffect(() => {
  const root = carouselRootRef.current;
  if (!root) return;
  const ro = new ResizeObserver(entries => {
    const width = entries[0]?.contentRect.width;
    if (width) setPageWidth(Math.round(width));
  });
  ro.observe(root);
  return () => ro.disconnect();
}, []);

useEffect(() => {
  const root = carouselRootRef.current;
  // Carousel의 ref는 바깥 root에 붙는다(버튼은 Layer로 포탈되므로 DOM 자식이 아님) —
  // 실제 스크롤 컨테이너는 root의 유일한 직계 자식이다. 캐러셀이 onIndexChange 같은
  // prop을 제공하지 않아 DOM에서 직접 추적한다(modern-web-guidance의
  // scroll-snap-state-sync 가이드: scrollsnapchange 우선, 미지원 시 IntersectionObserver).
  const scroller = root?.firstElementChild as HTMLElement | undefined;
  if (!scroller) return;

  const indexOf = (el: Element | null | undefined) =>
    el ? Array.prototype.indexOf.call(scroller.children, el) : -1;

  if ('onscrollsnapchange' in scroller) {
    const onSnapChange = (event: Event) => {
      const idx = indexOf((event as Event & {snapTargetInline?: Element | null}).snapTargetInline);
      if (idx >= 0) setActiveIndex(idx);
    };
    scroller.addEventListener('scrollsnapchange', onSnapChange);
    return () => scroller.removeEventListener('scrollsnapchange', onSnapChange);
  }

  const observer = new IntersectionObserver(
    entries => {
      const visible = entries.find(e => e.isIntersecting && e.intersectionRatio >= 0.5);
      if (visible) {
        const idx = indexOf(visible.target);
        if (idx >= 0) setActiveIndex(idx);
      }
    },
    {root: scroller, threshold: 0.5},
  );
  Array.from(scroller.children).forEach(child => observer.observe(child));
  return () => observer.disconnect();
}, []);
```

`CarouselHandle`은 `@astryxdesign/core/Carousel`에서, `useSnapPaging`은 `@astryxdesign/core/SnapPaging`에서 import.

- [ ] **Step 3: `WeeklyPlanPage`의 return을 재구성**

```tsx
<VStack gap={4}>
  <VStack gap={2}>
    <Carousel
      ref={carouselRootRef}
      handleRef={carouselHandleRef}
      gap={0}
      hasEdgeFade={false}
      hasSnap={snapPaging}
      aria-label="주간 식단 페이지">
      {weekStarts.map((weekStart, i) => (
        <VStack key={weekStart} width={pageWidth > 0 ? pageWidth : '100%'} gap={4}>
          <WeekCard
            weekStart={weekStart}
            weekLabel={WEEK_LABELS[i]}
            today={today}
            hasFridge={hasFridge}
            onOpenMeal={(meal, when) => setOpenMeal({meal, when})}
          />
        </VStack>
      ))}
    </Carousel>
    <Center>
      <Pagination
        variant="dots"
        page={activeIndex + 1}
        totalPages={weekStarts.length}
        onChange={page => carouselHandleRef.current?.scrollTo(page - 1)}
        label="주 선택"
      />
    </Center>
  </VStack>

  <Button
    label={bulkFetchStatus ? `장보기 목록 레시피 불러오는 중 (${bulkFetchStatus.done}/${bulkFetchStatus.total})` : `${WEEK_LABELS[activeIndex]} 장보기 목록`}
    variant="secondary"
    width="100%"
    icon={bulkFetchStatus ? <Spinner size="sm" /> : <Icon icon={ShoppingCartIcon} />}
    onClick={() => setIsShoppingListOpen(true)}
  />
  <Button label="할 일" variant="secondary" width="100%" icon={<Icon icon={ClipboardDocumentListIcon} />} onClick={() => setIsTodoOpen(true)} />

  <ShoppingListDialog
    isOpen={isShoppingListOpen}
    onOpenChange={setIsShoppingListOpen}
    days={useMealPlan(weekStarts[activeIndex])?.days ?? buildSampleWeek(weekStarts[activeIndex])}
    weekLabel={WEEK_LABELS[activeIndex]}
  />
  <TodoDialog isOpen={isTodoOpen} onOpenChange={setIsTodoOpen} />
  <RecipeDialog open={openMeal} onClose={() => setOpenMeal(null)} />
  <NoIngredientsDialog isOpen={isNoIngredientsOpen} onOpenChange={setIsNoIngredientsOpen} actionLabel="재료 추가하러 가기" onAction={() => router.push('/ingredients')} />
</VStack>
```

(`useMealPlan`은 훅이라 JSX 표현식 안에서 직접 호출할 수 없다 — 실제 구현에서는 `const activeDays = useMealPlan(weekStarts[activeIndex])?.days ?? buildSampleWeek(weekStarts[activeIndex]);`로 return 위에서 미리 계산해 `days={activeDays}`로 넘긴다.)

`isNoIngredientsOpen`/`openMeal`/`isShoppingListOpen`/`isTodoOpen`/`hasFridge`/`bulkFetchStatus`는 기존 `WeeklyPlanPage` 최상단에 있던 state/함수를 그대로 둔다(두 카드가 공유).

- [ ] **Step 4: `WeekCard` 컴포넌트 작성**

기존 `WeeklyPlanPage` 본문 중 "식단 범위 헤딩 ~ 요일별 Grid"에 해당하는 부분(`range`/`Banner`/생성 버튼 그룹/`WeekColumnHeader`/`DayRow` 목록/`isSelecting` 아래쪽 버튼)을 그대로 옮기되:

- `const plan = useMealPlan(weekStart);`로 식단을 구독(기존 `mealPlanStore.useValue()` 대체).
- `const week = plan?.days ?? buildSampleWeek(weekStart);` (기존 `buildSampleWeek(today)` 대체).
- `const {generate, regenerate, isGenerating, error} = useGenerateMealPlan();`과 `isSelecting`/`selected`/`lastReplaced`는 이 컴포넌트 안의 로컬 state로 둔다(두 `WeekCard`가 동시에 마운트돼 있으므로 서로 state가 섞이지 않는다).
- `handleGenerate`는 `generate(weekStart)`를, `handleRegenerateSelected`는 `regenerate(targets, weekStart)`를 호출(기존 `generate()`/`regenerate(targets)`에서 인자만 추가).
- 헤딩(`<Heading level={2}>{range}</Heading>`) 바로 위에 `<Text type="label" color="secondary">{weekLabel}</Text>`를 한 줄 추가해 "이번 주"/"다음 주" 표시.
- 끼니를 눌렀을 때(`onOpenMeal`)는 prop으로 받은 `onOpenMeal(meal, when)`을 호출(기존처럼 로컬 `setOpenMeal` 대신 부모 콜백).
- `hasFridge`는 prop으로 받는다(부모가 소유한 함수를 그대로 호출).

Props 시그니처:

```ts
function WeekCard({
  weekStart,
  weekLabel,
  today,
  hasFridge,
  onOpenMeal,
}: {
  weekStart: string;
  weekLabel: string;
  today: string | null;
  hasFridge: () => boolean;
  onOpenMeal: (meal: Meal, when: string) => void;
}): JSX.Element
```

`WeekColumnHeader`/`DayRow`/`MealCell`/`targetKey`/`formatMonthDay`/`formatCreatedAt` 등 기존 모듈 스코프 헬퍼는 그대로 둔다(수정 불필요).

- [ ] **Step 5: `npm run build` 실행**

Run: `npm run build`
Expected: 빌드 성공(타입 에러 없음)

- [ ] **Step 6: 수동 확인**

Run: `npm run dev`. 확인 항목:
- 좌우로 스와이프하면 "이번 주" ↔ "다음 주" 카드가 한 장씩 전환되고, 점 페이지네이션이 따라 바뀜.
- "다음 주" 카드에서 "AI로 식단 짜기"를 누르면 다음 주만 바뀌고 이번 주는 그대로.
- "골라서 다시 짜기"로 다음 주의 특정 끼니만 바꿔도 이번 주는 그대로.
- 다음 주 카드를 보고 있을 때 "장보기 목록" 버튼 라벨이 "다음 주 장보기 목록"으로 바뀌고, 다이얼로그 내용도 다음 주 메뉴 기준.
- "할 일" 목록은 스와이프와 무관하게 그대로(필터 없음).
- 새로고침 후에도 두 주 모두(이미 생성한 적 있다면) 유지됨(household 동기화 확인).
- Safari(또는 Firefox) 등 `scrollsnapchange` 미지원 브라우저에서도(`IntersectionObserver` 폴백 경로) 스와이프에 맞춰 점 페이지네이션과 장보기 목록 대상 주가 바뀌는지.

- [ ] **Step 7: Commit**

```bash
git add app/page.tsx
git commit -m "feat: swipe between this week and next week's meal plan cards"
```
