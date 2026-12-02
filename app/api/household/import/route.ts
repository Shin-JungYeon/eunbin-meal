import type {BatchItem} from 'drizzle-orm/batch';
import {db} from '@/lib/db/client';
import {householdIngredients, householdMealPlans, householdSettings, recipeCache, referenceRecipes} from '@/lib/db/schema';
import {HouseholdImportRequestSchema, type HouseholdImportRequest} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

// Postgres unique_violation — household_settings/household_ingredients의 household_id가 PK라서
// 이미 데이터가 있으면 이 코드로 insert가 실패한다. 이걸 멱등 가드로 그대로 쓴다.
const UNIQUE_VIOLATION = '23505';

export async function POST(request: Request) {
  const household = await requireHousehold(request);
  if (!household) {
    return errorJson(401, '가족 코드가 올바르지 않아요.');
  }

  let body: HouseholdImportRequest;
  try {
    body = HouseholdImportRequestSchema.parse(await request.json());
  } catch {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  const optional: BatchItem<'pg'>[] = [];

  if (body.mealPlan) {
    optional.push(
      db.insert(householdMealPlans).values({
        householdId: household.id,
        weekStart: body.mealPlan.days[0].date,
        data: body.mealPlan,
      }),
    );
  }

  for (const {createdAt, ...data} of body.referenceRecipes) {
    optional.push(
      db.insert(referenceRecipes).values({
        householdId: household.id,
        createdAt: new Date(createdAt),
        data,
      }),
    );
  }

  for (const [cacheKey, entry] of Object.entries(body.recipeCache)) {
    optional.push(
      db.insert(recipeCache).values({
        householdId: household.id,
        cacheKey,
        recipe: entry.recipe,
        savedAt: new Date(entry.savedAt),
      }),
    );
  }

  try {
    // db.batch는 neon-http 드라이버가 지원하는 유일한 트랜잭션 수단이다(db.transaction은
    // neon-http에서 "No transactions support in neon-http driver"로 던진다 — 직접 확인함).
    // 배열 전체가 Neon의 HTTP transaction 엔드포인트로 한 번에 전송되어 하나의 Postgres
    // 트랜잭션으로 실행되므로, household_settings insert가 PK 충돌로 실패하면 이 배치 안의
    // 다른 insert(ingredients/mealPlan/referenceRecipes/recipeCache)도 전부 롤백된다.
    await db.batch([
      db.insert(householdSettings).values({householdId: household.id, data: body.settings}),
      db.insert(householdIngredients).values({householdId: household.id, data: body.ingredients}),
      ...optional,
    ]);
  } catch (error: unknown) {
    if (error && typeof error === 'object' && 'code' in error && error.code === UNIQUE_VIOLATION) {
      return errorJson(409, '이미 데이터가 있는 가족이라 가져오기를 할 수 없어요.');
    }
    console.error('[household/import] error', error);
    return errorJson(500, '데이터를 가져오지 못했어요. 다시 시도해 주세요.');
  }

  return Response.json({ok: true});
}
