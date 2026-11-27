import { applySchemaMigrations, type SchemaMigrationSet } from '@openmaic/storage/pg-migrations';
import type { Queryable } from '@openmaic/storage/document/pg';

/**
 * Classroom identity (P5-A-1): classrooms, their anonymous learners and the
 * server-side sessions a student browser holds.
 *
 * - `classrooms` is what a teacher creates; `code` is the random join code
 *   students type. The code alone proves nothing (a session and a learner
 *   credential are required for any data access).
 * - `classroom_learners` binds one anonymous learner of a classroom. The
 *   learner id is the unpredictable internal identity; `student_number` is the
 *   teacher-assigned in-class number (unique per classroom, reused across
 *   classrooms). The access credential is stored as a salted scrypt hash —
 *   never in plain text. No real name or school roll number is stored.
 * - `classroom_sessions` is the server-side login state. The browser holds the
 *   raw session token in an HttpOnly cookie; only its SHA-256 lives here, so a
 *   leaked table row cannot be replayed as a login. `expires_at` bounds the
 *   session; `revoked_at` ends one early (logout, credential reset, disable).
 */

export const CLASSROOM_MIGRATIONS: SchemaMigrationSet = {
  store: 'classroom',
  migrations: [
    {
      version: 1,
      name: 'baseline',
      transaction: true,
      up: `
CREATE TABLE classrooms (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE classroom_learners (
  id TEXT PRIMARY KEY,
  classroom_id TEXT NOT NULL REFERENCES classrooms(id),
  student_number INTEGER NOT NULL,
  credential_salt TEXT NOT NULL,
  credential_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (classroom_id, student_number)
);
CREATE INDEX classroom_learners_classroom_idx ON classroom_learners(classroom_id, student_number);

CREATE TABLE classroom_sessions (
  id TEXT PRIMARY KEY,
  learner_id TEXT NOT NULL REFERENCES classroom_learners(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX classroom_sessions_learner_idx ON classroom_sessions(learner_id);
CREATE INDEX classroom_sessions_expires_idx ON classroom_sessions(expires_at);
`,
    },
  ],
};

export const ensureClassroomSchema = (db: Queryable) =>
  applySchemaMigrations(db, CLASSROOM_MIGRATIONS);
