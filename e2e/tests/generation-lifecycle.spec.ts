/**
 * P5-A-2 acceptance: real task generation through the browser.
 *
 * 1. A student arrives from the home page with a question.
 * 2. The server-owned steps are shown from the persisted event log.
 * 3. The six-phase plan appears for preview and confirms into a study.
 * 4. A ready plan is restored from ?draft= after a refresh.
 *
 * Uses a real model call; each run uses a fresh question so no persisted
 * idempotency key or draft is reused.
 */
import { expect, test } from '@playwright/test';

test('generation: real steps → preview → confirm → refresh recovery', async ({ page }) => {
  test.setTimeout(240_000);
  const question = `不同材料(木块、石块)放进水里，哪些会浮起来？(${Date.now().toString(36)})`;

  await page.goto('/inquiry/new');
  await page.getByLabel('你想探究的问题').fill(question);
  await page.getByRole('button', { name: '让导师理解我的问题' }).click();

  // Understanding may ask one clarification. Answer promptly and bound the wait.
  const answerBox = page.getByLabel('回答导师的追问');
  if (await answerBox.isVisible({ timeout: 25_000 }).catch(() => false)) {
    await answerBox.fill('我想把木块和石块分别放进水里，看看谁浮谁沉。');
    await page.getByRole('button', { name: '发送回答' }).click();
  }

  // Real progress steps are driven by server events. A ready preview may
  // arrive before a fast poll observes every transient step, so assert the
  // heading and accept either a live step or the preview.
  await expect(
    page.getByText('正在为你准备科学探究计划……').or(page.getByText('六步探究地图')),
  ).toBeVisible({ timeout: 60_000 });

  await expect(page.getByText('六步探究地图')).toBeVisible({ timeout: 120_000 });

  const draftId = await page.evaluate(async () => {
    const body = (await (await fetch('/api/inquiry/generate/list')).json()) as {
      generations?: { draftId: string; status: string }[];
    };
    return body.generations?.find((item) => item.status === 'ready')?.draftId ?? null;
  });
  expect(draftId).toBeTruthy();

  await page.getByRole('button', { name: '确认并开始探究' }).first().click();
  await expect(page).toHaveURL(/\/inquiry\/study\//, { timeout: 30_000 });
  await expect(page.getByTestId('phase-title')).toHaveText('提出问题');

  // A ready plan is recovered from the persisted draft via ?draft=.
  await page.goto(`/inquiry/new?draft=${encodeURIComponent(draftId!)}`);
  await expect(page.getByText('六步探究地图')).toBeVisible({ timeout: 30_000 });
});
