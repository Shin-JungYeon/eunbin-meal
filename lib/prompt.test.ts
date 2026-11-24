import {describe, expect, it} from 'vitest';
import {buildMealPrompt, DEFAULT_SETTINGS} from './prompt';

describe('buildMealPrompt reference recipes', () => {
  it('adds no reference-recipe lines when omitted or empty', () => {
    expect(buildMealPrompt(DEFAULT_SETTINGS, null).some(l => l.includes('참고 레시피'))).toBe(false);
    expect(buildMealPrompt(DEFAULT_SETTINGS, null, undefined, []).some(l => l.includes('참고 레시피'))).toBe(
      false,
    );
  });

  it('appends a heading and one bullet per reference recipe', () => {
    const lines = buildMealPrompt(DEFAULT_SETTINGS, null, undefined, [
      {title: '애호박죽', summary: '아이가 좋아하는 부드러운 죽'},
    ]);
    expect(lines).toContain('참고 레시피 목록 (가능하면 이 중에서 메뉴를 고르거나 활용해 주세요):');
    expect(lines).toContain('- 애호박죽: 아이가 좋아하는 부드러운 죽');
  });
});
