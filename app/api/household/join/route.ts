import {HouseholdJoinRequestSchema} from '@/lib/household-schema';
import {errorJson, findHouseholdByCode} from '@/lib/household-server';

export async function POST(request: Request) {
  let code: string;
  try {
    ({code} = HouseholdJoinRequestSchema.parse(await request.json()));
  } catch {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  const household = await findHouseholdByCode(code);
  if (!household) {
    return errorJson(404, '코드를 찾을 수 없어요.');
  }
  return Response.json({ok: true, code: household.code});
}
