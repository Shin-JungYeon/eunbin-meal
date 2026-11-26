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
