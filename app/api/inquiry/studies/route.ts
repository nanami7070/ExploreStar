/**
 * GET /api/inquiry/studies — the owner's own studies, newest first.
 *
 * The server-side "我的探究" index (P5-A-1): a classroom student switching
 * browsers or devices restores their studies from here, since the browser's
 * localStorage index does not travel with them. Owner-scoped like every
 * student route: only the request's owner's studies are ever answered.
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getInquiryDb } from '@/lib/inquiry/server/db';
import { listInquiryStudiesForOwner } from '@/lib/inquiry/server/store';
import {
  ownerApiError,
  ownerJson,
} from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    try {
      const db = await getInquiryDb();
      const studies = await listInquiryStudiesForOwner(db, principal.ownerId);
      return ownerJson(
        {
          studies: studies.map((study) => ({
            studyId: study.id,
            revision: study.revision,
            status: study.status,
            state: study.state,
            task: study.task,
          })),
        },
        200,
        responseHeaders,
      );
    } catch {
      return ownerApiError('INTERNAL_ERROR', 503, '暂时无法读取探究记录', responseHeaders);
    }
  });
}
