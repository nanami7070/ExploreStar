import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  GENERATION_ERROR_CODES,
  GENERATION_EVENT_TYPES,
  canTransitionGeneration,
} from '@/lib/inquiry/domain/generation';
import { FLOAT_SINK_TASK } from '@/lib/inquiry/tasks/float-sink';
import type { InquiryDb } from '@/lib/inquiry/server/db';
import {
  cancelGeneration,
  completeGeneration,
  failGeneration,
  getGeneration,
  listGenerationsForOwner,
  readGenerationEvents,
  startGeneration,
  transitionGeneration,
} from '@/lib/inquiry/server/generation-store';
import { InquiryStoreError } from '@/lib/inquiry/server/store';
import { createStoreHarness, type StoreHarness } from './_store-harness';

let harness: StoreHarness;
let db: InquiryDb;

beforeEach(async () => {
  harness = await createStoreHarness();
  db = harness.db;
});

afterEach(async () => {
  await harness.close();
});

const INPUT = {
  ownerId: 'owner-a',
  originalQuestion: '为什么木块能浮在水面上？',
  refinedQuestion: '物体在水中沉浮和什么有关？',
  idempotencyKey: 'gen-key-0001',
};

describe('generation state machine', () => {
  it('allows forward transitions and one bounded retry from a terminal state', () => {
    expect(canTransitionGeneration('created', 'validating')).toBe(true);
    expect(canTransitionGeneration('validating', 'generating')).toBe(true);
    expect(canTransitionGeneration('generating', 'checking')).toBe(true);
    expect(canTransitionGeneration('checking', 'ready')).toBe(true);
    expect(canTransitionGeneration('ready', 'checking')).toBe(false);
    expect(canTransitionGeneration('failed', 'validating')).toBe(true);
    expect(canTransitionGeneration('cancelled', 'validating')).toBe(true);
    expect(canTransitionGeneration('ready', 'ready')).toBe(false);
  });
});

describe('generation persistence', () => {
  it('persists the original question BEFORE any model call', async () => {
    const started = await startGeneration(db, INPUT);
    expect(started.replayed).toBe(false);
    expect(started.snapshot.status).toBe('validating');
    expect(started.snapshot.originalQuestion).toBe(INPUT.originalQuestion);
    expect(started.snapshot.definition).toBeNull();
    const stored = await getGeneration(db, started.snapshot.draftId, INPUT.ownerId);
    expect(stored?.originalQuestion).toBe(INPUT.originalQuestion);
  });

  it('replays the same idempotency key without a second generation', async () => {
    const first = await startGeneration(db, INPUT);
    const replay = await startGeneration(db, INPUT);
    expect(replay.replayed).toBe(true);
    expect(replay.snapshot.draftId).toBe(first.snapshot.draftId);
  });

  it('conflicts when an idempotency key is reused for a different question', async () => {
    await startGeneration(db, INPUT);
    await expect(
      startGeneration(db, { ...INPUT, originalQuestion: '一个不同的问题' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('only a fully compiled definition reaches ready, with ordered events', async () => {
    const started = await startGeneration(db, INPUT);
    const draftId = started.snapshot.draftId;
    const lease = started.lease;
    await transitionGeneration(db, {
      draftId, ownerId: INPUT.ownerId, lease,
      to: 'generating', eventType: GENERATION_EVENT_TYPES.model_started,
    });
    await transitionGeneration(db, {
      draftId, ownerId: INPUT.ownerId, lease,
      to: 'checking', eventType: GENERATION_EVENT_TYPES.check_started,
    });
    const ready = await completeGeneration(db, {
      draftId, ownerId: INPUT.ownerId, lease,
      definition: FLOAT_SINK_TASK,
    });
    expect(ready.status).toBe('ready');
    expect(ready.definition).not.toBeNull();
    const events = await readGenerationEvents(db, draftId, INPUT.ownerId, 0);
    expect(events.map((event) => event.type)).toEqual([
      GENERATION_EVENT_TYPES.created,
      GENERATION_EVENT_TYPES.validation_started,
      GENERATION_EVENT_TYPES.model_started,
      GENERATION_EVENT_TYPES.check_started,
      GENERATION_EVENT_TYPES.check_completed,
      GENERATION_EVENT_TYPES.ready,
    ]);
    expect(events.every((event, index) => index === 0 || event.seq > events[index - 1]!.seq)).toBe(true);
  });

  it('a failed attempt keeps the question and is retryable', async () => {
    const started = await startGeneration(db, INPUT);
    const draftId = started.snapshot.draftId;
    await failGeneration(db, {
      draftId, ownerId: INPUT.ownerId, lease: started.lease,
      errorCode: GENERATION_ERROR_CODES.MODEL_TIMEOUT,
    });
    const failed = await getGeneration(db, draftId, INPUT.ownerId);
    expect(failed?.status).toBe('failed');
    expect(failed?.safeErrorCode).toBe('MODEL_TIMEOUT');
    expect(failed?.originalQuestion).toBe(INPUT.originalQuestion);

    const retry = await startGeneration(db, {
      ...INPUT, idempotencyKey: 'gen-key-retry', draftId,
    });
    expect(retry.replayed).toBe(false);
    expect(retry.snapshot.attemptCount).toBe(2);
  });

  it('does not overwrite a ready result with a failed later attempt', async () => {
    const started = await startGeneration(db, INPUT);
    const draftId = started.snapshot.draftId;
    await transitionGeneration(db, {
      draftId, ownerId: INPUT.ownerId, lease: started.lease,
      to: 'generating', eventType: GENERATION_EVENT_TYPES.model_started,
    });
    await transitionGeneration(db, {
      draftId, ownerId: INPUT.ownerId, lease: started.lease,
      to: 'checking', eventType: GENERATION_EVENT_TYPES.check_started,
    });
    await completeGeneration(db, {
      draftId, ownerId: INPUT.ownerId, lease: started.lease, definition: FLOAT_SINK_TASK,
    });
    await expect(
      failGeneration(db, {
        draftId, ownerId: INPUT.ownerId, errorCode: GENERATION_ERROR_CODES.MODEL_UNAVAILABLE,
      }),
    ).resolves.toMatchObject({ status: 'ready' });
  });

  it('cancel is idempotent and a terminal run cannot transition', async () => {
    const started = await startGeneration(db, INPUT);
    const draftId = started.snapshot.draftId;
    expect((await cancelGeneration(db, { draftId, ownerId: INPUT.ownerId })).status).toBe('cancelled');
    expect((await cancelGeneration(db, { draftId, ownerId: INPUT.ownerId })).status).toBe('cancelled');
    await expect(
      transitionGeneration(db, {
        draftId, ownerId: INPUT.ownerId, lease: started.lease,
        to: 'generating', eventType: GENERATION_EVENT_TYPES.model_started,
      }),
    ).rejects.toBeInstanceOf(InquiryStoreError);
  });

  it('isolates generations by owner', async () => {
    const started = await startGeneration(db, INPUT);
    expect(await getGeneration(db, started.snapshot.draftId, 'owner-b')).toBeNull();
    expect(await listGenerationsForOwner(db, 'owner-b')).toEqual([]);
    expect(await readGenerationEvents(db, started.snapshot.draftId, 'owner-b', 0)).toEqual([]);
    expect(await listGenerationsForOwner(db, INPUT.ownerId)).toHaveLength(1);
  });

  it('reclaims a stale lease as LEASE_EXPIRED instead of staying generating', async () => {
    const started = await startGeneration(db, INPUT);
    const draftId = started.snapshot.draftId;
    await db.query(
      `UPDATE inquiry_task_drafts SET lease_expires_at = now() - interval '1 minute' WHERE id = $1`,
      [draftId],
    );
    const recovered = await getGeneration(db, draftId, INPUT.ownerId);
    expect(recovered?.status).toBe('failed');
    expect(recovered?.safeErrorCode).toBe('LEASE_EXPIRED');
  });
});
