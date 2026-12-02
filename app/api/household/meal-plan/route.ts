import {db} from '@/lib/db/client';
import {householdMealPlans} from '@/lib/db/schema';
import {HouseholdMealPlanBodySchema} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

export async function PUT(request: Request) {
  const household = await requireHousehold(request);
  if (!household) {
    return errorJson(401, '가족 코드가 올바르지 않아요.');
  }

  let body;
  try {
    body = HouseholdMealPlanBodySchema.parse(await request.json());
  } catch {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  // days[].date는 공유 스키마(household-schema.ts의 dateString)가 실제 달력 날짜인지까지 검증한다.
  const weekStart = body.days[0].date;

  await db
    .insert(householdMealPlans)
    .values({householdId: household.id, weekStart, data: body, updatedAt: new Date()})
    .onConflictDoUpdate({
      target: [householdMealPlans.householdId, householdMealPlans.weekStart],
      set: {data: body, updatedAt: new Date()},
    });

  return Response.json({ok: true});
}
