/**
 * POST /api/inquiry/generate/:draftId/cancel — cancel a live run.
 * Idempotent: a terminal generation is returned unchanged. The student's
 * original question and any completed result are never deleted.
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getInquiryDb } from '@/lib/inquiry/server/db';
import { cancelGeneration } from '@/lib/inquiry/server/generation-store';
import { InquiryStoreError } from '@/lib/inquiry/server/store';
import { ownerApiError, ownerJson, ownerNotFound } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: Promise<{ draftId: string }> }) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  return withRequestOwner(req, async (principal, responseHeaders) => {
    const { draftId } = await params;
    try {
      const db = await getInquiryDb();
      const snapshot = await cancelGeneration(db, { draftId, ownerId: principal.ownerId });
      return ownerJson(snapshot, 200, responseHeaders);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'NOT_FOUND') return ownerNotFound(responseHeaders);
      if (error instanceof InquiryStoreError && code === 'CONFLICT') {
        return ownerApiError('GENERATION_CONFLICT', 409, '这次生成已经结束', responseHeaders);
      }
      return ownerApiError('INTERNAL_ERROR', 503, '暂时无法停止生成', responseHeaders);
    }
  });
}
