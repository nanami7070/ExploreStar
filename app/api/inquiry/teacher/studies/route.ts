/** GET /api/inquiry/teacher/studies — all studies, teacher token required. */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getInquiryDb } from '@/lib/inquiry/server/db';
import { ensureClassroomReady } from '@/lib/inquiry/server/classroom/db';
import { listStudiesForTeacher } from '@/lib/inquiry/server/teacher';
import { teacherGuard } from '@/lib/inquiry/server/teacher-http';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  const denied = teacherGuard(req);
  if (denied) return denied;
  try {
    const db = await getInquiryDb();
    // The classroom JOIN in listStudiesForTeacher needs the classroom tables,
    // which are provisioned lazily on their first use.
    await ensureClassroomReady(db);
    const url = new URL(req.url);
    const limit = Number(url.searchParams.get('limit') ?? 100);
    const classroomId = url.searchParams.get('classroomId') ?? undefined;
    const studies = await listStudiesForTeacher(db, {
      limit: Number.isFinite(limit) ? limit : 100,
      ...(classroomId ? { classroomId } : {}),
    });
    return Response.json({ studies });
  } catch {
    return Response.json(
      { errorCode: 'INTERNAL_ERROR', error: '暂时无法读取学生记录' },
      { status: 503 },
    );
  }
}
