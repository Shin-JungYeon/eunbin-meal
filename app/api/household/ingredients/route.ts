import {db} from '@/lib/db/client';
import {householdIngredients} from '@/lib/db/schema';
import {HouseholdIngredientsBodySchema} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

export async function PUT(request: Request) {
  const household = await requireHousehold(request);
  if (!household) {
    return errorJson(401, '가족 코드가 올바르지 않아요.');
  }

  let body;
  try {
    body = HouseholdIngredientsBodySchema.parse(await request.json());
  } catch {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  await db
    .insert(householdIngredients)
    .values({householdId: household.id, data: body, updatedAt: new Date()})
    .onConflictDoUpdate({
      target: householdIngredients.householdId,
      set: {data: body, updatedAt: new Date()},
    });

  return Response.json({ok: true});
}
