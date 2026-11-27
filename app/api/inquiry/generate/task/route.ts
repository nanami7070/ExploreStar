/**
 * POST /api/inquiry/generate/task — create or replay a generation record.
 *
 * P5-A-2 step 1: the original question is persisted BEFORE any model call.
 * This route does NOT call the model — it returns a draftId so the client can
 * subscribe to the event stream before the slow work starts. The model runs
 * in POST /api/inquiry/generate/:draftId/run.
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { startGeneration } from '@/lib/inquiry/server/generation-store';
import { screenQuestion } from '@/lib/inquiry/generation/understand';
import { getInquiryDb } from '@/lib/inquiry/server/db';
import { ownerApiError, ownerJson } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

const QUESTION_LIMIT = 300;
const FEEDBACK_LIMIT = 300;
const KEY_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;

export async function POST(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return ownerApiError('INVALID_REQUEST', 400, '请求格式不正确', responseHeaders);
    }

    const originalQuestion =
      typeof body.originalQuestion === 'string' ? body.originalQuestion.trim() : '';
    const refinedQuestion =
      typeof body.refinedQuestion === 'string' ? body.refinedQuestion.trim() : '';
    const feedback =
      typeof body.feedback === 'string' ? body.feedback.trim().slice(0, FEEDBACK_LIMIT) : '';
    const draftId = typeof body.draftId === 'string' && body.draftId ? body.draftId : undefined;
    const idempotencyKey =
      typeof body.idempotencyKey === 'string' && KEY_PATTERN.test(body.idempotencyKey.trim())
        ? body.idempotencyKey.trim()
        : `auto-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    if (!originalQuestion || !refinedQuestion) {
      return ownerApiError('MISSING_REQUIRED_FIELD', 400, '缺少探究问题', responseHeaders);
    }
    if (originalQuestion.length > QUESTION_LIMIT || refinedQuestion.length > QUESTION_LIMIT) {
      return ownerApiError('INVALID_REQUEST', 400, '问题太长了，请精简一下', responseHeaders);
    }
    if (screenQuestion(`${originalQuestion}\n${feedback}`)) {
      return ownerApiError(
        'UNSAFE_EXPERIMENT_PLAN',
        400,
        '这个话题不安全，我们不能这样探究。换一个安全的问题试试吧。',
        responseHeaders,
      );
    }

    try {
      const db = await getInquiryDb();
      const started = await startGeneration(db, {
        ownerId: principal.ownerId,
        originalQuestion,
        refinedQuestion,
        ...(feedback ? { feedback } : {}),
        ...(draftId ? { draftId } : {}),
        idempotencyKey,
      });
      const snapshot = started.snapshot;
      return ownerJson(
        {
          draftId: snapshot.draftId,
          status: snapshot.status,
          version: snapshot.version,
          definition: snapshot.definition,
          originalQuestion: snapshot.originalQuestion,
          refinedQuestion: snapshot.refinedQuestion,
          replayed: started.replayed,
        },
        started.replayed ? 200 : 201,
        responseHeaders,
      );
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'CONFLICT') {
        return ownerApiError('GENERATION_CONFLICT', 409, '这个方案正在准备中，请稍等', responseHeaders);
      }
      return ownerApiError('PERSISTENCE_FAILED', 503, '暂时无法保存你的问题，请稍后再试', responseHeaders);
    }
  });
}
