import { expect, test, type Page } from '@playwright/test';

// S05 gate, end to end: template copy → edit (day cardio, timed exercise, day order) → switch → train → history,
// quick plan with inherited cardio at 320 px, exercise library (search, detail, favourite, custom + archive),
// no horizontal scroll. Every test restores the default PPL plan and its pointer for the other spec files.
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

/** Known start: no drafts; remembers the default plan and its pointer. */
async function snapshot(page: Page) {
  const active = (await apiCall(page, 'GET', '/workouts/active')).body.draft;
  if (active) await apiCall(page, 'POST', `/workouts/${active.id}/discard`);
  const ppl = (await apiCall(page, 'GET', '/plans/current')).body;
  expect(ppl.templateCode).toBe('ppl_default');
  return { pplId: ppl.id as string, pos: ppl.nextDayPosition as number };
}
/** What a test changed; restored after it even when it fails, so later spec files see the default plan. */
let track: { start: { pplId: string; pos: number }; workouts: string[]; plans: string[] } | null = null;
test.afterEach(async ({ page }) => {
  if (!track) return;
  const t = track;
  track = null;
  await restore(page, t.start, t.workouts, t.plans);
});

async function restore(page: Page, s: { pplId: string; pos: number }, workouts: string[], plans: string[]) {
  const active = (await apiCall(page, 'GET', '/workouts/active')).body?.draft;
  if (active) await apiCall(page, 'POST', `/workouts/${active.id}/discard`);
  for (const id of workouts) {
    await apiCall(page, 'POST', `/workouts/${id}/cardio-offer/skip`);
    await apiCall(page, 'DELETE', `/workouts/${id}`);
  }
  expect((await apiCall(page, 'POST', `/plans/${s.pplId}/activate`)).status).toBe(200);
  await apiCall(page, 'PUT', `/plans/${s.pplId}/next-day`, { position: s.pos });
  for (const id of plans) await apiCall(page, 'PATCH', `/plans/${id}`, { archived: true });
}

test('S05 gate (390 px): copy a template, edit it, switch, train with a timed exercise, history and cardio snapshot', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  track = { start: await snapshot(page), workouts: [], plans: [] };

  // Plan page: current plan on top, other plans + templates below.
  await page.getByRole('link', { name: '计划' }).last().click();
  await expect(page.getByRole('heading', { name: '计划', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: '推日' })).toContainText('力量后有氧 30 分钟');
  await expect(page.getByRole('region', { name: '腿日' })).toContainText('不安排有氧');
  const tpl = page.getByRole('listitem', { name: '模板 全身 A/B' });
  await tpl.getByRole('button', { name: '详情' }).click();
  await expect(tpl).toContainText('每周 2–3 次');
  await expect(tpl).toContainText('高位下拉');
  await noHorizontalScroll(page);
  await page.screenshot({ path: 'test-results/screens/s05-plans-390.png', fullPage: true });

  // Copy → own plan, not current yet.
  await tpl.getByRole('button', { name: '复制模板 全身 A/B' }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}$/);
  const planId = page.url().split('/plan/')[1];
  track!.plans.push(planId);
  await expect(page.getByRole('heading', { name: '全身 A/B', level: 1 })).toBeVisible();
  await expect(page.getByText('未使用的计划')).toBeVisible();

  // Day settings: 20 min cycling after 全身 A.
  await page.getByRole('button', { name: '设置 全身 A' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('力量后建议有氧').check();
  await dlg.getByLabel('有氧分钟').fill('20');
  await dlg.getByLabel('类型').selectOption('cycle');
  await dlg.getByRole('button', { name: '保存' }).click();
  await expect(dlg).toHaveCount(0);
  const dayA = page.getByRole('region', { name: '全身 A' });
  await expect(dayA).toContainText('力量后有氧 20 分钟（单车）');

  // Add the timed plank to 全身 A: targets in seconds from the library suggestion.
  await page.getByRole('button', { name: '给 全身 A 添加动作' }).click();
  await dlg.getByLabel('搜索').fill('平板');
  const picker = dlg.getByRole('combobox', { name: '动作', exact: true });
  await expect(picker.locator('option')).toHaveCount(2);
  const plankId = await picker.locator('option', { hasText: '平板支撑（计时）' }).getAttribute('value');
  await picker.selectOption(plankId!);
  await expect(dlg.getByLabel('秒下限')).toHaveValue('30');
  await dlg.getByLabel('组数').fill('2');
  await dlg.getByRole('button', { name: '添加' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(dayA).toContainText('平板支撑');
  await expect(dayA).toContainText('2 组 × 30–60 秒');

  // Day order with up/down moves: 全身 B before the first rest day.
  await page.getByRole('button', { name: '全身 B 前移' }).click();
  await expect(page.getByRole('region').nth(1)).toHaveAccessibleName('全身 B');
  await noHorizontalScroll(page);

  // Switch: becomes current, PPL listed under other plans with its pointer kept.
  await page.getByRole('button', { name: '设为当前计划' }).click();
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.getByText('全身 A/B').first()).toBeVisible();
  await expect(page.getByRole('listitem', { name: '推拉腿三分化', exact: true })).toBeVisible();
  expect((await apiCall(page, 'GET', `/plans/${track!.start.pplId}`)).body.nextDayPosition).toBe(track!.start.pos);

  // Home: next = 全身 A with its own cardio rule.
  await page.getByRole('link', { name: '训练' }).last().click();
  await expect(page.getByRole('heading', { name: '全身 A' })).toBeVisible();
  await expect(page.getByText('力量 + 有氧 20 分钟。')).toBeVisible();
  await page.getByRole('button', { name: '开始训练' }).click();
  await expect(page).toHaveURL(/\/workout\//);
  const workoutId = page.url().split('/workout/')[1];
  track!.workouts.push(workoutId);

  // The plank block takes seconds, not reps.
  const plank = page.getByRole('region', { name: '平板支撑' });
  await plank.scrollIntoViewIfNeeded();
  await expect(plank.getByLabel('第1组 次数', { exact: true })).toHaveCount(0);
  await plank.getByRole('button', { name: '完成第1组' }).click();
  await expect(plank.getByRole('status')).toHaveText('请先填写秒数');
  await plank.getByLabel('第1组 秒', { exact: true }).fill('45');
  await plank.getByRole('button', { name: '完成第1组' }).click();
  await expect(plank.getByRole('button', { name: '取消完成第1组' })).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({ path: 'test-results/screens/s05-workout-390.png', fullPage: true });

  // Changing the plan now does not change this workout's cardio snapshot.
  const cur = (await apiCall(page, 'GET', `/plans/${planId}`)).body;
  const aId = cur.days.find((d: any) => d.name === '全身 A').id;
  expect((await apiCall(page, 'PATCH', `/plans/${planId}/days/${aId}`, { cardioTargetSec: null })).status).toBe(200);

  await page.getByRole('button', { name: '结束', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('部分完成');
  await page.getByRole('button', { name: '完成并推进' }).click();
  await expect(page).toHaveURL(new RegExp(`/history/${workoutId}$`));
  await expect(page.getByRole('heading', { name: '全身 A 训练' })).toBeVisible();
  await expect(page.getByRole('region', { name: '平板支撑' })).toContainText('45 秒');
  await expect(page.getByRole('region', { name: /力量已保存 · 建议有氧 20 分钟/ })).toBeVisible();
  // Only completed work counts: one set.
  const list = (await apiCall(page, 'GET', '/workouts?from=2000-01-01&to=2100-01-01')).body.find((x: any) => x.id === workoutId);
  expect(list.completedSets).toBe(1);
  // Advanced the new plan once (全身 A → 全身 B), the PPL pointer untouched.
  expect((await apiCall(page, 'GET', '/plans/current')).body.nextDayPosition).toBe(1);
  expect((await apiCall(page, 'GET', `/plans/${track!.start.pplId}`)).body.nextDayPosition).toBe(track!.start.pos);
  await noHorizontalScroll(page);

});

test('S05 gate (320 px): quick plan inherits push-day cardio only when chosen; plan editing fits', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 720 });
  await login(page);
  track = { start: await snapshot(page), workouts: [], plans: [] };
  await page.goto('/plan');
  await expect(page.getByRole('heading', { name: '计划', level: 1 })).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByRole('button', { name: '复制模板 快速训练 25–30 分钟' }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}$/);
  const planId = page.url().split('/plan/')[1];
  track!.plans.push(planId);
  const push = page.getByRole('region', { name: '快速推' });
  await expect(push).toContainText('不安排有氧');
  await noHorizontalScroll(page);

  // Inherit the original push-day cardio (shown as a choice, off by default).
  await page.getByRole('button', { name: '设置 快速推' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByLabel('力量后建议有氧')).not.toBeChecked();
  await dlg.getByRole('button', { name: '继承原日有氧' }).click();
  await expect(dlg.getByLabel('力量后建议有氧')).toBeChecked();
  await noHorizontalScroll(page);
  await dlg.getByRole('button', { name: '保存' }).click();
  await expect(push).toContainText('力量后有氧 30 分钟');

  // Edit an exercise's targets, move it, then switch and train.
  await push.getByRole('button', { name: '编辑 固定器械坐姿推胸' }).click();
  await dlg.getByLabel('组数').fill('3');
  await dlg.getByRole('button', { name: '保存' }).click();
  await expect(dlg).toHaveCount(0);
  await push.getByRole('button', { name: '固定器械坐姿推胸 下移' }).click();
  await expect(push.getByRole('listitem').nth(1)).toContainText('固定器械坐姿推胸');
  await page.getByRole('button', { name: '设为当前计划' }).click();
  await expect(page).toHaveURL(/\/plan$/);
  await noHorizontalScroll(page);

  await page.goto('/');
  await expect(page.getByRole('heading', { name: '快速推' })).toBeVisible();
  await page.getByRole('button', { name: '开始训练' }).click();
  await expect(page).toHaveURL(/\/workout\//);
  const workoutId = page.url().split('/workout/')[1];
  track!.workouts.push(workoutId);
  const first = page.getByRole('region').filter({ has: page.getByRole('button', { name: '完成第1组' }) }).first();
  const loadInput = first.getByLabel(/^第1组 (kg|每只kg|档位|加重kg)$/);
  await loadInput.fill('6');
  const reps = first.getByLabel('第1组 次数', { exact: true });
  if (await reps.count()) await reps.fill('10');
  await first.getByRole('button', { name: '完成第1组' }).click();
  await noHorizontalScroll(page);
  await page.getByRole('button', { name: '结束', exact: true }).click();
  await page.getByRole('button', { name: '完成并推进' }).click();
  await expect(page).toHaveURL(new RegExp(`/history/${workoutId}$`));
  await expect(page.getByRole('region', { name: /力量已保存 · 建议有氧 30 分钟/ })).toBeVisible();
  await noHorizontalScroll(page);

});

test('S05 exercise library: search, filters, detail, favourite, custom exercise + archive (390 px)', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.getByRole('link', { name: '动作' }).last().click();
  await expect(page.getByRole('heading', { name: '动作库', level: 1 })).toBeVisible();
  const list = page.getByRole('group', { name: '动作列表' });
  // Body-part groups start closed (Docs/features/collapsible-sections.md): open 核心 and 胸.
  await list.getByRole('button', { name: /^核心 \d+$/ }).click();
  await list.getByRole('button', { name: /^胸 \d+$/ }).click();
  await expect(list.getByRole('listitem', { name: '平板支撑' })).toContainText('计时');
  // Unconfirmed equipment: listed, marked, and the detail explains it.
  await expect(list.getByRole('listitem', { name: '上斜哑铃卧推' })).toContainText('器械未确认');
  await page.getByLabel('搜索动作').fill('goblet');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('高脚杯深蹲');
  await page.getByLabel('搜索动作').fill('');
  await page.getByLabel('按肌群筛选').selectOption('腹');
  await expect(list.getByRole('listitem', { name: '死虫' })).toBeVisible();
  await expect(list.getByRole('listitem', { name: '哑铃卧推' })).toHaveCount(0);
  await page.getByLabel('按肌群筛选').selectOption('');
  await noHorizontalScroll(page);

  // Favourite from the list; "only favourites" filter.
  await list.getByRole('button', { name: '收藏 俯卧撑' }).click();
  await expect(list.getByRole('button', { name: '取消收藏 俯卧撑' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('只看收藏').check();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await list.getByRole('button', { name: '取消收藏 俯卧撑' }).click();
  await page.getByLabel('只看收藏').uncheck();

  // Detail: cues, mistakes, substitutes, suggestion.
  await list.getByRole('link', { name: '平板支撑' }).click();
  await expect(page.getByRole('heading', { name: '平板支撑', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: '动作要点' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '常见错误' })).toBeVisible();
  await expect(page.getByText(/计时（秒）/)).toBeVisible();
  await expect(page.getByText(/3 组 × 30–60 秒/)).toBeVisible();
  await noHorizontalScroll(page);

  // Custom exercise: create → detail → archive.
  await page.goto('/exercises/new');
  await page.getByLabel('名称').fill('弹力带面拉（e2e）');
  await page.getByLabel('主要肌群').fill('后束、上背');
  await page.getByLabel('动作要点（每行一条，最多 5 条）').fill('手肘抬高\n拉向额头');
  await noHorizontalScroll(page);
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByRole('heading', { name: '弹力带面拉（e2e）', level: 1 })).toBeVisible();
  await expect(page.getByText('拉向额头')).toBeVisible();
  await page.getByRole('button', { name: '归档' }).click();
  await expect(page.getByText(/这个动作已归档/)).toBeVisible();
  await page.goto('/exercises');
  await expect(page.getByRole('listitem', { name: '弹力带面拉（e2e）' })).toHaveCount(0);
  await page.getByLabel('含已归档').check();
  await expect(page.getByRole('listitem', { name: '弹力带面拉（e2e）' })).toContainText('已归档');
});

for (const width of [320, 1280]) {
  test(`S05 pages have no horizontal scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await login(page);
    const plans = (await apiCall(page, 'GET', '/plans')).body;
    const ex = (await apiCall(page, 'GET', '/exercises')).body.find((e: any) => e.code === 'straight_arm_pulldown');
    for (const path of ['/plan', `/plan/${plans[0].id}`, '/exercises', `/exercises/${ex.id}`, '/exercises/new']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText('加载中…')).toHaveCount(0);
      await noHorizontalScroll(page);
    }
  });
}
