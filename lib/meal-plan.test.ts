import {describe, expect, it} from 'vitest';
import {buildAnchoredDays, hydrateMealPlans, mergeReplacements, readMealPlan, type GeneratedPlan} from './meal-plan';
import type {Weekday} from './meal-plan-schema';

const WEEKDAYS: Weekday[] = ['월', '화', '수', '목', '금', '토', '일'];

describe('buildAnchoredDays', () => {
  it('fills in dates sequentially from weekStart, Monday through Sunday', () => {
    const aiDays = WEEKDAYS.map(weekday => ({
      weekday,
      breakfast: {menu: 'a', sides: []},
      dinner: {menu: 'b', sides: []},
    }));

    const result = buildAnchoredDays(aiDays, '2026-12-07');

    expect(result.map(d => d.date)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
    expect(result[0].weekday).toBe('월');
  });
});

describe('mergeReplacements', () => {
  it('replaces only the targeted weekday+slot and leaves the rest untouched', () => {
    const days: GeneratedPlan['days'] = [
      {weekday: '월', date: '2026-12-07', breakfast: {menu: 'a', sides: []}, dinner: {menu: 'b', sides: []}},
      {weekday: '화', date: '2026-12-08', breakfast: {menu: 'c', sides: []}, dinner: {menu: 'd', sides: []}},
    ];

    const result = mergeReplacements(days, [{weekday: '월', slot: 'dinner', menu: 'new', sides: ['x']}]);

    expect(result[0].dinner).toEqual({menu: 'new', sides: ['x']});
    expect(result[0].breakfast).toEqual({menu: 'a', sides: []});
    expect(result[1]).toEqual(days[1]);
  });
});

describe('hydrateMealPlans / readMealPlan', () => {
  it("keys the cache by each plan's days[0].date and keeps weeks independent", () => {
    const planA: GeneratedPlan = {
      days: [{weekday: '월', date: '2026-12-07', breakfast: {menu: 'a', sides: []}, dinner: {menu: 'b', sides: []}}],
      tip: '',
      warnings: [],
      createdAt: 'x',
    };
    const planB: GeneratedPlan = {...planA, days: [{...planA.days[0], date: '2026-12-14'}]};

    hydrateMealPlans([planA, planB]);

    expect(readMealPlan('2026-12-07')).toEqual(planA);
    expect(readMealPlan('2026-12-14')).toEqual(planB);
    expect(readMealPlan('2026-12-21')).toBeNull();
  });
});
