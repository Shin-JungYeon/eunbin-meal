import {z} from 'zod';
import {ExtractedRecipeSchema, SOURCE_TYPES} from './reference-recipe-schema';
import {AiRecipeSchema} from './recipe-schema';
import {WEEKDAYS} from './meal-plan-schema';

// 가족 공유(household) API의 요청 본문 모양. 필드·길이 상한은 meal-plan-schema.ts와 맞춘다.

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const MAX_SIDES = 6;
const MAX_REFERENCE_RECIPES = 100;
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
  extraNote: z.string().max(300),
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
