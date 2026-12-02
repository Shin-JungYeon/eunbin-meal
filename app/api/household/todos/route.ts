import {and, desc, eq, inArray} from 'drizzle-orm';
import {db} from '@/lib/db/client';
import {householdTodos} from '@/lib/db/schema';
import {HouseholdTodoBodySchema, MAX_TODOS} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

export async function POST(request: Request) {
  const household = await requireHousehold(request);
  if (!household) {
    return errorJson(401, '가족 코드가 올바르지 않아요.');
  }

  let body;
  try {
    body = HouseholdTodoBodySchema.parse(await request.json());
  } catch {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  const rows = await db.insert(householdTodos).values({householdId: household.id, ...body}).returning();
  const row = rows[0];

  // reference_recipes POST 라우트와 동일한 eviction: 가족당 MAX_TODOS개 초과분을 오래된 것부터 지운다.
  const overflow = await db
    .select({id: householdTodos.id})
    .from(householdTodos)
    .where(eq(householdTodos.householdId, household.id))
    .orderBy(desc(householdTodos.createdAt), desc(householdTodos.id))
    .offset(MAX_TODOS);
  if (overflow.length > 0) {
    await db.delete(householdTodos).where(
      and(
        eq(householdTodos.householdId, household.id),
        inArray(
          householdTodos.id,
          overflow.map(r => r.id),
        ),
      ),
    );
  }

  return Response.json({
    ok: true,
    entry: {
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      linkedDate: row.linkedDate,
      dueDate: row.dueDate,
      text: row.text,
      done: row.done,
    },
  });
}
