/**
 * Online guessing limit for the classroom join route (P5-A-1).
 *
 * Unlike the site access code (guarded by one fixed secret, see
 * `lib/server/attempt-limiter.ts`), a student access code is per learner, so
 * the join route is the brute-force surface: an attacker knowing a classroom
 * code could try access codes against every student number. The limiter keys
 * on (classroom code, student number), so one attacker cannot spend another
 * student's budget, and a correct join clears the key.
 *
 * State is in-process (one budget per server instance) and entries are
 * capped and evicted oldest-first — the same trade-offs as the access-code
 * limiter. Ten failures per minute per (classroom, number) is far below what
 * a child retyping a code needs.
 */

import { SlidingWindowFailureLimiter } from '@/lib/server/attempt-limiter';

const JOIN_MAX_FAILURES = 10;
const JOIN_WINDOW_MS = 60_000;
const JOIN_MAX_KEYS = 10_000;

/** `code` and `number` are already normalized when they reach the limiter. */
export function joinAttemptKey(classCode: string, studentNumber: number): string {
  return `${classCode}:${studentNumber}`;
}

/** The process-wide limiter used by the classroom join route. */
export const classroomJoinLimiter = new SlidingWindowFailureLimiter({
  maxFailures: JOIN_MAX_FAILURES,
  windowMs: JOIN_WINDOW_MS,
  maxIdentities: JOIN_MAX_KEYS,
});
