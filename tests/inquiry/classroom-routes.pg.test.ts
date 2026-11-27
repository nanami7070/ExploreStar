/**
 * Classroom identity on real PostgreSQL: the join → me → owner-resolution →
 * inquiry flow and the teacher classroom routes.
 *
 * One schema for the whole file (see `tests/legacy-browser-import/
 * import-routes.pg.test.ts`): the pool carries `search_path`, the provider is
 * primed with it, and `DATABASE_URL` is stubbed once, so every cached store
 * the route handlers use works in this schema.
 */
import type { NextRequest } from 'next/server';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { pgInquiryDb } from '@/lib/inquiry/server/db';
import { ensureInquiryReady, createInquiryStudy, loadInquiryStudy } from '@/lib/inquiry/server/store';
import { ensureClassroomReady } from '@/lib/inquiry/server/classroom/db';
import { classroomSessionAuthMethod, CLASSROOM_SESSION_COOKIE } from '@/lib/server/identity/classroom/auth-method';
import { createClassroomForTeacher, createLearnersForTeacher } from '@/lib/inquiry/server/classroom/teacher';
import { classroomJoinLimiter } from '@/lib/inquiry/server/classroom/rate-limit';
import {
  configureOwnerAuthentication,
  resetOwnerAuthenticationForTests,
} from '@/lib/server/identity/registry';
import { resolveRequestOwner } from '@/lib/server/identity/resolve';

import { GET as classroomMeGet } from '@/app/api/classroom/me/route';
import { POST as classroomJoinPost } from '@/app/api/classroom/join/route';
import { POST as classroomLogoutPost } from '@/app/api/classroom/logout/route';
import { GET as teacherStudiesGet } from '@/app/api/inquiry/teacher/studies/route';

const contractUrl = process.env.PG_CONTRACT_URL;

describe.skipIf(!contractUrl)('classroom routes on PostgreSQL', () => {
  let pool: Pool;
  let admin: Pool;
  let db: ReturnType<typeof pgInquiryDb>;
  const TEST_SCHEMA = `classroom_routes_${process.pid}`;
  const previousEnv: Record<string, string | undefined> = {
    DATABASE_URL: process.env.DATABASE_URL,
    INQUIRY_TEACHER_TOKEN: process.env.INQUIRY_TEACHER_TOKEN,
  };

  beforeAll(async () => {
    admin = new Pool({ connectionString: contractUrl });
    await admin.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
    await admin.query(`CREATE SCHEMA ${TEST_SCHEMA}`);
    pool = new Pool({ connectionString: contractUrl, options: `-c search_path=${TEST_SCHEMA}` });
    const databaseUrl = `${contractUrl}${contractUrl!.includes('?') ? '&' : '?'}application_name=classroom-routes`;
    process.env.DATABASE_URL = databaseUrl;
    process.env.INQUIRY_TEACHER_TOKEN = 'teacher-token';
    // Prime the provider for this URL so every route handler's store uses
    // this schema's pool too.
    await getServerPersistenceProvider(databaseUrl, () => pool);
    db = pgInquiryDb(pool);
    await ensureInquiryReady(db);
    await ensureClassroomReady(db);
    configureOwnerAuthentication({
      methods: [classroomSessionAuthMethod(async () => db)],
    });
  });

  afterAll(async () => {
    resetOwnerAuthenticationForTests();
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
    await admin.end();
  });

  beforeEach(async () => {
    classroomJoinLimiter.reset();
    await db.query(
      `TRUNCATE classroom_sessions, classroom_learners, classrooms, inquiry_studies CASCADE`,
    );
  });

  /** A classroom with `count` learners; returns codes in creation order. */
  async function seedClassroom(count: number) {
    const classroom = await createClassroomForTeacher(db, '三年级 2 班');
    const { learners, issued } = await createLearnersForTeacher(db, classroom.id, count);
    return { classroom, learners, issued };
  }

  function requestWith(
    url: string,
    init: RequestInit = {},
    headers: Record<string, string> = {},
  ): Request {
    return new Request(url, {
      ...init,
      headers: { 'content-type': 'application/json', ...headers },
    });
  }

  /** The `classroom_session=…` request header a join response minted. */
  function sessionCookieOf(response: Response): string {
    const value = response.headers
      .get('set-cookie')!
      .split(', ')
      .find((part) => part.startsWith(`${CLASSROOM_SESSION_COOKIE}=`))!;
    return value.split(';', 1)[0]!;
  }

  describe('student join → me → owner resolution → inquiry', () => {
    it('joins, reads the identity, resolves the learner owner, and logs out', async () => {
      const { classroom, issued } = await seedClassroom(2);

      // Join as student 1 (`01` with the leading zero).
      const joinResponse = await classroomJoinPost(
        requestWith('http://localhost/api/classroom/join', {
          method: 'POST',
          body: JSON.stringify({
            classCode: classroom.code,
            studentNumber: '01',
            accessCode: issued[0]!.accessCode,
          }),
        }),
      );
      expect(joinResponse.status).toBe(200);
      const joinBody = (await joinResponse.json()) as {
        identity: { learnerId: string; studentNumber: number };
      };
      const learnerId = joinBody.identity.learnerId;
      expect(joinBody.identity.studentNumber).toBe(1);
      // The login sets the session cookie and clears the anonymous one.
      expect(joinResponse.headers.get('set-cookie')).toContain('classroom_session=');
      expect(joinResponse.headers.get('set-cookie')).toContain('anonymous_id=;');
      const cookie = sessionCookieOf(joinResponse);

      // me answers the identity.
      const meResponse = await classroomMeGet(
        requestWith('http://localhost/api/classroom/me', {}, { cookie }),
      );
      expect(meResponse.status).toBe(200);
      const meBody = (await meResponse.json()) as {
        identity: { learnerId: string; studentNumber: number; classroomName: string };
      };
      expect(meBody.identity.learnerId).toBe(learnerId);
      expect(meBody.identity.studentNumber).toBe(1);
      expect(meBody.identity.classroomName).toBe('三年级 2 班');

      // The registered owner auth method resolves the cookie to the learner.
      const resolution = await resolveRequestOwner(
        requestWith('http://localhost/api/inquiry/study', {}, { cookie }),
      );
      expect(resolution.ok).toBe(true);
      if (!resolution.ok) return;
      expect(resolution.principal.ownerId).toBe(`classroom:${learnerId}`);
      expect(resolution.principal.kind).toBe('user');

      // The learner's studies live under `classroom:<learnerId>`.
      const ownerId = `classroom:${learnerId}`;
      const created = await createInquiryStudy(db, {
        ownerId,
        taskKey: 'float-sink',
        commandId: 'pg-route-1',
      });
      expect(await loadInquiryStudy(db, created.study.id, ownerId)).not.toBeNull();
      // A different learner id cannot read it.
      expect(await loadInquiryStudy(db, created.study.id, 'classroom:cl-other')).toBeNull();

      // Logout revokes the session; me then answers 401 and clears the cookie.
      const logoutResponse = await classroomLogoutPost(
        requestWith('http://localhost/api/classroom/logout', { method: 'POST', body: '{}' }, { cookie }),
      );
      expect(logoutResponse.status).toBe(200);
      const meAfter = await classroomMeGet(
        requestWith('http://localhost/api/classroom/me', {}, { cookie }),
      );
      expect(meAfter.status).toBe(401);
      expect(meAfter.headers.get('set-cookie')).toContain('classroom_session=;');
      // Owner resolution with the revoked cookie refuses, no anonymous fallback.
      const afterLogout = await resolveRequestOwner(
        requestWith('http://localhost/api/inquiry/study', {}, { cookie }),
      );
      expect(afterLogout.ok).toBe(false);
    });

    it('without a classroom cookie resolution falls back to the anonymous owner', async () => {
      const resolution = await resolveRequestOwner(
        requestWith('http://localhost/api/inquiry/study'),
      );
      expect(resolution.ok).toBe(true);
      if (!resolution.ok) return;
      expect(resolution.principal.kind).toBe('anonymous');
    });

    it('answers the same 401 for wrong code and unknown student number', async () => {
      const { classroom, issued } = await seedClassroom(2);
      const wrongCode = await classroomJoinPost(
        requestWith('http://localhost/api/classroom/join', {
          method: 'POST',
          body: JSON.stringify({
            classCode: classroom.code,
            studentNumber: '01',
            accessCode: 'AAAAAAAA',
          }),
        }),
      );
      expect(wrongCode.status).toBe(401);
      const unknownNumber = await classroomJoinPost(
        requestWith('http://localhost/api/classroom/join', {
          method: 'POST',
          body: JSON.stringify({
            classCode: classroom.code,
            studentNumber: '77',
            accessCode: issued[0]!.accessCode,
          }),
        }),
      );
      expect(unknownNumber.status).toBe(401);
      const wrongBody = (await wrongCode.json()) as { errorCode: string };
      const unknownBody = (await unknownNumber.json()) as { errorCode: string };
      expect(wrongBody.errorCode).toBe(unknownBody.errorCode);
    });

    it('throttles repeated failures per classroom and student number', async () => {
      const { classroom, issued } = await seedClassroom(2);
      const attempt = () =>
        classroomJoinPost(
          requestWith('http://localhost/api/classroom/join', {
            method: 'POST',
            body: JSON.stringify({
              classCode: classroom.code,
              studentNumber: '01',
              accessCode: 'AAAAAAAA',
            }),
          }),
        );
      let last: Response | null = null;
      for (let index = 0; index < 11; index += 1) last = await attempt();
      expect(last!.status).toBe(429);
      // The right code still works for another student number.
      const other = await classroomJoinPost(
        requestWith('http://localhost/api/classroom/join', {
          method: 'POST',
          body: JSON.stringify({
            classCode: classroom.code,
            studentNumber: '02',
            accessCode: issued[1]!.accessCode,
          }),
        }),
      );
      expect(other.status).toBe(200);
    });
  });

  describe('teacher classroom routes', () => {
    it('students cannot reach teacher routes; teachers filter by classroom', async () => {
      const { classroom, learners } = await seedClassroom(2);

      // A request without the teacher token is refused.
      const studentResponse = await teacherStudiesGet(
        requestWith('http://localhost/api/inquiry/teacher/studies') as unknown as NextRequest,
      );
      expect(studentResponse.status).toBe(401);

      // Studies of both learners, plus one anonymous one.
      await createInquiryStudy(db, {
        ownerId: `classroom:${learners[0]!.id}`,
        taskKey: 'float-sink',
        commandId: 'pg-a',
      });
      await createInquiryStudy(db, {
        ownerId: `classroom:${learners[1]!.id}`,
        taskKey: 'float-sink',
        commandId: 'pg-b',
      });
      await createInquiryStudy(db, {
        ownerId: 'anon:11111111-1111-4111-8111-111111111111',
        taskKey: 'float-sink',
        commandId: 'pg-anon',
      });

      const teacherHeaders = { Authorization: 'Bearer teacher-token' };
      const all = await teacherStudiesGet(
        requestWith('http://localhost/api/inquiry/teacher/studies', {}, teacherHeaders) as unknown as NextRequest,
      );
      expect(all.status).toBe(200);
      const allBody = (await all.json()) as {
        studies: { classroomName?: string; studentNumber?: number; classroomId?: string }[];
      };
      expect(allBody.studies).toHaveLength(3);
      const classroomStudies = allBody.studies.filter((study) => study.classroomId);
      expect(classroomStudies).toHaveLength(2);
      expect(classroomStudies.map((study) => study.studentNumber).sort()).toEqual([1, 2]);
      expect(classroomStudies[0]!.classroomName).toBe('三年级 2 班');
      expect(allBody.studies.filter((study) => !study.classroomId)).toHaveLength(1);

      // Filtered by classroom: only that classroom's two studies.
      const filtered = await teacherStudiesGet(
        requestWith(
          `http://localhost/api/inquiry/teacher/studies?classroomId=${classroom.id}`,
          {},
          teacherHeaders,
        ) as unknown as NextRequest,
      );
      const filteredBody = (await filtered.json()) as { studies: unknown[] };
      expect(filteredBody.studies).toHaveLength(2);
    });
  });
});
