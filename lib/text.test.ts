import {describe, expect, it} from 'vitest';
import {truncateNatural} from './text';

describe('truncateNatural', () => {
  it('returns the text unchanged when it already fits within max', () => {
    expect(truncateNatural('짧은 문장입니다.', 20)).toBe('짧은 문장입니다.');
  });

  it('cuts after the last sentence-ending punctuation within the limit', () => {
    const text = '첫 문장입니다. 두 번째 문장입니다. 세 번째는 길어서 넘어갑니다.';
    const result = truncateNatural(text, 20);
    expect(result).toBe('첫 문장입니다. 두 번째 문장입니다.');
    expect(result.length).toBeLessThanOrEqual(20);
  });

  it('cuts at the last space when there is no sentence-ending punctuation within the limit', () => {
    const text = '애호박 당근 양파 감자 고구마 브로콜리';
    const result = truncateNatural(text, 10);
    expect(result).toBe('애호박 당근 양파');
    expect(text.startsWith(result)).toBe(true);
  });

  it('falls back to a hard cut when there is no punctuation or space to break on', () => {
    const text = 'abcdefghijklmnopqrstuvwxyz';
    expect(truncateNatural(text, 10)).toBe('abcdefghij');
  });
});
