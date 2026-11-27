/**
 * GET /api/inquiry/generate/list — the owner's generations, newest first.
 * Lets a student find an unconfirmed ready plan after a refresh/re-login.
 * Never returns another owner's question or result.
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getInquiryDb } from '@/lib/inquiry/server/db';
import { listGenerationsForOwner } from '@/lib/inquiry/server/generation-store';
import { ownerJson } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  return withRequestOwner(req, async (principal, responseHeaders) => {
    try {
      const db = await getInquiryDb();
      const generations = await listGenerationsForOwner(db, principal.ownerId);
      return ownerJson({ generations }, 200, responseHeaders);
    } catch {
      return ownerJson({ error: '暂时无法读取生成记录' }, 503, responseHeaders);
    }
  });
}
