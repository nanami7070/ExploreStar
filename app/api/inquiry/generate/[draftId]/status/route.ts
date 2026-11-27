/**
 * GET /api/inquiry/generate/:draftId/status — the persisted generation state.
 * Owner-scoped. Reclaims an expired lease so a run is never stuck in
 * `generating`. Used by the client after refresh/reconnect.
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getInquiryDb } from '@/lib/inquiry/server/db';
import { getGeneration } from '@/lib/inquiry/server/generation-store';
import { ownerJson, ownerNotFound } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

export async function GET(req: NextRequest, { params }: { params: Promise<{ draftId: string }> }) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  return withRequestOwner(req, async (principal, responseHeaders) => {
    const { draftId } = await params;
    try {
      const db = await getInquiryDb();
      const snapshot = await getGeneration(db, draftId, principal.ownerId);
      if (!snapshot) return ownerNotFound(responseHeaders);
      return ownerJson(snapshot, 200, responseHeaders);
    } catch {
      return ownerJson({ error: '暂时无法读取生成状态' }, 503, responseHeaders);
    }
  });
}
