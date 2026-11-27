/**
 * P5-A-4: teacher/researcher-only anonymised evaluation export (CSV / JSON).
 * Long format: one row per evaluation run x dimension.
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getInquiryDb } from '@/lib/inquiry/server/db';
import { buildEvaluationExport, exportRowsToCsv } from '@/lib/inquiry/server/evaluation-export';
import { teacherGuard } from '@/lib/inquiry/server/teacher-http';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  const denied = teacherGuard(req);
  if (denied) return denied;

  const studyId = req.nextUrl.searchParams.get('studyId') ?? undefined;
  const purpose = req.nextUrl.searchParams.get('purpose') ?? undefined;
  const format = req.nextUrl.searchParams.get('format') === 'json' ? 'json' : 'csv';
  const db = await getInquiryDb();
  const rows = await buildEvaluationExport(db, { studyId, purpose });

  if (format === 'json') {
    return Response.json({ rows }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return new Response(exportRowsToCsv(rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="inquiry-evaluations-${Date.now()}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
