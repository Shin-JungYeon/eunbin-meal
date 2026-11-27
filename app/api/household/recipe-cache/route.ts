import {db} from '@/lib/db/client';
import {recipeCache} from '@/lib/db/schema';
import {HouseholdRecipeCacheBodySchema} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

export async function PUT(request: Request) {
  const household = await requireHousehold(request);
  if (!household) {
    return errorJson(401, '가족 코드가 올바르지 않아요.');
  }

  let body;
  try {
    body = HouseholdRecipeCacheBodySchema.parse(await request.json());
  } catch {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  await db
    .insert(recipeCache)
    .values({householdId: household.id, cacheKey: body.cacheKey, recipe: body.recipe, savedAt: new Date()})
    .onConflictDoUpdate({
      target: [recipeCache.householdId, recipeCache.cacheKey],
      set: {recipe: body.recipe, savedAt: new Date()},
    });

  return Response.json({ok: true});
}
