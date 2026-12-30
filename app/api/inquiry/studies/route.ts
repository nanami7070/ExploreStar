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
import { listHomeCards, setHomeRemoved } from '@/lib/inquiry/server/study-home';
import { listInquiryStudiesForOwner } from '@/lib/inquiry/server/store';
import { ownerApiError, ownerJson, ownerNotFound } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    try {
      const db = await getInquiryDb();
      if (new URL(req.url).searchParams.get('view') === 'home') {
        return ownerJson(
          { cards: await listHomeCards(db, principal.ownerId) },
          200,
          responseHeaders,
        );
      }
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

export async function PATCH(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  return withRequestOwner(req, async (principal, headers) => {
    const data = await req.json().catch(() => null);
    if (
      typeof data?.studyId !== 'string' ||
      !data.studyId ||
      data.studyId.length > 200 ||
      typeof data.removed !== 'boolean'
    ) {
      return ownerApiError('INVALID_REQUEST', 400, '请选择一条探究记录。', headers);
    }
    try {
      const updated = await setHomeRemoved(
        await getInquiryDb(),
        principal.ownerId,
        data.studyId,
        data.removed,
      );
      return updated ? ownerJson({ removed: data.removed }, 200, headers) : ownerNotFound(headers);
    } catch {
      return ownerApiError('INTERNAL_ERROR', 503, '暂时无法更新列表，请重试。', headers);
    }
  });
}
