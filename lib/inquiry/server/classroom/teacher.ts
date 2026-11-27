/**
 * Teacher-side classroom operations (P5-A-1).
 *
 * Everything here is called from routes that already passed the teacher token
 * guard (`lib/inquiry/server/teacher-http.ts`); no function checks it again.
 *
 * The access codes exist in plain text exactly twice: inside the response of
 * the request that creates them, and inside the response of a credential
 * reset. Nothing else — not the learner list, not the database — ever holds
 * them. A teacher who lost a code resets it.
 */

import { randomInt } from 'node:crypto';

import type { InquiryDb } from '../db';
import { InquiryStoreError } from '../store';
import { generateAccessCode, generateClassroomCode, type RandomInt } from './codes';
import { hashCredential } from './credentials';
import {
  createClassroom,
  createClassroomLearners,
  getClassroom,
  listClassroomLearners,
  listClassrooms,
  newClassroomId,
  newLearnerId,
  resetLearnerCredential,
  setLearnerStatus,
  type ClassroomLearnerRecord,
  type ClassroomLearnerSummary,
  type ClassroomRecord,
  type NewLearnerInput,
} from './store';

export interface ClassroomWithLearnerCount extends ClassroomRecord {
  learnerCount: number;
}

export async function listClassroomsForTeacher(
  db: InquiryDb,
): Promise<ClassroomWithLearnerCount[]> {
  const classrooms = await listClassrooms(db);
  const counts = await db.query(
    `SELECT classroom_id, COUNT(*) AS learner_count
     FROM classroom_learners GROUP BY classroom_id`,
  );
  const byId = new Map(
    counts.rows.map((row) => [String(row.classroom_id), Number(row.learner_count)]),
  );
  return classrooms.map((classroom) => ({
    ...classroom,
    learnerCount: byId.get(classroom.id) ?? 0,
  }));
}

export interface CreatedClassroom {
  classroom: ClassroomRecord;
}

/**
 * Create a classroom with a fresh random join code. The unique index on
 * `code` makes a collision surface as 23505; a fresh code is drawn and the
 * insert retried (a bounded number of times).
 */
export async function createClassroomForTeacher(
  db: InquiryDb,
  displayName: string,
  random: RandomInt = randomInt,
): Promise<ClassroomRecord> {
  const name = displayName.trim();
  if (!name || name.length > 60) {
    throw new InquiryStoreError('INVALID_PAYLOAD', 'a classroom name of 1-60 characters is required');
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = newClassroomId();
    const code = generateClassroomCode(random);
    try {
      return await createClassroom(db, { id, code, displayName: name });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') continue;
      throw error;
    }
  }
  throw new InquiryStoreError('INVALID_PAYLOAD', 'could not allocate a unique classroom code');
}

/** The plaintext access codes: returned once, printed, then gone. */
export interface IssuedAccessCode {
  studentNumber: number;
  accessCode: string;
}

/**
 * Create `count` learners (numbers 1..count) with individual access codes, in
 * one transaction. Repeated with the same count answers the same learners —
 * the existing rows win and NO access codes are re-issued, so a retry can
 * never leak a second copy of a code.
 */
export async function createLearnersForTeacher(
  db: InquiryDb,
  classroomId: string,
  count: number,
  random: RandomInt = randomInt,
): Promise<{ learners: ClassroomLearnerRecord[]; issued: IssuedAccessCode[] }> {
  if (!Number.isInteger(count) || count < 1 || count > 99) {
    throw new InquiryStoreError('INVALID_PAYLOAD', 'a batch of 1-99 learners is required');
  }
  const classroom = await getClassroom(db, classroomId);
  if (!classroom) throw new InquiryStoreError('NOT_FOUND', 'unknown classroom');

  const inputs: NewLearnerInput[] = [];
  const issued: IssuedAccessCode[] = [];
  for (let number = 1; number <= count; number += 1) {
    const accessCode = generateAccessCode(random);
    const seal = await hashCredential(accessCode);
    inputs.push({
      id: newLearnerId(),
      studentNumber: number,
      credentialSalt: seal.salt,
      credentialHash: seal.hash,
    });
    issued.push({ studentNumber: number, accessCode });
  }
  const { learners, createdNumbers } = await createClassroomLearners(db, classroomId, inputs);
  // A retried request reuses the existing rows: their codes stay the ones
  // issued before, so only freshly created numbers are answered with a code.
  return {
    learners,
    issued: issued.filter((entry) => createdNumbers.includes(entry.studentNumber)),
  };
}

/** The learner list of a classroom, for the teacher view. */
export async function listLearnersForTeacher(
  db: InquiryDb,
  classroomId: string,
): Promise<ClassroomLearnerSummary[]> {
  const classroom = await getClassroom(db, classroomId);
  if (!classroom) throw new InquiryStoreError('NOT_FOUND', 'unknown classroom');
  return listClassroomLearners(db, classroomId);
}

/**
 * Issue a fresh access code for one learner and revoke their sessions. The
 * new code is returned once; the old code stops working with the same update.
 */
export async function resetLearnerCredentialForTeacher(
  db: InquiryDb,
  learnerId: string,
  random: RandomInt = randomInt,
): Promise<{ learner: ClassroomLearnerRecord; accessCode: string }> {
  const accessCode = generateAccessCode(random);
  const seal = await hashCredential(accessCode);
  const learner = await resetLearnerCredential(db, learnerId, seal);
  if (!learner) throw new InquiryStoreError('NOT_FOUND', 'unknown learner');
  return { learner, accessCode };
}

/** Disable or re-enable a learner (disabling revokes their sessions). */
export async function setLearnerStatusForTeacher(
  db: InquiryDb,
  learnerId: string,
  status: 'active' | 'disabled',
): Promise<ClassroomLearnerRecord> {
  const learner = await setLearnerStatus(db, learnerId, status);
  if (!learner) throw new InquiryStoreError('NOT_FOUND', 'unknown learner');
  return learner;
}
