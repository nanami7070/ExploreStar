/**
 * P5-A-4 research evaluation endpoint (teacher/researcher only).
 *
 * Runs an INDEPENDENT evaluation of a completed study against a freshly
 * frozen evidence snapshot. It never creates a student report, never changes
 * the teacher review, never emits learning-state events and never modifies
 * the study or its revision. Each call appends a new EvaluationRun.
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import {
  createSemanticEvaluator,
  type SemanticTrace,
} from '@/lib/inquiry/evaluation/semantic';
import { getInquiryDb } from '@/lib/inquiry/server/db';
import {
  getEvaluationRun,
  listEvaluationRuns,
} from '@/lib/inquiry/server/evaluation-runs';
import { runEvaluation } from '@/lib/inquiry/server/evaluation-service';
import { InquiryStoreError } from '@/lib/inquiry/server/store';
import { teacherGuard } from '@/lib/inquiry/server/teacher-http';
import { SlidingWindowFailureLimiter } from '@/lib/server/attempt-limiter';
import { resolveModelFromHeaders } from '@/lib/server/resolve-model';
import type { EvaluationMode } from '@/lib/inquiry/server/evaluation-runs';

export const runtime = 'nodejs';

const researchLimiter = new SlidingWindowFailureLimiter({
  maxFailures: 30,
  windowMs: 60_000,
  maxIdentities: 500,
});

/** GET — list historical evaluation runs for a study (or one run by id). */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  const denied = teacherGuard(req);
  if (denied) return denied;
  const { id } = await params;
  const db = await getInquiryDb();
  const runId = req.nextUrl.searchParams.get('runId');
  const snapshotId = req.nextUrl.searchParams.get('snapshotId');
  if (runId) {
    const run = await getEvaluationRun(db, runId);
    if (!run || run.studyId !== id) {
      return Response.json({ errorCode: 'NOT_FOUND', error: '评价运行不存在' }, { status: 404 });
    }
    return Response.json({ run });
  }
  const runs = await listEvaluationRuns(db, { studyId: id, ...(snapshotId ? { snapshotId } : {}) });
  return Response.json({ runs });
}

/** POST — trigger one independent research evaluation. */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  const denied = teacherGuard(req);
  if (denied) return denied;
  const { id } = await params;

  const limit = researchLimiter.consume(`research:${id}`);
  if (limit.limited) {
    return Response.json(
      { errorCode: 'RATE_LIMITED', error: '评价请求太频繁，请稍后再试' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
    );
  }

  let body: { mode?: unknown; purpose?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }
  const mode: EvaluationMode = body.mode === 'rule_only' ? 'rule_only' : 'hybrid';
  const purpose = body.purpose === 'production' ? 'production' : 'research';

  // Resolve the model best-effort. Missing config => rule_only run, recorded
  // honestly as partial when hybrid was requested.
  let resolved: Awaited<ReturnType<typeof resolveModelFromHeaders>> | null = null;
  try {
    resolved = await resolveModelFromHeaders(req, 'inquiry-evaluation');
  } catch {
    resolved = null;
  }
  const createSemantic = (trace: SemanticTrace) =>
    resolved ? createSemanticEvaluator(resolved, trace) : null;

  try {
    const db = await getInquiryDb();
    const outcome = await runEvaluation(db, {
      studyId: id,
      mode,
      purpose,
      createSemantic,
    });
    return Response.json(
      {
        evaluationRunId: outcome.run.id,
        snapshotId: outcome.snapshot.snapshotId,
        status: outcome.run.status,
        evaluationMode: outcome.run.evaluationMode,
        purpose: outcome.run.purpose,
        fallbackReason: outcome.run.fallbackReason,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof InquiryStoreError && error.code === 'NOT_FOUND') {
      return Response.json({ errorCode: 'NOT_FOUND', error: '探究记录不存在' }, { status: 404 });
    }
    if (error instanceof InquiryStoreError && error.code === 'REPORT_NOT_READY') {
      return Response.json(
        { errorCode: 'REPORT_NOT_READY', error: '探究尚未完成，不能进行评价' },
        { status: 409 },
      );
    }
    return Response.json(
      { errorCode: 'EVALUATION_FAILED', error: '本次评价没有完成，请稍后再试' },
      { status: 500 },
    );
  }
}
