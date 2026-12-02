import {boolean, date, jsonb, pgTable, primaryKey, text, timestamp, uuid, varchar} from 'drizzle-orm/pg-core';

export const households = pgTable('households', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', {length: 16}).notNull().unique(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 설정/재료/식단: 기존 클라이언트 타입을 그대로 JSON으로 왕복 — 가족당 한 행
export const householdSettings = pgTable('household_settings', {
  householdId: uuid('household_id').primaryKey()
    .references(() => households.id, {onDelete: 'cascade'}),
  data: jsonb('data').notNull(), // Settings
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const householdIngredients = pgTable('household_ingredients', {
  householdId: uuid('household_id').primaryKey()
    .references(() => households.id, {onDelete: 'cascade'}),
  data: jsonb('data').notNull(), // Ingredients
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 주마다 한 행씩 쌓인다(덮어쓰지 않음) — weekStart는 그 주의 월요일(YYYY-MM-DD),
// 지금 클라이언트가 이미 계산하는 `mondayOf(today)`/`GeneratedPlan.days[0].date`와 같은 값.
export const householdMealPlans = pgTable('household_meal_plans', {
  householdId: uuid('household_id').notNull()
    .references(() => households.id, {onDelete: 'cascade'}),
  weekStart: date('week_start').notNull(),
  data: jsonb('data').notNull(), // GeneratedPlan (그 주 전체)
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, t => ({pk: primaryKey({columns: [t.householdId, t.weekStart]})}));

// 참고 레시피: 지금도 개별 추가/삭제 단위이므로 행 단위로 둔다. id는 서버에서 발급.
export const referenceRecipes = pgTable('reference_recipes', {
  id: uuid('id').primaryKey().defaultRandom(),
  householdId: uuid('household_id').notNull()
    .references(() => households.id, {onDelete: 'cascade'}),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  data: jsonb('data').notNull(), // sourceType/sourceText/sourceUrl/imageDataUrls/userNote/extracted
});

// 할 일: 참고 레시피와 같은 이유(개별 추가/완료/삭제 단위)로 행 단위로 둔다.
// linkedDate = 연결된 식단 요일의 날짜, dueDate = 실제로 해야 하는 날짜 (둘은 의도적으로 다를 수 있음).
export const householdTodos = pgTable('household_todos', {
  id: uuid('id').primaryKey().defaultRandom(),
  householdId: uuid('household_id').notNull()
    .references(() => households.id, {onDelete: 'cascade'}),
  linkedDate: date('linked_date').notNull(),
  dueDate: date('due_date').notNull(),
  text: text('text').notNull(),
  done: boolean('done').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 레시피 캐시: cacheKey별 한 행 (지금 recipe.ts의 Record<cacheKey, CachedRecipe>와 대응)
export const recipeCache = pgTable('recipe_cache', {
  householdId: uuid('household_id').notNull()
    .references(() => households.id, {onDelete: 'cascade'}),
  cacheKey: text('cache_key').notNull(),
  recipe: jsonb('recipe').notNull(),
  savedAt: timestamp('saved_at').notNull().defaultNow(),
}, t => ({pk: primaryKey({columns: [t.householdId, t.cacheKey]})}));
