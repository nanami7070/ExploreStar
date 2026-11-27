/**
 * GET /api/classroom/me — the classroom identity of the current request.
 *
 * - no classroom session cookie → `200 { identity: null }` (anonymous mode);
 * - a live session → `200 { identity: {…} }`;
 * - a session cookie that is expired, revoked or otherwise unusable →
 *   `401`, with the cookie cleared so the browser stops presenting it and the
 *   student can join again.
 */
import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getClassroomDb } from '@/lib/inquiry/server/classroom/db';
import {
  clearClassroomSessionCookieHeader,
  readClassroomSessionToken,
} from '@/lib/server/identity/classroom/auth-method';
import { resolveSessionIdentity } from '@/lib/server/identity/classroom/service';
import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  const responseHeaders = new Headers();
  responseHeaders.set('cache-control', 'no-store');

  const token = readClassroomSessionToken(request.headers);
  if (token === null) {
    return ownerJson({ identity: null }, 200, responseHeaders);
  }

  try {
    const db = await getClassroomDb();
    const session = await resolveSessionIdentity(db, token);
    if (!session) {
      responseHeaders.append('Set-Cookie', clearClassroomSessionCookieHeader());
      return ownerApiError(
        'INVALID_CREDENTIAL',
        401,
        '课堂登录已经失效，请重新加入',
        responseHeaders,
      );
    }
    const { learner, classroom } = session.identity;
    return ownerJson(
      {
        identity: {
          learnerId: learner.id,
          studentNumber: learner.studentNumber,
          classroomId: classroom.id,
          classroomCode: classroom.code,
          classroomName: classroom.displayName,
        },
      },
      200,
      responseHeaders,
    );
  } catch {
    return ownerApiError('INTERNAL_ERROR', 503, '暂时无法读取课堂信息', responseHeaders);
  }
}
