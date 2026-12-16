import { expect, test, type Page } from '@playwright/test';

// S07 load suggestions in the browser (Docs/features/progression.md criteria 5, 6): the suggestion line,
// 采用 changes only the draft's pending sets, 忽略, the one-tap effort check, the settings switch and no
// horizontal scroll. Builds its own reference workout through the API and removes what it creates.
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
const syncStatus = (page: Page) => page.locator('[data-status]');
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' });
const TARGET = { targetSets: 3, repMin: 10, repMax: 15, restSec: 60 };

/** Three working sets of dumbbell lateral raises at `kg` per dumbbell × `reps`. */
function sets(kg: number, reps: number, status: 'pending' | 'completed') {
  return [0, 1, 2].map((i) => {
    const id = crypto.randomUUID();
    return {
      id, setIndex: i, groupId: id, setType: 'working', weightKg: kg, level: null, assistKg: null, reps, durationSec: null, side: 'none',
      loadMultiplier: 2, rir: null, status, completedAt: status === 'completed' ? Date.now() : null, notes: null, painFlag: false, formFlag: false,
    };
  });
}

/** A free workout with one lateral-raise row; finished when `finish` is set. */
async function workout(page: Page, exerciseId: string, opts: { kg: number; status: 'pending' | 'completed'; effort: string | null; finish: boolean }) {
  const start = await apiCall(page, 'POST', '/workouts', opts.finish ? { id: crypto.randomUUID(), planDayId: null, backfill: true, localDate: today() } : { id: crypto.randomUUID(), planDayId: null });
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  const w = start.body;
  const row = { id: crypto.randomUUID(), exerciseId, position: 0, skipped: false, notes: null, ...TARGET, effort: opts.effort, sets: sets(opts.kg, 15, opts.status) };
  const saved = await apiCall(page, 'PUT', `/workouts/${w.id}`, { baseRevision: w.revision, localDate: w.localDate, notes: null, exercises: [row] });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  if (opts.finish) {
    const f = await apiCall(page, 'POST', `/workouts/${w.id}/finish`, { requestId: crypto.randomUUID(), baseRevision: saved.body.revision });
    expect(f.status, JSON.stringify(f.body)).toBe(200);
  }
  return { id: w.id as string, rowId: row.id };
}

let created: string[] = [];
async function cleanup(page: Page) {
  const active = (await apiCall(page, 'GET', '/workouts/active')).body.draft;
  if (active) expect((await apiCall(page, 'POST', `/workouts/${active.id}/discard`)).status).toBe(204);
  for (const id of created) await apiCall(page, 'DELETE', `/workouts/${id}`);
  created = [];
  await apiCall(page, 'PUT', '/settings/progression', { enabled: true });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await cleanup(page);
});
test.afterEach(async ({ page }) => {
  await cleanup(page);
});

test('suggestion → 采用 fills only pending sets; effort check; 忽略; settings switch', async ({ page }) => {
  const lib = (await apiCall<any[]>(page, 'GET', '/exercises')).body;
  const raise = lib.find((e) => e.code === 'db_lateral_raise');
  expect(raise?.available, 'dumbbell lateral raise must be available').toBe(true);
  const ref = await workout(page, raise.id, { kg: 8, status: 'completed', effort: 'ok', finish: true });
  created.push(ref.id);
  const draft = await workout(page, raise.id, { kg: 8, status: 'pending', effort: null, finish: false });

  await page.goto(`/workout/${draft.id}`);
  const block = page.getByRole('region', { name: '哑铃侧平举' });
  const line = block.getByTestId('progression-suggestion');
  await expect(line).toHaveAttribute('data-kind', 'increase');
  await expect(line).toContainText('建议 10 kg'); // 8 kg + 2 kg default dumbbell step
  await noHorizontalScroll(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await noHorizontalScroll(page);

  await line.getByRole('button', { name: '采用' }).click();
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
  const after = (await apiCall(page, 'GET', `/workouts/${draft.id}`)).body;
  expect(after.exercises[0].sets.map((s: any) => s.weightKg)).toEqual([10, 10, 10]);
  const history = (await apiCall(page, 'GET', `/workouts/${ref.id}`)).body;
  expect(history.exercises[0].sets.map((s: any) => s.weightKg)).toEqual([8, 8, 8]); // history unchanged

  // The effort row appears once every working set is done.
  const effort = block.getByRole('radiogroup', { name: '动作感受' });
  await expect(effort).toHaveCount(0);
  for (const n of [1, 2, 3]) await block.getByRole('button', { name: `完成第${n}组` }).click();
  await page.getByRole('button', { name: '跳过休息' }).click().catch(() => undefined);
  await effort.getByRole('radio', { name: '正好' }).check();
  await expect(syncStatus(page)).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
  expect((await apiCall(page, 'GET', `/workouts/${draft.id}`)).body.exercises[0].effort).toBe('ok');

  // 忽略 hides the line for this workout.
  const line2 = block.getByTestId('progression-suggestion');
  if (await line2.count()) {
    await line2.getByRole('button', { name: '忽略' }).click();
    await expect(line2).toHaveCount(0);
  }

  // Switch off → no suggestion line, no effort row.
  await page.goto('/settings');
  const sw = page.getByRole('switch', { name: '显示加重建议' });
  await expect(sw).toBeChecked(); // loaded (the switch reads as off while the setting loads)
  await sw.evaluate((el) => el.scrollIntoView({ block: 'center' })); // clear of the fixed bottom nav
  await sw.click(); // saves first, then flips
  await expect(sw).not.toBeChecked();
  await expect.poll(async () => (await apiCall(page, 'GET', '/settings/progression')).body.enabled).toBe(false);
  await page.goto(`/workout/${draft.id}`);
  await expect(block).toBeVisible();
  await expect(block.getByTestId('progression-suggestion')).toHaveCount(0);
  await expect(block.getByRole('radiogroup', { name: '动作感受' })).toHaveCount(0);
});
