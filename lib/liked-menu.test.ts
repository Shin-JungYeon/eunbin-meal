import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  hydrateLikedMenus,
  likedMenuKey,
  likeMenu,
  selectLikedMenusForPrompt,
  unlikeMenu,
  type LikedMenuEntry,
} from './liked-menu';

const HOUSEHOLD_CODE_KEY = 'eunbin-meal:household-code:v1';
function stubHouseholdCode(code: string | null) {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (k === HOUSEHOLD_CODE_KEY ? code : null),
    setItem: () => {},
    removeItem: () => {},
  });
}

describe('likedMenuKey', () => {
  it('returns a 16-character key, stable for the same inputs', () => {
    const a = likedMenuKey('menu|sides|stage|avoid', 'main', '');
    expect(a).toHaveLength(16);
    expect(likedMenuKey('menu|sides|stage|avoid', 'main', '')).toBe(a);
  });

  it('gives different keys for the main dish vs. a side of the same meal', () => {
    const main = likedMenuKey('menu|sides|stage|avoid', 'main', '');
    const side = likedMenuKey('menu|sides|stage|avoid', 'side', '사과');
    expect(main).not.toBe(side);
  });

  it('gives different keys for two different sides of the same meal', () => {
    const sideA = likedMenuKey('menu|sides|stage|avoid', 'side', '사과');
    const sideB = likedMenuKey('menu|sides|stage|avoid', 'side', '배');
    expect(sideA).not.toBe(sideB);
  });
});

function mk(overrides: Partial<LikedMenuEntry> = {}): LikedMenuEntry {
  return {
    id: 'id-1',
    itemKey: 'a'.repeat(16),
    kind: 'main',
    name: '소고기 애호박죽',
    summary: '아이가 잘 먹는 부드러운 죽',
    ingredients: [{name: '소고기', amount: '30g'}],
    steps: ['손질한다', '끓인다'],
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('likeMenu', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('stores the server-assigned entry on success', async () => {
    stubHouseholdCode('TESTCODE');
    const saved = mk();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ok: true, entry: saved}), {status: 200})));
    await expect(
      likeMenu({itemKey: saved.itemKey, kind: saved.kind, name: saved.name, summary: saved.summary, ingredients: saved.ingredients, steps: saved.steps}),
    ).resolves.toBeUndefined();
    expect(selectLikedMenusForPrompt().some(e => e.title === '소고기 애호박죽')).toBe(true);
  });
});

describe('unlikeMenu', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('removes the entry from the cache once the server confirms deletion', async () => {
    stubHouseholdCode('TESTCODE');
    hydrateLikedMenus([mk({itemKey: 'b'.repeat(16)})]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ok: true}), {status: 200})));
    unlikeMenu('b'.repeat(16));
    await new Promise(r => setTimeout(r, 0));
    expect(selectLikedMenusForPrompt().some(e => e.title === '소고기 애호박죽')).toBe(false);
  });
});

describe('selectLikedMenusForPrompt', () => {
  it('truncates a long summary at a natural boundary, not mid-character', () => {
    hydrateLikedMenus([mk({itemKey: 'c'.repeat(16), summary: '첫 문장입니다. '.repeat(30)})]);
    const [result] = selectLikedMenusForPrompt();
    expect(result.summary.endsWith('.')).toBe(true);
  });
});
