/**
 * The `classroomSession` owner auth method (P5-A-1).
 *
 * A browser that joined a classroom holds a `classroom_session` HttpOnly
 * cookie carrying the raw session token; only its SHA-256 is stored
 * (`lib/inquiry/server/classroom/store.ts`). This method turns that cookie
 * into the learner's owner principal, and is registered before the anonymous
 * fallback so every owner-scoped route (all of `/api/inquiry/*`) resolves a
 * logged-in student to their stable anonymous owner id `classroom:<learnerId>`.
 *
 * Resolution contract (`../types.ts`):
 * - no classroom cookie at all → `not-applicable`: the request falls through
 *   to the anonymous cookie, i.e. the existing anonymous dev mode;
 * - a cookie that is malformed, expired, revoked or whose learner/classroom
 *   is disabled → `invalid`: refused with 401, and never silently downgraded
 *   to a different identity;
 * - a live session → `authenticated` with `kind: 'user'`, assurance
 *   `verified`, and no roles. Classroom owner ids are described as `user`
 *   (`describeStoredOwner`), so they can never be claimed away or retired by
 *   the owner-merge machinery.
 *
 * The session has a fixed lifetime (`CLASSROOM_SESSION_TTL_MS`, 8 hours,
 * covering a school day) and is never renewed here; a teacher action that
 * revokes it (reset credential, disable learner) takes effect on the next
 * request. The database is only touched when the cookie is present.
 */

import { createHash, randomBytes } from 'node:crypto';

import { cookiesAreSecure } from '@/lib/server/cookie-secure';
import type { ClassroomDb } from '@/lib/inquiry/server/classroom/db';
import { getClassroomDb } from '@/lib/inquiry/server/classroom/db';
import {
  getLiveSession,
  ownerIdForLearner,
} from '@/lib/inquiry/server/classroom/store';
import type {
  OwnerAuthMethod,
  OwnerAuthMethodResult,
  OwnerPrincipal,
  StoredOwnerDescription,
} from '../types';

export const CLASSROOM_SESSION_COOKIE = 'classroom_session';

/** A school day in milliseconds: the fixed lifetime of a classroom session. */
export const CLASSROOM_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export const CLASSROOM_SESSION_MAX_AGE_SECONDS = CLASSROOM_SESSION_TTL_MS / 1000;

/** 32 random bytes, base64url: 43 characters, unguessable (256 bits). */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** The stored form of a session token: what the sessions table indexes. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

const LEARNER_OWNER_ID_PATTERN =
  /^classroom:cl-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether `ownerId` is the shape this method mints. */
export function isClassroomOwnerId(ownerId: string): boolean {
  return LEARNER_OWNER_ID_PATTERN.test(ownerId);
}

/** A session token as the cookie carries it: 43 base64url characters. */
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function readCookie(headers: Headers, name: string): string | undefined {
  const encoded = headers.get('cookie');
  if (!encoded) return undefined;
  for (const item of encoded.split(';')) {
    const separator = item.indexOf('=');
    if (separator < 0 || item.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(item.slice(separator + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** The session token a request's cookie names, when well-formed; else `null`. */
export function readClassroomSessionToken(headers: Headers): string | null {
  const value = readCookie(headers, CLASSROOM_SESSION_COOKIE);
  return value && SESSION_TOKEN_PATTERN.test(value) ? value : null;
}

export function classroomSessionCookieHeader(token: string): string {
  const secure = cookiesAreSecure() ? '; Secure' : '';
  return (
    `${CLASSROOM_SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; ` +
    `Max-Age=${CLASSROOM_SESSION_MAX_AGE_SECONDS}${secure}`
  );
}

/** The `Set-Cookie` value that removes the classroom session cookie. */
export function clearClassroomSessionCookieHeader(): string {
  const secure = cookiesAreSecure() ? '; Secure' : '';
  return `${CLASSROOM_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

const NO_ROLES: ReadonlySet<string> = new Set<string>();

function classroomPrincipal(learnerId: string): OwnerPrincipal {
  return {
    ownerId: ownerIdForLearner(learnerId),
    kind: 'user',
    roles: NO_ROLES,
    assurance: 'verified',
    channel: 'classroom-session',
  };
}

/**
 * The `classroomSession` method. `getDb` is injectable for tests; production
 * resolves the shared pg pool (`getClassroomDb`).
 */
export function classroomSessionAuthMethod(
  getDb: () => Promise<ClassroomDb> = getClassroomDb,
): OwnerAuthMethod {
  async function validate(token: string): Promise<OwnerAuthMethodResult> {
    let session: Awaited<ReturnType<typeof getLiveSession>>;
    try {
      const db = await getDb();
      session = await getLiveSession(db, hashSessionToken(token), new Date());
    } catch (error) {
      // The session store is unreachable: per the owner identity contract the
      // request fails as a server error rather than downgrading identity.
      throw new Error(`classroom session store unreachable: ${(error as Error).message}`);
    }
    if (!session) {
      return { status: 'invalid', reason: 'classroom session is expired, revoked or unknown' };
    }
    return {
      status: 'authenticated',
      principal: classroomPrincipal(session.learnerId),
    };
  }

  async function readToken(headers: Headers): Promise<string | null> {
    return readClassroomSessionToken(headers);
  }

  return {
    name: 'classroomSession',
    authenticate: async (req) => {
      const token = await readToken(req.headers);
      if (token === null) {
        // A present but malformed cookie is a broken credential, never a
        // silent fallback to the anonymous owner.
        if (readCookie(req.headers, CLASSROOM_SESSION_COOKIE) !== undefined) {
          return { status: 'invalid', reason: 'malformed classroom session cookie' };
        }
        return { status: 'not-applicable' };
      }
      return validate(token);
    },
    authenticateFromContext: async () => {
      const { headers } = await import('next/headers');
      const requestHeaders = await headers();
      const token = await readToken(requestHeaders);
      if (token === null) {
        if (readCookie(requestHeaders, CLASSROOM_SESSION_COOKIE) !== undefined) {
          return { status: 'invalid', reason: 'malformed classroom session cookie' };
        }
        return { status: 'not-applicable' };
      }
      return validate(token);
    },
    describeStoredOwner: (storedId): StoredOwnerDescription | undefined =>
      isClassroomOwnerId(storedId) ? { kind: 'user', roles: NO_ROLES } : undefined,
  };
}

/** The built-in instance production boot registers. */
export const classroomSessionMethod = classroomSessionAuthMethod();
