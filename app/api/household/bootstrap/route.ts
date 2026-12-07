import {and, eq, inArray} from 'drizzle-orm';
import {addDays, mondayOf, toLocalIso} from '@/lib/age';
import {db} from '@/lib/db/client';
import {
  householdIngredients,
  householdLikedMenus,
  householdMealPlans,
  householdSettings,
  householdTodos,
  recipeCache,
  referenceRecipes,
} from '@/lib/db/schema';
import type {
  HouseholdIngredientsBody,
  HouseholdMealPlanBody,
  HouseholdReferenceRecipeBody,
  HouseholdSettingsBody,
} from '@/lib/household-schema';
import {isRealCalendarDate} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';
import {DEFAULT_SETTINGS} from '@/lib/prompt';
import type {AiRecipe} from '@/lib/recipe-schema';
import {SAMPLE_AVOID, SAMPLE_FRIDGE} from '@/lib/sample-data';
import {DEFAULT_PANTRY} from '@/lib/shopping';

// lib/ingredients.ts는 모듈 최상단에서 createSyncedStore(...)를 호출하고, 그 의존 체인(lib/synced-store.ts)이
// useSyncExternalStore/useCallback을 import한다 — 이 라우트(서버 전용)에서 그 파일을 import하면 Next.js가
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

export async function GET(request: Request) {
  const household = await requireHousehold(request);
  if (!household) {
    return errorJson(401, '가족 코드가 올바르지 않아요.');
  }

  const today = new URL(request.url).searchParams.get('today');
  if (!today || !isRealCalendarDate(today)) {
    return errorJson(400, 'today 날짜 형식이 올바르지 않아요.');
  }
  const monday = mondayOf(today);
  // 화면이 "이번 주"/"다음 주" 두 장을 동시에 보여주므로, 둘 다 한 번에 내려준다.
  const weekStarts = [toLocalIso(monday), addDays(monday, 7)];

  const [settingsRows, ingredientsRows, mealPlanRows, referenceRecipeRows, recipeCacheRows, todoRows, likedMenuRows] =
    await Promise.all([
      db.select().from(householdSettings).where(eq(householdSettings.householdId, household.id)),
      db.select().from(householdIngredients).where(eq(householdIngredients.householdId, household.id)),
      db
        .select()
        .from(householdMealPlans)
        .where(
          and(eq(householdMealPlans.householdId, household.id), inArray(householdMealPlans.weekStart, weekStarts)),
        ),
      db.select().from(referenceRecipes).where(eq(referenceRecipes.householdId, household.id)),
      db.select().from(recipeCache).where(eq(recipeCache.householdId, household.id)),
      // 할 일은 식단처럼 주 단위가 아니라 가구 전체 기간에 걸쳐 쌓이므로 날짜 필터를 걸지 않는다.
      db.select().from(householdTodos).where(eq(householdTodos.householdId, household.id)),
      // 좋아하는 메뉴도 할 일처럼 주 단위가 아니라 가구 전체 기간에 걸쳐 쌓이므로 날짜 필터를 걸지 않는다.
      db.select().from(householdLikedMenus).where(eq(householdLikedMenus.householdId, household.id)),
    ]);

  const settings = (settingsRows[0]?.data as HouseholdSettingsBody | undefined) ?? DEFAULT_SETTINGS;
  const ingredients = (ingredientsRows[0]?.data as HouseholdIngredientsBody | undefined) ?? DEFAULT_INGREDIENTS;
  const mealPlans = mealPlanRows.map(row => row.data as HouseholdMealPlanBody);

  const responseReferenceRecipes = referenceRecipeRows.map(row => ({
    ...(row.data as HouseholdReferenceRecipeBody),
    id: row.id,
    createdAt: row.createdAt.toISOString(),
  }));

  const responseRecipeCache: Record<string, {recipe: AiRecipe; savedAt: string}> = {};
  for (const row of recipeCacheRows) {
    responseRecipeCache[row.cacheKey] = {recipe: row.recipe as AiRecipe, savedAt: row.savedAt.toISOString()};
  }

  const responseTodos = todoRows.map(row => ({
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    dueDate: row.dueDate,
    text: row.text,
    done: row.done,
  }));

  const responseLikedMenus = likedMenuRows.map(row => ({
    id: row.id,
    itemKey: row.itemKey,
    kind: row.kind,
    name: row.name,
    summary: row.summary,
    ingredients: row.ingredients,
    steps: row.steps,
    createdAt: row.createdAt.toISOString(),
  }));

  return Response.json({
    ok: true,
    settings,
    ingredients,
    mealPlans,
    referenceRecipes: responseReferenceRecipes,
    recipeCache: responseRecipeCache,
    todos: responseTodos,
    likedMenus: responseLikedMenus,
  });
}
