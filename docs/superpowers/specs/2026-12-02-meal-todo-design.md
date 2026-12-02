# 식단 연계 할 일(Todo) 목록 — 설계 문서

## 의도 / 왜

사용자가 식단표를 보면서 미리 준비해둬야 하는 일(재료 해동, 특정 요일 장보기 등)을 깜빡하지 않도록, "할 일 내용 + 해야 할 날짜"를 식단표의 특정 요일에 연결해 기록하고 체크할 수 있게 한다. 이 앱의 다른 가구 공유 데이터(식단, 재료, 참고 레시피)와 마찬가지로 가구(household) 단위로 기기 간 동기화된다.

## 목표 (Goals)

- 할 일 추가: 텍스트 + 해야 할 날짜(dueDate) + 연결된 식단 요일의 날짜(linkedDate)
- 완료 체크 / 체크 해제
- 삭제
- 메인 식단표의 요일 카드(`DayRow`)에, 그 요일에 연결된 미완료 할 일 개수를 뱃지로 표시. 눌러서 그 날짜의 할 일을 보고 추가할 수 있음
- 전체 할 일을 모아보는 별도 화면(장보기 목록과 같은 "버튼 → 다이얼로그" 패턴), 날짜순 정렬
- 가구 단위 동기화 (다른 기기에서도 보임)

## 비목표 (Non-goals)

- 끼니(아침/저녁) 단위 연결 — 요일 단위로만 연결한다 (대화에서 이미 결정)
- 반복 할 일, 알림/푸시 알림
- 식단 생성 AI 프롬프트에 할 일 내용을 반영하는 것 — 완전히 별개 기능으로 남긴다

## 안티목표 (Anti-goals)

- 할 일 입력이 무거워져서 장보기 목록처럼 가볍게 못 쓰게 되는 것
- 요일 카드 레이아웃을 크게 바꿔서 기존 식단표 UI(아침/저녁 2칸 Grid)를 해치는 것 — 뱃지 하나만 헤더에 추가

## 제약 (Constraints)

- 모든 가구 공유 데이터는 `householdId`로 스코프되고 `X-Household-Code` 헤더로 인증한다 (`lib/household-server.ts`의 `requireHousehold`)
- Astryx 디자인 시스템만 사용한다 (`<div>` 금지, 하드코딩 hex/px 금지, Badge는 개수 전용, 촘촘한 목록은 Table/List)
- 날짜는 `YYYY-MM-DD` 로컬 ISO 문자열이며, 기존 `dateString` zod validator(`lib/household-schema.ts`)를 재사용한다
- DB 변경에는 drizzle migration이 필요하다 (`npx drizzle-kit generate`)

## 검토한 방식 (Approaches)

1. **전용 테이블 + 행 단위 모듈 캐시** (`reference_recipes` 패턴을 그대로 따름) — **채택**. 항목을 개별로 추가/완료/삭제하는 성격이 참고 레시피와 같고, 기존 `synced-store`(단일 블롭 PUT)보다 이 구조가 자연스럽다.
2. 기존 `household_meal_plans` 테이블에 요일별 메모 필드로 얹기 — 기각. 식단표는 버전(주 단위 row) 충돌 처리가 따로 있어 복잡해지고, "식단과 무관한 날짜"의 할 일(예: 다음 주 장보기를 이번 주에 미리 적어두기)을 표현하기 어렵다.
3. 기기 로컬 전용(비동기화, localStorage) — 기각. 이 앱 전체가 가구 단위 동기화를 전제로 하고 있어 방향에 맞지 않는다.

## 결정된 설계

### DB 스키마 (`lib/db/schema.ts`에 추가)

```ts
export const householdTodos = pgTable('household_todos', {
  id: uuid('id').primaryKey().defaultRandom(),
  householdId: uuid('household_id').notNull()
    .references(() => households.id, {onDelete: 'cascade'}),
  linkedDate: date('linked_date').notNull(), // 연결된 식단 요일의 날짜
  dueDate: date('due_date').notNull(),       // 실제로 해야 하는 날짜
  text: text('text').notNull(),
  done: boolean('done').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});
```

`referenceRecipes`처럼 가구당 여러 행이 쌓이는 구조. 마이그레이션은 builder가 `npx drizzle-kit generate`로 생성한다.

### 검증 스키마 (`lib/household-schema.ts`에 추가)

```ts
export const HouseholdTodoBodySchema = z.object({
  linkedDate: dateString,
  dueDate: dateString,
  text: z.string().min(1).max(200),
});
```

### API 라우트 (`app/api/household/todos/`), `household-server.ts` 헬퍼 재사용

- `POST /api/household/todos` — 추가. `referenceRecipes`의 POST 라우트와 동일 구조(`requireHousehold` → zod parse → insert → 반환)
- `PATCH /api/household/todos/[id]` — `{done: boolean}` 토글. 이 앱에 아직 없는 패턴이지만 `DELETE [id]` 라우트의 `requireHousehold` + `householdId`·`id` 동시 조건 구조를 그대로 따른다
- `DELETE /api/household/todos/[id]` — 삭제. `referenceRecipes/[id]` DELETE 라우트와 동일
- `app/api/household/bootstrap/route.ts`에 `householdTodos` select 추가, 응답에 `todos: TodoEntry[]` 포함

### 클라이언트 모듈 (`lib/todo.ts`)

`lib/reference-recipe.ts`와 동일한 패턴: `synced-store`가 아니라 모듈 클로저 캐시 + 행 단위 추가/수정/삭제.

```ts
export type TodoEntry = {
  id: string;
  createdAt: string;
  linkedDate: string;
  dueDate: string;
  text: string;
  done: boolean;
};

// cache: Record<id, TodoEntry>
export function useTodosForDate(date: string): TodoEntry[]   // 요일 카드 뱃지/연결용
// 전체 목록 화면용. includeDone=false(기본): 미완료만, dueDate 오름차순.
// includeDone=true: 미완료(dueDate 오름차순) 다음에 완료 항목을 이어 붙인다.
export function useAllTodosSorted(includeDone: boolean): TodoEntry[]
export async function addTodo(input: {linkedDate; dueDate; text}): Promise<void>
export function toggleTodo(id: string, done: boolean): void   // 낙관적 갱신, 실패 시 되돌림
export function deleteTodo(id: string): void                  // referenceRecipe의 fire-and-forget 패턴과 동일
export function hydrateTodos(entries: TodoEntry[]): void      // 부트스트랩 전용
```

`lib/household-bootstrap.ts`의 `bootstrapHousehold()`에 `hydrateTodos(data.todos)` 추가.

### UI

1. **요일 카드 뱃지**: `app/page.tsx`의 `DayRow` 헤더(요일/날짜 텍스트 옆)에서 `useTodosForDate(day.date)`로 미완료 개수를 세어, 0보다 크면 Astryx `Badge`로 표시. 누르면 그 날짜로 필터링되고 그 날짜가 기본값으로 들어간 추가 폼을 가진 `TodoDialog`가 열린다.
2. **전체 목록 화면**: `ShoppingListDialog`와 같은 반응형 패턴(모바일 `BottomSheet` / 데스크톱 `Dialog`+`DialogHeader`)으로 `TodoListDialog` 신설. 메인 페이지 하단 "이번 주 장보기 목록" 버튼 옆에 "할 일" 버튼 추가. 내부는 `List`/`ListItem` + `CheckboxInput`(완료 토글, 장보기 목록의 체크 패턴과 동일) + 날짜를 `description`으로 표시 + 삭제 버튼. 상단에 추가 폼(텍스트 입력 + 날짜 선택 + "연결할 요일" 선택).
   - **기본 보기는 미완료 항목만** 표시한다 (`dueDate` 오름차순). 지난 완료 항목이 쌓여 목록 위쪽을 차지하는 걸 막기 위함.
   - "완료 포함 보기" 토글을 켜면 완료 항목도 함께 보이되, **완료 항목은 목록 맨 아래로 정렬**한다(미완료는 여전히 `dueDate` 오름차순, 그 아래 완료 항목).
3. 두 진입점(요일 카드 뱃지 / 하단 버튼)은 같은 다이얼로그 컴포넌트를 열되, 요일 카드에서 열면 그 날짜로 필터링된 상태로 시작한다는 점만 다르다.
4. **요일 카드에서 빠르게 추가할 때**: 추가 폼의 "해야 할 날짜(dueDate)" 필드는 날짜 선택(date picker) 입력이며, 기본값은 그 요일의 `linkedDate`로 미리 채워지되 사용자가 다른 날짜로 바꿀 수 있다(예: 화요일 저녁 준비를 월요일에 해야 하면 월요일로 바꿔 선택).

### 테스트

- `lib/todo.test.ts` — `lib/household-code.test.ts`/`lib/reference-recipe.test.ts`와 같은 수준으로 작성
- 라우트 레벨 테스트는 기존에 다른 household 라우트 테스트가 있는지 확인 후 있는 수준에 맞춘다

## 빌더(구현자)에게 남기는 것

- 정확한 글자수 제한값, 가구당 최대 할 일 개수 상한을 둘지(참고 레시피의 `MAX_REFERENCE_RECIPES` 같은 캡)
- "연결할 요일" 선택 UI를 어떻게 보여줄지 (이번 주 7일 드롭다운인지, 날짜 피커인지)
- Astryx `Badge` 컴포넌트의 정확한 props (`astryx component Badge`로 확인 후 사용)
- 마감일(dueDate)이 지났는데 미완료인 항목을 시각적으로 강조할지, 한다면 어떤 토큰/색상을 쓸지
- `household/import` 라우트(로컬→서버 1회 이전용)에 todos를 포함할지 — 기존 로컬 저장 선례가 없는 신규 기능이라 불필요할 가능성이 높지만 builder가 확인
