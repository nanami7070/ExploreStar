import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createStoreHarness, type StoreHarness } from './_store-harness';

import {
  hashSessionToken,
  generateSessionToken,
  classroomSessionAuthMethod,
  isClassroomOwnerId,
  readClassroomSessionToken,
  CLASSROOM_SESSION_COOKIE,
} from '@/lib/server/identity/classroom/auth-method';
import { hashCredential, verifyCredential } from '@/lib/inquiry/server/classroom/credentials';
import { joinClassroom, resolveSessionIdentity } from '@/lib/server/identity/classroom/service';
import {
  createClassroomSession,
  getLiveSession,
  ownerIdForLearner,
  revokeClassroomSession,
} from '@/lib/inquiry/server/classroom/store';
import {
  createClassroomForTeacher,
  createLearnersForTeacher,
  resetLearnerCredentialForTeacher,
  setLearnerStatusForTeacher,
} from '@/lib/inquiry/server/classroom/teacher';
import { createInquiryStudy, loadInquiryStudy } from '@/lib/inquiry/server/store';
import { classroomJoinLimiter, joinAttemptKey } from '@/lib/inquiry/server/classroom/rate-limit';

let harness: StoreHarness;

beforeEach(async () => {
  harness = await createStoreHarness();
  classroomJoinLimiter.reset();
});

afterEach(async () => {
  await harness.close();
});

describe('credential sealing', () => {
  it('round-trips a code and rejects a wrong one', async () => {
    const seal = await hashCredential('K7M2PQ5X');
    expect(seal.salt).not.toBe(seal.hash);
    await expect(verifyCredential('K7M2PQ5X', seal.salt, seal.hash)).resolves.toBe(true);
    await expect(verifyCredential('K7M2PQ5Y', seal.salt, seal.hash)).resolves.toBe(false);
    await expect(verifyCredential('k7m2pq5x', seal.salt, seal.hash)).resolves.toBe(false);
  });

  it('seals the same code differently with a fresh salt', async () => {
    const a = await hashCredential('ABCD2345');
    const b = await hashCredential('ABCD2345');
    expect(a.hash).not.toBe(b.hash);
  });

  it('answers false for a missing seal without throwing', async () => {
    await expect(verifyCredential('K7M2PQ5X', null, null)).resolves.toBe(false);
  });
});

describe('teacher classroom operations', () => {
  it('creates a classroom with a code and validates the name', async () => {
    const classroom = await createClassroomForTeacher(harness.db, '三年级 2 班');
    expect(classroom.code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    expect(classroom.displayName).toBe('三年级 2 班');
    await expect(createClassroomForTeacher(harness.db, '   ')).rejects.toThrow();
    await expect(createClassroomForTeacher(harness.db, 'x'.repeat(61))).rejects.toThrow();
  });

  it('rejects an out-of-range learner batch', async () => {
    const classroom = await createClassroomForTeacher(harness.db, '班');
    await expect(createLearnersForTeacher(harness.db, classroom.id, 0)).rejects.toThrow();
    await expect(createLearnersForTeacher(harness.db, classroom.id, 100)).rejects.toThrow();
    await expect(createLearnersForTeacher(harness.db, classroom.id, 1.5)).rejects.toThrow();
    await expect(createLearnersForTeacher(harness.db, 'cls-missing', 3)).rejects.toThrow();
  });

  it('issues distinct access codes per learner, only for freshly created rows', async () => {
    const classroom = await createClassroomForTeacher(harness.db, '三年级 1 班');
    const first = await createLearnersForTeacher(harness.db, classroom.id, 3);
    expect(first.learners.map((l) => l.studentNumber)).toEqual([1, 2, 3]);
    expect(first.issued.map((i) => i.studentNumber)).toEqual([1, 2, 3]);
    const codes = first.issued.map((i) => i.accessCode);
    expect(new Set(codes).size).toBe(3);

    // A retried request reuses the rows and re-issues no codes.
    const retried = await createLearnersForTeacher(harness.db, classroom.id, 3);
    expect(retried.learners.map((l) => l.id)).toEqual(first.learners.map((l) => l.id));
    expect(retried.issued).toEqual([]);
  });

  it('allows the same student number in different classrooms', async () => {
    const a = await createClassroomForTeacher(harness.db, 'A 班');
    const b = await createClassroomForTeacher(harness.db, 'B 班');
    await createLearnersForTeacher(harness.db, a.id, 2);
    const second = await createLearnersForTeacher(harness.db, b.id, 2);
    expect(second.learners).toHaveLength(2);
    expect(second.learners.map((l) => l.studentNumber)).toEqual([1, 2]);
  });

  it('resets a credential: the old code stops, sessions are revoked', async () => {
    const classroom = await createClassroomForTeacher(harness.db, '班');
    const { learners, issued } = await createLearnersForTeacher(harness.db, classroom.id, 1);
    const learner = learners[0]!;
    const oldCode = issued[0]!.accessCode;

    const session = await createClassroomSession(harness.db, {
      learnerId: learner.id,
      tokenHash: hashSessionToken(generateSessionToken()),
      expiresAt: new Date(Date.now() + 60_000),
    });

    const reset = await resetLearnerCredentialForTeacher(harness.db, learner.id);
    expect(reset.accessCode).not.toBe(oldCode);

    const row = await harness.db.query(
      `SELECT credential_salt, credential_hash FROM classroom_learners WHERE id = $1`,
      [learner.id],
    );
    await expect(
      verifyCredential(oldCode, String(row.rows[0]!.credential_salt), String(row.rows[0]!.credential_hash)),
    ).resolves.toBe(false);
    await expect(
      verifyCredential(reset.accessCode, String(row.rows[0]!.credential_salt), String(row.rows[0]!.credential_hash)),
    ).resolves.toBe(true);

    const live = await getLiveSession(harness.db, session.tokenHash, new Date());
    expect(live).toBeNull();
  });

  it('disabling a learner revokes their sessions; re-enabling restores login', async () => {
    const classroom = await createClassroomForTeacher(harness.db, '班');
    const { learners } = await createLearnersForTeacher(harness.db, classroom.id, 1);
    const learner = learners[0]!;
    const session = await createClassroomSession(harness.db, {
      learnerId: learner.id,
      tokenHash: hashSessionToken(generateSessionToken()),
      expiresAt: new Date(Date.now() + 60_000),
    });

    await setLearnerStatusForTeacher(harness.db, learner.id, 'disabled');
    expect(await getLiveSession(harness.db, session.tokenHash, new Date())).toBeNull();

    await setLearnerStatusForTeacher(harness.db, learner.id, 'active');
    const again = await createClassroomSession(harness.db, {
      learnerId: learner.id,
      tokenHash: hashSessionToken(generateSessionToken()),
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(await getLiveSession(harness.db, again.tokenHash, new Date())).not.toBeNull();
  });
});

describe('join service', () => {
  async function setupClassroom(count = 1) {
    const classroom = await createClassroomForTeacher(harness.db, '三年级 2 班');
    const { learners, issued } = await createLearnersForTeacher(harness.db, classroom.id, count);
    return { classroom, learners, issued };
  }

  it('joins with the right three inputs and opens a live session', async () => {
    const { classroom, issued } = await setupClassroom(1);
    const outcome = await joinClassroom(harness.db, {
      classCode: classroom.code,
      studentNumber: 1,
      accessCode: issued[0]!.accessCode,
    });
    expect(outcome.status).toBe('ok');
    if (outcome.status !== 'ok') return;
    expect(outcome.identity.classroom.displayName).toBe('三年级 2 班');
    expect(outcome.identity.learner.studentNumber).toBe(1);
    expect(outcome.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const live = await resolveSessionIdentity(harness.db, outcome.token);
    expect(live?.learnerId).toBe(outcome.identity.learner.id);
  });

  it('rejects a wrong access code without revealing anything', async () => {
    const { classroom } = await setupClassroom(2);
    const wrongCode = await joinClassroom(harness.db, {
      classCode: classroom.code,
      studentNumber: 1,
      accessCode: 'AAAAAAAA',
    });
    expect(wrongCode.status).toBe('bad_credentials');
    const unknownNumber = await joinClassroom(harness.db, {
      classCode: classroom.code,
      studentNumber: 99,
      accessCode: 'AAAAAAAA',
    });
    expect(unknownNumber.status).toBe('bad_credentials');
    const unknownClass = await joinClassroom(harness.db, {
      classCode: 'ZZZZZZ',
      studentNumber: 1,
      accessCode: 'AAAAAAAA',
    });
    expect(unknownClass.status).toBe('classroom_not_found');
  });

  it('refuses a disabled learner distinctly from a wrong code', async () => {
    const { classroom, learners, issued } = await setupClassroom(1);
    const learner = learners[0]!;
    await setLearnerStatusForTeacher(harness.db, learner.id, 'disabled');
    // The access code is still correct: only the status blocks the join.
    const disabledLearner = await joinClassroom(harness.db, {
      classCode: classroom.code,
      studentNumber: 1,
      accessCode: issued[0]!.accessCode,
    });
    expect(disabledLearner.status).toBe('learner_disabled');
  });
});

describe('session lifecycle', () => {
  it('expires at its deadline', async () => {
    const classroom = await createClassroomForTeacher(harness.db, '班');
    const { learners } = await createLearnersForTeacher(harness.db, classroom.id, 1);
    const learner = learners[0]!;
    const expiresAt = new Date(Date.now() + 1_000);
    const session = await createClassroomSession(harness.db, {
      learnerId: learner.id,
      tokenHash: hashSessionToken(generateSessionToken()),
      expiresAt,
    });
    expect(await getLiveSession(harness.db, session.tokenHash, new Date())).not.toBeNull();
    expect(
      await getLiveSession(harness.db, session.tokenHash, new Date(Date.now() + 2_000)),
    ).toBeNull();
  });

  it('revocation ends a session immediately and logout is idempotent', async () => {
    const classroom = await createClassroomForTeacher(harness.db, '班');
    const { learners } = await createLearnersForTeacher(harness.db, classroom.id, 1);
    const learner = learners[0]!;
    const session = await createClassroomSession(harness.db, {
      learnerId: learner.id,
      tokenHash: hashSessionToken(generateSessionToken()),
      expiresAt: new Date(Date.now() + 60_000),
    });
    await revokeClassroomSession(harness.db, session.tokenHash);
    expect(await getLiveSession(harness.db, session.tokenHash, new Date())).toBeNull();
    await revokeClassroomSession(harness.db, session.tokenHash); // fine
  });

  it('an unknown token hash answers nothing', async () => {
    expect(
      await getLiveSession(harness.db, hashSessionToken(generateSessionToken()), new Date()),
    ).toBeNull();
  });
});

describe('owner identity adaptation', () => {
  it('mints stable owner ids and isolates learners', async () => {
    const classroom = await createClassroomForTeacher(harness.db, '班');
    const { learners, issued } = await createLearnersForTeacher(harness.db, classroom.id, 2);
    const [a, b] = learners;
    const ownerA = ownerIdForLearner(a!.id);
    const ownerB = ownerIdForLearner(b!.id);
    expect(ownerA).not.toBe(ownerB);
    expect(isClassroomOwnerId(ownerA)).toBe(true);

    // 学生 A 创建探究；学生 B 的 owner 读不到它（owner 隔离）。
    const created = await createInquiryStudy(harness.db, {
      ownerId: ownerA,
      taskKey: 'float-sink',
      commandId: 'classroom-a-1',
    });
    expect(await loadInquiryStudy(harness.db, created.study.id, ownerA)).not.toBeNull();
    expect(await loadInquiryStudy(harness.db, created.study.id, ownerB)).toBeNull();
    void issued;
  });

  it('leaves old anonymous studies untouched', async () => {
    const anonymousOwner = 'anon:11111111-1111-4111-8111-111111111111';
    const created = await createInquiryStudy(harness.db, {
      ownerId: anonymousOwner,
      taskKey: 'float-sink',
      commandId: 'anon-1',
    });
    const classroom = await createClassroomForTeacher(harness.db, '班');
    await createLearnersForTeacher(harness.db, classroom.id, 1);
    expect(await loadInquiryStudy(harness.db, created.study.id, anonymousOwner)).not.toBeNull();
    expect(created.study.learnerKey).toBe(anonymousOwner);
  });
});

describe('the classroomSession auth method', () => {
  async function learnerWithSession() {
    const classroom = await createClassroomForTeacher(harness.db, '班');
    const { learners } = await createLearnersForTeacher(harness.db, classroom.id, 1);
    const learner = learners[0]!;
    const token = generateSessionToken();
    const session = await createClassroomSession(harness.db, {
      learnerId: learner.id,
      tokenHash: hashSessionToken(token),
      expiresAt: new Date(Date.now() + 60_000),
    });
    return { classroom, learner, token, session };
  }

  function requestWithCookie(cookie?: string): Request {
    return new Request('http://localhost/api/inquiry/study', {
      headers: cookie ? { cookie } : {},
    });
  }

  it('answers not-applicable without a classroom cookie', async () => {
    const method = classroomSessionAuthMethod(async () => harness.db);
    const result = await method.authenticate(requestWithCookie());
    expect(result.status).toBe('not-applicable');
  });

  it('refuses a malformed classroom cookie', async () => {
    const method = classroomSessionAuthMethod(async () => harness.db);
    const result = await method.authenticate(
      requestWithCookie(`${CLASSROOM_SESSION_COOKIE}=not-a-token`),
    );
    expect(result.status).toBe('invalid');
  });

  it('authenticates a live session as the classroom learner owner', async () => {
    const { learner, token } = await learnerWithSession();
    const method = classroomSessionAuthMethod(async () => harness.db);
    const result = await method.authenticate(
      requestWithCookie(`${CLASSROOM_SESSION_COOKIE}=${token}`),
    );
    expect(result.status).toBe('authenticated');
    if (result.status !== 'authenticated') return;
    expect(result.principal).toMatchObject({
      ownerId: ownerIdForLearner(learner.id),
      kind: 'user',
      assurance: 'verified',
    });
    expect(readClassroomSessionToken(
      new Headers({ cookie: `${CLASSROOM_SESSION_COOKIE}=${token}` }),
    )).toBe(token);
  });

  it('refuses an expired or revoked session', async () => {
    const { token, session } = await learnerWithSession();
    await revokeClassroomSession(harness.db, session.tokenHash);
    const method = classroomSessionAuthMethod(async () => harness.db);
    const revoked = await method.authenticate(
      requestWithCookie(`${CLASSROOM_SESSION_COOKIE}=${token}`),
    );
    expect(revoked.status).toBe('invalid');
  });

  it('describes classroom owner ids as users', () => {
    const method = classroomSessionAuthMethod(async () => harness.db);
    expect(method.describeStoredOwner?.('classroom:cl-12345678-1234-4123-8123-123456789abc')).toEqual({
      kind: 'user',
      roles: new Set(),
    });
    expect(method.describeStoredOwner?.('anon:11111111-1111-4111-8111-111111111111')).toBeUndefined();
  });
});

describe('the join attempt limiter', () => {
  it('keys on classroom code and student number', () => {
    expect(joinAttemptKey('ABC234', 3)).toBe('ABC234:3');
    // The first 10 failures pass; the 11th is refused inside the window.
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const limit = classroomJoinLimiter.consume(joinAttemptKey('ABC234', 3));
      expect(limit.limited).toBe(false);
    }
    expect(classroomJoinLimiter.consume(joinAttemptKey('ABC234', 3)).limited).toBe(true);
    // Another student's budget is untouched.
    expect(classroomJoinLimiter.consume(joinAttemptKey('ABC234', 4)).limited).toBe(false);
    classroomJoinLimiter.recordSuccess(joinAttemptKey('ABC234', 3));
    expect(classroomJoinLimiter.consume(joinAttemptKey('ABC234', 3)).limited).toBe(false);
  });
});
