import {and, eq} from 'drizzle-orm';
import {db} from '@/lib/db/client';
import {
  householdIngredients,
  householdMealPlans,
  householdSettings,
  recipeCache,
  referenceRecipes,
} from '@/lib/db/schema';
import type {
  HouseholdIngredientsBody,
  HouseholdMealPlanBody,
  HouseholdReferenceRecipeBody,
  HouseholdSettingsBody,
} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';
import {DEFAULT_SETTINGS} from '@/lib/prompt';
import type {AiRecipe} from '@/lib/recipe-schema';
import {SAMPLE_AVOID, SAMPLE_FRIDGE} from '@/lib/sample-data';
import {DEFAULT_PANTRY} from '@/lib/shopping';

// lib/ingredients.ts는 모듈 최상단에서 createLocalStore(...)를 호출하고, 그 의존 체인(lib/local-store.ts)이
// useSyncExternalStore를 import한다 — 이 라우트(서버 전용)에서 그 파일을 import하면 Next.js가
// "React Server Component에서 클라이언트 전용 훅을 쓸 수 없다"며 빌드를 막는다. 그래서 DEFAULT_INGREDIENTS를
// 직접 import하는 대신, lib/ingredients.ts의 DEFAULT_INGREDIENTS와 같은 모양을 그 구성 요소
// (SAMPLE_FRIDGE/SAMPLE_AVOID/DEFAULT_PANTRY, 둘 다 React 의존이 없는 모듈)로 그대로 재구성한다.
const DEFAULT_INGREDIENTS: HouseholdIngredientsBody = {
  fridge: SAMPLE_FRIDGE,
  avoid: SAMPLE_AVOID,
  pantry: DEFAULT_PANTRY,
};

// 가족의 현재 데이터 전체를 한 번에 돌려주는 부트스트랩 라우트.
// 응답 모양(HouseholdBootstrapResponse)은 Task 16의 lib/household-bootstrap.ts가 그대로 소비한다.

const TODAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 오늘이 속한 주의 월요일 (YYYY-MM-DD).
 * lib/meal-plan.ts의 비공개 mondayOf와 같은 로직의 사본 — 그 함수는 아직 export되지 않아서
 * (Task 13에서 export로 바뀔 예정) 지금은 이 파일에 그대로 복사해 둔다.
 */
function mondayOf(todayIso: string): string {
  const [y, m, d] = todayIso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const offset = (date.getDay() + 6) % 7; // 월=0 … 일=6
  date.setDate(date.getDate() - offset);
  // toLocalIso 패턴(lib/age.ts)과 동일하게 로컬 타임존 기준 YYYY-MM-DD로 포맷
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export async function GET(request: Request) {
  const household = await requireHousehold(request);
  if (!household) {
    return errorJson(401, '가족 코드가 올바르지 않아요.');
  }

  const today = new URL(request.url).searchParams.get('today');
  if (!today || !TODAY_RE.test(today)) {
    return errorJson(400, 'today 날짜 형식이 올바르지 않아요.');
  }
  const weekStart = mondayOf(today);

  const [settingsRows, ingredientsRows, mealPlanRows, referenceRecipeRows, recipeCacheRows] = await Promise.all([
    db.select().from(householdSettings).where(eq(householdSettings.householdId, household.id)),
    db.select().from(householdIngredients).where(eq(householdIngredients.householdId, household.id)),
    db
      .select()
      .from(householdMealPlans)
      .where(and(eq(householdMealPlans.householdId, household.id), eq(householdMealPlans.weekStart, weekStart))),
    db.select().from(referenceRecipes).where(eq(referenceRecipes.householdId, household.id)),
    db.select().from(recipeCache).where(eq(recipeCache.householdId, household.id)),
  ]);

  const settings = (settingsRows[0]?.data as HouseholdSettingsBody | undefined) ?? DEFAULT_SETTINGS;
  const ingredients = (ingredientsRows[0]?.data as HouseholdIngredientsBody | undefined) ?? DEFAULT_INGREDIENTS;
  const mealPlan = (mealPlanRows[0]?.data as HouseholdMealPlanBody | undefined) ?? null;

  const responseReferenceRecipes = referenceRecipeRows.map(row => ({
    ...(row.data as HouseholdReferenceRecipeBody),
    id: row.id,
    createdAt: row.createdAt.toISOString(),
  }));

  const responseRecipeCache: Record<string, {recipe: AiRecipe; savedAt: string}> = {};
  for (const row of recipeCacheRows) {
    responseRecipeCache[row.cacheKey] = {recipe: row.recipe as AiRecipe, savedAt: row.savedAt.toISOString()};
  }

  return Response.json({
    ok: true,
    settings,
    ingredients,
    mealPlan,
    referenceRecipes: responseReferenceRecipes,
    recipeCache: responseRecipeCache,
  });
}
