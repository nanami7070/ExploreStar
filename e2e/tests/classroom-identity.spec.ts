/**
 * P5-A-1 acceptance: the classroom identity loop through the real UI and
 * database (no model calls — the preset task keeps the flow hermetic).
 *
 * 1.  Teacher creates a classroom (API, bearer token).
 * 2.  Teacher generates access credentials for two learners.
 * 3.  Student A joins through the UI.
 * 4.  Student A starts an inquiry and saves a record.
 * 5.  Student A logs out.
 * 6.  Student B joins on the same device.
 * 7.  Student B cannot reach A's study.
 * 8.  Student B logs out.
 * 9.  Student A joins again in a fresh browser context (a new device).
 * 10. Student A's study is restored.
 * 11. The teacher lists both students' records by classroom.
 * 12. Resetting A's credential revokes the old session; the old code stops
 *     working and the new one joins.
 *
 * The teacher token matches the dev server's `.env.local`
 * (INQUIRY_TEACHER_TOKEN); override it with the same env var.
 */
import { expect, test } from '@playwright/test';

const TEACHER_TOKEN = process.env.INQUIRY_TEACHER_TOKEN ?? 'tanxing-2026';

interface IssuedCode {
  studentNumber: string;
  accessCode: string;
}

test('classroom identity: join → record → isolation → restore → reset', async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(420_000);
  const suffix = Date.now().toString(36);
  const teacherHeaders = { 'X-Inquiry-Teacher-Token': TEACHER_TOKEN };
  const classroomName = `模拟三年2班-${suffix}`;

  // 1–2. Teacher creates the classroom and credentials for two learners.
  const created = await request.post('/api/inquiry/teacher/classrooms', {
    headers: teacherHeaders,
    data: { displayName: classroomName },
  });
  expect(created.status()).toBe(201);
  const classroom = (await created.json()) as { classroom: { id: string; code: string } };
  expect(classroom.classroom.code).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
  const classCode = classroom.classroom.code.replace('-', '');

  const issuedResponse = await request.post(
    `/api/inquiry/teacher/classrooms/${classroom.classroom.id}/learners`,
    { headers: teacherHeaders, data: { count: 2 } },
  );
  expect(issuedResponse.status()).toBe(200);
  const issued = (await issuedResponse.json()) as { issued: IssuedCode[] };
  expect(issued.issued.map((entry) => entry.studentNumber)).toEqual(['01', '02']);

  const joinAs = async (studentNumber: string, accessCode: string) => {
    await page.goto('/inquiry/join');
    await page.getByTestId('join-classcode').fill(classCode);
    await page.getByTestId('join-studentnumber').fill(studentNumber);
    await page.getByTestId('join-accesscode').fill(accessCode.replace('-', ''));
    await page.getByTestId('join-submit').click();
    await expect(page).toHaveURL(/\/inquiry$/);
    await expect(page.getByTestId('classroom-badge')).toContainText(
      `${String(Number(studentNumber)).padStart(2, '0')}号`,
    );
  };

  // 3. Student A joins (types `1`, the leading zero is optional).
  await joinAs('1', issued.issued[0]!.accessCode);

  // 4. Student A starts the preset inquiry and saves the first phase.
  await page.goto('/inquiry');
  await page.getByRole('link', { name: /影响物体在水中沉浮的因素/ }).click();
  await page.getByRole('button', { name: '开始我的探究' }).click();
  await expect(page.getByTestId('phase-title')).toHaveText('提出问题');
  await page.getByPlaceholder(/写下你想研究的问题/).fill('为什么木块能浮在水面上？');
  await page.getByRole('button', { name: '提交这一步' }).click();
  await page.getByRole('button', { name: '完成本阶段，继续下一步' }).click();
  await expect(page.getByTestId('phase-title')).toHaveText('作出假设');
  const studyId = page.url().split('/').pop()!;
  expect(studyId).toMatch(/^study-/);

  // 5. Student A logs out; the join page reappears.
  await page.goto('/inquiry');
  await expect(page.getByTestId('classroom-badge')).toContainText('01号');
  await page.getByTestId('classroom-logout').click();
  await expect(page).toHaveURL(/\/inquiry\/join$/);

  // 6–7. Student B joins on the same device and cannot reach A's study.
  await joinAs('02', issued.issued[1]!.accessCode);
  const aStudyStatusForB = await page.evaluate(async (id) => {
    const response = await fetch(`/api/inquiry/study/${id}`, { cache: 'no-store' });
    return response.status;
  }, studyId);
  expect(aStudyStatusForB).toBe(404);
  await page.goto('/inquiry');
  await expect(page.locator(`a[href*="${studyId}"]`)).toHaveCount(0);

  // 8. Student B logs out.
  await page.getByTestId('classroom-logout').click();
  await expect(page).toHaveURL(/\/inquiry\/join$/);

  // 9–10. Student A joins again on a NEW device (fresh context, no
  // localStorage index) and the study is restored from the server.
  const freshContext = await browser.newContext();
  const freshPage = await freshContext.newPage();
  await freshPage.goto('/inquiry/join');
  await freshPage.getByTestId('join-classcode').fill(classCode);
  await freshPage.getByTestId('join-studentnumber').fill('01');
  await freshPage.getByTestId('join-accesscode').fill(issued.issued[0]!.accessCode.replace('-', ''));
  await freshPage.getByTestId('join-submit').click();
  await expect(freshPage).toHaveURL(/\/inquiry$/);
  await expect(freshPage.getByTestId('classroom-badge')).toContainText('01号');
  await expect(freshPage.locator(`a[href*="${studyId}"]`)).toBeVisible();
  await freshPage.locator(`a[href*="${studyId}"]`).click();
  await expect(freshPage.getByTestId('phase-title')).toHaveText('作出假设');

  // 11. The teacher lists both students' records by classroom, and the
  // classroom view shows the learner rows with study counts.
  const studiesResponse = await request.get(
    `/api/inquiry/teacher/studies?classroomId=${classroom.classroom.id}`,
    { headers: teacherHeaders },
  );
  expect(studiesResponse.status()).toBe(200);
  const studies = (await studiesResponse.json()) as {
    studies: { studentNumber: number; classroomName: string }[];
  };
  // Only student A created a study; B joined but never started one (asserted
  // as 0 records in the teacher console below).
  expect(studies.studies).toHaveLength(1);
  expect(studies.studies.map((study) => study.studentNumber)).toEqual([1]);
  expect(studies.studies[0]!.classroomName).toBe(classroomName);

  const teacherPage = await freshContext.newPage();
  await teacherPage.addInitScript(
    (token) => window.sessionStorage.setItem('inquiryTeacherToken', token),
    TEACHER_TOKEN,
  );
  await teacherPage.goto('/teacher');
  await expect(teacherPage.getByTestId(`classroom-row-${classroom.classroom.id}`)).toBeVisible();
  await teacherPage.getByTestId(`classroom-row-${classroom.classroom.id}`).click();
  await expect(teacherPage.getByTestId('learner-row-01')).toContainText('探究记录 1 条');
  await expect(teacherPage.getByTestId('learner-row-02')).toContainText('探究记录 0 条');
  // The teacher filters the study list to this classroom.
  await teacherPage.getByTestId(`classroom-filter-${classroom.classroom.id}`).click();
  await expect(
    teacherPage.getByText(`${classroomName} · 01号`).first(),
  ).toBeVisible();

  // 12. Resetting A's credential: the old session is revoked, the old code
  // stops working, and the new code joins.
  const detailResponse = await request.get(
    `/api/inquiry/teacher/classrooms/${classroom.classroom.id}`,
    { headers: teacherHeaders },
  );
  const detail = (await detailResponse.json()) as {
    learners: { id: string; studentNumber: string }[];
  };
  const learnerA = detail.learners.find((learner) => learner.studentNumber === '01')!;
  const resetResponse = await request.post(
    `/api/inquiry/teacher/classrooms/${classroom.classroom.id}/learners/${learnerA.id}/credential`,
    { headers: teacherHeaders },
  );
  expect(resetResponse.status()).toBe(200);
  const reset = (await resetResponse.json()) as { accessCode: string };
  expect(reset.accessCode).not.toBe(issued.issued[0]!.accessCode);

  // The old session (fresh context) is dead: owner-scoped reads answer 401.
  const oldSessionStatus = await freshPage.evaluate(async () => {
    const response = await fetch('/api/inquiry/studies', { cache: 'no-store' });
    return response.status;
  });
  expect(oldSessionStatus).toBe(401);

  // The old code cannot join; the new one can.
  const oldJoin = await request.post('/api/classroom/join', {
    data: {
      classCode,
      studentNumber: '01',
      accessCode: issued.issued[0]!.accessCode.replace('-', ''),
    },
  });
  expect(oldJoin.status()).toBe(401);
  const newJoin = await request.post('/api/classroom/join', {
    data: { classCode, studentNumber: '01', accessCode: reset.accessCode.replace('-', '') },
  });
  expect(newJoin.status()).toBe(200);

  await freshContext.close();
});
