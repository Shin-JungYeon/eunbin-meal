import {and, eq} from 'drizzle-orm';
import {z} from 'zod';
import {db} from '@/lib/db/client';
import {referenceRecipes} from '@/lib/db/schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

export async function DELETE(request: Request, {params}: {params: Promise<{id: string}>}) {
  const household = await requireHousehold(request);
  if (!household) {
    return errorJson(401, '가족 코드가 올바르지 않아요.');
  }

  const {id} = await params;
  // id 컬럼은 uuid라서, 모양이 틀린 값을 그대로 쿼리에 넣으면 Postgres가 22P02로 던져 500이 된다.
  if (!z.guid().safeParse(id).success) {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  // householdId와 id를 함께 걸어야 한다 — id만으로 지우면 다른 가족의 행을 id 추측/브루트포스로 지울 수 있다.
  await db
    .delete(referenceRecipes)
    .where(and(eq(referenceRecipes.householdId, household.id), eq(referenceRecipes.id, id)));

  return Response.json({ok: true});
}
