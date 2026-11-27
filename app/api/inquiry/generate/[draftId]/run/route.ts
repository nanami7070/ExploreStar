/**
 * POST /api/inquiry/generate/:draftId/run — execute the model step.
 *
 * The generation is one in-request completion: it does not survive a server
 * restart. All progress is written to the persisted event log so the client
 * can subscribe BEFORE calling this route and recover after a reconnect.
 * A repeated run on a live/ready run is a replay, never a second model call.
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { GENERATION_ERROR_CODES, GENERATION_EVENT_TYPES } from '@/lib/inquiry/domain/generation';
import { classifyGenerationError } from '@/lib/inquiry/generation/errors';
import { generateTaskDefinition, modelCompletion } from '@/lib/inquiry/generation/service';
import { getInquiryDb } from '@/lib/inquiry/server/db';
import {
  completeGeneration,
  failGeneration,
  getGeneration,
  transitionGeneration,
} from '@/lib/inquiry/server/generation-store';
import { InquiryStoreError } from '@/lib/inquiry/server/store';
import { ownerApiError, ownerJson, ownerNotFound } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { resolveModelFromHeaders } from '@/lib/server/resolve-model';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: Promise<{ draftId: string }> }) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  return withRequestOwner(req, async (principal, responseHeaders) => {
    const { draftId } = await params;
    try {
      const db = await getInquiryDb();
      const current = await getGeneration(db, draftId, principal.ownerId);
      if (!current) return ownerNotFound(responseHeaders);
      if (current.status === 'ready' || current.status === 'failed' || current.status === 'cancelled') {
        return ownerJson({ ...current, replayed: true }, 200, responseHeaders);
      }
      if (current.status !== 'validating') {
        return ownerApiError('GENERATION_CONFLICT', 409, '这个方案正在准备中', responseHeaders);
      }
      const snapshotRow = await db.query(
        `SELECT original_question, refined_question, feedback, attempt_count
         FROM inquiry_task_drafts WHERE id = $1 AND owner_id = $2`,
        [draftId, principal.ownerId],
      );
      const row = snapshotRow.rows[0] as Record<string, unknown>;
      const originalQuestion = String(row.original_question ?? '');
      const refinedQuestion = String(row.refined_question ?? originalQuestion);
      const feedback = typeof row.feedback === 'string' ? row.feedback : undefined;
      const lease = (
        await db.query(`SELECT lease_owner FROM inquiry_task_drafts WHERE id = $1`, [draftId])
      ).rows[0] as { lease_owner: string };
      if (!lease?.lease_owner) {
        return ownerApiError('LEASE_EXPIRED', 409, '这次准备已经中断，请再试一次', responseHeaders);
      }

      await transitionGeneration(db, {
        draftId, ownerId: principal.ownerId, lease: lease.lease_owner,
        to: 'generating', eventType: GENERATION_EVENT_TYPES.model_started,
      });

      let definition;
      try {
        const resolved = await resolveModelFromHeaders(req, 'inquiry-tutor');
        definition = await generateTaskDefinition(modelCompletion(resolved), {
          originalQuestion, refinedQuestion, ...(feedback ? { feedback } : {}),
        });
      } catch (error) {
        const classified = classifyGenerationError(error);
        console.warn('[inquiry-generation] failure:', classified.detail);
        await failGeneration(db, {
          draftId, ownerId: principal.ownerId, lease: lease.lease_owner,
          errorCode: classified.code,
        }).catch(() => undefined);
        return ownerApiError(classified.code, 502, '这次没能准备好，你的问题已经保存，可以再试一次。', responseHeaders);
      }

      await transitionGeneration(db, {
        draftId, ownerId: principal.ownerId, lease: lease.lease_owner,
        to: 'checking', eventType: GENERATION_EVENT_TYPES.check_started,
      });
      if (!definition) {
        await failGeneration(db, {
          draftId, ownerId: principal.ownerId, lease: lease.lease_owner,
          errorCode: GENERATION_ERROR_CODES.INVALID_GENERATION_OUTPUT,
        });
        return ownerApiError(
          GENERATION_ERROR_CODES.INVALID_GENERATION_OUTPUT, 502,
          '探究计划还没有准备完整，我们可以重新生成一次。', responseHeaders,
        );
      }
      const snapshot = await completeGeneration(db, {
        draftId, ownerId: principal.ownerId, lease: lease.lease_owner, definition,
      });
      return ownerJson({ ...snapshot, replayed: false }, 200, responseHeaders);
    } catch (error) {
      if (error instanceof InquiryStoreError && error.code === 'NOT_FOUND') return ownerNotFound(responseHeaders);
      if (error instanceof InquiryStoreError && error.code === 'CONFLICT') {
        return ownerApiError('GENERATION_CONFLICT', 409, '这个方案已经在处理中', responseHeaders);
      }
      return ownerApiError('INTERNAL_ERROR', 503, '这次没能完成生成，请稍后再试', responseHeaders);
    }
  });
}
