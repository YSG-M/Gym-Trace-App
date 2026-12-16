import { expect, test, type Page } from '@playwright/test';

// S02 gate, end to end on a 390 px phone viewport against the isolated e2e database (.wrangler/e2e).
// Other spec files share this database: this file starts from whatever state exists and cleans up after itself.
const USER = 'YSG';
const PASS = process.env.E2E_PASSWORD ?? 'e2e-fixture-password';
const MIN = 60_000;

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
const syncStatus = (page: Page) => page.locator('[data-status]');

/** Fills every set of a strength draft with valid completed values (server rules) and saves it. */
async function completeAllSets(page: Page, id: string) {
  const w = (await apiCall(page, 'GET', `/workouts/${id}`)).body;
  for (const e of w.exercises)
    for (const s of e.sets) {
      const lvl = e.weightMode === 'machine_display' && e.scale !== 'kg';
      Object.assign(s, { weightKg: lvl || e.weightMode === 'bodyweight' ? null : 12, level: lvl ? 5 : null, reps: 10, status: 'completed', completedAt: Date.now() });
    }
  const body = { baseRevision: w.revision, localDate: w.localDate, notes: null, exercises: w.exercises.map((e: any) => ({ id: e.id, exerciseId: e.exerciseId, position: e.position, skipped: e.skipped, notes: e.notes, targetSets: e.targetSets, repMin: e.repMin, repMax: e.repMax, restSec: e.restSec, sets: e.sets })) };
  const r = await apiCall(page, 'PUT', `/workouts/${id}`, body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}
/** Starts the plan's current day by API, completes it and finishes it (the plan advances). */
async function strengthByApi(page: Page) {
  const p = (await apiCall(page, 'GET', '/plans/current')).body;
  const day = p.days.find((d: any) => d.position === p.nextDayPosition);
  const w = await apiCall(page, 'POST', '/workouts', { id: crypto.randomUUID(), planDayId: day.id });
  expect(w.status).toBe(201);
  const saved = await completeAllSets(page, w.body.id);
  const f = await apiCall(page, 'POST', `/workouts/${w.body.id}/finish`, { requestId: crypto.randomUUID(), baseRevision: saved.revision });
  expect(f.status).toBe(200);
  return { id: w.body.id as string, dayKey: day.dayKey as string };
}

test('S02 gate: push/pull cardio suggestion, timer with pause, skip, leg-day manual cardio, history, independence', async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);

  // Start from a known state: no drafts, next day = push.
  const pushIds: string[] = [];
  const cardioIds: string[] = [];
  const active = (await apiCall(page, 'GET', '/workouts/active')).body.draft;
  if (active) await apiCall(page, 'POST', `/workouts/${active.id}/discard`);
  const ca = (await apiCall(page, 'GET', '/cardio/active')).body.draft;
  if (ca) await apiCall(page, 'POST', `/cardio/${ca.id}/discard`);
  const plan = (await apiCall(page, 'GET', '/plans/current')).body;
  const pushPos = plan.days.find((d: any) => d.dayKey === 'push').position;
  const startPos = plan.nextDayPosition;
  await apiCall(page, 'PUT', `/plans/${plan.id}/next-day`, { position: pushPos });
  await page.reload();

  // Home: push day = strength + 30 min cardio; estimate excludes cardio.
  await expect(page.getByRole('heading', { name: '推日' })).toBeVisible();
  await expect(page.getByText('力量 + 有氧 30 分钟。时长仅为估计，有氧不计入力量时长。')).toBeVisible();

  // Push day: start in the UI, fill sets, finish in the UI.
  await page.getByRole('button', { name: '开始训练' }).click();
  await expect(page).toHaveURL(/\/workout\//);
  const pushId = page.url().split('/workout/')[1];
  pushIds.push(pushId);
  // While a strength draft is open, live cardio cannot start.
  const blocked = await apiCall(page, 'POST', '/cardio', { id: crypto.randomUUID(), type: 'treadmill_run' });
  expect(blocked.body.error).toBe('strength_draft_exists');
  await completeAllSets(page, pushId);
  await page.reload();
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'synced');
  await page.getByRole('button', { name: '结束', exact: true }).click();
  await page.getByRole('button', { name: '确认结束' }).click();
  await expect(page).toHaveURL(new RegExp(`/history/${pushId}$`));

  // Summary first, then the suggestion.
  await expect(page.getByText(/训练已完成并保存，计划已推进/)).toBeVisible();
  const prompt = page.getByRole('region', { name: /力量已保存 · 建议有氧 30 分钟/ });
  await expect(prompt).toBeVisible();
  await expect(prompt.getByRole('button', { name: '稍后补录' })).toBeVisible();
  await expect(prompt.getByRole('button', { name: '跳过' })).toBeVisible();
  await noHorizontalScroll(page);
  const pullPos = (await apiCall(page, 'GET', '/plans/current')).body.nextDayPosition;

  // Start cardio: the timer does not start by itself.
  await prompt.getByRole('button', { name: '开始有氧 30:00' }).click();
  await expect(page).toHaveURL(/\/cardio\//);
  const cardioId = page.url().split('/cardio/')[1];
  cardioIds.push(cardioId);
  await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
  await expect(page.getByTestId('cardio-countdown')).toHaveText('30:00');
  await expect(page.getByTestId('cardio-elapsed')).toContainText('已运动 0:00');
  await expect(page.getByText(/胸痛、明显头晕/)).toBeVisible();
  await noHorizontalScroll(page);

  // Fake clock (36 min in the past so all timestamps stay ≤ now on the server): 10 min, pause 5, 20 more.
  await page.clock.install({ time: Date.now() - 36 * MIN });
  await page.reload();
  await expect(page.getByTestId('cardio-countdown')).toHaveText('30:00');
  await page.getByRole('button', { name: '开始计时' }).click();
  await page.clock.fastForward('10:00');
  await expect(page.getByTestId('cardio-countdown')).toHaveText(/^(20:00|19:5\d)$/);
  await page.getByRole('button', { name: '暂停' }).click();
  await expect(page.getByTestId('cardio-elapsed')).toContainText(/已运动 10:0\d/);
  const pausedText = await page.getByTestId('cardio-elapsed').textContent();
  await page.clock.fastForward('05:00');
  // The clock stands still while paused.
  await expect(page.getByTestId('cardio-elapsed')).toHaveText(pausedText!);
  await expect(page.getByTestId('cardio-elapsed')).toContainText('/ 目标 30:00 · 已暂停');
  await page.getByRole('button', { name: '继续' }).click();
  await page.clock.fastForward('20:00');
  await expect(page.getByTestId('cardio-countdown')).toHaveText(/^(0:00|\+0:0\d)$/);
  await expect(page.getByText('已达到目标时长，可以继续，也可以结束计时（不会自动保存）。')).toBeVisible();
  await page.getByRole('button', { name: '结束计时' }).click();
  await expect(page.getByTestId('cardio-elapsed')).toContainText(/已运动 30:0\d .*已结束计时/);
  await expect(page.getByLabel('实际时长（分）')).toHaveValue('30');

  // Inputs: numeric keyboards; distance 4 km; optional fields folded.
  const dist = page.getByLabel('距离（km）');
  await expect(dist).toHaveAttribute('inputmode', 'decimal');
  await page.getByLabel('实际时长（秒）').fill('0'); // correct the measured time to exactly 30:00
  await dist.fill('4');
  await expect(page.getByLabel('平均心率（bpm）')).toBeHidden();
  await page.getByText('更多（可选）').click();
  await page.getByLabel('平均心率（bpm）').fill('138');
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
  const derived = page.getByLabel('计算结果');
  await expect(derived).toContainText('8.0 km/h');
  await expect(derived).toContainText('7:30 /km');
  const server = (await apiCall(page, 'GET', `/cardio/${cardioId}`)).body;
  expect(server).toMatchObject({ activeSeconds: 1800, distanceKm: 4, speedKmh: 8, paceSecPerKm: 450, avgHr: 138, strengthSessionId: pushId });
  expect(server.timer.pausedMs).toBeGreaterThanOrEqual(5 * MIN);
  await noHorizontalScroll(page);

  // Offline edit is kept locally and synced after reconnecting; reload restores the saved state.
  await context.setOffline(true);
  await expect(page.getByLabel('器械显示热量（kcal）')).toHaveCount(0); // field removed 2026-12-16
  await page.getByLabel('主观强度（1–10）').fill('7');
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'offline');
  await context.setOffline(false);
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('cardio-elapsed')).toContainText('已结束计时');
  await expect(page.getByLabel('距离（km）')).toHaveValue('4');

  // Save → cardio detail with server-computed speed/pace and the link back to strength.
  await page.getByRole('button', { name: '完成并保存' }).click();
  await page.getByRole('button', { name: '确认保存' }).click();
  await expect(page).toHaveURL(new RegExp(`/history/cardio/${cardioId}$`));
  await expect(page.getByText('有氧已保存。')).toBeVisible();
  const data = page.getByRole('region', { name: '有氧数据' });
  await expect(data).toContainText('30:00');
  await expect(data).toContainText('8.0 km/h');
  await expect(data).toContainText('7:30 /km');
  await expect(data).toContainText('7 / 10');
  await noHorizontalScroll(page);
  // A repeated finish is a no-op.
  expect((await apiCall(page, 'POST', `/cardio/${cardioId}/finish`, { requestId: crypto.randomUUID(), baseRevision: 1 })).body.alreadyFinished).toBe(true);

  // Strength detail: unchanged, links to the cardio, no new prompt.
  await page.getByRole('link', { name: /推日训练/ }).click();
  await expect(page).toHaveURL(new RegExp(`/history/${pushId}$`));
  const panel = page.getByRole('region', { name: '有氧', exact: true });
  await expect(panel.getByRole('link', { name: /跑步机慢跑/ })).toBeVisible();
  await expect(page.getByRole('region', { name: /建议有氧/ })).toHaveCount(0);
  expect((await apiCall(page, 'GET', `/workouts/${pushId}`)).body.status).toBe('completed');
  expect((await apiCall(page, 'GET', '/plans/current')).body.nextDayPosition).toBe(pullPos);

  // Pull day (by API): the home page shows the suggestion; skipping creates no cardio and does not move the plan.
  const pull = await strengthByApi(page);
  expect(pull.dayKey).toBe('pull');
  pushIds.push(pull.id);
  const afterPull = (await apiCall(page, 'GET', '/plans/current')).body.nextDayPosition;
  await page.goto('/');
  const homePrompt = page.getByRole('region', { name: /力量已保存 · 建议有氧 30 分钟/ });
  await expect(homePrompt).toBeVisible();
  await homePrompt.getByRole('button', { name: '跳过' }).click();
  await expect(homePrompt).toHaveCount(0);
  const pullCardio = (await apiCall(page, 'GET', `/workouts/${pull.id}/cardio`)).body;
  expect(pullCardio).toMatchObject({ offer: { status: 'skipped' }, sessions: [] });
  expect((await apiCall(page, 'GET', `/workouts/${pull.id}`)).body.status).toBe('completed');
  expect((await apiCall(page, 'GET', '/plans/current')).body.nextDayPosition).toBe(afterPull);

  // Leg day: no suggestion; a manual walk can still be recorded from its detail page (no timer needed).
  const legs = await strengthByApi(page);
  expect(legs.dayKey).toBe('legs');
  pushIds.push(legs.id);
  expect((await apiCall(page, 'GET', `/workouts/${legs.id}/cardio`)).body.offer).toBeNull();
  await page.goto('/');
  await expect(page.getByRole('region', { name: /建议有氧/ })).toHaveCount(0);
  await page.goto(`/history/${legs.id}`);
  await expect(page.getByText('这次训练没有默认有氧，也可以手动记录。')).toBeVisible();
  await page.getByRole('region', { name: '有氧', exact: true }).getByRole('button', { name: '补录有氧' }).click();
  await expect(page).toHaveURL(/\/cardio\//);
  const walkId = page.url().split('/cardio/')[1];
  cardioIds.push(walkId);
  await expect(page.getByTestId('cardio-countdown')).toHaveCount(0); // backfill: no timer
  await page.getByText('散步 / 户外步行').click();
  await page.getByLabel('实际时长（分）').fill('20');
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
  await expect(page.getByLabel('计算结果')).toContainText('未知'); // no distance → speed unknown, not 0
  await page.getByRole('button', { name: '完成并保存' }).click();
  await page.getByRole('button', { name: '确认保存' }).click();
  await expect(page).toHaveURL(new RegExp(`/history/cardio/${walkId}$`));
  await expect(page.getByRole('region', { name: '有氧数据' })).toContainText('20:00');

  // History calendar distinguishes strength / cardio / both; the list shows both kinds.
  await page.getByRole('link', { name: '历史' }).last().click();
  await expect(page.getByRole('list', { name: '训练列表' })).toContainText('有氧 · 跑步机慢跑');
  await expect(page.getByRole('list', { name: '训练列表' })).toContainText('有氧 · 散步 / 户外步行');
  await expect(page.getByRole('gridcell', { name: /力量 \d+ 次，有氧 \d+ 次/ })).toHaveCount(1);
  await noHorizontalScroll(page);

  // Change the walk's date to yesterday (explicit edit): it moves on the calendar, strength stays.
  await page.goto(`/history/cardio/${walkId}`);
  await page.getByRole('button', { name: '编辑记录' }).click();
  await page.getByText('更多（可选）').click();
  const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' });
  await page.getByLabel('日期').fill(yesterday);
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByRole('button', { name: '编辑记录' })).toBeVisible();
  expect((await apiCall(page, 'GET', `/cardio/${walkId}`)).body.localDate).toBe(yesterday);
  expect((await apiCall(page, 'GET', `/workouts/${legs.id}`)).body.localDate).not.toBe(yesterday);

  // Deleting the push workout keeps its cardio (unlinked).
  await page.goto(`/history/${pushId}`);
  await page.getByRole('button', { name: '删除' }).click();
  await page.getByRole('button', { name: '确认删除' }).click();
  await expect(page).toHaveURL(/\/history$/);
  const kept = await apiCall(page, 'GET', `/cardio/${cardioId}`);
  expect(kept.status).toBe(200);
  expect(kept.body).toMatchObject({ strengthSessionId: null, activeSeconds: 1800, speedKmh: 8 });
  await expect(page.getByRole('list', { name: '训练列表' })).toContainText('有氧 · 跑步机慢跑');
  await page.screenshot({ path: 'test-results/screens/s02-history-390.png', fullPage: true });

  // Clean up for the other spec files (soft deletes) and restore the plan pointer.
  for (const id of cardioIds) await apiCall(page, 'DELETE', `/cardio/${id}`);
  for (const id of pushIds) await apiCall(page, 'DELETE', `/workouts/${id}`);
  await apiCall(page, 'PUT', `/plans/${plan.id}/next-day`, { position: startPos });
});

for (const width of [320, 375, 430, 768, 1280]) {
  test(`S02 cardio pages have no horizontal scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await login(page);
    // A standalone backfill draft is enough to render the cardio page; it is discarded afterwards.
    const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' });
    const r = await apiCall(page, 'POST', '/cardio', { id: crypto.randomUUID(), type: 'treadmill_walk', backfill: true, localDate: yesterday });
    expect(r.status).toBe(201);
    await page.goto(`/cardio/${r.body.id}`);
    await expect(page.getByLabel('距离（km）')).toBeVisible();
    await page.getByText('更多（可选）').click();
    await noHorizontalScroll(page);
    await page.screenshot({ path: `test-results/screens/s02-cardio-${width}.png`, fullPage: true });
    for (const path of ['/', '/history', '/settings']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText('加载中…')).toHaveCount(0);
      await noHorizontalScroll(page);
    }
    await apiCall(page, 'POST', `/cardio/${r.body.id}/discard`);
  });
}
