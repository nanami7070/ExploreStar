/**
 * The classroom identity store (P5-A-1).
 *
 * Data access for classrooms, their anonymous learners and server-side
 * sessions. Like the inquiry store, every function takes the database seam
 * (`InquiryDb` / `InquiryQueryable`) so the unit suite can run it on PGlite;
 * the production adapter is shared with the inquiry store (`./db.ts`).
 *
 * Identity rule: a learner's owner id is `classroom:<learnerId>` (see
 * `ownerIdForLearner`). Inquiry studies are owner-scoped, so the same rule is
 * what the teacher listing joins on to map a study to a classroom learner.
 * No function here ever accepts a client-supplied learner id.
 */

import { randomUUID } from 'node:crypto';

import type { InquiryDb, InquiryQueryable } from '../db';
import { InquiryStoreError } from '../store';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ClassroomRecord {
  id: string;
  code: string;
  displayName: string;
  status: 'active' | 'disabled';
  createdAt: string;
  updatedAt: string;
}

export interface ClassroomLearnerRecord {
  id: string;
  classroomId: string;
  studentNumber: number;
  status: 'active' | 'disabled';
  createdAt: string;
  updatedAt: string;
}

/** A learner row for the teacher list: study counts, latest activity. */
export interface ClassroomLearnerSummary extends ClassroomLearnerRecord {
  studyCount: number;
  latestStudyAt: string | null;
  latestStudyStatus: string | null;
}

export interface ClassroomSessionRecord {
  id: string;
  learnerId: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

/** The learner identity a valid session resolves to. */
export interface ClassroomIdentity {
  learner: ClassroomLearnerRecord;
  classroom: ClassroomRecord;
}

export const LEARNER_OWNER_PREFIX = 'classroom:';

/** The stable anonymous owner id for a classroom learner. */
export function ownerIdForLearner(learnerId: string): string {
  return `${LEARNER_OWNER_PREFIX}${learnerId}`;
}

/** A fresh unpredictable learner id (`cl-<uuid>`), minted server-side only. */
export function newLearnerId(): string {
  return `cl-${randomUUID()}`;
}

/** A fresh unpredictable classroom id (`cls-<uuid>`), minted server-side only. */
export function newClassroomId(): string {
  return `cls-${randomUUID()}`;
}

// ---------------------------------------------------------------------------
// Classrooms
// ---------------------------------------------------------------------------

const CLASSROOM_COLUMNS = 'id, code, display_name, status, created_at, updated_at';

interface ClassroomRow {
  id: string;
  code: string;
  display_name: string;
  status: string;
  created_at: string | Date;
  updated_at: string | Date;
}

function rowToClassroom(row: ClassroomRow): ClassroomRecord {
  return {
    id: row.id,
    code: row.code,
    displayName: row.display_name,
    status: row.status === 'disabled' ? 'disabled' : 'active',
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

export async function createClassroom(
  db: InquiryDb,
  input: { id: string; code: string; displayName: string },
): Promise<ClassroomRecord> {
  const result = await db.query(
    `INSERT INTO classrooms (id, code, display_name) VALUES ($1, $2, $3)
     RETURNING ${CLASSROOM_COLUMNS}`,
    [input.id, input.code, input.displayName],
  );
  return rowToClassroom(result.rows[0] as unknown as ClassroomRow);
}

export async function listClassrooms(db: InquiryQueryable): Promise<ClassroomRecord[]> {
  const result = await db.query(
    `SELECT ${CLASSROOM_COLUMNS} FROM classrooms ORDER BY created_at, id`,
  );
  return result.rows.map((row) => rowToClassroom(row as unknown as ClassroomRow));
}

export async function getClassroom(
  db: InquiryQueryable,
  classroomId: string,
): Promise<ClassroomRecord | null> {
  const result = await db.query(
    `SELECT ${CLASSROOM_COLUMNS} FROM classrooms WHERE id = $1`,
    [classroomId],
  );
  const row = result.rows[0];
  return row ? rowToClassroom(row as unknown as ClassroomRow) : null;
}

export async function getClassroomByCode(
  db: InquiryQueryable,
  code: string,
): Promise<ClassroomRecord | null> {
  const result = await db.query(
    `SELECT ${CLASSROOM_COLUMNS} FROM classrooms WHERE code = $1`,
    [code],
  );
  const row = result.rows[0];
  return row ? rowToClassroom(row as unknown as ClassroomRow) : null;
}

// ---------------------------------------------------------------------------
// Learners
// ---------------------------------------------------------------------------

const LEARNER_COLUMNS =
  'id, classroom_id, student_number, credential_salt, credential_hash, status, created_at, updated_at';

export interface LearnerRow {
  id: string;
  classroom_id: string;
  student_number: number;
  credential_salt: string;
  credential_hash: string;
  status: string;
  created_at: string | Date;
  updated_at: string | Date;
}

export function rowToLearner(row: LearnerRow): ClassroomLearnerRecord {
  return {
    id: row.id,
    classroomId: row.classroom_id,
    studentNumber: Number(row.student_number),
    status: row.status === 'disabled' ? 'disabled' : 'active',
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

/** One new learner row for a batch: the caller seals the credential first. */
export interface NewLearnerInput {
  id: string;
  studentNumber: number;
  credentialSalt: string;
  credentialHash: string;
}

/**
 * Create `learners` rows for one classroom in one transaction. A repeated
 * batch (a retried teacher request) inserts nothing new: rows for numbers
 * that already exist are skipped, and only numbers actually inserted are
 * reported as `createdNumbers`, so the caller can avoid re-issuing access
 * codes for rows that kept their old credential.
 */
export async function createClassroomLearners(
  db: InquiryDb,
  classroomId: string,
  learners: readonly NewLearnerInput[],
): Promise<{ learners: ClassroomLearnerRecord[]; createdNumbers: number[] }> {
  return db.transaction(async (tx) => {
    const classroom = await tx.query(`SELECT id FROM classrooms WHERE id = $1 FOR UPDATE`, [
      classroomId,
    ]);
    if (!classroom.rows[0]) throw new InquiryStoreError('NOT_FOUND', 'unknown classroom');
    const created: ClassroomLearnerRecord[] = [];
    const createdNumbers: number[] = [];
    for (const learner of learners) {
      const result = await tx.query(
        `INSERT INTO classroom_learners
           (id, classroom_id, student_number, credential_salt, credential_hash)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (classroom_id, student_number) DO NOTHING
         RETURNING ${LEARNER_COLUMNS}`,
        [
          learner.id,
          classroomId,
          learner.studentNumber,
          learner.credentialSalt,
          learner.credentialHash,
        ],
      );
      if (!result.rows[0]) {
        const existing = await tx.query(
          `SELECT ${LEARNER_COLUMNS} FROM classroom_learners
           WHERE classroom_id = $1 AND student_number = $2`,
          [classroomId, learner.studentNumber],
        );
        created.push(rowToLearner(existing.rows[0] as unknown as LearnerRow));
      } else {
        created.push(rowToLearner(result.rows[0] as unknown as LearnerRow));
        createdNumbers.push(learner.studentNumber);
      }
    }
    return { learners: created, createdNumbers };
  });
}

/** The learner of a classroom by in-class number, with the credential row. */
export async function getLearnerRowByNumber(
  db: InquiryQueryable,
  classroomId: string,
  studentNumber: number,
): Promise<LearnerRow | null> {
  const result = await db.query(
    `SELECT ${LEARNER_COLUMNS} FROM classroom_learners
     WHERE classroom_id = $1 AND student_number = $2`,
    [classroomId, studentNumber],
  );
  return (result.rows[0] as unknown as LearnerRow | undefined) ?? null;
}

export async function getClassroomLearner(
  db: InquiryQueryable,
  learnerId: string,
): Promise<ClassroomLearnerRecord | null> {
  const result = await db.query(
    `SELECT ${LEARNER_COLUMNS} FROM classroom_learners WHERE id = $1`,
    [learnerId],
  );
  const row = result.rows[0];
  return row ? rowToLearner(row as unknown as LearnerRow) : null;
}

/** The learner list of one classroom, newest number first, with study stats. */
export async function listClassroomLearners(
  db: InquiryQueryable,
  classroomId: string,
): Promise<ClassroomLearnerSummary[]> {
  const result = await db.query(
    `SELECT l.id, l.classroom_id, l.student_number, l.credential_salt, l.credential_hash,
            l.status, l.created_at, l.updated_at,
            COUNT(s.id) AS study_count,
            MAX(s.updated_at) AS latest_study_at,
            (SELECT s2.status FROM inquiry_studies s2
              WHERE s2.owner_id = 'classroom:' || l.id
              ORDER BY s2.updated_at DESC LIMIT 1) AS latest_study_status
     FROM classroom_learners l
     LEFT JOIN inquiry_studies s ON s.owner_id = 'classroom:' || l.id
     WHERE l.classroom_id = $1
     GROUP BY l.id
     ORDER BY l.student_number`,
    [classroomId],
  );
  return result.rows.map((row) => {
    const learner = rowToLearner(row as unknown as LearnerRow);
    const raw = row as unknown as Record<string, unknown>;
    return {
      ...learner,
      studyCount: Number(raw.study_count ?? 0),
      latestStudyAt: raw.latest_study_at
        ? raw.latest_study_at instanceof Date
          ? raw.latest_study_at.toISOString()
          : String(raw.latest_study_at)
        : null,
      latestStudyStatus: raw.latest_study_status ? String(raw.latest_study_status) : null,
    };
  });
}

/**
 * Replace a learner's credential and revoke every session in one transaction:
 * a reset access code can never be used beside a session it no longer owns.
 */
export async function resetLearnerCredential(
  db: InquiryDb,
  learnerId: string,
  seal: { salt: string; hash: string },
): Promise<ClassroomLearnerRecord | null> {
  return db.transaction(async (tx) => {
    const existing = await tx.query(
      `SELECT id FROM classroom_learners WHERE id = $1 FOR UPDATE`,
      [learnerId],
    );
    if (!existing.rows[0]) return null;
    await tx.query(`UPDATE classroom_sessions SET revoked_at = now() WHERE learner_id = $1`, [
      learnerId,
    ]);
    const result = await tx.query(
      `UPDATE classroom_learners
       SET credential_salt = $2, credential_hash = $3, updated_at = now()
       WHERE id = $1 RETURNING ${LEARNER_COLUMNS}`,
      [learnerId, seal.salt, seal.hash],
    );
    return rowToLearner(result.rows[0] as unknown as LearnerRow);
  });
}

/**
 * Disable or re-enable a learner. Disabling revokes every session in the same
 * transaction, so a disabled student's open browser stops working at once.
 */
export async function setLearnerStatus(
  db: InquiryDb,
  learnerId: string,
  status: 'active' | 'disabled',
): Promise<ClassroomLearnerRecord | null> {
  return db.transaction(async (tx) => {
    const existing = await tx.query(
      `SELECT id FROM classroom_learners WHERE id = $1 FOR UPDATE`,
      [learnerId],
    );
    if (!existing.rows[0]) return null;
    if (status === 'disabled') {
      await tx.query(`UPDATE classroom_sessions SET revoked_at = now() WHERE learner_id = $1`, [
        learnerId,
      ]);
    }
    const result = await tx.query(
      `UPDATE classroom_learners SET status = $2, updated_at = now()
       WHERE id = $1 RETURNING ${LEARNER_COLUMNS}`,
      [learnerId, status],
    );
    return rowToLearner(result.rows[0] as unknown as LearnerRow);
  });
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export interface SessionWithIdentity extends ClassroomSessionRecord {
  identity: ClassroomIdentity;
}

/**
 * Whether a session token names a live session: the token hash matches, the
 * session is not expired or revoked, and its learner and classroom are both
 * active. The answer is `null` for every way a presented token is unusable.
 */
export async function getLiveSession(
  db: InquiryQueryable,
  tokenHash: string,
  now: Date,
): Promise<SessionWithIdentity | null> {
  const result = await db.query(
    `SELECT s.id, s.learner_id, s.token_hash, s.created_at, s.expires_at, s.revoked_at,
            l.classroom_id, l.student_number, l.status AS learner_status,
            l.credential_salt, l.credential_hash, l.created_at AS learner_created_at,
            l.updated_at AS learner_updated_at,
            c.id AS classroom_actual_id, c.code, c.display_name,
            c.status AS classroom_status,
            c.created_at AS classroom_created_at, c.updated_at AS classroom_updated_at
     FROM classroom_sessions s
     JOIN classroom_learners l ON l.id = s.learner_id
     JOIN classrooms c ON c.id = l.classroom_id
     WHERE s.token_hash = $1`,
    [tokenHash],
  );
  const row = result.rows[0] as unknown as Record<string, unknown> | undefined;
  if (!row) return null;
  if (row.revoked_at !== null && row.revoked_at !== undefined) return null;
  if (new Date(String(row.expires_at)).getTime() <= now.getTime()) return null;
  if (row.learner_status !== 'active') return null;
  if (row.classroom_status !== 'active') return null;
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    tokenHash: String(row.token_hash),
    createdAt: String(row.created_at),
    expiresAt: String(row.expires_at),
    revokedAt: row.revoked_at === null ? null : String(row.revoked_at),
    identity: {
      learner: rowToLearner({
        id: String(row.learner_id),
        classroom_id: String(row.classroom_id),
        student_number: Number(row.student_number),
        credential_salt: String(row.credential_salt),
        credential_hash: String(row.credential_hash),
        status: String(row.learner_status),
        created_at: String(row.learner_created_at),
        updated_at: String(row.learner_updated_at),
      }),
      classroom: rowToClassroom({
        id: String(row.classroom_actual_id),
        code: String(row.code),
        display_name: String(row.display_name),
        status: String(row.classroom_status),
        created_at: String(row.classroom_created_at),
        updated_at: String(row.classroom_updated_at),
      }),
    },
  };
}

export async function createClassroomSession(
  db: InquiryDb,
  input: { learnerId: string; tokenHash: string; expiresAt: Date },
): Promise<ClassroomSessionRecord> {
  const result = await db.query(
    `INSERT INTO classroom_sessions (id, learner_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id, learner_id, token_hash, created_at, expires_at, revoked_at`,
    [`cs-${randomUUID()}`, input.learnerId, input.tokenHash, input.expiresAt],
  );
  const row = result.rows[0] as unknown as Record<string, unknown>;
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    tokenHash: String(row.token_hash),
    createdAt: String(row.created_at),
    expiresAt: String(row.expires_at),
    revokedAt: null,
  };
}

/** Revoke one session by its token hash; a missing session is fine (idempotent). */
export async function revokeClassroomSession(
  db: InquiryQueryable,
  tokenHash: string,
): Promise<void> {
  await db.query(
    `UPDATE classroom_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
    [tokenHash],
  );
}

/** The classroom and in-class number of an owner id, when classroom-bound. */
export async function classroomInfoForOwner(
  db: InquiryQueryable,
  ownerId: string,
): Promise<{
  classroomId: string;
  classroomName: string;
  studentNumber: number;
} | null> {
  if (!ownerId.startsWith(LEARNER_OWNER_PREFIX)) return null;
  const result = await db.query(
    `SELECT c.id AS classroom_id, c.display_name AS classroom_name, l.student_number
     FROM classroom_learners l
     JOIN classrooms c ON c.id = l.classroom_id
     WHERE l.id = $1`,
    [ownerId.slice(LEARNER_OWNER_PREFIX.length)],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    classroomId: String(row.classroom_id),
    classroomName: String(row.classroom_name),
    studentNumber: Number(row.student_number),
  };
}
