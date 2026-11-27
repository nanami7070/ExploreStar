/** A fresh PGlite database with the inquiry and classroom schemas and seeds, for store tests. */
import { PGlite } from '@electric-sql/pglite';

import type { InquiryDb } from '@/lib/inquiry/server/db';
import { ensureClassroomReady } from '@/lib/inquiry/server/classroom/db';
import { ensureInquiryReady } from '@/lib/inquiry/server/store';

export interface StoreHarness {
  pglite: PGlite;
  db: InquiryDb;
  close(): Promise<void>;
}

function pgliteInquiryDb(db: PGlite): InquiryDb {
  const rows = (text: string, params?: unknown[]) =>
    db.query(text, params as unknown[]) as unknown as Promise<{
      rows: Record<string, unknown>[];
    }>;
  return {
    query: rows,
    transaction: (body) =>
      db.transaction((tx) =>
        body({
          query: (text, params) =>
            tx.query(text, params as unknown[]) as unknown as Promise<{
              rows: Record<string, unknown>[];
            }>,
        }),
      ),
  };
}

export async function createStoreHarness(): Promise<StoreHarness> {
  const pglite = new PGlite();
  await pglite.waitReady;
  const db = pgliteInquiryDb(pglite);
  await ensureInquiryReady(db);
  // The teacher listing joins the classroom tables (P5-A-1).
  await ensureClassroomReady(db);
  return { pglite, db, close: () => pglite.close() };
}
