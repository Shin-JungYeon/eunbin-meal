import {db} from '@/lib/db/client';
import {households} from '@/lib/db/schema';
import {generateHouseholdCode} from '@/lib/household-code';
import {errorJson, findHouseholdByCode} from '@/lib/household-server';

const MAX_RETRIES = 5;

export async function POST() {
  try {
    let code = generateHouseholdCode();
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const existing = await findHouseholdByCode(code);
      if (!existing) break;
      code = generateHouseholdCode();
    }

    await db.insert(households).values({code}).returning();
    return Response.json({ok: true, code});
  } catch (error) {
    console.error('[household] create error', error);
    return errorJson(500, '가족 코드를 만들지 못했어요. 다시 시도해 주세요.');
  }
}
