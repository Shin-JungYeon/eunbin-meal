import {describe, expect, it} from 'vitest';
import {capEntries, selectForPrompt, type ReferenceRecipeEntry} from './reference-recipe';

function mk(createdAt: string, overrides: Partial<ReferenceRecipeEntry['extracted']> = {}): ReferenceRecipeEntry {
  return {
    id: createdAt,
    createdAt,
    sourceType: 'text',
    sourceText: '본문',
    extracted: {title: `제목-${createdAt}`, summary: `요약-${createdAt}`, mainIngredients: [], steps: [], note: '', ...overrides},
  };
}

describe('capEntries', () => {
  it('keeps only the most recent N entries, newest first', () => {
    const entries = [mk('2026-01-01'), mk('2026-01-03'), mk('2026-01-02')];
    expect(capEntries(entries, 2).map(e => e.createdAt)).toEqual(['2026-01-03', '2026-01-02']);
  });

  it('returns everything when max is larger than the list', () => {
    const entries = [mk('2026-01-01'), mk('2026-01-02')];
    expect(capEntries(entries, 10)).toHaveLength(2);
  });
});

describe('selectForPrompt', () => {
  it('maps to {title, summary} newest first', () => {
    const entries = [mk('2026-01-01'), mk('2026-01-02')];
    expect(selectForPrompt(entries, 10)).toEqual([
      {title: '제목-2026-01-02', summary: '요약-2026-01-02'},
      {title: '제목-2026-01-01', summary: '요약-2026-01-01'},
    ]);
  });

  it('defaults to at most 15 entries', () => {
    const entries = Array.from({length: 20}, (_, i) => mk(`2026-01-${String(i + 1).padStart(2, '0')}`));
    expect(selectForPrompt(entries)).toHaveLength(15);
  });
});
