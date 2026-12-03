import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  addTodo,
  capEntries,
  deleteTodo,
  hydrateTodos,
  readTodosSorted,
  sortTodos,
  toggleTodo,
  updateDueDate,
  type TodoEntry,
} from './todo';

const HOUSEHOLD_CODE_KEY = 'eunbin-meal:household-code:v1';
function stubHouseholdCode(code: string | null) {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (k === HOUSEHOLD_CODE_KEY ? code : null),
    setItem: () => {},
    removeItem: () => {},
  });
}

function mk(overrides: Partial<TodoEntry> = {}): TodoEntry {
  return {
    id: 't1',
    createdAt: '2026-11-01T00:00:00.000Z',
    dueDate: '2026-11-30',
    text: '소고기 해동',
    done: false,
    ...overrides,
  };
}

describe('sortTodos', () => {
  it('returns only pending items, dueDate ascending, when includeDone is false', () => {
    const entries = [
      mk({id: 'a', dueDate: '2026-12-05'}),
      mk({id: 'b', dueDate: '2026-12-01', done: true}),
      mk({id: 'c', dueDate: '2026-12-03'}),
    ];
    expect(sortTodos(entries, false).map(e => e.id)).toEqual(['c', 'a']);
  });

  it('appends done items (dueDate ascending) after pending items, when includeDone is true', () => {
    const entries = [
      mk({id: 'a', dueDate: '2026-12-05'}),
      mk({id: 'b', dueDate: '2026-12-01', done: true}),
      mk({id: 'c', dueDate: '2026-12-03'}),
      mk({id: 'd', dueDate: '2026-11-20', done: true}),
    ];
    expect(sortTodos(entries, true).map(e => e.id)).toEqual(['c', 'a', 'd', 'b']);
  });
});

describe('capEntries', () => {
  it('keeps only the most recently created N entries', () => {
    const entries = [
      mk({id: 'a', createdAt: '2026-01-01'}),
      mk({id: 'b', createdAt: '2026-01-03'}),
      mk({id: 'c', createdAt: '2026-01-02'}),
    ];
    expect(capEntries(entries, 2).map(e => e.id)).toEqual(['b', 'c']);
  });
});

describe('addTodo', () => {
  const saved: TodoEntry = mk({id: 'server-id-1'});

  afterEach(() => vi.unstubAllGlobals());

  it('stores the server-assigned entry on success', async () => {
    stubHouseholdCode('TESTCODE');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ok: true, entry: saved}), {status: 200})),
    );
    await expect(
      addTodo({dueDate: saved.dueDate, text: saved.text}),
    ).resolves.toBeUndefined();
    expect(readTodosSorted(true).some(e => e.id === 'server-id-1')).toBe(true);
  });

  it('rejects and leaves the cache untouched when the server call fails', async () => {
    stubHouseholdCode('TESTCODE');
    const before = readTodosSorted(true).length;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ok: false, error: '추가하지 못했어요.'}), {status: 500})),
    );
    await expect(addTodo({dueDate: '2026-11-30', text: 'x'})).rejects.toThrow(
      '추가하지 못했어요',
    );
    expect(readTodosSorted(true)).toHaveLength(before);
  });
});

describe('toggleTodo', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('optimistically flips done, then keeps it on a successful PATCH', async () => {
    stubHouseholdCode('TESTCODE');
    hydrateTodos([mk({id: 'tog-1', done: false})]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ok: true}), {status: 200})));
    toggleTodo('tog-1', true);
    expect(readTodosSorted(true).find(e => e.id === 'tog-1')?.done).toBe(true);
    await new Promise(r => setTimeout(r, 0));
    expect(readTodosSorted(true).find(e => e.id === 'tog-1')?.done).toBe(true);
  });

  it('rolls back the optimistic update when the PATCH fails', async () => {
    stubHouseholdCode('TESTCODE');
    hydrateTodos([mk({id: 'tog-2', done: false})]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ok: false}), {status: 500})));
    toggleTodo('tog-2', true);
    expect(readTodosSorted(true).find(e => e.id === 'tog-2')?.done).toBe(true);
    await new Promise(r => setTimeout(r, 0));
    expect(readTodosSorted(true).find(e => e.id === 'tog-2')?.done).toBe(false);
  });

  it('reverts only the failed item, leaving an unrelated change made while it was in flight untouched', async () => {
    stubHouseholdCode('TESTCODE');
    hydrateTodos([mk({id: 'a', done: false}), mk({id: 'b', done: false})]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === '/api/household/todos/a'
          ? new Response(JSON.stringify({ok: false}), {status: 500})
          : new Response(JSON.stringify({ok: true}), {status: 200}),
      ),
    );
    toggleTodo('a', true); // will fail and revert
    toggleTodo('b', true); // will succeed, started while a's PATCH is still in flight
    await new Promise(r => setTimeout(r, 0));
    expect(readTodosSorted(true).find(e => e.id === 'a')?.done).toBe(false);
    expect(readTodosSorted(true).find(e => e.id === 'b')?.done).toBe(true);
  });
});

describe('updateDueDate', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('optimistically updates dueDate, then keeps it on a successful PATCH', async () => {
    stubHouseholdCode('TESTCODE');
    hydrateTodos([mk({id: 'due-1', dueDate: '2026-11-30'})]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ok: true}), {status: 200})));
    updateDueDate('due-1', '2026-12-10');
    expect(readTodosSorted(true).find(e => e.id === 'due-1')?.dueDate).toBe('2026-12-10');
    await new Promise(r => setTimeout(r, 0));
    expect(readTodosSorted(true).find(e => e.id === 'due-1')?.dueDate).toBe('2026-12-10');
  });

  it('rolls back the optimistic dueDate when the PATCH fails', async () => {
    stubHouseholdCode('TESTCODE');
    hydrateTodos([mk({id: 'due-2', dueDate: '2026-11-30'})]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ok: false}), {status: 500})));
    updateDueDate('due-2', '2026-12-10');
    expect(readTodosSorted(true).find(e => e.id === 'due-2')?.dueDate).toBe('2026-12-10');
    await new Promise(r => setTimeout(r, 0));
    expect(readTodosSorted(true).find(e => e.id === 'due-2')?.dueDate).toBe('2026-11-30');
  });
});

describe('deleteTodo', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('removes the entry from the cache once the server confirms deletion', async () => {
    stubHouseholdCode('TESTCODE');
    hydrateTodos([mk({id: 'del-1'})]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ok: true}), {status: 200})));
    deleteTodo('del-1');
    await new Promise(r => setTimeout(r, 0));
    expect(readTodosSorted(true).some(e => e.id === 'del-1')).toBe(false);
  });
});
