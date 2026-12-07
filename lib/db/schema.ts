import {boolean, date, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, varchar} from 'drizzle-orm/pg-core';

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
export const householdTodos = pgTable('household_todos', {
  id: uuid('id').primaryKey().defaultRandom(),
  householdId: uuid('household_id').notNull()
    .references(() => households.id, {onDelete: 'cascade'}),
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

// 좋아하는 메뉴: 참고 레시피와 같은 이유(개별 추가/삭제 단위)로 행 단위로 둔다. itemKey는
// lib/liked-menu.ts의 likedMenuKey(레시피 캐시 키 + 메인/곁들임 구분)를 16자로 해시한 값 —
// 같은 끼니의 같은 항목에 다시 좋아요를 눌러도(연타) 행이 중복되지 않도록 유니크 제약을 건다.
export const householdLikedMenus = pgTable('household_liked_menus', {
  id: uuid('id').primaryKey().defaultRandom(),
  householdId: uuid('household_id').notNull()
    .references(() => households.id, {onDelete: 'cascade'}),
  itemKey: varchar('item_key', {length: 16}).notNull(),
  kind: varchar('kind', {length: 10}).notNull(), // 'main' | 'side'
  name: text('name').notNull(),
  summary: text('summary').notNull(),
  ingredients: jsonb('ingredients').notNull(), // {name, amount}[] (곁들임은 [])
  steps: jsonb('steps').notNull(), // string[] (곁들임은 [howTo] 하나)
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, t => ({
  uniqueItem: uniqueIndex('household_liked_menus_household_item_key').on(t.householdId, t.itemKey),
}));
