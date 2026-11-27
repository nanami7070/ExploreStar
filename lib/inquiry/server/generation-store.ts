/**
 * Generation lifecycle store (P5-A-2).
 *
 * The existing `inquiry_task_drafts` row IS the generation record — no second
 * table. It now keeps the original question from the moment a request arrives,
 * so a failed model call never makes the student retype. Generation events
 * are separate from study events: they hang off a draft and never touch the
 * six-phase state machine or the report/review pipeline.
 *
 * Concurrency: a live run holds a lease (owner + expiry) minted here, never
 * accepted from the client. A stale lease is reclaimed on the next read and
 * reported as LEASE_EXPIRED — a `generating` row never lives forever, and we
 * never claim work continues after a server restart.
 */
import { randomUUID } from 'node:crypto';

import {
  GENERATION_ERROR_CODES,
  GENERATION_EVENT_TYPES,
  GENERATION_LEASE_TTL_MS,
  canTransitionGeneration,
  isTerminalGenerationStatus,
  type GenerationErrorCode,
  type GenerationEventType,
  type GenerationStatus,
} from '@/lib/inquiry/domain/generation';
import type { InquiryTask } from '@/lib/inquiry/domain/types';

import type { InquiryDb, InquiryQueryable } from './db';
import { InquiryStoreError } from './store';

const SNAPSHOT_COLUMNS = `id, owner_id, original_question, refined_question, definition,
  version, status, generation_status, generation_step, attempt_count, idempotency_key,
  safe_error_code, lease_owner, lease_expires_at, started_at, finished_at,
  schema_version, feedback, confirmed_study_id, created_at, updated_at`;

export interface GenerationSnapshot {
  draftId: string;
  ownerId: string;
  originalQuestion: string;
  refinedQuestion: string | null;
  status: GenerationStatus;
  currentStep: GenerationStatus;
  attemptCount: number;
  safeErrorCode: GenerationErrorCode | null;
  definition: InquiryTask | null;
  version: number;
  draftStatus: 'draft' | 'confirmed';
  confirmedStudyId: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

interface SnapshotRow {
  id: string;
  owner_id: string;
  original_question: string;
  refined_question: string | null;
  definition: unknown;
  version: number | string;
  status: string;
  generation_status: string | null;
  generation_step: string | null;
  attempt_count: number | string;
  idempotency_key: string | null;
  safe_error_code: string | null;
  lease_owner: string | null;
  lease_expires_at: string | Date | null;
  started_at: string | Date | null;
  finished_at: string | Date | null;
  schema_version: number | string;
  feedback: string | null;
  confirmed_study_id: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

function toISO(value: string | Date | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function parseDefinition(raw: unknown): InquiryTask | null {
  if (!raw) return null;
  try {
    return JSON.parse(typeof raw === 'string' ? raw : JSON.stringify(raw)) as InquiryTask;
  } catch {
    return null;
  }
}

function mapRow(row: SnapshotRow): GenerationSnapshot {
  const status = (row.generation_status || 'ready') as GenerationStatus;
  return {
    draftId: row.id,
    ownerId: row.owner_id,
    originalQuestion: row.original_question,
    refinedQuestion: row.refined_question,
    status,
    currentStep: (row.generation_step || status) as GenerationStatus,
    attemptCount: Number(row.attempt_count ?? 0),
    safeErrorCode: (row.safe_error_code as GenerationErrorCode | null) ?? null,
    definition: parseDefinition(row.definition),
    version: Number(row.version ?? 1),
    draftStatus: row.status === 'confirmed' ? 'confirmed' : 'draft',
    confirmedStudyId: row.confirmed_study_id,
    createdAt: String(toISO(row.created_at) ?? ''),
    updatedAt: String(toISO(row.updated_at) ?? ''),
    finishedAt: toISO(row.finished_at),
  };
}

export interface GenerationEvent {
  seq: number;
  type: GenerationEventType;
  status: GenerationStatus | null;
  attempt: number;
  safeErrorCode: GenerationErrorCode | null;
  createdAt: string;
  payload: unknown;
}

export interface StartGenerationInput {
  ownerId: string;
  originalQuestion: string;
  refinedQuestion: string;
  feedback?: string;
  /** Present when regenerating or retrying an existing draft. */
  draftId?: string;
  /** Client-supplied idempotency key; never an owner id or learner id. */
  idempotencyKey: string;
}

export interface StartGenerationResult {
  snapshot: GenerationSnapshot;
  /** A request replay: the caller must NOT call the model again. */
  replayed: boolean;
  lease: string;
}

async function appendEvent(
  tx: InquiryQueryable,
  draftId: string,
  event: {
    type: GenerationEventType;
    status?: GenerationStatus;
    attempt: number;
    safeErrorCode?: GenerationErrorCode | null;
    payload?: unknown;
  },
): Promise<void> {
  const result = await tx.query(
    `SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM inquiry_generation_events WHERE draft_id = $1`,
    [draftId],
  );
  const seq = Number((result.rows[0] as { next: number }).next);
  await tx.query(
    `INSERT INTO inquiry_generation_events
       (draft_id, seq, type, status, attempt, safe_error_code, payload)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      draftId,
      seq,
      event.type,
      event.status ?? null,
      event.attempt,
      event.safeErrorCode ?? null,
      event.payload ? JSON.stringify(event.payload) : null,
    ],
  );
}

/**
 * Persist the original question BEFORE any model call. Repeating the same
 * idempotency key returns the stored result without a second completion; a
 * different payload under the same key is a conflict, never a silent reuse.
 */
export async function startGeneration(
  db: InquiryDb,
  input: StartGenerationInput,
): Promise<StartGenerationResult> {
  return db.transaction(async (tx) => {
    if (input.draftId) {
      const existing = await tx.query(
        `SELECT ${SNAPSHOT_COLUMNS} FROM inquiry_task_drafts
         WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
        [input.draftId, input.ownerId],
      );
      const row = existing.rows[0] as unknown as SnapshotRow | undefined;
      if (!row) throw new InquiryStoreError('NOT_FOUND', 'unknown generation draft');
      const snapshot = mapRow(row);
      // A replay of an already-good result must never call the model again.
      // An explicit regenerate (student feedback) is a new attempt and may
      // replace a ready definition — that is the existing "revise" feature.
      if (snapshot.status === 'ready' && snapshot.definition && !input.feedback) {
        return { snapshot, replayed: true, lease: row.lease_owner ?? '' };
      }
      if (!isTerminalGenerationStatus(snapshot.status)) {
        throw new InquiryStoreError('CONFLICT', 'a generation is already running');
      }
      if (snapshot.draftStatus === 'confirmed') {
        throw new InquiryStoreError('CONFLICT', 'this draft was already confirmed');
      }
      const lease = randomUUID();
      const attempt = snapshot.attemptCount + 1;
      const updated = await tx.query(
        `UPDATE inquiry_task_drafts SET
           generation_status = 'validating', generation_step = 'validating',
           attempt_count = $3, safe_error_code = NULL, definition = NULL,
           version = version + 1,
           lease_owner = $4, lease_expires_at = now() + ($5 || ' milliseconds')::interval,
           started_at = now(), finished_at = NULL, updated_at = now()
         WHERE id = $1 AND owner_id = $2
         RETURNING ${SNAPSHOT_COLUMNS}`,
        [input.draftId, input.ownerId, attempt, lease, GENERATION_LEASE_TTL_MS],
      );
      await appendEvent(tx, input.draftId, {
        type: GENERATION_EVENT_TYPES.validation_started,
        status: 'validating',
        attempt,
      });
      return {
        snapshot: mapRow(updated.rows[0] as unknown as SnapshotRow),
        replayed: false,
        lease,
      };
    }

    const byKey = await tx.query(
      `SELECT ${SNAPSHOT_COLUMNS} FROM inquiry_task_drafts
       WHERE owner_id = $1 AND idempotency_key = $2 FOR UPDATE`,
      [input.ownerId, input.idempotencyKey],
    );
    const prior = byKey.rows[0] as unknown as SnapshotRow | undefined;
    if (prior) {
      const snapshot = mapRow(prior);
      if (
        snapshot.originalQuestion !== input.originalQuestion ||
        snapshot.refinedQuestion !== input.refinedQuestion
      ) {
        throw new InquiryStoreError('CONFLICT', 'idempotency key reused for different input');
      }
      return { snapshot, replayed: true, lease: prior.lease_owner ?? '' };
    }

    const draftId = `draft-${randomUUID()}`;
    const lease = randomUUID();
    const inserted = await tx.query(
      `INSERT INTO inquiry_task_drafts
         (id, owner_id, original_question, refined_question, definition, version,
          status, generation_status, generation_step, attempt_count, idempotency_key,
          lease_owner, lease_expires_at, started_at, schema_version, feedback)
       VALUES ($1,$2,$3,$4,NULL,1,'draft','validating','validating',1,$5,$6,
               now() + ($7 || ' milliseconds')::interval, now(), 1, $8)
       RETURNING ${SNAPSHOT_COLUMNS}`,
      [
        draftId,
        input.ownerId,
        input.originalQuestion,
        input.refinedQuestion,
        input.idempotencyKey,
        lease,
        GENERATION_LEASE_TTL_MS,
        input.feedback ?? null,
      ],
    );
    await appendEvent(tx, draftId, {
      type: GENERATION_EVENT_TYPES.created,
      status: 'created',
      attempt: 1,
    });
    await appendEvent(tx, draftId, {
      type: GENERATION_EVENT_TYPES.validation_started,
      status: 'validating',
      attempt: 1,
    });
    return {
      snapshot: mapRow(inserted.rows[0] as unknown as SnapshotRow),
      replayed: false,
      lease,
    };
  });
}

/** Advance a live run one step. A stale lease is a conflict, never a silent write. */
export async function transitionGeneration(
  db: InquiryDb,
  input: {
    draftId: string;
    ownerId: string;
    lease: string;
    to: GenerationStatus;
    eventType: GenerationEventType;
  },
): Promise<GenerationSnapshot> {
  return db.transaction(async (tx) => {
    const result = await tx.query(
      `SELECT ${SNAPSHOT_COLUMNS} FROM inquiry_task_drafts
       WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
      [input.draftId, input.ownerId],
    );
    const row = result.rows[0] as unknown as SnapshotRow | undefined;
    if (!row) throw new InquiryStoreError('NOT_FOUND', 'unknown generation draft');
    const snapshot = mapRow(row);
    if (row.lease_owner !== input.lease || isLeaseExpired(row.lease_expires_at)) {
      throw new InquiryStoreError('CONFLICT', 'generation lease lost');
    }
    if (!canTransitionGeneration(snapshot.status, input.to)) {
      throw new InquiryStoreError('CONFLICT', `illegal transition ${snapshot.status} -> ${input.to}`);
    }
    const updated = await tx.query(
      `UPDATE inquiry_task_drafts
       SET generation_status = $3, generation_step = $3, updated_at = now()
       WHERE id = $1 AND owner_id = $2
       RETURNING ${SNAPSHOT_COLUMNS}`,
      [input.draftId, input.ownerId, input.to],
    );
    await appendEvent(tx, input.draftId, {
      type: input.eventType,
      status: input.to,
      attempt: snapshot.attemptCount,
    });
    return mapRow(updated.rows[0] as unknown as SnapshotRow);
  });
}

/** Only a fully compiled definition may reach `ready`. */
export async function completeGeneration(
  db: InquiryDb,
  input: {
    draftId: string;
    ownerId: string;
    lease: string;
    definition: InquiryTask;
  },
): Promise<GenerationSnapshot> {
  return db.transaction(async (tx) => {
    const result = await tx.query(
      `SELECT ${SNAPSHOT_COLUMNS} FROM inquiry_task_drafts
       WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
      [input.draftId, input.ownerId],
    );
    const row = result.rows[0] as unknown as SnapshotRow | undefined;
    if (!row) throw new InquiryStoreError('NOT_FOUND', 'unknown generation draft');
    const snapshot = mapRow(row);
    if (row.lease_owner !== input.lease || isLeaseExpired(row.lease_expires_at)) {
      throw new InquiryStoreError('CONFLICT', 'generation lease lost');
    }
    if (snapshot.status !== 'checking') {
      throw new InquiryStoreError('CONFLICT', 'only the checking step can complete');
    }
    const updated = await tx.query(
      `UPDATE inquiry_task_drafts SET
         definition = $3, generation_status = 'ready', generation_step = 'ready',
         safe_error_code = NULL, lease_owner = NULL,
         lease_expires_at = NULL, finished_at = now(), updated_at = now()
       WHERE id = $1 AND owner_id = $2
       RETURNING ${SNAPSHOT_COLUMNS}`,
      [input.draftId, input.ownerId, JSON.stringify(input.definition)],
    );
    await appendEvent(tx, input.draftId, {
      type: GENERATION_EVENT_TYPES.check_completed,
      status: 'checking',
      attempt: snapshot.attemptCount,
    });
    await appendEvent(tx, input.draftId, {
      type: GENERATION_EVENT_TYPES.ready,
      status: 'ready',
      attempt: snapshot.attemptCount,
    });
    return mapRow(updated.rows[0] as unknown as SnapshotRow);
  });
}

/** A failed attempt keeps the question and leaves the draft retryable. */
export async function failGeneration(
  db: InquiryDb,
  input: {
    draftId: string;
    ownerId: string;
    lease?: string;
    errorCode: GenerationErrorCode;
  },
): Promise<GenerationSnapshot> {
  return db.transaction(async (tx) => {
    const result = await tx.query(
      `SELECT ${SNAPSHOT_COLUMNS} FROM inquiry_task_drafts
       WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
      [input.draftId, input.ownerId],
    );
    const row = result.rows[0] as unknown as SnapshotRow | undefined;
    if (!row) throw new InquiryStoreError('NOT_FOUND', 'unknown generation draft');
    const snapshot = mapRow(row);
    if (isTerminalGenerationStatus(snapshot.status)) return snapshot;
    if (input.lease && (row.lease_owner !== input.lease || isLeaseExpired(row.lease_expires_at))) {
      throw new InquiryStoreError('CONFLICT', 'generation lease lost');
    }
    const updated = await tx.query(
      `UPDATE inquiry_task_drafts SET
         generation_status = 'failed', generation_step = 'failed',
         safe_error_code = $3, lease_owner = NULL, lease_expires_at = NULL,
         finished_at = now(), updated_at = now()
       WHERE id = $1 AND owner_id = $2
       RETURNING ${SNAPSHOT_COLUMNS}`,
      [input.draftId, input.ownerId, input.errorCode],
    );
    await appendEvent(tx, input.draftId, {
      type: GENERATION_EVENT_TYPES.failed,
      status: 'failed',
      attempt: snapshot.attemptCount,
      safeErrorCode: input.errorCode,
    });
    return mapRow(updated.rows[0] as unknown as SnapshotRow);
  });
}

export async function cancelGeneration(
  db: InquiryDb,
  input: { draftId: string; ownerId: string; lease?: string },
): Promise<GenerationSnapshot> {
  return db.transaction(async (tx) => {
    const result = await tx.query(
      `SELECT ${SNAPSHOT_COLUMNS} FROM inquiry_task_drafts
       WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
      [input.draftId, input.ownerId],
    );
    const row = result.rows[0] as unknown as SnapshotRow | undefined;
    if (!row) throw new InquiryStoreError('NOT_FOUND', 'unknown generation draft');
    const snapshot = mapRow(row);
    if (isTerminalGenerationStatus(snapshot.status)) return snapshot;
    if (input.lease && row.lease_owner !== input.lease) {
      throw new InquiryStoreError('CONFLICT', 'generation lease lost');
    }
    const updated = await tx.query(
      `UPDATE inquiry_task_drafts SET
         generation_status = 'cancelled', generation_step = 'cancelled',
         lease_owner = NULL, lease_expires_at = NULL,
         finished_at = now(), updated_at = now()
       WHERE id = $1 AND owner_id = $2
       RETURNING ${SNAPSHOT_COLUMNS}`,
      [input.draftId, input.ownerId],
    );
    await appendEvent(tx, input.draftId, {
      type: GENERATION_EVENT_TYPES.cancelled,
      status: 'cancelled',
      attempt: snapshot.attemptCount,
    });
    return mapRow(updated.rows[0] as unknown as SnapshotRow);
  });
}

function isLeaseExpired(value: string | Date | null | undefined): boolean {
  if (!value) return true;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(time) || time <= Date.now();
}

/** Owner-scoped read; reclaims an expired lease so no run is stuck forever. */
export async function getGeneration(
  db: InquiryDb,
  draftId: string,
  ownerId: string,
): Promise<GenerationSnapshot | null> {
  const result = await db.query(
    `SELECT ${SNAPSHOT_COLUMNS} FROM inquiry_task_drafts WHERE id = $1 AND owner_id = $2`,
    [draftId, ownerId],
  );
  const row = result.rows[0] as unknown as SnapshotRow | undefined;
  if (!row) return null;
  const snapshot = mapRow(row);
  if (!isTerminalGenerationStatus(snapshot.status) && isLeaseExpired(row.lease_expires_at)) {
    return failGeneration(db, {
      draftId,
      ownerId,
      errorCode: GENERATION_ERROR_CODES.LEASE_EXPIRED,
    });
  }
  return snapshot;
}

/** The owner's generations, newest first — the refresh/recovery index. */
export async function listGenerationsForOwner(
  db: InquiryQueryable,
  ownerId: string,
  limit = 20,
): Promise<GenerationSnapshot[]> {
  const result = await db.query(
    `SELECT ${SNAPSHOT_COLUMNS} FROM inquiry_task_drafts
     WHERE owner_id = $1 ORDER BY updated_at DESC, id DESC LIMIT $2`,
    [ownerId, Math.max(1, Math.min(100, limit))],
  );
  return result.rows.map((row) => mapRow(row as unknown as SnapshotRow));
}

/** Owner-scoped event cursor for SSE/reconnect. */
export async function readGenerationEvents(
  db: InquiryQueryable,
  draftId: string,
  ownerId: string,
  after: number,
): Promise<GenerationEvent[]> {
  const result = await db.query(
    `SELECT e.seq, e.type, e.status, e.attempt, e.safe_error_code, e.payload, e.created_at
     FROM inquiry_generation_events e
     JOIN inquiry_task_drafts d ON d.id = e.draft_id
     WHERE e.draft_id = $1 AND d.owner_id = $2 AND e.seq > $3
     ORDER BY e.seq`,
    [draftId, ownerId, Math.max(0, after)],
  );
  return result.rows.map((row) => {
    const raw = row as Record<string, unknown>;
    return {
      seq: Number(raw.seq),
      type: raw.type as GenerationEventType,
      status: (raw.status as GenerationStatus | null) ?? null,
      attempt: Number(raw.attempt ?? 0),
      safeErrorCode: (raw.safe_error_code as GenerationErrorCode | null) ?? null,
      createdAt: String(toISO(raw.created_at as string | Date) ?? ''),
      payload: raw.payload ? JSON.parse(String(raw.payload)) : null,
    };
  });
}
