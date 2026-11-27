/**
 * GET /api/inquiry/teacher/classrooms/[id] — one classroom with its anonymous
 * learner list (study counts, latest activity). Raw access codes never
 * appear. Teacher token required (teacherGuard).
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getClassroomDb } from '@/lib/inquiry/server/classroom/db';
import { listLearnersForTeacher } from '@/lib/inquiry/server/classroom/teacher';
import { formatClassroomCode, formatStudentNumber } from '@/lib/inquiry/server/classroom/codes';
import { teacherGuard } from '@/lib/inquiry/server/teacher-http';
import { getClassroom } from '@/lib/inquiry/server/classroom/store';

export const runtime = 'nodejs';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  const denied = teacherGuard(req);
  if (denied) return denied;
  try {
    const db = await getClassroomDb();
    const { id } = await params;
    const classroom = await getClassroom(db, id);
    if (!classroom) return new Response('Not found', { status: 404 });
    const learners = await listLearnersForTeacher(db, id);
    return Response.json({
      classroom: { ...classroom, code: formatClassroomCode(classroom.code) },
      learners: learners.map((learner) => ({
        ...learner,
        studentNumber: formatStudentNumber(learner.studentNumber),
      })),
    });
  } catch {
    return Response.json(
      { errorCode: 'INTERNAL_ERROR', error: '暂时无法读取班级信息' },
      { status: 503 },
    );
  }
}
