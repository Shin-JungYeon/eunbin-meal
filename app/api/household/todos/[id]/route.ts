import {and, eq} from 'drizzle-orm';
import {z} from 'zod';
import {db} from '@/lib/db/client';
import {householdTodos} from '@/lib/db/schema';
import {HouseholdTodoPatchBodySchema} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

export async function PATCH(request: Request, {params}: {params: Promise<{id: string}>}) {
  const household = await requireHousehold(request);
  if (!household) {
    return errorJson(401, '가족 코드가 올바르지 않아요.');
  }

  const {id} = await params;
  if (!z.guid().safeParse(id).success) {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  let body;
  try {
    body = HouseholdTodoPatchBodySchema.parse(await request.json());
  } catch {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  const updates: Partial<{done: boolean; dueDate: string}> = {};
  if (body.done !== undefined) updates.done = body.done;
  if (body.dueDate !== undefined) updates.dueDate = body.dueDate;

  await db
    .update(householdTodos)
    .set(updates)
    .where(and(eq(householdTodos.householdId, household.id), eq(householdTodos.id, id)));

  return Response.json({ok: true});
}

export async function DELETE(request: Request, {params}: {params: Promise<{id: string}>}) {
  const household = await requireHousehold(request);
  if (!household) {
    return errorJson(401, '가족 코드가 올바르지 않아요.');
  }

  const {id} = await params;
  if (!z.guid().safeParse(id).success) {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  await db
    .delete(householdTodos)
    .where(and(eq(householdTodos.householdId, household.id), eq(householdTodos.id, id)));

  return Response.json({ok: true});
}
