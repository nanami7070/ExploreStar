/**
 * GET  /api/inquiry/teacher/classrooms — the classrooms with learner counts.
 * POST /api/inquiry/teacher/classrooms {displayName} — create a classroom
 * with a fresh random join code. Teacher token required (teacherGuard).
 */
import type { NextRequest } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getClassroomDb } from '@/lib/inquiry/server/classroom/db';
import {
  createClassroomForTeacher,
  listClassroomsForTeacher,
} from '@/lib/inquiry/server/classroom/teacher';
import { formatClassroomCode } from '@/lib/inquiry/server/classroom/codes';
import { teacherGuard } from '@/lib/inquiry/server/teacher-http';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  const denied = teacherGuard(req);
  if (denied) return denied;
  try {
    const db = await getClassroomDb();
    const classrooms = await listClassroomsForTeacher(db);
    return Response.json({
      classrooms: classrooms.map((classroom) => ({
        ...classroom,
        code: formatClassroomCode(classroom.code),
      })),
    });
  } catch {
    return Response.json(
      { errorCode: 'INTERNAL_ERROR', error: '暂时无法读取班级列表' },
      { status: 503 },
    );
  }
}

export async function POST(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  const denied = teacherGuard(req);
  if (denied) return denied;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ errorCode: 'INVALID_REQUEST', error: '请求格式不正确' }, { status: 400 });
  }
  const displayName = typeof body.displayName === 'string' ? body.displayName : '';
  if (!displayName.trim()) {
    return Response.json(
      { errorCode: 'INVALID_REQUEST', error: '请填写班级名称' },
      { status: 400 },
    );
  }

  try {
    const db = await getClassroomDb();
    const classroom = await createClassroomForTeacher(db, displayName);
    return Response.json(
      { classroom: { ...classroom, code: formatClassroomCode(classroom.code) } },
      { status: 201 },
    );
  } catch (error) {
    if ((error as Error)?.name === 'InquiryStoreError') {
      return Response.json(
        { errorCode: 'INVALID_REQUEST', error: '班级名称不符合要求' },
        { status: 400 },
      );
    }
    return Response.json(
      { errorCode: 'INTERNAL_ERROR', error: '创建班级失败' },
      { status: 500 },
    );
  }
}
