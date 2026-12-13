import { expect, test, type Page } from '@playwright/test';

// S01 gate, end to end on a 390 px phone viewport against the isolated e2e database (.wrangler/e2e).
const USER = 'YSG';
const PASS = process.env.E2E_PASSWORD ?? 'e2e-fixture-password';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('账号').fill(USER);
  await page.getByLabel('密码').fill(PASS);
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('heading', { name: '训练', level: 1 })).toBeVisible();
}

async function noHorizontalScroll(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll, 'page must not scroll horizontally').toBeLessThanOrEqual(client);
}

/** Same-origin API call from inside the page (session cookie + CSRF header, Origin set by the browser). */
async function apiCall<T = any>(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  return page.evaluate(
    async ({ method, path, body }) => {
      const s = await (await fetch('/api/v1/auth/session')).json();
      const r = await fetch('/api/v1' + path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrfToken, 'X-Data-Epoch': String(s.dataEpoch) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await r.text();
      return { status: r.status, body: text ? JSON.parse(text) : null };
    },
    { method, path, body },
  );
}

const syncStatus = (page: Page) => page.locator('[data-status]');

test('S01 gate: push day on a phone, draft reliability, finish once, history', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);

  // Equipment is configured once: the chest press stack is labelled in kg.
  await page.getByRole('link', { name: '计划' }).last().click();
  await expect(page.getByRole('region', { name: '推日' })).toContainText('固定器械坐姿推胸');
  await expect(page.getByRole('region', { name: '腿日' })).toContainText('地面卷腹');
  for (const hidden of ['上斜哑铃卧推', '绳索三头下压', '跪姿绳索卷腹', '单臂低位向上夹胸']) await expect(page.getByText(hidden)).toHaveCount(0);
  await noHorizontalScroll(page);
  await page.getByRole('link', { name: '器械设置' }).click();
  const chest = page.getByRole('listitem', { name: '固定器械坐姿推胸' });
  await chest.getByLabel('重量刻度').selectOption('kg');
  await chest.getByRole('button', { name: '保存' }).click();
  await expect(chest.getByRole('button', { name: '保存' })).toHaveCount(0);
  await noHorizontalScroll(page);

  // Home: next day = push, 4 exercises, estimated time, start.
  await page.getByRole('link', { name: '训练' }).last().click();
  await expect(page.getByRole('heading', { name: '推日' })).toBeVisible();
  await expect(page.getByText(/4 个动作 · 约 \d+ 分钟/)).toBeVisible();
  await page.getByRole('button', { name: '开始训练' }).click();
  await expect(page).toHaveURL(/\/workout\//);
  const workoutId = page.url().split('/workout/')[1];
  // Training hides the main navigation.
  await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
  await expect(page.getByLabel('已训练时长')).toHaveText(/^\d+:\d\d$/);

  // First set 30 kg × 10 with the numeric keyboard.
  const press = page.getByRole('region', { name: '固定器械坐姿推胸' });
  const kg1 = press.getByLabel('第1组 kg', { exact: true });
  await expect(kg1).toHaveAttribute('inputmode', 'decimal');
  await expect(press.getByLabel('第1组 次数', { exact: true })).toHaveAttribute('inputmode', 'numeric');
  await kg1.fill('30');
  await press.getByLabel('第1组 次数', { exact: true }).fill('10');
  await press.getByRole('button', { name: '完成第1组' }).click();
  await expect(press.getByRole('button', { name: '取消完成第1组' })).toHaveAttribute('aria-pressed', 'true');
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'synced');

  // Rest timer starts on the tick: ±15 s, pause/resume, skip.
  const clock = page.getByRole('timer');
  await expect(clock).toHaveText(/^[12]:\d\d$/);
  await page.getByRole('button', { name: '增加15秒' }).click();
  await expect(clock).toHaveText(/^2:(0[5-9]|1\d)$/);
  await page.getByRole('button', { name: '暂停计时' }).click();
  const paused = await clock.textContent();
  await page.waitForTimeout(1200);
  await expect(clock).toHaveText(paused!);
  await page.getByRole('button', { name: '继续计时' }).click();
  await page.getByRole('button', { name: '跳过休息' }).click();
  await expect(page.getByRole('timer')).toHaveCount(0);

  // Add a set.
  await press.getByRole('button', { name: '+ 添加组' }).click();
  await expect(press.getByTestId('set-row')).toHaveCount(5);
  await noHorizontalScroll(page);
  // The focused input is scrolled clear of the fixed bottom bar.
  const lastReps = press.getByLabel('第5组 次数', { exact: true });
  await lastReps.focus();
  await page.waitForTimeout(700);
  const box = await lastReps.boundingBox();
  const bar = await page.locator('footer').boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(bar!.y);
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'synced');

  // Online refresh restores the draft.
  await page.reload();
  await expect(press.getByLabel('第1组 kg', { exact: true })).toHaveValue('30');
  await expect(press.getByLabel('第1组 次数', { exact: true })).toHaveValue('10');
  await expect(press.getByTestId('set-row')).toHaveCount(5);

  // Offline entry on the open page, then reconnect: kept locally, synced after.
  await context.setOffline(true);
  await press.getByLabel('第2组 kg', { exact: true }).fill('30');
  await press.getByLabel('第2组 次数', { exact: true }).fill('9');
  await press.getByRole('button', { name: '完成第2组' }).click();
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'offline');
  await expect(syncStatus(page)).toContainText('已保存在本机');
  await context.setOffline(false);
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
  const server = await apiCall(page, 'GET', `/workouts/${workoutId}`);
  expect(server.body.exercises[0].sets[1]).toMatchObject({ weightKg: 30, reps: 9, status: 'completed' });

  // Finish (partial → asked whether to advance) → history.
  await page.getByRole('button', { name: '结束', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('部分完成');
  await page.getByRole('button', { name: '完成并推进' }).click();
  await expect(page).toHaveURL(new RegExp(`/history/${workoutId}$`));
  await expect(page.getByText('训练已完成并保存，计划已推进到下一训练日。')).toBeVisible();
  await expect(page.getByRole('region', { name: '固定器械坐姿推胸' })).toContainText('30 kg × 10');
  await noHorizontalScroll(page);

  // A repeated finish is a no-op and the plan advanced exactly once.
  const again = await apiCall(page, 'POST', `/workouts/${workoutId}/finish`, { requestId: crypto.randomUUID(), baseRevision: 1 });
  expect(again.status).toBe(200);
  expect(again.body.alreadyFinished).toBe(true);
  expect((await apiCall(page, 'GET', '/plans/current')).body.nextDayPosition).toBe(1);

  await page.getByRole('link', { name: '历史' }).last().click();
  await expect(page.getByRole('list', { name: '训练列表' }).getByRole('link')).toHaveCount(1);
  await expect(page.getByRole('list', { name: '训练列表' })).toContainText('推日');
  await noHorizontalScroll(page);
  await page.getByRole('link', { name: '训练' }).last().click();
  await expect(page.getByRole('heading', { name: '拉日' })).toBeVisible();

  // Manual swap to push again: last time 30×10 is shown and can be copied, never auto-completed.
  await page.getByRole('button', { name: '改练其他训练日' }).click();
  await page.getByRole('button', { name: /推日/ }).click();
  await expect(page).toHaveURL(/\/workout\//);
  const second = page.url().split('/workout/')[1];
  const press2 = page.getByRole('region', { name: '固定器械坐姿推胸' });
  await expect(press2.getByTestId('set-row').first()).toContainText('30×10');
  await expect(press2.getByLabel('第1组 kg', { exact: true })).toHaveValue('');
  await press2.getByRole('button', { name: '复制上次' }).click();
  await expect(press2.getByLabel('第1组 kg', { exact: true })).toHaveValue('30');
  await expect(press2.getByLabel('第1组 次数', { exact: true })).toHaveValue('10');
  await expect(press2.getByRole('button', { name: '完成第1组' })).toHaveAttribute('aria-pressed', 'false');
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'synced', { timeout: 10_000 });

  // 409: another device changes the draft; this page freezes and lets the user choose.
  const cur = (await apiCall(page, 'GET', `/workouts/${second}`)).body;
  const other = {
    baseRevision: cur.revision,
    localDate: cur.localDate,
    notes: '来自另一台设备',
    exercises: cur.exercises.map((e: any) => ({ id: e.id, exerciseId: e.exerciseId, position: e.position, skipped: e.skipped, notes: e.notes, targetSets: e.targetSets, repMin: e.repMin, repMax: e.repMax, restSec: e.restSec, sets: e.sets })),
  };
  expect((await apiCall(page, 'PUT', `/workouts/${second}`, other)).status).toBe(200);
  await press2.getByLabel('第2组 次数', { exact: true }).fill('8');
  const conflict = page.getByRole('region', { name: '版本冲突' });
  await expect(conflict).toBeVisible({ timeout: 10_000 });
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'conflict');
  await conflict.getByRole('button', { name: '保留服务器版本' }).click();
  await expect(conflict).toHaveCount(0);
  await expect(press2.getByLabel('第2组 次数', { exact: true })).toHaveValue('9');
  await expect(page.getByLabel('训练备注')).toHaveValue('来自另一台设备');

  // Logout warns about unsynced local edits and then clears this device.
  await context.setOffline(true);
  await press2.getByLabel('第3组 次数', { exact: true }).fill('7');
  await expect(syncStatus(page)).toHaveAttribute('data-status', /local|offline/);
  await page.waitForTimeout(300);
  await page.getByRole('link', { name: '返回首页（草稿保留）' }).click();
  await page.getByRole('link', { name: '设置' }).first().click();
  await context.setOffline(false);
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('dialog', { name: '有未同步的训练数据' })).toBeVisible();
  await page.getByRole('button', { name: '取消' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '退出登录' }).click();
  await page.getByRole('button', { name: '仍然退出并清除' }).click();
  await expect(page).toHaveURL(/\/login$/);
  const left = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const r = indexedDB.open('replog', 1);
        r.onsuccess = () => {
          const q = r.result.transaction('drafts').objectStore('drafts').count();
          q.onsuccess = () => resolve(q.result);
        };
      }),
  );
  expect(left).toBe(0);
});

for (const width of [320, 375, 430, 768, 1280]) {
  test(`S01 pages have no horizontal scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await login(page);
    for (const path of ['/plan', '/plan/equipment', '/history']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText('加载中…')).toHaveCount(0);
      await noHorizontalScroll(page);
    }
    await page.goto('/');
    const resume = page.getByRole('button', { name: '恢复训练' });
    await expect(resume.or(page.getByRole('button', { name: '开始训练' }))).toBeVisible();
    if (await resume.count()) await resume.click();
    else await page.getByRole('button', { name: '开始训练' }).click();
    await expect(page.getByTestId('set-row').first()).toBeVisible();
    await noHorizontalScroll(page);
    await page.screenshot({ path: `test-results/screens/s01-workout-${width}.png`, fullPage: true });
  });
}
