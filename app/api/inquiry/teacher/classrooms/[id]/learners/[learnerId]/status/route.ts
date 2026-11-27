/**
 * POST /api/inquiry/teacher/classrooms/[id]/learners/[learnerId]/status
 * {status: 'active' | 'disabled'} — disable (revokes the learner's sessions)
 * or re-enable a learner's access. Teacher token required (teacherGuard).
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getClassroomDb } from '@/lib/inquiry/server/classroom/db';
import { setLearnerStatusForTeacher } from '@/lib/inquiry/server/classroom/teacher';
import { formatStudentNumber } from '@/lib/inquiry/server/classroom/codes';
import { teacherGuard } from '@/lib/inquiry/server/teacher-http';

export const runtime = 'nodejs';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; learnerId: string }> },
) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  const denied = teacherGuard(req);
  if (denied) return denied;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ errorCode: 'INVALID_REQUEST', error: '请求格式不正确' }, { status: 400 });
  }
  const status = body.status;
  if (status !== 'active' && status !== 'disabled') {
    return Response.json(
      { errorCode: 'INVALID_REQUEST', error: '状态必须是 active 或 disabled' },
      { status: 400 },
    );
  }

  try {
    const db = await getClassroomDb();
    const { learnerId } = await params;
    const learner = await setLearnerStatusForTeacher(db, learnerId, status);
    return Response.json({
      learner: { ...learner, studentNumber: formatStudentNumber(learner.studentNumber) },
    });
  } catch (error) {
    if ((error as Error)?.name === 'InquiryStoreError') {
      if ((error as { code?: string }).code === 'NOT_FOUND') {
        return new Response('Not found', { status: 404 });
      }
    }
    return Response.json(
      { errorCode: 'INTERNAL_ERROR', error: '更新学生状态失败' },
      { status: 500 },
    );
  }
}
