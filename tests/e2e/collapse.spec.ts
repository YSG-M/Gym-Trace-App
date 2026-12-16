import { expect, test, type Page } from '@playwright/test';

// Body-part groups on 动作 and collapsible plan days with remembered state
// (Docs/features/collapsible-sections.md criteria 1–6). Read-only: changes only this browser's local storage.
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

test('动作: groups by body part, closed first, remembered after reload, opened by search', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto('/exercises');
  const list = page.getByRole('group', { name: '动作列表' });
  const parts = list.getByTestId('body-part-group');
  await expect(parts.first()).toBeVisible();
  // Every built-in exercise lands in a named body part (no 其他 group without custom exercises).
  const keys = await parts.evaluateAll((els) => els.map((e) => e.getAttribute('data-part')));
  expect(keys.slice(0, 6)).toEqual(expect.arrayContaining(['chest', 'back', 'shoulders', 'arms', 'legs', 'core']));
  await expect(list.getByRole('listitem')).toHaveCount(0); // all closed on the first visit

  const chest = list.getByRole('button', { name: /^胸 \d+$/ });
  await chest.click();
  await expect(chest).toHaveAttribute('aria-expanded', 'true');
  await expect(list.getByRole('listitem', { name: '固定器械坐姿推胸' })).toBeVisible();
  await page.reload();
  await expect(list.getByRole('button', { name: /^胸 \d+$/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(list.getByRole('button', { name: /^背 \d+$/ })).toHaveAttribute('aria-expanded', 'false');

  // Search opens the matching group without changing what is remembered.
  await page.getByLabel('搜索动作').fill('下拉');
  await expect(list.getByRole('listitem', { name: '高位下拉' })).toBeVisible();
  await page.getByLabel('搜索动作').fill('');
  await expect(list.getByRole('listitem', { name: '高位下拉' })).toHaveCount(0);
  await expect(list.getByRole('button', { name: /^胸 \d+$/ })).toHaveAttribute('aria-expanded', 'true');
  await noHorizontalScroll(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await noHorizontalScroll(page);
});

test('计划: a collapsed day stays collapsed after reload, others stay open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto('/plan');
  const push = page.getByRole('region', { name: '推日' });
  const pull = page.getByRole('region', { name: '拉日' });
  await expect(push).toContainText('固定器械坐姿推胸'); // open by default
  await push.getByRole('button', { name: '展开/收起 推日' }).click();
  await expect(push.getByRole('button', { name: '展开/收起 推日' })).toHaveAttribute('aria-expanded', 'false');
  await expect(push).not.toContainText('固定器械坐姿推胸');
  await expect(push.getByRole('button', { name: '设置 推' })).toBeVisible(); // header tools stay
  await page.reload();
  await expect(push.getByRole('button', { name: '展开/收起 推日' })).toHaveAttribute('aria-expanded', 'false');
  await expect(pull.getByRole('button', { name: '展开/收起 拉日' })).toHaveAttribute('aria-expanded', 'true');
  await noHorizontalScroll(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await noHorizontalScroll(page);
});

test('page gradient does not jump when a section is opened (fade follows scrolled pixels)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto('/exercises');
  const list = page.getByRole('group', { name: '动作列表' });
  const part = (p: string) => list.getByRole('button', { name: new RegExp(`^${p} \\d+$`) });
  for (const p of ['胸', '背', '肩']) if ((await part(p).getAttribute('aria-expanded')) === 'false') await part(p).click();
  const opacity = () => page.evaluate(() => Number(getComputedStyle(document.body, '::before').opacity));
  await page.evaluate(() => window.scrollTo(0, 700));
  // Fade runs over scrolled pixels 552–920 (60–100 % of 920 px): at 700 px the opacity is 1 − (700/920 − 0.6)/0.4.
  const expected = 1 - (700 / 920 - 0.6) / 0.4;
  await expect.poll(opacity).toBeCloseTo(expected, 2);
  await part('腿臀').evaluate((b: HTMLElement) => b.click()); // no scroll-into-view
  await expect(part('腿臀')).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => scrollY)).toBe(700);
  await page.waitForTimeout(100); // a share-based fade would have jumped by now
  expect(await opacity()).toBeCloseTo(expected, 2);
});
