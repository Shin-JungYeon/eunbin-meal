import {and, desc, eq, inArray} from 'drizzle-orm';
import {db} from '@/lib/db/client';
import {referenceRecipes} from '@/lib/db/schema';
import {HouseholdReferenceRecipeBodySchema, MAX_REFERENCE_RECIPES} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

export async function POST(request: Request) {
  const household = await requireHousehold(request);
  if (!household) {
    return errorJson(401, '가족 코드가 올바르지 않아요.');
  }

  let body;
  try {
    body = HouseholdReferenceRecipeBodySchema.parse(await request.json());
  } catch {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  const rows = await db
    .insert(referenceRecipes)
    .values({householdId: household.id, data: body})
    .returning();

  const row = rows[0];

  // 예전(localStorage 시절) capEntries처럼 가족당 최대 MAX_REFERENCE_RECIPES개만 남기고, 넘치면
  // 가장 오래된 것부터 지운다. 최신 MAX개를 건너뛴(offset) 나머지가 지울 대상이다.
  const overflow = await db
    .select({id: referenceRecipes.id})
    .from(referenceRecipes)
    .where(eq(referenceRecipes.householdId, household.id))
    .orderBy(desc(referenceRecipes.createdAt), desc(referenceRecipes.id))
    .offset(MAX_REFERENCE_RECIPES);
  if (overflow.length > 0) {
    await db.delete(referenceRecipes).where(
      and(
        eq(referenceRecipes.householdId, household.id),
        inArray(
          referenceRecipes.id,
          overflow.map(r => r.id),
        ),
      ),
    );
  }

  return Response.json({
    ok: true,
    entry: {...body, id: row.id, createdAt: row.createdAt.toISOString()},
  });
}
