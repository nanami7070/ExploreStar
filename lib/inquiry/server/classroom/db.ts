/**
 * The classroom store's database: the shared pg pool, with the classroom
 * schema ensured on first use. Mirrors `../db.ts`; both adapters wrap the
 * same process pool, so classroom and inquiry tables live in one database.
 */
import type { Queryable } from '@openmaic/storage/document/pg';

import { ensureClassroomSchema } from '@/lib/persistence/classroom-tables';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

import { pgInquiryDb, type InquiryDb } from '../db';

export type ClassroomDb = InquiryDb;

const readyByDb = new WeakMap<InquiryDb, Promise<void>>();

export function ensureClassroomReady(db: InquiryDb): Promise<void> {
  let ready = readyByDb.get(db);
  if (!ready) {
    ready = (async () => {
      await ensureClassroomSchema(db as unknown as Queryable);
    })();
    // Let a later request retry after a failure (e.g. the database was down).
    ready.catch(() => readyByDb.delete(db));
    readyByDb.set(db, ready);
  }
  return ready;
}

let cached: InquiryDb | undefined;

/**
 * The process's classroom database. Throws a typed store error when the
 * deployment has no DATABASE_URL — the API answers 404 in that mode, and the
 * auth method refuses a presented classroom session.
 */
export async function getClassroomDb(): Promise<InquiryDb> {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    const { InquiryStoreError } = await import('../store');
    throw new InquiryStoreError('PERSISTENCE_UNAVAILABLE', 'DATABASE_URL is not configured');
  }
  if (!cached) {
    const { pool } = await getServerPersistenceProvider(connectionString);
    cached = pgInquiryDb(pool);
  }
  await ensureClassroomReady(cached);
  return cached;
}
