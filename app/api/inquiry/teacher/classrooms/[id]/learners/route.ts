/**
 * POST /api/inquiry/teacher/classrooms/[id]/learners {count} — create
 * `count` learners (in-class numbers 1..count) with individual access codes.
 *
 * This response is the ONLY place the access codes are ever returned, for
 * printing or handing out. A repeated request answers the existing learners
 * with an empty `issued` list: codes are never re-issued on a retry.
 * Teacher token required (teacherGuard).
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getClassroomDb } from '@/lib/inquiry/server/classroom/db';
import { createLearnersForTeacher } from '@/lib/inquiry/server/classroom/teacher';
import { formatAccessCode, formatStudentNumber } from '@/lib/inquiry/server/classroom/codes';
import { teacherGuard } from '@/lib/inquiry/server/teacher-http';

export const runtime = 'nodejs';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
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
  const count = typeof body.count === 'number' ? body.count : NaN;
  if (!Number.isInteger(count) || count < 1 || count > 99) {
    return Response.json(
      { errorCode: 'INVALID_REQUEST', error: '学生人数需要是 1-99 之间的整数' },
      { status: 400 },
    );
  }

  try {
    const db = await getClassroomDb();
    const { id } = await params;
    const { learners, issued } = await createLearnersForTeacher(db, id, count);
    return Response.json({
      learners: learners.map((learner) => ({
        ...learner,
        studentNumber: formatStudentNumber(learner.studentNumber),
      })),
      // Plaintext codes, once: print them now.
      issued: issued.map((entry) => ({
        studentNumber: formatStudentNumber(entry.studentNumber),
        accessCode: formatAccessCode(entry.accessCode),
      })),
    });
  } catch (error) {
    if ((error as Error)?.name === 'InquiryStoreError') {
      const storeError = error as { code?: string };
      if (storeError.code === 'NOT_FOUND') {
        return new Response('Not found', { status: 404 });
      }
      return Response.json(
        { errorCode: 'INVALID_REQUEST', error: '学生人数不符合要求' },
        { status: 400 },
      );
    }
    return Response.json(
      { errorCode: 'INTERNAL_ERROR', error: '创建学生编号失败' },
      { status: 500 },
    );
  }
}
