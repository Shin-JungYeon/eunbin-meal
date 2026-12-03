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
