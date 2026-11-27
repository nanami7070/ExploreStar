import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

import {
  CLASSROOM_MIGRATIONS,
  ensureClassroomSchema,
} from '@/lib/persistence/classroom-tables';
import { APP_SCHEMA_STORES } from '@/lib/persistence/schema-stores';

describe('classroom store migrations', () => {
  it('declares consecutive versions starting at 1', () => {
    expect(CLASSROOM_MIGRATIONS.store).toBe('classroom');
    CLASSROOM_MIGRATIONS.migrations.forEach((migration, index) => {
      expect(migration.version).toBe(index + 1);
      expect(migration.name.length).toBeGreaterThan(0);
    });
  });

  it('is registered with the application schema stores', () => {
    const registered = APP_SCHEMA_STORES.find(
      (set) => set.store === CLASSROOM_MIGRATIONS.store,
    );
    expect(registered).toBeDefined();
    expect(registered!.migrations).toBe(CLASSROOM_MIGRATIONS.migrations);
  });

  it('provisions the classroom, learner and session tables', () => {
    const sql = CLASSROOM_MIGRATIONS.migrations.map((migration) => migration.up).join('\n');
    for (const table of ['classrooms', 'classroom_learners', 'classroom_sessions']) {
      expect(sql).toContain(`CREATE TABLE ${table}`);
    }
    expect(sql).toContain('UNIQUE (classroom_id, student_number)');
    expect(sql).toContain('credential_hash TEXT NOT NULL');
    expect(sql).toContain('revoked_at TIMESTAMPTZ');
  });

  it('applies to a clean database, enforces keys, and skips on a second boot', async () => {
    const db = new PGlite();
    await db.waitReady;
    try {
      await ensureClassroomSchema(db);

      const tables = await db.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name LIKE 'classroom%'
         ORDER BY table_name`,
      );
      expect(tables.rows.map((row) => row.table_name)).toEqual([
        'classroom_learners',
        'classroom_sessions',
        'classrooms',
      ]);

      await db.query(
        `INSERT INTO classrooms (id, code, display_name) VALUES ('cls-1','ABC234','三年级 2 班')`,
      );
      await expect(
        db.query(
          `INSERT INTO classrooms (id, code, display_name) VALUES ('cls-2','ABC234','另一个班')`,
        ),
      ).rejects.toThrow();
      // A different code is fine; the second classroom exists for the next insert.
      await db.query(
        `INSERT INTO classrooms (id, code, display_name) VALUES ('cls-2','XYZ234','另一个班')`,
      );

      await db.query(
        `INSERT INTO classroom_learners
           (id, classroom_id, student_number, credential_salt, credential_hash)
         VALUES ('cl-1','cls-1',1,'salt','hash')`,
      );
      await expect(
        db.query(
          `INSERT INTO classroom_learners
             (id, classroom_id, student_number, credential_salt, credential_hash)
           VALUES ('cl-2','cls-1',1,'salt','hash')`,
        ),
      ).rejects.toThrow();
      // The same number in another classroom is fine.
      await db.query(
        `INSERT INTO classroom_learners
           (id, classroom_id, student_number, credential_salt, credential_hash)
         VALUES ('cl-3','cls-2',1,'salt','hash')`,
      );

      await db.query(
        `INSERT INTO classroom_sessions (id, learner_id, token_hash, expires_at)
         VALUES ('cs-1','cl-1','tok','2099-01-01T00:00:00Z')`,
      );
      await expect(
        db.query(
          `INSERT INTO classroom_sessions (id, learner_id, token_hash, expires_at)
           VALUES ('cs-2','cl-1','tok','2099-01-01T00:00:00Z')`,
        ),
      ).rejects.toThrow();

      // A second boot records nothing new and runs no statements twice.
      await ensureClassroomSchema(db);
      const versions = await db.query<{ version: number; name: string }>(
        `SELECT version, name FROM openmaic_schema_migrations WHERE store = 'classroom' ORDER BY version`,
      );
      expect(versions.rows).toEqual([{ version: 1, name: 'baseline' }]);
    } finally {
      await db.close();
    }
  });
});
