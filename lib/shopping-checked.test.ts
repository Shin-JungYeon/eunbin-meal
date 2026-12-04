import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {checkedStore, resetCheckedIfWeekChanged} from './shopping-checked';

function stubLocalStorage() {
  const backing = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => backing.set(k, v),
    removeItem: (k: string) => backing.delete(k),
  });
}

describe('resetCheckedIfWeekChanged', () => {
  beforeEach(() => stubLocalStorage());
  afterEach(() => vi.unstubAllGlobals());

  it('clears the checked list the first time it runs for a week (no week recorded yet)', () => {
    checkedStore.write(['소고기']);

    resetCheckedIfWeekChanged('2026-12-07');

    expect(checkedStore.read()).toEqual([]);
  });

  it('keeps the checked list when called again for the same real current week', () => {
    resetCheckedIfWeekChanged('2026-12-07');
    checkedStore.write(['소고기']);

    resetCheckedIfWeekChanged('2026-12-07');

    expect(checkedStore.read()).toEqual(['소고기']);
  });

  it('clears the checked list once the real current week has moved on', () => {
    resetCheckedIfWeekChanged('2026-12-07');
    checkedStore.write(['소고기']);

    resetCheckedIfWeekChanged('2026-12-14'); // 다음 주로 넘어감(다음 주였던 주가 이번 주가 됨)

    expect(checkedStore.read()).toEqual([]);
  });
});
