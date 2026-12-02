export const HOUSEHOLD_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const HOUSEHOLD_CODE_LENGTH = 10;

/** 32자 알파벳이라 바이트 & 31은 편향 없이 균등하다 */
export function generateHouseholdCode(): string {
  const bytes = new Uint8Array(HOUSEHOLD_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => HOUSEHOLD_CODE_ALPHABET[b & 31]).join('');
}

export function normalizeHouseholdCode(input: string): string {
  return [...input.toUpperCase()].filter(c => HOUSEHOLD_CODE_ALPHABET.includes(c)).join('');
}

export function isValidHouseholdCode(code: string): boolean {
  return code.length === HOUSEHOLD_CODE_LENGTH && [...code].every(c => HOUSEHOLD_CODE_ALPHABET.includes(c));
}

export function formatHouseholdCodeForDisplay(code: string): string {
  return [code.slice(0, 4), code.slice(4, 8), code.slice(8, 10)].join('-');
}
