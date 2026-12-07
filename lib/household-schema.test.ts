import {describe, expect, it} from 'vitest';
import {
  HouseholdImportRequestSchema,
  HouseholdIngredientsBodySchema,
  HouseholdJoinRequestSchema,
  HouseholdLikedMenuBodySchema,
  HouseholdMealPlanBodySchema,
  HouseholdRecipeCacheBodySchema,
  HouseholdReferenceRecipeBodySchema,
  HouseholdSettingsBodySchema,
  HouseholdTodoBodySchema,
  HouseholdTodoPatchBodySchema,
} from './household-schema';

describe('HouseholdJoinRequestSchema', () => {
  it('accepts a non-empty code string', () => {
    expect(HouseholdJoinRequestSchema.safeParse({code: 'ABCDEFGHJK'}).success).toBe(true);
  });
  it('rejects a missing code', () => {
    expect(HouseholdJoinRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe('HouseholdSettingsBodySchema', () => {
  it('accepts a well-formed settings object', () => {
    const body = {childName: '은빈', birthDate: '2025-03-15', conditions: [{id: 'a', label: 'b'}]};
    expect(HouseholdSettingsBodySchema.safeParse(body).success).toBe(true);
  });
  it('accepts birthDate: null', () => {
    const body = {childName: '은빈', birthDate: null, conditions: []};
    expect(HouseholdSettingsBodySchema.safeParse(body).success).toBe(true);
  });
  it('rejects a malformed birthDate', () => {
    const body = {childName: '은빈', birthDate: 'not-a-date', conditions: []};
    expect(HouseholdSettingsBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('HouseholdIngredientsBodySchema', () => {
  it('accepts fridge/avoid/pantry string arrays', () => {
    const body = {fridge: ['당근'], avoid: ['땅콩'], pantry: ['소금']};
    expect(HouseholdIngredientsBodySchema.safeParse(body).success).toBe(true);
  });
  it('rejects a fridge array over 80 items', () => {
    const body = {fridge: Array(81).fill('당근'), avoid: [], pantry: []};
    expect(HouseholdIngredientsBodySchema.safeParse(body).success).toBe(false);
  });
  it('rejects an item string over 40 characters', () => {
    const body = {fridge: ['a'.repeat(41)], avoid: [], pantry: []};
    expect(HouseholdIngredientsBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('HouseholdMealPlanBodySchema', () => {
  const day = {weekday: '월', date: '2026-11-09', breakfast: {menu: '죽', sides: ['사과']}, dinner: {menu: '밥', sides: []}};
  it('accepts exactly 7 days', () => {
    const body = {days: Array(7).fill(day), tip: '팁', warnings: [], createdAt: '2026-11-09T00:00:00.000Z'};
    expect(HouseholdMealPlanBodySchema.safeParse(body).success).toBe(true);
  });
  it('rejects a week with the wrong number of days', () => {
    const body = {days: Array(6).fill(day), tip: '팁', warnings: [], createdAt: '2026-11-09T00:00:00.000Z'};
    expect(HouseholdMealPlanBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('HouseholdReferenceRecipeBodySchema', () => {
  it('accepts a text-sourced entry without id/createdAt', () => {
    const body = {
      sourceType: 'text',
      sourceText: '레시피 본문',
      extracted: {title: '제목', summary: '요약', mainIngredients: [], steps: [], note: ''},
    };
    expect(HouseholdReferenceRecipeBodySchema.safeParse(body).success).toBe(true);
  });
  it('rejects a sourceType outside the enum', () => {
    const body = {
      sourceType: 'video',
      sourceText: '레시피 본문',
      extracted: {title: '제목', summary: '요약', mainIngredients: [], steps: [], note: ''},
    };
    expect(HouseholdReferenceRecipeBodySchema.safeParse(body).success).toBe(false);
  });
  it('accepts up to 4 images whose total size is within the cap', () => {
    const body = {
      sourceType: 'image',
      imageDataUrls: Array(4).fill('data:image/png;base64,AAAA'),
      extracted: {title: '제목', summary: '요약', mainIngredients: [], steps: [], note: ''},
    };
    expect(HouseholdReferenceRecipeBodySchema.safeParse(body).success).toBe(true);
  });
  it('rejects more than 4 images', () => {
    const body = {
      sourceType: 'image',
      imageDataUrls: Array(5).fill('data:image/png;base64,AAAA'),
      extracted: {title: '제목', summary: '요약', mainIngredients: [], steps: [], note: ''},
    };
    expect(HouseholdReferenceRecipeBodySchema.safeParse(body).success).toBe(false);
  });
  it('rejects a single image string over 1,500,000 characters', () => {
    const body = {
      sourceType: 'image',
      imageDataUrls: ['x'.repeat(1_500_001)],
      extracted: {title: '제목', summary: '요약', mainIngredients: [], steps: [], note: ''},
    };
    expect(HouseholdReferenceRecipeBodySchema.safeParse(body).success).toBe(false);
  });
  it('rejects images whose combined size exceeds 4,000,000 characters', () => {
    const body = {
      sourceType: 'image',
      imageDataUrls: Array(3).fill('x'.repeat(1_400_000)),
      extracted: {title: '제목', summary: '요약', mainIngredients: [], steps: [], note: ''},
    };
    expect(HouseholdReferenceRecipeBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('HouseholdRecipeCacheBodySchema', () => {
  it('accepts a cacheKey + AiRecipe-shaped recipe', () => {
    const body = {
      cacheKey: 'menu|sides|stage|avoid',
      recipe: {
        summary: 's', cookMinutes: 10, servings: '1인분',
        ingredients: [], steps: [], childTips: [], sides: [],
      },
    };
    expect(HouseholdRecipeCacheBodySchema.safeParse(body).success).toBe(true);
  });
  it('rejects a recipe missing a required AiRecipe field', () => {
    const body = {
      cacheKey: 'menu|sides|stage|avoid',
      recipe: {
        cookMinutes: 10, servings: '1인분',
        ingredients: [], steps: [], childTips: [], sides: [],
      },
    };
    expect(HouseholdRecipeCacheBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('HouseholdImportRequestSchema', () => {
  const importBody = {
    settings: {childName: '은빈', birthDate: '2025-03-15', conditions: [{id: 'a', label: 'b'}]},
    ingredients: {fridge: ['당근'], avoid: ['땅콩'], pantry: ['소금']},
    mealPlan: null,
    referenceRecipes: [],
    recipeCache: {},
  };
  it('accepts a well-formed full import body with null mealPlan and empty collections', () => {
    expect(HouseholdImportRequestSchema.safeParse(importBody).success).toBe(true);
  });
  it('rejects the whole body when a nested birthDate is malformed', () => {
    const body = {...importBody, settings: {...importBody.settings, birthDate: 'not-a-date'}};
    expect(HouseholdImportRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('HouseholdTodoBodySchema', () => {
  it('accepts a well-formed todo body', () => {
    const body = {dueDate: '2026-11-30', text: '소고기 해동'};
    expect(HouseholdTodoBodySchema.safeParse(body).success).toBe(true);
  });
  it('rejects an empty text', () => {
    const body = {dueDate: '2026-11-30', text: ''};
    expect(HouseholdTodoBodySchema.safeParse(body).success).toBe(false);
  });
  it('rejects a whitespace-only text', () => {
    const body = {dueDate: '2026-11-30', text: '   '};
    expect(HouseholdTodoBodySchema.safeParse(body).success).toBe(false);
  });
  it('rejects text over 200 characters', () => {
    const body = {dueDate: '2026-11-30', text: 'a'.repeat(201)};
    expect(HouseholdTodoBodySchema.safeParse(body).success).toBe(false);
  });
  it('rejects a malformed dueDate', () => {
    const body = {dueDate: '2026-13-01', text: '소고기 해동'};
    expect(HouseholdTodoBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('HouseholdLikedMenuBodySchema', () => {
  const base = {
    itemKey: 'a'.repeat(16),
    kind: 'main' as const,
    name: '소고기 애호박죽',
    summary: '아이가 잘 먹는 부드러운 죽',
    ingredients: [{name: '소고기', amount: '30g'}],
    steps: ['재료를 손질한다', '끓인다'],
  };

  it('accepts a well-formed body', () => {
    expect(HouseholdLikedMenuBodySchema.safeParse(base).success).toBe(true);
  });

  it('rejects an itemKey that is not exactly 16 characters', () => {
    expect(HouseholdLikedMenuBodySchema.safeParse({...base, itemKey: 'short'}).success).toBe(false);
  });

  it('rejects a kind outside main/side', () => {
    expect(HouseholdLikedMenuBodySchema.safeParse({...base, kind: 'dessert'}).success).toBe(false);
  });

  it('does not reject a very long summary (storage is never truncated)', () => {
    const longSummary = '맛있는 메뉴입니다. '.repeat(100);
    expect(HouseholdLikedMenuBodySchema.safeParse({...base, summary: longSummary}).success).toBe(true);
  });
});

describe('HouseholdTodoPatchBodySchema', () => {
  it('accepts {done: boolean}', () => {
    expect(HouseholdTodoPatchBodySchema.safeParse({done: true}).success).toBe(true);
  });
  it('accepts {dueDate}', () => {
    expect(HouseholdTodoPatchBodySchema.safeParse({dueDate: '2026-12-10'}).success).toBe(true);
  });
  it('accepts both done and dueDate together', () => {
    expect(HouseholdTodoPatchBodySchema.safeParse({done: true, dueDate: '2026-12-10'}).success).toBe(true);
  });
  it('rejects a non-boolean done', () => {
    expect(HouseholdTodoPatchBodySchema.safeParse({done: 'yes'}).success).toBe(false);
  });
  it('rejects a malformed dueDate', () => {
    expect(HouseholdTodoPatchBodySchema.safeParse({dueDate: '2026-13-01'}).success).toBe(false);
  });
  it('rejects an empty body (neither done nor dueDate)', () => {
    expect(HouseholdTodoPatchBodySchema.safeParse({}).success).toBe(false);
  });
});
