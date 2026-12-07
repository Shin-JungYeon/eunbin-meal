import {and, eq} from 'drizzle-orm';
import {z} from 'zod';
import {db} from '@/lib/db/client';
import {householdLikedMenus} from '@/lib/db/schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

export async function DELETE(request: Request, {params}: {params: Promise<{id: string}>}) {
  const household = await requireHousehold(request);
  if (!household) return errorJson(401, '가족 코드가 올바르지 않아요.');

  const {id} = await params;
  if (!z.guid().safeParse(id).success) return errorJson(400, '요청 형식이 올바르지 않아요.');

  await db.delete(householdLikedMenus)
    .where(and(eq(householdLikedMenus.householdId, household.id), eq(householdLikedMenus.id, id)));

  return Response.json({ok: true});
}
