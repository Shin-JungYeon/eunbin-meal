import {describe, expect, it} from 'vitest';
import {MealPlanRequestSchema} from './meal-plan-schema';

const base = {
  today: '2026-11-13',
  settings: {childName: '은빈', birthDate: null, conditions: [], extraNote: ''},
  ingredients: {fridge: [], avoid: []},
};

describe('MealPlanRequestSchema referenceRecipes', () => {
  it('defaults to an empty array when omitted', () => {
    expect(MealPlanRequestSchema.parse(base).referenceRecipes).toEqual([]);
  });

  it('rejects more than 15 reference recipes', () => {
    const referenceRecipes = Array.from({length: 16}, (_, i) => ({title: `메뉴${i}`, summary: '요약'}));
    expect(() => MealPlanRequestSchema.parse({...base, referenceRecipes})).toThrow();
  });
});
