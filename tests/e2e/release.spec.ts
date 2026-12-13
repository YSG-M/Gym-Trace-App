import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';

// S04 gate (local): backup → restore on a phone, CSV, stale epoch, local-draft blockers, PWA offline shell
// with an existing draft, reconnect sync + conflict, update prompt. The spec restores the data it found at the end.
const USER = 'YSG';
const PASS = process.env.E2E_PASSWORD ?? 'e2e-fixture-password';
let original: unknown = null; // the e2e database as the earlier specs left it
let draftId: string | null = null;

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
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(new Date());

async function cardio(page: Page, minutes: number, notes: string) {
  const id = crypto.randomUUID();
  const s = await apiCall(page, 'POST', '/cardio', { id, type: 'treadmill_walk', backfill: true, localDate: today() });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  const k = s.body;
  const saved = await apiCall(page, 'PUT', `/cardio/${id}`, {
    baseRevision: k.revision, type: k.type, localDate: k.localDate, targetSeconds: k.targetSeconds, activeSeconds: minutes * 60, distanceKm: 2,
    inclinePercent: null, resistance: null, avgHr: null, deviceKcal: null, effort: null, machineNo: null, notes,
    timer: { startedAt: null, pausedAt: null, pausedMs: 0, endedAt: null },
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect((await apiCall(page, 'POST', `/cardio/${id}/finish`, { requestId: crypto.randomUUID(), baseRevision: saved.body.revision })).status).toBe(200);
  return id;
}
async function download(page: Page, name: string | RegExp) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name }).first().click()]);
  return { name: dl.suggestedFilename(), bytes: readFileSync((await dl.path())!) };
}

test.describe.configure({ mode: 'serial' });

test('S04 gate: export, CSV, restore with preview + confirmation, restore point, stale tab, local-draft blocker (390 px)', async ({ page, context }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  original = (await apiCall(page, 'GET', '/backup/export')).body;

  const keepId = await cardio(page, 25, '=cmd|"/c calc"!A1');
  await page.getByRole('link', { name: '设置' }).first().click();
  await page.getByRole('link', { name: '数据与备份' }).click();
  await expect(page.getByRole('heading', { name: '数据与备份' })).toBeVisible();
  await noHorizontalScroll(page);

  // Full JSON backup: has the record, no credentials.
  const backup = await download(page, '下载完整备份');
  expect(backup.name).toMatch(/^replog-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const text = backup.bytes.toString('utf8');
  const json = JSON.parse(text);
  expect(json.data.cardio_sessions.some((c: any) => c.id === keepId)).toBe(true);
  expect(text).not.toContain(PASS);
  expect(text).not.toMatch(/token_hash|password|credential/);
  const backupPath = info.outputPath('backup.json');
  writeFileSync(backupPath, backup.bytes);

  // CSV: BOM + formula-safe notes, date range in the link.
  await page.getByLabel('开始日期').fill(today());
  await page.getByLabel('结束日期').fill(today());
  await expect(page.getByRole('link', { name: '有氧 CSV' })).toHaveAttribute('href', `/api/v1/export/cardio.csv?from=${today()}&to=${today()}`);
  const csv = await download(page, '有氧 CSV');
  expect([...csv.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(csv.bytes.toString('utf8')).toContain(`"'=cmd|""/c calc""!A1"`);
  const strength = await download(page, '力量逐组 CSV');
  expect(strength.bytes.toString('utf8').split('\r\n')[0]).toContain('重量(kg)');

  // A second tab stays open on the old data (another device).
  const other = await context.newPage();
  await other.setViewportSize({ width: 390, height: 844 });
  await other.goto('/settings');
  await expect(other.getByRole('heading', { name: '设置' })).toBeVisible();

  // Change data after the backup, then restore it.
  const extraId = await cardio(page, 10, 'after backup');
  await page.getByLabel('选择备份文件').setInputFiles(backupPath);
  const table = page.getByRole('table');
  await expect(table).toBeVisible();
  await expect(table.getByRole('row', { name: /有氧记录/ })).toContainText(String(json.data.cardio_sessions.length));
  await noHorizontalScroll(page);
  await page.getByRole('button', { name: '替换全部数据…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: '确认替换' })).toBeDisabled();
  await dialog.getByLabel('我已了解，当前数据会被替换').check();
  await dialog.getByRole('button', { name: '确认替换' }).click();
  await expect(page.getByText('恢复完成：数据已替换为备份内容。')).toBeVisible({ timeout: 15_000 });
  const after = (await apiCall(page, 'GET', '/backup/export')).body;
  expect(after.data).toEqual(json.data);
  expect(after.data.cardio_sessions.some((c: any) => c.id === extraId)).toBe(false);
  // Restore point = the data right before the restore (with the extra record), downloadable.
  await expect(page.getByRole('link', { name: /下载（\d+ KB）/ })).toHaveCount(1);
  const point = JSON.parse((await download(page, /下载（\d+ KB）/)).bytes.toString('utf8'));
  expect(point.data.cardio_sessions.some((c: any) => c.id === extraId)).toBe(true);

  // The old tab cannot write over the restored data: 409 → clear message, refresh fixes it.
  await other.getByLabel('建议有氧时长（分钟）').fill('45');
  await other.getByRole('button', { name: '保存' }).click();
  await expect(other.getByText('数据已在其他地方恢复备份')).toBeVisible();
  await other.getByRole('button', { name: '刷新页面' }).click();
  await expect(other.getByText('数据已在其他地方恢复备份')).toHaveCount(0);
  await other.close();

  // Unknown newer version: refused, nothing changed.
  const future = info.outputPath('future.json');
  writeFileSync(future, JSON.stringify({ ...json, schemaVersion: 99 }));
  await page.getByLabel('选择备份文件').setInputFiles(future);
  await expect(page.getByText(/备份来自更新版本/)).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);

  // Unsynced local draft edits block the import until handled (here: cleared from this device).
  await page.evaluate(
    (user) =>
      new Promise<void>((ok, fail) => {
        const req = indexedDB.open('replog', 1);
        req.onsuccess = () => {
          const t = req.result.transaction('drafts', 'readwrite');
          const id = crypto.randomUUID();
          t.objectStore('drafts').put({ key: `${user}:${id}`, username: user, workoutId: id, workout: { localDate: '2026-01-01' }, baseRevision: 1, editSeq: 2, syncedSeq: 1, timer: null, updatedAt: Date.now() });
          t.oncomplete = () => ok();
          t.onerror = () => fail(t.error);
        };
        req.onerror = () => fail(req.error);
      }),
    USER,
  );
  await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: '本机有 1 个草稿修改尚未同步' })).toBeVisible();
  await page.getByLabel('选择备份文件').setInputFiles(backupPath);
  await expect(page.getByText(/本机有 1 个训练草稿的修改尚未同步/)).toBeVisible();
  await expect(page.getByRole('button', { name: '替换全部数据…' })).toBeDisabled();
  await page.getByRole('button', { name: '清除本机数据' }).click();
  await expect(page.getByRole('dialog')).toContainText('1 个草稿有尚未同步的修改');
  await page.getByRole('dialog').getByRole('button', { name: '清除' }).click();
  await expect(page.getByText('已清除本机草稿和缓存的应用文件')).toBeVisible();

  // 320 px.
  await page.setViewportSize({ width: 320, height: 640 });
  await noHorizontalScroll(page);
  await page.screenshot({ path: 'test-results/screens/s04-data-320.png', fullPage: true });
});

test.describe('PWA (service worker enabled)', () => {
  test.use({ serviceWorkers: 'allow' });

  test('S04 gate: installable, offline app shell continues an existing draft, reconnect sync + conflict, update prompt', async ({ page, context }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);

    // Installability basics.
    const manifest = await (await page.request.get('/manifest.webmanifest')).json();
    expect(manifest).toMatchObject({ display: 'standalone', start_url: '/', lang: 'zh-CN' });
    expect(manifest.icons.map((i: any) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    for (const i of manifest.icons) expect((await page.request.get(i.src)).headers()['content-type']).toContain('image/png');
    const sw = await page.request.get('/sw.js');
    expect(sw.status()).toBe(200);
    expect(sw.headers()['cache-control']).toContain('no-cache');
    const precache = JSON.parse(/const PRECACHE = (\[.*\]);/.exec(await sw.text())![1]) as string[];
    expect(precache).toContain('/');
    expect(precache.some((p) => p.startsWith('/api'))).toBe(false);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    // Private API responses never land in the cache.
    const cached = await page.evaluate(async () => {
      const out: string[] = [];
      for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname);
      return out;
    });
    expect(cached).toContain('/');
    expect(cached.some((p) => p.startsWith('/api/'))).toBe(false);

    // A draft that exists on this device (opened once online).
    const plan = (await apiCall(page, 'GET', '/plans/current')).body;
    const wid = crypto.randomUUID();
    draftId = wid;
    expect((await apiCall(page, 'POST', '/workouts', { id: wid, planDayId: plan.days[0].id })).status).toBe(201);
    await page.goto(`/workout/${wid}`);
    const status = page.locator('[data-status]');
    await expect(status).toHaveAttribute('data-status', 'synced');

    // Offline: reopen the installed app → cached shell, offline banner, the draft continues locally.
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByTestId('offline-banner')).toBeVisible();
    const firstInput = page.getByTestId('set-row').first().locator('input').first();
    await firstInput.fill('7');
    await page.getByTestId('set-row').first().locator('input').nth(1).fill('8');
    await expect(status).toHaveAttribute('data-status', 'offline');
    // Home offline: only local drafts, no new workout, no formal finish.
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '离线' })).toBeVisible();
    await expect(page.getByRole('list', { name: '本机草稿' })).toContainText('有未同步修改');
    await expect(page.getByRole('button', { name: '开始训练' })).toHaveCount(0);
    await noHorizontalScroll(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await noHorizontalScroll(page);
    await page.screenshot({ path: 'test-results/screens/s04-offline-320.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('list', { name: '本机草稿' }).getByRole('link').first().click();
    await expect(page.getByTestId('offline-banner')).toBeVisible();
    await expect(firstInput).toHaveValue('7');

    // Meanwhile the server copy changed (another device) → on reconnect: account re-checked, conflict shown.
    const s = await (await page.request.get('/api/v1/auth/session')).json();
    const server = await (await page.request.get(`/api/v1/workouts/${wid}`)).json();
    const put = await page.request.put(`/api/v1/workouts/${wid}`, {
      headers: { 'X-CSRF-Token': s.csrfToken, 'X-Data-Epoch': String(s.dataEpoch), Origin: new URL(page.url()).origin },
      data: { baseRevision: server.revision, localDate: server.localDate, notes: 'other device', exercises: server.exercises.map((e: any) => ({ id: e.id, exerciseId: e.exerciseId, position: e.position, skipped: e.skipped, notes: e.notes, targetSets: e.targetSets, repMin: e.repMin, repMax: e.repMax, restSec: e.restSec, sets: e.sets })) },
    });
    expect(put.status()).toBe(200);
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByTestId('offline-banner')).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByRole('region', { name: '版本冲突' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: '用本机版本覆盖' }).click();
    await expect(status).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
    const synced = (await apiCall(page, 'GET', `/workouts/${wid}`)).body;
    const first = synced.exercises[0].sets[0];
    expect(first.weightKg === 7 || first.level === 7).toBe(true);
    expect(first.reps).toBe(8);

    // Update prompt: a new service worker version waits; it is never shown during a workout and never reloads by itself.
    // Simulates a new deploy: the server (wrangler dev serving dist/client) now has a different sw.js.
    const SW_FILE = 'dist/client/sw.js';
    const deployed = readFileSync(SW_FILE, 'utf8');
    writeFileSync(SW_FILE, deployed.replace(/const VERSION = '[^']+'/, "const VERSION = 'e2e-next'"));
    try {
      await expect
        .poll(
          async () =>
            page.evaluate(async () => {
              const reg = await navigator.serviceWorker.getRegistration();
              await reg?.update().catch(() => undefined);
              return !!reg?.waiting;
            }),
          { timeout: 30_000, intervals: [1000] },
        )
        .toBe(true);
    } finally {
      writeFileSync(SW_FILE, deployed);
    }
    await expect(page.getByTestId('update-prompt')).toHaveCount(0); // workout screen: no prompt
    await expect(firstInput).toHaveValue('7');
    await page.getByRole('link', { name: '返回首页（草稿保留）' }).click();
    await expect(page.getByTestId('update-prompt')).toBeVisible();
    await Promise.all([page.waitForEvent('load'), page.getByTestId('update-prompt').getByRole('button', { name: '更新' }).click()]);
    await expect.poll(() => page.evaluate(async () => (await caches.keys()).join(',')).catch(() => ''), { timeout: 15_000 }).toContain('replog-shell-e2e-next');
    await expect(page.getByRole('heading', { name: '训练', level: 1 })).toBeVisible();
    await page.goto(`/workout/${wid}`);
    await expect(firstInput).toHaveValue('7');
    await expect(status).toHaveAttribute('data-status', 'synced');

    expect((await apiCall(page, 'POST', `/workouts/${wid}/discard`)).status).toBe(204);
    draftId = null;
  });
});

// Always (also after a failure): discard the test draft and put the database back as the earlier specs left it.
test.afterAll(async ({ browser }) => {
  if (!original) return;
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await login(page);
  if (draftId) await apiCall(page, 'POST', `/workouts/${draftId}/discard`);
  const back = await apiCall(page, 'POST', '/backup/import', { confirm: true, backup: original });
  expect(back.status, JSON.stringify(back.body)).toBe(200);
  await ctx.close();
});
