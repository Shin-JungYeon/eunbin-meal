import {z} from 'zod';
import {ExtractedRecipeSchema, SOURCE_TYPES} from './reference-recipe-schema';
import {AiRecipeSchema} from './recipe-schema';
import {WEEKDAYS} from './meal-plan-schema';

// 가족 공유(household) API의 요청 본문 모양. 필드·길이 상한은 meal-plan-schema.ts와 맞춘다.

const DATE_SHAPE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * YYYY-MM-DD 모양이면서 실제 달력에 있는 날짜인지 확인한다. 정규식만으로는 "2026-13-99"나
 * "2026-02-30"도 통과하는데, 이런 값이 Postgres `date` 컬럼(예: household_meal_plans.week_start)에
 * 들어가면 zod는 통과해도 insert에서 DB 에러(500)로 터진다. 그래서 Date로 왕복해 같은 문자열이
 * 나오는지 비교한다. zod 본문이 아닌 쿼리 파라미터(bootstrap의 today)도 이 함수를 직접 쓴다.
 */
export function isRealCalendarDate(dateStr: string): boolean {
  if (!DATE_SHAPE_RE.test(dateStr)) return false;
  const date = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return false;
  return date.toISOString().slice(0, 10) === dateStr;
}

const dateString = z.string().regex(DATE_SHAPE_RE).refine(isRealCalendarDate, {message: '존재하지 않는 날짜예요'});

const MAX_SIDES = 6;
// lib/reference-recipe.ts의 MAX_REFERENCE_RECIPES와 같은 값. 그 파일은 React에 의존해서 서버 라우트가
// import할 수 없으므로, 서버(import/reference-recipes 라우트)는 이 값을 쓴다.
export const MAX_REFERENCE_RECIPES = 100;
const MAX_REFERENCE_IMAGES = 4;
const MAX_IMAGE_CHARS = 1_500_000;
const MAX_TOTAL_IMAGE_CHARS = 4_000_000;

export const HouseholdJoinRequestSchema = z.object({
  code: z.string().min(1).max(32),
});

export type HouseholdJoinRequest = z.infer<typeof HouseholdJoinRequestSchema>;

export const HouseholdSettingsBodySchema = z.object({
  childName: z.string().max(40),
  birthDate: dateString.nullable(),
  conditions: z.array(z.object({id: z.string().max(80), label: z.string().max(120)})).max(30),
});

export type HouseholdSettingsBody = z.infer<typeof HouseholdSettingsBodySchema>;

export const HouseholdIngredientsBodySchema = z.object({
  fridge: z.array(z.string().max(40)).max(80),
  avoid: z.array(z.string().max(40)).max(40),
  pantry: z.array(z.string().max(40)).max(60),
});

export type HouseholdIngredientsBody = z.infer<typeof HouseholdIngredientsBodySchema>;

const HouseholdMealSchema = z.object({
  menu: z.string().max(80),
  sides: z.array(z.string().max(80)).max(MAX_SIDES),
});

const HouseholdDaySchema = z.object({
  weekday: z.enum(WEEKDAYS),
  date: dateString,
  breakfast: HouseholdMealSchema,
  dinner: HouseholdMealSchema,
});

export const HouseholdMealPlanBodySchema = z.object({
  days: z.array(HouseholdDaySchema).length(WEEKDAYS.length),
  tip: z.string(),
  warnings: z.array(z.string()),
  createdAt: z.string(),
});

export type HouseholdMealPlanBody = z.infer<typeof HouseholdMealPlanBodySchema>;

export const HouseholdReferenceRecipeBodySchema = z.object({
  sourceType: z.enum(SOURCE_TYPES),
  sourceText: z.string().max(4000).optional(),
  sourceUrl: z.string().max(500).optional(),
  imageDataUrls: z
    .array(z.string().max(MAX_IMAGE_CHARS))
    .max(MAX_REFERENCE_IMAGES)
    .refine((urls) => urls.reduce((sum, url) => sum + url.length, 0) <= MAX_TOTAL_IMAGE_CHARS, {
      message: '사진 전체 용량이 너무 큽니다',
    })
    .optional(),
  userNote: z.string().max(300).optional(),
  extracted: ExtractedRecipeSchema,
});

export type HouseholdReferenceRecipeBody = z.infer<typeof HouseholdReferenceRecipeBodySchema>;

export const HouseholdRecipeCacheBodySchema = z.object({
  cacheKey: z.string(),
  recipe: AiRecipeSchema,
});

export type HouseholdRecipeCacheBody = z.infer<typeof HouseholdRecipeCacheBodySchema>;

export const HouseholdImportRequestSchema = z.object({
  settings: HouseholdSettingsBodySchema,
  ingredients: HouseholdIngredientsBodySchema,
  mealPlan: HouseholdMealPlanBodySchema.nullable(),
  referenceRecipes: z
    .array(HouseholdReferenceRecipeBodySchema.and(z.object({createdAt: z.string()})))
    .max(MAX_REFERENCE_RECIPES),
  recipeCache: z.record(
    z.string(),
    HouseholdRecipeCacheBodySchema.omit({cacheKey: true}).extend({savedAt: z.string()}),
  ),
});

export type HouseholdImportRequest = z.infer<typeof HouseholdImportRequestSchema>;

export const MAX_TODOS = 200;

export const HouseholdTodoBodySchema = z.object({
  dueDate: dateString,
  text: z.string().trim().min(1).max(200),
});

export type HouseholdTodoBody = z.infer<typeof HouseholdTodoBodySchema>;

export const HouseholdTodoPatchBodySchema = z
  .object({done: z.boolean().optional(), dueDate: dateString.optional()})
  .refine(body => body.done !== undefined || body.dueDate !== undefined, {
    message: 'done 또는 dueDate 중 하나는 있어야 해요.',
  });

export type HouseholdTodoPatchBody = z.infer<typeof HouseholdTodoPatchBodySchema>;

export const MAX_LIKED_MENUS = 100;

// 참고 레시피(ExtractedRecipeSchema)와 같은 원칙: 저장 시점엔 길이를 자르지 않는다 — "좋아요 누르는
// 순간의 레시피 내용을 그대로 저장한다"는 목표와, AI가 생성하는 summary/steps/ingredients
// (AiRecipeSchema)에 애초에 길이 제한이 없다는 점 때문에, 저장 스키마에 짧은 상한을 걸면 정상적인
// 저장이 실패할 수 있다. 길이 제한은 프롬프트에 넣을 때만(lib/liked-menu.ts의
// selectLikedMenusForPrompt) 적용한다. 개수(배열 길이)만 과도한 요청을 막기 위해 제한한다.
export const HouseholdLikedMenuBodySchema = z.object({
  itemKey: z.string().length(16),
  kind: z.enum(['main', 'side']),
  name: z.string().min(1),
  summary: z.string(),
  ingredients: z.array(z.object({name: z.string(), amount: z.string()})).max(60),
  steps: z.array(z.string()).max(40),
});

export type HouseholdLikedMenuBody = z.infer<typeof HouseholdLikedMenuBodySchema>;
