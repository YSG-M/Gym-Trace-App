import { expect, test, type Page } from '@playwright/test';

// Archiving a built-in exercise from its detail page (Docs/features/archive-builtins.md). Restores it at the end.
const USER = 'YSG';
const PASS = process.env.E2E_PASSWORD ?? 'e2e-fixture-password';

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

test('内置动作: 归档 hides it from 动作库, 含已归档 shows it, 取消归档 restores it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const ex = (await apiCall(page, 'GET', '/exercises?archived=1')).body.find((e: any) => e.code === 'db_hammer_curl');
  if (ex.archived) await apiCall(page, 'PATCH', `/exercises/${ex.id}`, { archived: false }); // interrupted earlier run

  await page.goto(`/exercises/${ex.id}`);
  await expect(page.getByRole('heading', { name: '锤式弯举', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: '编辑' })).toHaveCount(0);
  await expect(page.getByText(/内置动作不能编辑，可以归档/)).toBeVisible();
  await page.getByRole('button', { name: '归档' }).click();
  await expect(page.getByText(/这个动作已归档/)).toBeVisible();

  await page.goto('/exercises');
  await page.getByLabel('搜索动作').fill('锤式');
  await expect(page.getByRole('listitem', { name: '锤式弯举' })).toHaveCount(0);
  await page.getByLabel('含已归档').check();
  const row = page.getByRole('listitem', { name: '锤式弯举' });
  await expect(row).toContainText('已归档');
  await row.getByRole('link', { name: '锤式弯举' }).click();
  await page.getByRole('button', { name: '取消归档' }).click();
  await expect(page.getByRole('button', { name: '归档' })).toBeVisible();

  await page.goto('/exercises');
  await page.getByLabel('搜索动作').fill('锤式');
  await expect(page.getByRole('listitem', { name: '锤式弯举' })).toBeVisible();
});
