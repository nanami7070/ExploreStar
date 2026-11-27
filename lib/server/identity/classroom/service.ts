/**
 * The classroom identity service (P5-A-1): joining a classroom, reading the
 * current identity and logging out. Lives inside core identity because the
 * responses must clear the anonymous owner cookie — a credential only
 * `lib/server/identity/` may touch (see `tests/server/identity/
 * cookie-guard.test.ts`). The routes (`/api/classroom/*`) call these; the
 * auth method (`./auth-method.ts`) is what makes the identity visible to
 * every other owner-scoped API.
 */

import type { ClassroomDb } from '@/lib/inquiry/server/classroom/db';
import { verifyCredential } from '@/lib/inquiry/server/classroom/credentials';
import {
  createClassroomSession,
  getClassroomByCode,
  getClassroomLearner,
  getLearnerRowByNumber,
  getLiveSession,
  revokeClassroomSession,
  type ClassroomIdentity,
  type SessionWithIdentity,
} from '@/lib/inquiry/server/classroom/store';
import { clearAnonymousCookieHeader } from '../anonymous-cookie';
import {
  CLASSROOM_SESSION_TTL_MS,
  clearClassroomSessionCookieHeader,
  classroomSessionCookieHeader,
  generateSessionToken,
  hashSessionToken,
} from './auth-method';

export type JoinOutcome =
  | { status: 'ok'; token: string; expiresAt: string; identity: ClassroomIdentity }
  | { status: 'classroom_not_found' }
  | { status: 'bad_credentials' }
  | { status: 'classroom_disabled' }
  | { status: 'learner_disabled' };

/**
 * Verify the three join inputs against one learner row and open a session.
 * Every failure answers `bad_credentials` (the learner row does not even
 * exist, the code is wrong, or the classroom is unknown: indistinguishable to
 * the caller, as required); a real-but-disabled learner or classroom answers
 * its own code so the teacher-facing message can differ.
 */
export async function joinClassroom(
  db: ClassroomDb,
  input: { classCode: string; studentNumber: number; accessCode: string },
): Promise<JoinOutcome> {
  const classroom = await getClassroomByCode(db, input.classCode);
  if (!classroom) return { status: 'classroom_not_found' };
  if (classroom.status !== 'active') return { status: 'classroom_disabled' };

  const learnerRow = await getLearnerRowByNumber(db, classroom.id, input.studentNumber);
  // The dummy-salt derivation inside verifyCredential keeps a missing learner
  // from answering faster than a wrong code on an existing one.
  const matches =
    learnerRow !== null &&
    (await verifyCredential(
      input.accessCode,
      learnerRow.credential_salt,
      learnerRow.credential_hash,
    ));
  if (!matches) return { status: 'bad_credentials' };
  const learner = await getClassroomLearner(db, learnerRow.id);
  if (!learner || learner.status !== 'active') return { status: 'learner_disabled' };

  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + CLASSROOM_SESSION_TTL_MS);
  const session = await createClassroomSession(db, {
    learnerId: learner.id,
    tokenHash: hashSessionToken(token),
    expiresAt,
  });
  return {
    status: 'ok',
    token,
    expiresAt: session.expiresAt,
    identity: { learner, classroom },
  };
}

/** The identity a presented session token stands for; `null` when unusable. */
export async function resolveSessionIdentity(
  db: ClassroomDb,
  token: string,
): Promise<SessionWithIdentity | null> {
  return getLiveSession(db, hashSessionToken(token), new Date());
}

/**
 * Open a classroom session directly for a learner — the teacher-side and test
 * path that skips credential typing. Returns the raw cookie token.
 */
export async function createSessionForLearner(
  db: ClassroomDb,
  learnerId: string,
): Promise<{ token: string; expiresAt: string } | null> {
  const learner = await getClassroomLearner(db, learnerId);
  if (!learner || learner.status !== 'active') return null;
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + CLASSROOM_SESSION_TTL_MS);
  await createClassroomSession(db, {
    learnerId,
    tokenHash: hashSessionToken(token),
    expiresAt,
  });
  return { token, expiresAt: expiresAt.toISOString() };
}

/** Revoke the session a token names; unknown tokens are fine (idempotent). */
export async function logoutClassroom(db: ClassroomDb, token: string): Promise<void> {
  await revokeClassroomSession(db, hashSessionToken(token));
}

/**
 * Set-Cookie values a classroom login response carries: the session cookie,
 * and the anonymous cookie cleared so a shared device never mixes its old
 * anonymous owner into the classroom identity.
 */
export function classroomLoginCookies(token: string): readonly string[] {
  return [classroomSessionCookieHeader(token), clearAnonymousCookieHeader()];
}

/** Set-Cookie values a logout response carries: session and anonymous cookie gone. */
export function classroomLogoutCookies(): readonly string[] {
  return [clearClassroomSessionCookieHeader(), clearAnonymousCookieHeader()];
}
