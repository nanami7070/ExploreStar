/**
 * GET /api/inquiry/generate/:draftId/events — SSE over the persisted event log.
 *
 * Honest contract: this is a notification channel, not the state store and
 * NOT a background worker. The generation itself is one in-request completion
 * that stops when the server stops. The stream re-reads committed events every
 * 2s (and on reconnect from Last-Event-ID) so a dropped connection can be
 * resumed without re-generating. Closing the stream never cancels the run —
 * use /cancel for that.
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getInquiryDb } from '@/lib/inquiry/server/db';
import {
  getGeneration,
  readGenerationEvents,
} from '@/lib/inquiry/server/generation-store';
import { authenticateRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const POLL_MS = 2_000;
const MAX_STREAMS_PER_OWNER = 3;

const active = new Map<string, number>();

function parseCursor(value: string | null): number {
  return value && /^\d{1,12}$/.test(value) ? Number(value) : 0;
}

function frame(event: string, data: unknown, id?: number): string {
  return `${id !== undefined ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ draftId: string }> }) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  const owner = await authenticateRequestOwner(req);
  if (!owner.ok) return owner.response;
  const { principal, responseHeaders } = owner;
  const { draftId } = await params;

  const held = active.get(principal.ownerId) ?? 0;
  if (held >= MAX_STREAMS_PER_OWNER) {
    responseHeaders.set('Retry-After', '5');
    return new Response('Too many open generation streams', { status: 429, headers: responseHeaders });
  }
  active.set(principal.ownerId, held + 1);

  const cursorInput = req.headers.get('last-event-id') ?? new URL(req.url).searchParams.get('after');
  let cursor = parseCursor(cursorInput);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const write = (text: string) => {
        if (!closed) controller.enqueue(encoder.encode(text));
      };
      const close = () => {
        if (closed) return;
        closed = true;
        active.set(principal.ownerId, Math.max(0, (active.get(principal.ownerId) ?? 1) - 1));
        try {
          controller.close();
        } catch {
          // Already closed by the runtime.
        }
      };
      req.signal.addEventListener('abort', close, { once: true });

      write(frame('connected', { draftId, cursor }));
      while (!closed) {
        try {
          const db = await getInquiryDb();
          const events = await readGenerationEvents(db, draftId, principal.ownerId, cursor);
          for (const event of events) {
            write(frame(event.type, event, event.seq));
            cursor = event.seq;
          }
          const snapshot = await getGeneration(db, draftId, principal.ownerId);
          if (snapshot) write(frame('snapshot', snapshot));
          if (snapshot && (snapshot.status === 'ready' || snapshot.status === 'failed' || snapshot.status === 'cancelled')) {
            write(frame('done', { status: snapshot.status }));
            close();
            return;
          }
        } catch {
          write(frame('connection_issue', { message: '连接暂时中断，正在重新连接…' }));
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    },
    cancel() {
      active.set(principal.ownerId, Math.max(0, (active.get(principal.ownerId) ?? 1) - 1));
    },
  });

  responseHeaders.set('Content-Type', 'text/event-stream; charset=utf-8');
  responseHeaders.set('Cache-Control', 'no-cache, no-transform');
  responseHeaders.set('Connection', 'keep-alive');
  responseHeaders.set('X-Accel-Buffering', 'no');
  return new Response(stream, { headers: responseHeaders });
}
