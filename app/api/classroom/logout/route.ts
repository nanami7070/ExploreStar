/**
 * POST /api/classroom/logout — leave the classroom.
 *
 * Revokes the session the cookie names (when it names one) and clears both
 * the session cookie and the anonymous cookie. Idempotent: logging out twice
 * or without a session is a 200. Same-origin JSON only, because it clears
 * cookies. Learning records are never touched.
 */
import { isSameOriginJsonRequest } from '@/lib/persistence/owner-claim-http';
import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getClassroomDb } from '@/lib/inquiry/server/classroom/db';
import { readClassroomSessionToken } from '@/lib/server/identity/classroom/auth-method';
import { classroomLogoutCookies, logoutClassroom } from '@/lib/server/identity/classroom/service';
import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  const responseHeaders = new Headers();
  responseHeaders.set('cache-control', 'no-store');

  if (!isSameOriginJsonRequest(request)) {
    return ownerApiError('CROSS_ORIGIN_REFUSED', 403, '退出课堂必须由本网站发起', responseHeaders);
  }

  try {
    const token = readClassroomSessionToken(request.headers);
    if (token !== null) {
      const db = await getClassroomDb();
      await logoutClassroom(db, token);
    }
    for (const cookie of await classroomLogoutCookies()) {
      responseHeaders.append('Set-Cookie', cookie);
    }
    return ownerJson({ ok: true }, 200, responseHeaders);
  } catch {
    return ownerApiError('INTERNAL_ERROR', 503, '暂时无法退出课堂', responseHeaders);
  }
}
