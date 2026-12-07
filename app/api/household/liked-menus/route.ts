import {and, desc, eq, inArray} from 'drizzle-orm';
import {db} from '@/lib/db/client';
import {householdLikedMenus} from '@/lib/db/schema';
import {HouseholdLikedMenuBodySchema, MAX_LIKED_MENUS} from '@/lib/household-schema';
import {errorJson, requireHousehold} from '@/lib/household-server';

export async function POST(request: Request) {
  const household = await requireHousehold(request);
  if (!household) return errorJson(401, '가족 코드가 올바르지 않아요.');

  let body;
  try {
    body = HouseholdLikedMenuBodySchema.parse(await request.json());
  } catch {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  const inserted = await db
    .insert(householdLikedMenus)
    .values({householdId: household.id, ...body})
    .onConflictDoNothing({target: [householdLikedMenus.householdId, householdLikedMenus.itemKey]})
    .returning();

  const row =
    inserted[0] ??
    (
      await db
        .select()
        .from(householdLikedMenus)
        .where(and(eq(householdLikedMenus.householdId, household.id), eq(householdLikedMenus.itemKey, body.itemKey)))
    )[0];

  // reference_recipes POST 라우트와 동일한 eviction: 가족당 MAX_LIKED_MENUS개 초과분을 오래된 것부터 지운다.
  const overflow = await db
    .select({id: householdLikedMenus.id})
    .from(householdLikedMenus)
    .where(eq(householdLikedMenus.householdId, household.id))
    .orderBy(desc(householdLikedMenus.createdAt), desc(householdLikedMenus.id))
    .offset(MAX_LIKED_MENUS);
  if (overflow.length > 0) {
    await db.delete(householdLikedMenus).where(
      and(eq(householdLikedMenus.householdId, household.id), inArray(householdLikedMenus.id, overflow.map(r => r.id))),
    );
  }

  return Response.json({
    ok: true,
    entry: {
      id: row.id,
      itemKey: row.itemKey,
      kind: row.kind,
      name: row.name,
      summary: row.summary,
      ingredients: row.ingredients,
      steps: row.steps,
      createdAt: row.createdAt.toISOString(),
    },
  });
}
