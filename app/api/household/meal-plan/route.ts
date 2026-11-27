import {db} from '@/lib/db/client';
import {householdMealPlans} from '@/lib/db/schema';
import {HouseholdMealPlanBodySchema} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

// household-schema.ts의 dateString은 자릿수 모양(YYYY-MM-DD)만 확인하고 달력상 실존 여부는 보지 않는다
// (예: "2026-13-99"도 그 정규식은 통과시킨다). weekStart는 Postgres `date` 컬럼 값이자 복합 PK의 일부라서,
// 실존하지 않는 날짜를 그대로 보내면 zod는 통과해도 insert에서 DB 에러(500)로 터진다. 그래서 여기서만
// (공유 스키마 파일은 건드리지 않고) 실제 달력 날짜인지 왕복 검증한다.
function isRealCalendarDate(dateStr: string): boolean {
  const date = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return false;
  return date.toISOString().slice(0, 10) === dateStr;
}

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

  const weekStart = body.days[0].date;
  if (!isRealCalendarDate(weekStart)) {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  await db
    .insert(householdMealPlans)
    .values({householdId: household.id, weekStart, data: body, updatedAt: new Date()})
    .onConflictDoUpdate({
      target: [householdMealPlans.householdId, householdMealPlans.weekStart],
      set: {data: body, updatedAt: new Date()},
    });

  return Response.json({ok: true});
}
