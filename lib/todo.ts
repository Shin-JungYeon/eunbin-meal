import {useSyncExternalStore} from 'react';
import {householdFetch} from './household-client';

// 할 일: "할 일 + 해야 할 날짜"를 household 서버에 저장해 둔다.
// lib/reference-recipe.ts와 동일한 이유로(행 단위 추가/완료/삭제) synced-store가 아니라
// 모듈 클로저 캐시 + 개별 네트워크 호출 패턴을 쓴다.

export const MAX_TODOS = 200;

export type TodoEntry = {
  id: string;
  createdAt: string;
  dueDate: string;
  text: string;
  done: boolean;
};

const EMPTY: Record<string, TodoEntry> = {};
let cache: Record<string, TodoEntry> = EMPTY;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(listener => listener());
}

function read(): Record<string, TodoEntry> {
  return cache;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function useValue(): Record<string, TodoEntry> {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

/** 최신 생성순으로 최대 max개만 남긴다(reference-recipe.ts의 capEntries와 동일한 eviction 기준) */
export function capEntries(entries: TodoEntry[], max: number): TodoEntry[] {
  const sorted = [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return sorted.slice(0, max);
}

/** 미완료(dueDate 오름차순)만, 또는 그 뒤에 완료(dueDate 오름차순)를 이어 붙인다 */
export function sortTodos(entries: TodoEntry[], includeDone: boolean): TodoEntry[] {
  const pending = entries.filter(e => !e.done).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  if (!includeDone) return pending;
  const done = entries.filter(e => e.done).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return [...pending, ...done];
}

/** 전체 목록 화면용 */
export function useAllTodosSorted(includeDone: boolean): TodoEntry[] {
  const record = useValue();
  return sortTodos(Object.values(record), includeDone);
}

/** 컴포넌트 밖에서도(테스트 등) 같은 정렬 결과를 읽을 수 있게 */
export function readTodosSorted(includeDone: boolean): TodoEntry[] {
  return sortTodos(Object.values(cache), includeDone);
}

type HouseholdTodoResponse = {ok: true; entry: TodoEntry} | {ok: false; error?: string};

/** 할 일을 추가한다. 서버가 돌려준 entry로 캐시를 갱신하고, MAX_TODOS 기준으로 자른다 */
export async function addTodo(input: {dueDate: string; text: string}): Promise<void> {
  const res = await householdFetch('/api/household/todos', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => null)) as HouseholdTodoResponse | null;
  if (!data || !data.ok) {
    throw new Error(data?.error ?? `할 일을 추가하지 못했어요 (${res.status}).`);
  }

  // addReferenceRecipe와 동일한 이유: 서버의 overflow eviction과 클라이언트 캐시 개수를 맞춘다.
  const capped = capEntries([...Object.values(cache), data.entry], MAX_TODOS);
  cache = Object.fromEntries(capped.map(e => [e.id, e]));
  notify();
}

/** 실패한 PATCH가 이 항목의 이 필드만 되돌린다. 그 사이 다른 변경(다른 토글/수정/추가/삭제/hydrate)이
 *  있었다면 이 필드가 더 이상 낙관적으로 바꾼 그 값이 아니므로(다른 곳에서 이미 덮어썼으므로) 그대로 둔다 */
function revertFieldIfStillOptimistic<K extends 'done' | 'dueDate'>(
  id: string,
  field: K,
  optimisticValue: TodoEntry[K],
  previousValue: TodoEntry[K],
) {
  const current = cache[id];
  if (!current || current[field] !== optimisticValue) return;
  cache = {...cache, [id]: {...current, [field]: previousValue}};
  notify();
}

/** 완료 체크를 낙관적으로 갱신한다. PATCH가 실패하면 이 항목만 이전 값으로 되돌린다
 *  (캐시 전체를 스냅샷으로 되돌리면 그 사이 생긴 다른 변경까지 지워지므로 항목 단위로만 되돌린다) */
export function toggleTodo(id: string, done: boolean): void {
  const existing = cache[id];
  if (!existing) return;
  const previousDone = existing.done;
  cache = {...cache, [id]: {...existing, done}};
  notify();

  householdFetch(`/api/household/todos/${id}`, {
    method: 'PATCH',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({done}),
  })
    .then(res => {
      if (!res.ok) revertFieldIfStillOptimistic(id, 'done', done, previousDone);
    })
    .catch(() => {
      revertFieldIfStillOptimistic(id, 'done', done, previousDone);
    });
}

/** 해야 할 날짜를 낙관적으로 갱신한다. PATCH가 실패하면 이 항목만 이전 값으로 되돌린다 */
export function updateDueDate(id: string, dueDate: string): void {
  const existing = cache[id];
  if (!existing) return;
  const previousDueDate = existing.dueDate;
  cache = {...cache, [id]: {...existing, dueDate}};
  notify();

  householdFetch(`/api/household/todos/${id}`, {
    method: 'PATCH',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({dueDate}),
  })
    .then(res => {
      if (!res.ok) revertFieldIfStillOptimistic(id, 'dueDate', dueDate, previousDueDate);
    })
    .catch(() => {
      revertFieldIfStillOptimistic(id, 'dueDate', dueDate, previousDueDate);
    });
}

/** 할 일 하나를 지운다. 서버 삭제가 확인된 뒤에만 캐시에서 제거한다 */
export function deleteTodo(id: string): void {
  householdFetch(`/api/household/todos/${id}`, {method: 'DELETE'})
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

/** 부트스트랩에서 서버가 돌려준 전체 목록으로 캐시를 통째로 교체한다 */
export function hydrateTodos(entries: TodoEntry[]): void {
  cache = Object.fromEntries(entries.map(e => [e.id, e]));
  notify();
}
