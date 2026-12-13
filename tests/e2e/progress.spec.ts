import { expect, test, type Page } from '@playwright/test';

// S03 gate in the browser: real numbers on the progress page, chart touch details, PR recompute after a
// delete, cardio averages, overview, home focus, load failure that never blocks training, empty state,
// and no horizontal scroll at 320–1280 px. Uses the shared e2e database and soft-deletes what it creates.
const USER = 'YSG';
const PASS = process.env.E2E_PASSWORD ?? 'e2e-fixture-password';
const RDL = '0e000000-0000-4000-8000-000000000010'; // 双哑铃罗马尼亚硬拉 (dumbbell each, 1RM-eligible)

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
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' });

/** Finished backfill workout with one exercise; sets are [kg per dumbbell, reps], dumbbell pair (×2). */
async function rdlWorkout(page: Page, date: string, sets: [number, number][]) {
  const w = await apiCall(page, 'POST', '/workouts', { id: crypto.randomUUID(), planDayId: null, backfill: true, localDate: date });
  expect(w.status, JSON.stringify(w.body)).toBe(201);
  const exercises = [
    {
      id: crypto.randomUUID(),
      exerciseId: RDL,
      position: 0,
      skipped: false,
      notes: null,
      targetSets: sets.length,
      repMin: null,
      repMax: null,
      restSec: 90,
      sets: sets.map(([kg, reps], i) => {
        const id = crypto.randomUUID();
        return { id, setIndex: i, groupId: id, setType: 'working', weightKg: kg, level: null, assistKg: null, reps, side: 'none', loadMultiplier: 2, rir: null, status: 'completed', completedAt: Date.now(), notes: null, painFlag: false, formFlag: false };
      }),
    },
  ];
  const saved = await apiCall(page, 'PUT', `/workouts/${w.body.id}`, { baseRevision: w.body.revision, localDate: date, notes: null, exercises });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const f = await apiCall(page, 'POST', `/workouts/${w.body.id}/finish`, { requestId: crypto.randomUUID(), baseRevision: saved.body.revision });
  expect(f.status).toBe(200);
  return w.body.id as string;
}
async function cardioBackfill(page: Page, date: string, minutes: number, km: number | null) {
  const s = await apiCall(page, 'POST', '/cardio', { id: crypto.randomUUID(), type: 'outdoor_walk', backfill: true, localDate: date });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  const k = s.body;
  const saved = await apiCall(page, 'PUT', `/cardio/${k.id}`, {
    baseRevision: k.revision, type: k.type, localDate: date, targetSeconds: k.targetSeconds, activeSeconds: minutes * 60, distanceKm: km,
    inclinePercent: null, resistance: null, avgHr: null, deviceKcal: null, effort: null, machineNo: null, notes: null,
    timer: { startedAt: null, pausedAt: null, pausedMs: 0, endedAt: null },
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect((await apiCall(page, 'POST', `/cardio/${k.id}/finish`, { requestId: crypto.randomUUID(), baseRevision: saved.body.revision })).status).toBe(200);
  return k.id as string;
}
async function rdlKey(page: Page) {
  const list = (await apiCall(page, 'GET', '/analytics/strength/series')).body as any[];
  return list.find((s) => s.exerciseId === RDL && s.loadConfig === 'pair').key as string;
}
async function clearDrafts(page: Page) {
  const a = (await apiCall(page, 'GET', '/workouts/active')).body.draft;
  if (a) await apiCall(page, 'POST', `/workouts/${a.id}/discard`);
  const c = (await apiCall(page, 'GET', '/cardio/active')).body.draft;
  if (c) await apiCall(page, 'POST', `/cardio/${c.id}/discard`);
}

test('S03 gate: strength curve, PRs, fixed reps, 1RM, delete recompute, cardio averages, overview, home focus', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await clearDrafts(page);
  const workouts: string[] = [];
  const cardio: string[] = [];
  // RDL per dumbbell: day 1 top 22×8; day 2 22×10; day 3 24×10.
  workouts.push(await rdlWorkout(page, daysAgo(20), [[20, 10], [22, 8]]));
  workouts.push(await rdlWorkout(page, daysAgo(10), [[22, 10]]));
  workouts.push(await rdlWorkout(page, daysAgo(3), [[24, 10], [24, 9]]));
  // Cardio: 30 min 4 km + 20 min 2 km + 10 min unknown distance (same type, same equipment).
  cardio.push(await cardioBackfill(page, daysAgo(6), 30, 4));
  cardio.push(await cardioBackfill(page, daysAgo(5), 20, 2));
  cardio.push(await cardioBackfill(page, daysAgo(4), 10, null));
  const key = await rdlKey(page);

  // Progress page via the bottom navigation.
  await page.getByRole('link', { name: '进步' }).last().click();
  await expect(page.getByRole('heading', { name: '进步', level: 1 })).toBeVisible();
  await page.getByLabel('动作 · 器械 · 负重口径').selectOption(key);
  await expect(page.getByRole('heading', { name: '最大重量' })).toBeVisible();
  await expect(page.locator('.recharts-surface').first()).toBeVisible();
  await expect(page.locator('.recharts-line-dot')).toHaveCount(3);
  // Change vs. baseline within the default 90 days: 22 → 24 kg = +2 kg (+9.1%).
  const change = page.getByRole('region', { name: '最近值与基线' });
  await expect(change).toContainText('+2 kg（+9.1%）');
  await expect(change).toContainText('所选 90 天 内第一次 → 最近一次');
  // PR: 24 kg × 10 (a real PR, not the baseline).
  const prs = page.getByRole('region', { name: /个人纪录/ });
  await expect(prs.getByText('24 kg × 10 次')).toBeVisible();
  await expect(prs.getByText('PR', { exact: true }).first()).toBeVisible();

  // Touch/hover a data point → its details (date, weight × reps, sets, equipment).
  const dot = page.locator('.recharts-line-dot').last();
  const box = (await dot.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByText('24 kg × 10 次').first()).toBeVisible();
  await expect(page.locator('.recharts-tooltip-wrapper')).toContainText('器械：哑铃');

  // Fixed 10 reps: day 1 has no 10-rep set at 22 (it has 20×10) → 20, 22, 24; 9-rep sets never mix in.
  await page.getByRole('button', { name: '同次数' }).click();
  await expect(page.getByLabel('固定次数（只取恰好等于该次数的组）')).toHaveValue('10');
  await expect(page.getByRole('region', { name: '最近值与基线' })).toContainText('+4 kg（+20%）');
  // Estimated 1RM: 24 × (1 + 10/30) = 32 kg.
  await page.getByRole('button', { name: '估算1RM' }).click();
  await expect(page.getByRole('region', { name: '最近值与基线' })).toContainText('32 kg');
  await expect(page.getByText('Epley 估算值')).toBeVisible();
  // Volume: 24×10×2 + 24×9×2 = 912 kg on day 3.
  await page.getByRole('button', { name: '训练量' }).click();
  await expect(page.getByRole('region', { name: '历次表现（数据表）' }).locator('tbody tr').first()).toContainText('912 kg');
  await page.screenshot({ path: 'test-results/screens/s03-strength-390.png', fullPage: true });

  // Home focus curve.
  await page.getByRole('button', { name: '设为首页关注动作' }).click();
  await expect(page.getByText('已设为首页关注动作')).toBeVisible();
  await page.getByRole('link', { name: '训练' }).last().click();
  const week = page.getByRole('region', { name: '本周' });
  await expect(week).toContainText('关注：双哑铃罗马尼亚硬拉');
  await expect(week.locator('.recharts-surface')).toBeVisible();
  await expect(page.getByRole('button', { name: '开始训练' })).toBeVisible();

  // Delete the PR workout in history → PRs recompute: 22×8 (first 22 kg) is the record again, as the baseline.
  await page.goto(`/history/${workouts[2]}`);
  await page.getByRole('button', { name: '删除' }).click();
  await page.getByRole('button', { name: '确认删除' }).click();
  await expect(page).toHaveURL(/\/history$/);
  await page.goto(`/progress?s=${encodeURIComponent(key)}`);
  await expect(page.getByRole('region', { name: /个人纪录/ }).getByText('22 kg × 8 次')).toBeVisible();
  await expect(page.locator('.recharts-line-dot')).toHaveCount(2);

  // Cardio: 60 min, 6 km, average 7.2 km/h from the 2 records with a distance.
  await page.getByRole('group', { name: '进步分类' }).getByRole('button', { name: '有氧' }).click();
  await expect(page.getByText('7.2 km/h（仅 2 条有效距离记录')).toBeVisible();
  await expect(page.getByText('1 小时 0 分')).toBeVisible();
  await expect(page.getByText('6 km（1 条未知距离不计）')).toBeVisible();
  await page.getByRole('button', { name: '速度' }).click();
  await expect(page.locator('.recharts-line-dot')).toHaveCount(2); // unknown distance is not drawn
  await page.screenshot({ path: 'test-results/screens/s03-cardio-390.png', fullPage: true });

  // Overview: weekly bars + data table + muscles.
  await page.getByRole('group', { name: '进步分类' }).getByRole('button', { name: '总览' }).click();
  await expect(page.locator('.recharts-bar-rectangle').first()).toBeVisible();
  await expect(page.getByRole('region', { name: '肌群组数' })).toContainText('腘绳');
  await page.getByText('数据表').click();
  await noHorizontalScroll(page);
  await page.screenshot({ path: 'test-results/screens/s03-overview-390.png', fullPage: true });

  // Clean up for the other spec files.
  await apiCall(page, 'PUT', '/settings/focus', { key: null });
  for (const id of workouts.slice(0, 2)) expect((await apiCall(page, 'DELETE', `/workouts/${id}`)).status).toBe(204);
  for (const id of cardio) expect((await apiCall(page, 'DELETE', `/cardio/${id}`)).status).toBe(204);
});

test('S03: analytics failure never blocks training; empty state; single point', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await clearDrafts(page);
  // Analytics API down: home still offers training; the progress page shows a retryable error.
  await page.route('**/api/v1/analytics/**', (r) => r.abort());
  await page.goto('/');
  await expect(page.getByRole('button', { name: '开始训练' }).or(page.getByRole('button', { name: '跳过休息' }))).toBeVisible();
  await expect(page.getByText('本周统计暂时无法加载（不影响训练）')).toBeVisible();
  await page.goto('/progress');
  await expect(page.getByRole('alert')).toContainText('训练记录不受影响');
  await page.unroute('**/api/v1/analytics/**');
  // Empty history (simulated): guidance instead of a fake chart.
  await page.route('**/api/v1/analytics/strength/series', (r) => r.fulfill({ json: [] }));
  await page.getByRole('button', { name: '重试' }).click();
  await expect(page.getByRole('heading', { name: '还没有力量记录' })).toBeVisible();
  await expect(page.locator('.recharts-surface')).toHaveCount(0);
  await page.unroute('**/api/v1/analytics/strength/series');
  // One real workout → one real point and a baseline, no invented line.
  const id = await rdlWorkout(page, daysAgo(2), [[16, 10]]);
  await page.goto(`/progress?s=${encodeURIComponent(await rdlKey(page))}`);
  await expect(page.getByText('只有 1 次记录：显示真实单点和基线，暂无趋势。')).toBeVisible();
  await expect(page.locator('.recharts-line-dot')).toHaveCount(1);
  await expect(page.getByRole('region', { name: '最近值与基线' })).toContainText('N/A（只有一个数据点）');
  expect((await apiCall(page, 'DELETE', `/workouts/${id}`)).status).toBe(204);
});

for (const width of [320, 375, 430, 768, 1280]) {
  test(`S03 progress pages have no horizontal scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await login(page);
    await clearDrafts(page);
    const ids = [await rdlWorkout(page, daysAgo(9), [[18, 10]]), await rdlWorkout(page, daysAgo(2), [[20, 10]])];
    const c = await cardioBackfill(page, daysAgo(2), 25, 3);
    await page.goto(`/progress?s=${encodeURIComponent(await rdlKey(page))}`);
    await expect(page.locator('.recharts-line-dot')).toHaveCount(2);
    if (width === 320) {
      // Tap a point on a small phone: details appear.
      const box = (await page.locator('.recharts-line-dot').last().boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(page.locator('.recharts-tooltip-wrapper')).toContainText('20 kg × 10 次');
    }
    await noHorizontalScroll(page);
    await page.screenshot({ path: `test-results/screens/s03-progress-${width}.png`, fullPage: true });
    for (const tab of ['有氧', '总览']) {
      await page.getByRole('group', { name: '进步分类' }).getByRole('button', { name: tab }).click();
      await expect(page.getByText('加载中…')).toHaveCount(0);
      await expect(page.locator('.recharts-surface').first()).toBeVisible();
      await noHorizontalScroll(page);
    }
    await page.goto('/');
    await expect(page.getByRole('region', { name: '本周' })).toBeVisible();
    await noHorizontalScroll(page);
    for (const id of ids) await apiCall(page, 'DELETE', `/workouts/${id}`);
    await apiCall(page, 'DELETE', `/cardio/${c}`);
  });
}
