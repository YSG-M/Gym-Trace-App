import { expect, test, type Page } from '@playwright/test';

// Body metrics in the browser (Docs/features/body-metrics.md criteria 1, 5, 6, 9, 10):
// needs-weight state, recording weights with the 7-day average, manual activity kcal and 恢复估算,
// the settings switch, and no horizontal scroll. Uses the shared e2e database and deletes what it creates.
const USER = 'YSG';
const PASS = process.env.E2E_PASSWORD ?? 'e2e-fixture-password';

test.describe.configure({ mode: 'serial' });

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('账号').fill(USER);
  await page.getByLabel('密码').fill(PASS);
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('heading', { name: '训练', level: 1 })).toBeVisible();
}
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
async function noHorizontalScroll(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll, 'page must not scroll horizontally').toBeLessThanOrEqual(client);
}
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' });

/** Leaves no body data behind (other specs share the database). */
async function cleanup(page: Page) {
  const list = await apiCall<{ id: string }[]>(page, 'GET', `/body/weights?from=${daysAgo(399)}&to=${daysAgo(0)}`);
  for (const w of list.body) await apiCall(page, 'DELETE', `/body/weights/${w.id}`);
  await apiCall(page, 'DELETE', `/body/activity/${daysAgo(0)}`);
  await apiCall(page, 'PUT', '/settings/profile', { heightCm: null, showBodyMetrics: true });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await cleanup(page);
});
test.afterEach(async ({ page }) => {
  await cleanup(page);
});

test('no weight → kcal card asks for one; weights 70 and 72 show 72.0 kg and a 71.0 kg average over 2/7 days', async ({ page }) => {
  await page.reload();
  const activity = page.getByTestId('body-activity-card');
  await expect(activity).toContainText('先记录体重才能估算');

  // Earlier entry through the API, today's through the form (with one invalid try first).
  expect((await apiCall(page, 'POST', '/body/weights', { id: crypto.randomUUID(), localDate: daysAgo(2), weightKg: 70, note: null })).status).toBe(201);
  const weight = page.getByTestId('body-weight-card');
  await weight.getByRole('button', { name: '记录体重' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('体重（kg）').fill('0');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toContainText('体重应在 20–300 kg 之间');
  await dialog.getByLabel('体重（kg）').fill('72');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toBeHidden();

  await expect(weight).toContainText('72.0');
  await expect(weight).toContainText('71.0');
  await expect(weight).toContainText('2/7 天');
  await expect(activity).toContainText('（估算）');
  await noHorizontalScroll(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await noHorizontalScroll(page);
});

test('manual activity kcal replaces the estimate until 恢复估算', async ({ page }) => {
  await apiCall(page, 'POST', '/body/weights', { id: crypto.randomUUID(), localDate: daysAgo(0), weightKg: 80, note: null });
  await page.reload();
  const card = page.getByTestId('body-activity-card');
  await expect(card).toContainText('（估算）');
  await card.getByRole('button', { name: '修改' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('活动热量（kcal）').fill('500');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(card).toContainText('500 kcal（手动）');
  await card.getByRole('button', { name: '恢复估算' }).click();
  await expect(card).toContainText('（估算）');
  await expect(card.getByRole('button', { name: '恢复估算' })).toHaveCount(0);
});

test('settings switch hides the home cards and the progress 身体 tab; data is kept', async ({ page }) => {
  await apiCall(page, 'POST', '/body/weights', { id: crypto.randomUUID(), localDate: daysAgo(0), weightKg: 75.5, note: null });
  await page.goto('/progress?tab=body');
  await expect(page.getByTestId('body-trends')).toBeVisible();
  await noHorizontalScroll(page);

  await page.goto('/settings');
  const profile = page.getByRole('region', { name: '个人资料' });
  await profile.getByLabel('身高（cm）').fill('178');
  await profile.getByRole('switch', { name: '显示身体数据' }).uncheck();
  await profile.getByRole('button', { name: '保存' }).click();
  await expect(profile.getByText('个人资料已保存')).toBeVisible();

  await page.goto('/');
  await expect(page.getByRole('heading', { name: '训练', level: 1 })).toBeVisible();
  await expect(page.getByTestId('body-weight-card')).toHaveCount(0);
  await page.goto('/progress');
  await expect(page.getByRole('button', { name: '身体' })).toHaveCount(0);

  expect((await apiCall(page, 'GET', '/settings/profile')).body).toEqual({ heightCm: 178, showBodyMetrics: false });
  await apiCall(page, 'PUT', '/settings/profile', { heightCm: 178, showBodyMetrics: true });
  await page.goto('/');
  await expect(page.getByTestId('body-weight-card')).toContainText('75.5');
});
