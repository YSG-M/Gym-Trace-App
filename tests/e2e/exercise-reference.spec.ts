import { expect, test, type Page } from '@playwright/test';

// T-004 name-based autofill in the new-exercise form (Docs/features/exercise-reference.md criteria 1, 2, 4):
// library matches link to the existing exercise, a reference pick fills every field, equipment only when
// confirmed, no request leaves the app while searching. The created exercise is archived at the end.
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

test('新建动作: suggestions by Chinese, alias and English name; a pick fills the form', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await login(page);
  const origin = new URL(baseURL!).origin;
  const outside: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith(origin) && !r.url().startsWith('data:')) outside.push(r.url());
  });

  await page.goto('/exercises/new');
  await expect(page.getByRole('heading', { name: '新建自定义动作', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'wger' })).toHaveAttribute('href', 'https://wger.de');
  const name = page.getByLabel('名称');
  const list = page.getByRole('list', { name: '动作建议' });

  // Criterion 1: 侧平举 / lateral find the built-in (a link, not a fill); 腿举 finds a reference entry.
  await name.fill('侧平举');
  await expect(list.getByRole('link', { name: /哑铃侧平举.*动作库已有/ })).toBeVisible();
  await name.fill('lateral');
  await expect(list.getByRole('link', { name: /哑铃侧平举/ })).toBeVisible();
  await name.fill('腿举');
  await expect(list.getByRole('button', { name: /蹬腿机提踵/ })).toBeVisible();
  // Warm search (data file already loaded) shows results within 200 ms of typing.
  const t0 = Date.now();
  await name.fill('前蹲');
  await expect(list.getByRole('button', { name: /哑铃前蹲/ })).toBeVisible();
  expect(Date.now() - t0, 'suggestions within 200 ms').toBeLessThan(200);
  expect(await list.getByRole('listitem').count()).toBeLessThanOrEqual(8);
  await noHorizontalScroll(page);

  // Criterion 2: the pick fills every field; equipment (哑铃) is confirmed on the default account.
  await list.getByRole('button', { name: /哑铃前蹲/ }).click();
  await expect(list).toHaveCount(0);
  await expect(name).toHaveValue('哑铃前蹲');
  await expect(page.getByLabel('英文名（可选）')).toHaveValue('Dumbbell Front Squat');
  await expect(page.getByLabel('别名（用顿号或逗号分隔）')).toHaveValue(/哑铃前置深蹲/);
  await expect(page.getByLabel('主要肌群')).toHaveValue('股四头、臀');
  await expect(page.getByLabel('次要肌群（可选）')).toHaveValue('腹');
  await expect(page.getByRole('combobox', { name: /^器械/ })).toHaveValue('dumbbells');
  await expect(page.getByLabel('负重口径')).toHaveValue('dumbbell_each');
  await expect(page.getByLabel('默认哑铃数')).toHaveValue('2');
  await expect(page.getByLabel('记录方式')).toHaveValue('reps');
  await expect(page.getByLabel('建议组数')).toHaveValue('3');
  await expect(page.getByLabel('动作要点（每行一条，最多 5 条）')).toHaveValue(/躯干直立/);
  await expect(page.getByRole('status').filter({ hasText: 'Dumbbell Front Squat' })).toContainText(/CC-BY-SA|CC0/);

  // A timed entry switches the record type to seconds.
  await name.fill('靠墙静蹲');
  await list.getByRole('button', { name: /靠墙静蹲/ }).click();
  await expect(page.getByLabel('记录方式')).toHaveValue('duration');
  await expect(page.getByRole('combobox', { name: /^器械/ })).toHaveValue('');

  // Criterion 4: nothing left the app while searching (the data file is served by the app itself).
  expect(outside).toEqual([]);

  // Save the pick and archive it again so the library stays as it was.
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByRole('heading', { name: '靠墙静蹲', level: 1 })).toBeVisible();
  await expect(page.getByText('背贴墙，双脚前移')).toBeVisible();
  await page.getByRole('button', { name: '归档' }).click();
  await expect(page.getByText(/这个动作已归档/)).toBeVisible();
});

test('编辑动作 has no suggestions', async ({ page }) => {
  await login(page);
  const ex = await page.evaluate(async () => (await (await fetch('/api/v1/exercises')).json()).find((e: { code: string }) => e.code === 'plank'));
  await page.goto(`/exercises/${ex.id}/edit`);
  await expect(page.getByRole('heading', { name: '编辑动作', level: 1 })).toBeVisible();
  await page.getByLabel('名称').fill('平板');
  await expect(page.getByRole('list', { name: '动作建议' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'wger' })).toHaveCount(0);
});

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
const archiveNamed = async (page: Page, name: string) => {
  for (const e of (await apiCall(page, 'GET', '/exercises')).body.filter((x: any) => x.name === name && !x.archived)) {
    expect((await apiCall(page, 'PATCH', `/exercises/${e.id}`, { archived: true })).status).toBe(200);
  }
};

// Docs/features/reference-browse.md criteria 1–5: browse, search, details, add in one tap, no twin added twice.
test('参考动作: browse by body part, search, details, 加入 once, then 已在动作库', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await login(page);
  await archiveNamed(page, '哑铃前蹲'); // leftovers of an interrupted run
  const origin = new URL(baseURL!).origin;
  const outside: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith(origin) && !r.url().startsWith('data:')) outside.push(r.url());
  });
  const countBefore = (await apiCall(page, 'GET', '/exercises')).body.filter((e: any) => !e.archived).length;

  await page.goto('/exercises');
  await page.getByRole('link', { name: '参考动作' }).click();
  await expect(page.getByRole('heading', { name: '参考动作', level: 1 })).toBeVisible();
  await expect(page.getByText(/^89 个精选动作/)).toBeVisible();
  const list = page.getByRole('group', { name: '参考动作列表' });
  const groups = list.getByTestId('body-part-group');
  expect(await groups.evaluateAll((els) => els.map((e) => e.getAttribute('data-part')))).toEqual(['chest', 'back', 'shoulders', 'arms', 'legs', 'core']);
  await expect(list.getByRole('listitem')).toHaveCount(0); // closed first
  await noHorizontalScroll(page);

  // Criterion 1: search shows only matching rows (groups open while searching).
  await page.getByLabel('搜索参考动作').fill('引体');
  await expect(list.getByRole('listitem', { name: '反手引体向上' })).toBeVisible();
  const names = await list.getByRole('listitem').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
  expect(names.length).toBeGreaterThan(2);
  for (const n of names) expect(['引体', '澳式'].some((w) => n.includes(w)) || n === '反向划船' || n === '双力臂' || n === '肩胛引体', n).toBe(true);

  // Criterion 4: tapping the name shows cues, sets and licence/author.
  await page.getByLabel('搜索参考动作').fill('前蹲');
  const row = list.getByRole('listitem', { name: '哑铃前蹲' });
  await row.getByRole('button', { name: '哑铃前蹲', exact: true }).click();
  await expect(row.getByText('双手持哑铃架在肩前')).toBeVisible();
  await expect(row.getByText(/建议 3 组 × 8–12 次/)).toBeVisible();
  await expect(row.getByText(/CC-BY-SA|CC0/)).toBeVisible();

  // Criterion 2: 加入 creates exactly one exercise; the row then links to it.
  await row.getByRole('button', { name: '加入 哑铃前蹲' }).click();
  await expect(row.getByRole('link', { name: '已加入 · 查看' })).toBeVisible();
  const after = (await apiCall(page, 'GET', '/exercises')).body.filter((e: any) => !e.archived);
  expect(after.length).toBe(countBefore + 1);
  const created = after.filter((e: any) => e.name === '哑铃前蹲');
  expect(created).toHaveLength(1);
  expect(created[0]).toMatchObject({ custom: true, equipmentCode: 'dumbbells', weightMode: 'dumbbell_each', defaultLoadMultiplier: 2, primaryMuscles: ['股四头', '臀'] });

  // Criterion 3: after a reload the entry counts as already in the library (no 加入 button).
  await page.reload();
  await page.getByLabel('搜索参考动作').fill('前蹲');
  await expect(row.getByRole('link', { name: '已在动作库 · 查看' })).toBeVisible();
  await expect(row.getByRole('button', { name: /^加入/ })).toHaveCount(0);
  await row.getByRole('link', { name: '已在动作库 · 查看' }).click();
  await expect(page.getByRole('heading', { name: '哑铃前蹲', level: 1 })).toBeVisible();

  // 动作库 lists it under 腿臀 as 自定义.
  await page.goto('/exercises');
  await page.getByLabel('搜索动作').fill('哑铃前蹲');
  await expect(page.getByRole('listitem', { name: '哑铃前蹲' })).toContainText('自定义');
  await expect(page.locator('[data-part="legs"]').getByRole('listitem', { name: '哑铃前蹲' })).toBeVisible();

  expect(outside).toEqual([]); // criterion 5
  await archiveNamed(page, '哑铃前蹲');
});
