import { expect, test, type Page } from '@playwright/test';

// Docs/features/workout-feedback-2026-12-17.md: F1 上次 numbers only, F2 复制上组, F3 rename built-ins,
// F4 searchable picker for plan rows and in-workout replacement. Cleans up what it creates.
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
async function noHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' });
const TARGET = { targetSets: 4, repMin: 8, repMax: 12, restSec: 60 };

type SetValues = { weightKg?: number | null; level?: number | null; reps: number | null; status: 'pending' | 'completed' };
const mkSets = (values: SetValues[]) =>
  values.map((v, i) => {
    const id = crypto.randomUUID();
    return {
      id, setIndex: i, groupId: id, setType: 'working', weightKg: v.weightKg ?? null, level: v.level ?? null, assistKg: null, reps: v.reps, durationSec: null,
      side: 'none', loadMultiplier: 1, rir: null, status: v.status, completedAt: v.status === 'completed' ? Date.now() : null, notes: null, painFlag: false, formFlag: false,
    };
  });

/** A free workout with one row; finished (as a backfill) when `finish` is set. */
async function workout(page: Page, exerciseId: string, values: SetValues[], finish: boolean) {
  const start = await apiCall(page, 'POST', '/workouts', finish ? { id: crypto.randomUUID(), planDayId: null, backfill: true, localDate: today() } : { id: crypto.randomUUID(), planDayId: null });
  expect(start.status, JSON.stringify(start.body)).toBe(201);
  const w = start.body;
  const row = { id: crypto.randomUUID(), exerciseId, position: 0, skipped: false, notes: null, ...TARGET, effort: null, sets: mkSets(values) };
  const saved = await apiCall(page, 'PUT', `/workouts/${w.id}`, { baseRevision: w.revision, localDate: w.localDate, notes: null, exercises: [row] });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  if (finish) {
    const f = await apiCall(page, 'POST', `/workouts/${w.id}/finish`, { requestId: crypto.randomUUID(), baseRevision: saved.body.revision });
    expect(f.status, JSON.stringify(f.body)).toBe(200);
  }
  return w.id as string;
}

let created: string[] = [];
let restore: (() => Promise<unknown>)[] = [];
async function cleanup(page: Page) {
  const active = (await apiCall(page, 'GET', '/workouts/active')).body.draft;
  if (active) expect((await apiCall(page, 'POST', `/workouts/${active.id}/discard`)).status).toBe(204);
  for (const id of created) await apiCall(page, 'DELETE', `/workouts/${id}`);
  for (const r of restore.reverse()) await r();
  created = [];
  restore = [];
}
const byCode = async (page: Page, code: string) => (await apiCall<any[]>(page, 'GET', '/exercises?archived=1')).body.find((e) => e.code === code);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await cleanup(page);
});
test.afterEach(async ({ page }) => {
  await cleanup(page);
});

test('F1 上次 shows bare numbers for a level machine and dumbbells', async ({ page }) => {
  const machine = (await apiCall<any[]>(page, 'GET', '/equipment')).body.find((q) => q.code === 'chest_press_machine');
  if (machine.scale !== 'level') {
    const was = machine.scale;
    await apiCall(page, 'PATCH', `/equipment/${machine.id}`, { scale: 'level' });
    restore.push(() => apiCall(page, 'PATCH', `/equipment/${machine.id}`, { scale: was }));
  }
  const press = await byCode(page, 'machine_chest_press');
  created.push(await workout(page, press.id, [{ level: 10, reps: 9, status: 'completed' }], true));
  const draft = await workout(page, press.id, [{ reps: null, status: 'pending' }], false);
  await page.goto(`/workout/${draft}`);
  const row = page.getByRole('region', { name: press.name }).getByTestId('set-row').first();
  await expect(row).toContainText('10×9');
  await expect(row).not.toContainText('档');

  await apiCall(page, 'POST', `/workouts/${draft}/discard`);
  const raise = await byCode(page, 'db_lateral_raise');
  created.push(await workout(page, raise.id, [{ weightKg: 5, reps: 9, status: 'completed' }], true));
  const d2 = await workout(page, raise.id, [{ reps: null, status: 'pending' }], false);
  await page.goto(`/workout/${d2}`);
  await expect(page.getByRole('region', { name: raise.name }).getByTestId('set-row').first()).toContainText('5×9');
});

test('F2 复制上组 copies the last completed set into the current one, or explains why not', async ({ page }) => {
  const raise = await byCode(page, 'db_lateral_raise');
  const filled = { weightKg: 4, reps: 15, status: 'pending' as const };
  const draft = await workout(page, raise.id, [filled, filled, filled, filled], false);
  await page.goto(`/workout/${draft}`);
  const block = page.getByRole('region', { name: raise.name });
  await block.getByLabel('第1组 每只kg', { exact: true }).fill('5');
  await block.getByLabel('第1组 次数', { exact: true }).fill('12');
  await block.getByRole('button', { name: '完成第1组' }).click();
  await block.getByRole('button', { name: '复制上组' }).click();
  await expect(block.getByLabel('第2组 每只kg', { exact: true })).toHaveValue('5');
  await expect(block.getByLabel('第2组 次数', { exact: true })).toHaveValue('12');
  await expect(block.getByLabel('第3组 每只kg', { exact: true })).toHaveValue('4');

  await apiCall(page, 'POST', `/workouts/${draft}/discard`);
  const empty = await workout(page, raise.id, [{ reps: null, status: 'pending' }, { reps: null, status: 'pending' }], false);
  await page.goto(`/workout/${empty}`);
  const b2 = page.getByRole('region', { name: raise.name });
  await b2.getByRole('button', { name: '复制上组' }).click();
  await expect(b2.getByRole('status')).toHaveText('还没有可复制的组');
});

test('F4 plan row from a template switches to any exercise through the searchable picker', async ({ page }) => {
  const plan = (await apiCall(page, 'GET', '/plans/current')).body;
  const day = plan.days.find((d: any) => d.exercises.length);
  const row = day.exercises[0];
  const lib = (await apiCall<any[]>(page, 'GET', '/exercises')).body;
  const outside = lib.find((e) => e.available && e.id !== row.exerciseId && e.measure === 'reps' && !row.alternatives.some((a: any) => a.exerciseId === e.id));
  restore.push(() => apiCall(page, 'PATCH', `/plan-exercises/${row.id}`, { exerciseId: row.exerciseId, targetSets: row.targetSets, repMin: row.repMin, repMax: row.repMax, restSec: row.restSec }));

  await page.goto('/plan');
  const region = page.getByRole('region', { name: day.name.length === 1 ? `${day.name}日` : day.name });
  await region.getByRole('button', { name: '编辑' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: `动作：${row.exerciseName}` }).click();
  await page.getByRole('searchbox', { name: '搜索动作' }).fill(outside.name);
  const list = page.getByTestId('exercise-picker');
  await expect(list.locator('[data-group="results"]')).toBeVisible();
  await list.locator(`[data-exercise-id="${outside.id}"]`).click();
  await expect(dlg.getByRole('button', { name: `动作：${outside.name}` })).toBeVisible();
  await noHorizontalScroll(page);
  await dlg.getByRole('button', { name: '保存' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(region).toContainText(outside.name);
});

test('F4 in-workout 替换动作 uses the same picker', async ({ page }) => {
  const raise = await byCode(page, 'db_lateral_raise');
  const curl = await byCode(page, 'db_curl');
  const draft = await workout(page, raise.id, [{ reps: null, status: 'pending' }], false);
  await page.goto(`/workout/${draft}`);
  await page.getByRole('button', { name: `${raise.name} 更多操作` }).click();
  await page.getByRole('button', { name: `替换动作：${raise.name}` }).click();
  await page.getByRole('searchbox', { name: '搜索动作' }).fill(curl.name);
  await page.getByTestId('exercise-picker').locator(`[data-exercise-id="${curl.id}"]`).click();
  await expect(page.getByRole('region', { name: curl.name })).toBeVisible();
});

test('F3 rename a built-in: new name everywhere, 原名 shown, search by original, duplicate refused, restore', async ({ page }) => {
  const press = await byCode(page, 'machine_chest_press');
  const original = press.originalName ?? press.name;
  restore.push(() => apiCall(page, 'PATCH', `/exercises/${press.id}`, { name: original }));
  const curl = await byCode(page, 'db_curl');

  await page.goto(`/exercises/${press.id}`);
  await page.getByRole('button', { name: '改名' }).click();
  await page.getByLabel('新名称').fill(curl.name);
  await page.getByRole('button', { name: '保存名称' }).click();
  await expect(page.getByRole('alert')).toContainText('已有同名动作');
  await page.getByRole('button', { name: '取消改名' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.getByRole('button', { name: '改名' }).click();
  await page.getByLabel('新名称').fill('推胸机E2E');
  await page.getByRole('button', { name: '保存名称' }).click();
  await expect(page.getByRole('heading', { name: '推胸机E2E', level: 1 })).toBeVisible();
  await expect(page.getByTestId('original-name')).toHaveText(`原名：${original}`);
  await noHorizontalScroll(page);

  // A new workout uses the new name; the library search finds it by the original name.
  const draft = await workout(page, press.id, [{ reps: null, status: 'pending' }], false);
  await page.goto(`/workout/${draft}`);
  await expect(page.getByRole('region', { name: '推胸机E2E' })).toBeVisible();
  await apiCall(page, 'POST', `/workouts/${draft}/discard`);
  await page.goto('/exercises');
  await page.getByRole('searchbox').or(page.getByPlaceholder(/搜索/)).first().fill(original);
  await expect(page.getByText('推胸机E2E').first()).toBeVisible();

  await page.goto(`/exercises/${press.id}`);
  await page.getByRole('button', { name: '恢复原名' }).click();
  await expect(page.getByRole('heading', { name: original, level: 1 })).toBeVisible();
  await expect(page.getByTestId('original-name')).toHaveCount(0);
});
