# 2주치 식단 + 카드 배너 전환 — 설계 문서

## 의도 / 왜

지금은 식단표가 "이번 주" 한 주만 보인다. 다음 주 식단도 미리 짜 둘 수 있게 하고, 화면은 카드 배너처럼 좌우로 스와이프해 "이번 주" ↔ "다음 주"를 전환하게 한다. 식단 짜기(골라서/전체)는 항상 지금 보고 있는 주에만 적용되어야 하고, 장보기 목록도 보고 있는 주를 따라가야 한다. 할 일 목록은 원래부터 특정 주에 묶여 있지 않으므로(사용자가 직접 입력한 "할 일 + 해야 할 날짜"의 flat 목록, `lib/todo.ts`) 그대로 둔다.

## 목표 (Goals)

- 항상 정확히 2장: "이번 주"(오늘이 속한 주), "다음 주"(그 다음 주).
- 카드를 좌우로 스와이프(또는 버튼/점 페이지네이션)로 전환.
- "골라서 다시 짜기"/"전체 다시 짜기"는 지금 보고 있는 카드의 주에만 적용.
- "이번 주 장보기 목록" 버튼/다이얼로그는 지금 보고 있는 카드의 주 데이터를 사용 (제목도 "이번 주"/"다음 주"로 바뀜).
- "할 일" 목록은 지금처럼 전체 기간(두 주를 포함해 그 이상도) 그대로 유지 — 변경 없음.
- 두 주 모두 household 서버에 영속화되고 가족 간 동기화된다 (DB는 이미 주 단위 row라 스키마 변경 없음).

## 비목표 (Non-goals)

- 3주 이상 미리 보기 / 과거 주 보기.
- 할 일을 주 단위로 필터링하는 기능 추가.
- 장보기 체크(`checkedStore`)를 주별로 분리하는 것 — 지금처럼 전체 다시 짜기 시 전부 초기화되는 전역 동작을 유지.

## 제약 (Constraints)

- `household_meal_plans` 테이블은 이미 `(householdId, weekStart)` 복합키라 여러 주가 동시에 쌓인다 — **DB 마이그레이션 불필요**.
- `PUT /api/household/meal-plan`은 이미 body의 `days[0].date`로 weekStart를 계산해 upsert한다 — **라우트 변경 불필요**.
- Astryx 컴포넌트만 사용 (`<div>` 금지, 하드코딩 hex/px 금지). 스와이프는 `Carousel` + `useSnapPaging` + `Pagination(variant="dots")` 조합으로 구현한다 (astryx 검색으로 확인된 정식 컴포넌트).
- 날짜는 전부 `YYYY-MM-DD` 로컬 ISO 문자열.

## 검토한 방식 (Approaches)

### 클라이언트 식단 캐시 구조
1. **행 단위 모듈 캐시**(`reference_recipes`/`todo.ts`와 동일 패턴), `Record<weekStart, GeneratedPlan>` — **채택**. DB가 이미 주 단위 row라 자연스럽게 맞고, 각 주를 독립적으로 PUT할 수 있다.
2. 기존 `createSyncedStore`(단일 블롭)를 그대로 쓰고 캐시 전체를 통째로 PUT — 기각. 서버 라우트가 한 번에 한 주짜리 body만 받으므로 불필요하게 맞지 않고, synced-store의 디바운스/dirty-가드는 "주마다 명시적 저장"에는 과한 장치다.

### 스와이프 UI
1. **`Carousel`(hasSnap=`useSnapPaging()`) + `Pagination(variant="dots")`, 각 카드는 `ResizeObserver`로 측정한 폭을 `Card width={px}`에 넣어 정확히 한 화면에 한 장만 보이게 함** — **채택**. Astryx의 공식 캐러셀/페이지네이션 컴포넌트 조합이고, 공식 블록 예제(`CarouselSnapPaging`)도 아이템에 명시적 `width`를 준다 — 우리는 그 값을 하드코딩 대신 측정해서 반응형으로 채운다.
2. 커스텀 터치 이벤트로 직접 스와이프 구현 — 기각. Astryx 컴포넌트가 이미 제공하는 걸 재발명하는 것.
- 지금 보고 있는 카드 인덱스 감지: `IntersectionObserver`(threshold 0.5)로 추적 — Modern Web Guidance의 `scroll-snap-state-sync` 가이드가 1순위로 권하는 `scrollsnapchange` 이벤트는 실제 브라우저 검증에서 이 캐러셀의 버튼 기반 스크롤에 한해 `snapTargetInline`이 한 박자 어긋난 값을 보고해 제외했다(최종 리뷰에서 확인, `docs/superpowers/plans/2026-12-03-two-week-meal-plan.md` 실행 기록 참고).

## 결정된 설계

### `lib/meal-plan.ts` — `mealPlanStore`(createSyncedStore) 제거, 행 단위 캐시로 교체

```ts
export type GeneratedPlan = {days: DayPlan[]; tip: string; warnings: string[]; createdAt: string}; // 변경 없음, days[0].date가 곧 weekStart

export function useMealPlan(weekStart: string): GeneratedPlan | null;   // useSyncExternalStore 기반 구독
export function readMealPlan(weekStart: string): GeneratedPlan | null; // 컴포넌트 밖에서도
export function hydrateMealPlans(plans: GeneratedPlan[]): void;        // 부트스트랩 전용, 캐시 통째 교체
// saveMealPlan은 모듈 내부 전용: 캐시 낙관적 갱신 + householdFetch PUT(실패 시 reportSyncFailure, 성공 시 reportSyncSuccess — synced-store.ts의 putToServer와 동일한 계약, 단 디바운스 없음)

export function useGenerateMealPlan(): {
  generate(weekStart: string): Promise<boolean>;
  regenerate(targets: MealTarget[], weekStart: string): Promise<boolean>;
  isGenerating: boolean;
  error: string | null;
};
```

`generate`/`regenerate`는 AI 호출에 쓰는 `today`(나이 계산용, 항상 실제 오늘)와 식단 날짜를 앵커하는 `weekStart`(호출자가 넘기는, 보고 있는 카드의 월요일)를 분리한다. 생성된 7일의 `date`는 `addDays(parseLocalIso(weekStart), i)`로 계산한다(`addDays`/`parseLocalIso`를 `lib/age.ts`로 옮겨 공유).

### `lib/age.ts` 추가

```ts
export function addDays(date: Date, days: number): string; // lib/meal-plan.ts에서 이동
export function parseLocalIso(iso: string): Date;          // 'YYYY-MM-DD' → 로컬 자정 Date (new Date(iso)의 UTC 파싱 타임존 버그 방지)
```

### `lib/sample-data.ts`

`buildSampleWeek(todayIso: string | null)` → `buildSampleWeek(weekStartIso: string)`로 시그니처 변경. "오늘이 아직 없으면 폴백" 처리는 호출자(`app/page.tsx`)가 `mondayOf(today ?? FALLBACK)`로 미리 계산해 넘긴다.

### 부트스트랩 — 두 주 모두 반환

- `app/api/household/bootstrap/route.ts`: `weekStart` 하나 대신 `thisWeekStart`/`nextWeekStart`(= `addDays(mondayOf(today), 7)`) 둘 다 계산해 `inArray(householdMealPlans.weekStart, [thisWeekStart, nextWeekStart])`로 조회. 응답 필드를 `mealPlan: HouseholdMealPlanBody | null` → `mealPlans: HouseholdMealPlanBody[]`로 변경(행 그대로 배열).
- `lib/household-bootstrap.ts`: `mealPlanStore.hydrate(...)` → `hydrateMealPlans(data.mealPlans)`로 교체. 버전 가드(snapshotVersion)는 더 이상 필요 없음(행 단위 캐시는 참고 레시피/할 일과 동일하게 부트스트랩이 통째로 덮어쓰는 걸 이미 전례로 삼는다).

### UI — `app/page.tsx`

- `weekStarts = [thisMonday, thisMonday+7일]` (정확히 2개, `useMemo`).
- `Carousel`(`ref`로 루트 DOM 참조, `handleRef`로 점 페이지네이션 클릭 시 `scrollTo(index)`, `hasSnap={useSnapPaging()}`, `hasEdgeFade={false}`, `gap={0}`) 안에 주마다 `Card`(측정된 폭) 하나. 각 카드 내부가 지금의 `WeeklyPlanPage` 본문(배너/생성 버튼/요일 행)을 그대로 담는 `WeekCard` 컴포넌트.
- 활성 카드 인덱스는 `IntersectionObserver`로 추적 → `Pagination(variant="dots", page=index+1, totalPages=2)`, "이번 주 장보기 목록"의 `days`, 다이얼로그 제목(`weekLabel`)에 사용.
- `WeekCard`는 자신의 `weekStart`에 대해 독립적으로 `useGenerateMealPlan()`을 호출하고 자기 `isSelecting`/`selected`/`lastReplaced` 상태를 가진다(두 카드 모두 항상 마운트돼 있으므로 — Carousel은 가상화하지 않음 — 스와이프해도 상태가 사라지지 않고, 서로 다른 주의 상태가 섞이지도 않는다).
- "할 일" 버튼/`TodoDialog`는 변경 없음(필터 없이 전체 기간).

### `components/ShoppingListDialog.tsx`

`weekLabel?: string`(기본값 `'이번 주'`) prop 추가. 제목을 `` `${weekLabel} 장보기 목록` ``로 바꾼다.

### `app/ingredients/page.tsx`

`generate()` → `generate(toLocalIso(mondayOf(new Date())))`(항상 실제 "이번 주"를 짠다 — 이 화면엔 보고 있는 주 개념이 없다).

## Review Focus로 넘길 것들

- 스와이프 중간(아직 snap 안 됨)에 "다시 짜기" 버튼을 눌렀을 때 어느 주에 적용되는지 — snap이 끝나야 `activeIndex`가 바뀌므로, 스크롤 중엔 이전 카드가 여전히 "보고 있는 주"로 남는다(디자인상 허용 가능한 지연).
- `IntersectionObserver` 기반 활성 카드 추적이 모든 브라우저에서 실제로 동작하는지.
