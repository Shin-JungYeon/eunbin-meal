import {db} from '@/lib/db/client';
import {referenceRecipes} from '@/lib/db/schema';
import {HouseholdReferenceRecipeBodySchema} from '@/lib/household-schema';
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

  return Response.json({
    ok: true,
    entry: {...body, id: row.id, createdAt: row.createdAt.toISOString()},
  });
}
