import { expect, test, type Page } from '@playwright/test';

const USER = 'YSG';
const PASS = process.env.E2E_PASSWORD ?? 'e2e-fixture-password';

async function noHorizontalScroll(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, 'page must not scroll horizontally').toBeLessThanOrEqual(client);
}

async function login(page: Page, password = PASS) {
  await page.getByLabel('账号').fill(USER);
  await page.getByLabel('密码').fill(password);
  await page.getByRole('button', { name: '登录' }).click();
}

test('login, session, logout flow', async ({ page, context }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'RepLog' })).toBeVisible();
  // Login page holds only the product name, two fields and one button.
  await expect(page.getByRole('textbox')).toHaveCount(2);
  await expect(page.getByRole('button')).toHaveCount(1);

  await login(page, 'definitely-wrong');
  await expect(page.getByRole('alert')).toHaveText('账号或密码错误');
  await expect(page).toHaveURL(/\/login$/);

  await login(page);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: '训练', level: 1 })).toBeVisible();
  // S01: the home page offers the next plan day (push first).
  await expect(page.getByRole('button', { name: '开始训练' })).toBeVisible();

  // The session token is HttpOnly: invisible to JS.
  const cookies = await context.cookies();
  const session = cookies.find((c) => c.name.endsWith('gt_session'));
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe('Lax');
  expect(await page.evaluate(() => document.cookie)).not.toContain('gt_session');

  // Survives a reload.
  await page.reload();
  await expect(page.getByRole('heading', { name: '训练', level: 1 })).toBeVisible();

  await page.getByRole('link', { name: '设置' }).first().click();
  await expect(page.getByRole('heading', { name: '设置' })).toBeVisible();
  await expect(page.getByText(USER, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page).toHaveURL(/\/login$/);

  // After logout the app is locked again, and the API agrees.
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/login$/);
  const res = await page.request.get('/api/v1/auth/session');
  expect(res.status()).toBe(401);
});

test('a state change without the CSRF token is refused', async ({ page }) => {
  await page.goto('/login');
  await login(page);
  await expect(page).toHaveURL(/\/$/);
  const status = await page.evaluate(async () => {
    const r = await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' });
    return r.status;
  });
  expect(status).toBe(403);
});

for (const width of [320, 375, 390, 430, 768, 1280]) {
  test(`no horizontal scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/login');
    await expect(page.getByRole('button', { name: '登录' })).toBeVisible();
    await noHorizontalScroll(page);
    await login(page);
    await expect(page.getByRole('heading', { name: '训练', level: 1 })).toBeVisible();
    await noHorizontalScroll(page);
    // Desktop shows the sidebar, mobile the top bar + bottom nav.
    if (width >= 900) await expect(page.getByRole('complementary', { name: '主导航' })).toBeVisible();
    else await expect(page.getByRole('navigation', { name: '主导航' }).last()).toBeVisible();
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: '设置' })).toBeVisible();
    await noHorizontalScroll(page);
    await page.screenshot({ path: `test-results/screens/s00-${width}.png`, fullPage: true });
  });
}
