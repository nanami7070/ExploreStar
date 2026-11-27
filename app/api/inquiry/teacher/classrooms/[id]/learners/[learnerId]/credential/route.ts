/**
 * POST /api/inquiry/teacher/classrooms/[id]/learners/[learnerId]/credential —
 * issue a fresh access code for one learner (the old code stops working) and
 * revoke every session of that learner. The new code is returned exactly
 * once, in this response. Teacher token required (teacherGuard).
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getClassroomDb } from '@/lib/inquiry/server/classroom/db';
import { resetLearnerCredentialForTeacher } from '@/lib/inquiry/server/classroom/teacher';
import { formatAccessCode, formatStudentNumber } from '@/lib/inquiry/server/classroom/codes';
import { teacherGuard } from '@/lib/inquiry/server/teacher-http';

export const runtime = 'nodejs';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; learnerId: string }> },
) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  const denied = teacherGuard(req);
  if (denied) return denied;
  try {
    const db = await getClassroomDb();
    const { learnerId } = await params;
    const { learner, accessCode } = await resetLearnerCredentialForTeacher(db, learnerId);
    return Response.json({
      learner: { ...learner, studentNumber: formatStudentNumber(learner.studentNumber) },
      // Plaintext code, once: print it now.
      accessCode: formatAccessCode(accessCode),
    });
  } catch (error) {
    if ((error as Error)?.name === 'InquiryStoreError') {
      if ((error as { code?: string }).code === 'NOT_FOUND') {
        return new Response('Not found', { status: 404 });
      }
    }
    return Response.json(
      { errorCode: 'INTERNAL_ERROR', error: '重置访问码失败' },
      { status: 500 },
    );
  }
}
