/**
 * POST /api/classroom/join — a student joins their classroom.
 *
 * Three inputs: the classroom code, the in-class number and the student's own
 * access code. Success opens a server-side session and answers with the
 * session cookie (HttpOnly) plus the anonymous cookie cleared, so a shared
 * device never mixes a previous visitor's anonymous work into this identity.
 * Failure codes never reveal whether a student number exists.
 *
 * Same-origin JSON only (the response sets cookies), and rate-limited per
 * (classroom code, student number): see `lib/inquiry/server/classroom/`.
 */
import { isSameOriginJsonRequest } from '@/lib/persistence/owner-claim-http';
import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getClassroomDb } from '@/lib/inquiry/server/classroom/db';
import {
  joinClassroom,
  classroomLoginCookies,
} from '@/lib/server/identity/classroom/service';
import { classroomJoinLimiter, joinAttemptKey } from '@/lib/inquiry/server/classroom/rate-limit';
import {
  normalizeAccessCode,
  normalizeClassCode,
  normalizeStudentNumber,
} from '@/lib/inquiry/server/classroom/codes';
import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  const responseHeaders = new Headers();
  responseHeaders.set('cache-control', 'no-store');

  if (!isSameOriginJsonRequest(request)) {
    return ownerApiError(
      'CROSS_ORIGIN_REFUSED',
      403,
      '课堂加入必须由本网站发起',
      responseHeaders,
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return ownerApiError('INVALID_REQUEST', 400, '请求格式不正确', responseHeaders);
  }

  const classCode = normalizeClassCode(body.classCode);
  const studentNumber = normalizeStudentNumber(body.studentNumber);
  const accessCode = normalizeAccessCode(body.accessCode);
  // The same message for every malformed input: nothing about which field or
  // which value, so a guesser learns nothing.
  if (classCode === null || studentNumber === null || accessCode === null) {
    return ownerApiError('INVALID_REQUEST', 400, '班级码、编号或访问码不正确', responseHeaders);
  }

  const limit = classroomJoinLimiter.consume(joinAttemptKey(classCode, studentNumber));
  if (limit.limited) {
    const response = ownerApiError(
      'RATE_LIMITED',
      429,
      '试得太多次了，请稍等一分钟再试',
      responseHeaders,
    );
    response.headers.set('Retry-After', String(limit.retryAfterSeconds));
    return response;
  }

  try {
    const db = await getClassroomDb();
    const outcome = await joinClassroom(db, { classCode, studentNumber, accessCode });
    if (outcome.status === 'ok') {
      classroomJoinLimiter.recordSuccess(joinAttemptKey(classCode, studentNumber));
      for (const cookie of await classroomLoginCookies(outcome.token)) {
        responseHeaders.append('Set-Cookie', cookie);
      }
      return ownerJson(
        {
          identity: {
            learnerId: outcome.identity.learner.id,
            studentNumber: outcome.identity.learner.studentNumber,
            classroomId: outcome.identity.classroom.id,
            classroomCode: outcome.identity.classroom.code,
            classroomName: outcome.identity.classroom.displayName,
          },
        },
        200,
        responseHeaders,
      );
    }
    if (outcome.status === 'classroom_disabled') {
      return ownerApiError('CLASSROOM_DISABLED', 403, '这个班级已经停用了', responseHeaders);
    }
    if (outcome.status === 'learner_disabled') {
      return ownerApiError('LEARNER_DISABLED', 403, '这个编号的访问权限已经停用', responseHeaders);
    }
    // classroom_not_found and bad_credentials answer the same 401: whether the
    // classroom code or the student number exists is not the caller's business.
    return ownerApiError('INVALID_CREDENTIAL', 401, '班级码、编号或访问码不正确', responseHeaders);
  } catch (error) {
    if ((error as Error)?.name === 'InquiryStoreError') {
      return ownerApiError('INTERNAL_ERROR', 503, '暂时无法加入课堂，请稍后再试', responseHeaders);
    }
    console.error('[classroom] join failed', error);
    return ownerApiError('INTERNAL_ERROR', 500, '加入课堂失败', responseHeaders);
  }
}
