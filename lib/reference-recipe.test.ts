import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  addReferenceRecipe,
  capEntries,
  readReferenceRecipesForPrompt,
  selectForPrompt,
  type ReferenceRecipeEntry,
} from './reference-recipe';
import type {ExtractedRecipe} from './reference-recipe-schema';

const HOUSEHOLD_CODE_KEY = 'eunbin-meal:household-code:v1';

/** householdFetch가 쓰는 household 코드를 localStorage에서 읽도록 stub한다 */
function stubHouseholdCode(code: string | null) {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (k === HOUSEHOLD_CODE_KEY ? code : null),
    setItem: () => {},
    removeItem: () => {},
  });
}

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

  it('clamps an unbounded title/summary to 80/200 chars so MealPlanRequestSchema never rejects it', () => {
    const longTitle = '제'.repeat(100);
    const longSummary = '요'.repeat(250);
    const entries = [mk('2026-01-01', {title: longTitle, summary: longSummary})];
    const [result] = selectForPrompt(entries, 10);
    expect(result.title).toBe(longTitle.slice(0, 80));
    expect(result.title.length).toBe(80);
    expect(result.summary).toBe(longSummary.slice(0, 200));
    expect(result.summary.length).toBe(200);
  });

  it('collapses internal whitespace/newlines before slicing, so the prompt bullet stays one line', () => {
    const multilineTitle = '애호박죽\n  정말 맛있는   레시피';
    const multilineSummary = '애호박을\n잘게 썰어서  볶다가\n\n밥과 섞어 죽을 만든다.';
    const entries = [mk('2026-01-01', {title: multilineTitle, summary: multilineSummary})];
    const [result] = selectForPrompt(entries, 10);
    expect(result.title).toBe('애호박죽 정말 맛있는 레시피');
    expect(result.summary).toBe('애호박을 잘게 썰어서 볶다가 밥과 섞어 죽을 만든다.');
    expect(result.title).not.toMatch(/\n/);
    expect(result.summary).not.toMatch(/\n/);
  });
});

describe('addReferenceRecipe', () => {
  const extracted: ExtractedRecipe = {title: '제목', summary: '요약', mainIngredients: [], steps: [], note: ''};
  const savedEntry: ReferenceRecipeEntry = {
    id: 'server-id-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    sourceType: 'text',
    sourceText: '애호박을 볶는다',
    extracted,
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resolves and stores the server-assigned entry when both the AI extraction and the household save succeed', async () => {
    stubHouseholdCode('TESTCODE');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/reference-recipe') {
          return new Response(JSON.stringify({ok: true, recipe: extracted}), {status: 200});
        }
        if (url === '/api/household/reference-recipes') {
          return new Response(JSON.stringify({ok: true, entry: savedEntry}), {status: 200});
        }
        throw new Error(`unexpected fetch url: ${url}`);
      }),
    );

    await expect(addReferenceRecipe({sourceType: 'text', text: '애호박을 볶는다'})).resolves.toBeUndefined();
  });

  it('rejects and leaves the cache untouched when the household save call fails', async () => {
    stubHouseholdCode('TESTCODE');
    const before = readReferenceRecipesForPrompt().length;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/reference-recipe') {
          return new Response(JSON.stringify({ok: true, recipe: extracted}), {status: 200});
        }
        if (url === '/api/household/reference-recipes') {
          return new Response(JSON.stringify({ok: false, error: '저장에 실패했어요.'}), {status: 500});
        }
        throw new Error(`unexpected fetch url: ${url}`);
      }),
    );

    await expect(addReferenceRecipe({sourceType: 'text', text: '애호박을 볶는다'})).rejects.toThrow(
      '저장에 실패했어요',
    );
    expect(readReferenceRecipesForPrompt()).toHaveLength(before);
  });
});
