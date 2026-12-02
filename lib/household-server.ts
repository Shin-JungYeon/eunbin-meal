import {eq} from 'drizzle-orm';
import {db} from '@/lib/db/client';
import {households} from '@/lib/db/schema';
import {isValidHouseholdCode, normalizeHouseholdCode} from '@/lib/household-code';

// 서버(API 라우트) 전용: household 인증/조회에 공통으로 쓰는 헬퍼.
// errorJson은 lib/ai-server.ts의 것과 같은 모양이지만 따로 둔다 (AI 전용 모듈에 DB 라우트가 의존하지 않도록).

export function errorJson(status: number, error: string) {
  return Response.json({ok: false as const, error}, {status});
}

export async function findHouseholdByCode(code: string): Promise<{id: string; code: string} | null> {
  const normalized = normalizeHouseholdCode(code);
  const rows = await db.select().from(households).where(eq(households.code, normalized));
  const row = rows[0];
  if (!row) return null;
  return {id: row.id, code: row.code};
}

export async function requireHousehold(request: Request): Promise<{id: string; code: string} | null> {
  const code = request.headers.get('X-Household-Code');
  if (!code || !isValidHouseholdCode(code)) return null;
  return findHouseholdByCode(code);
}
