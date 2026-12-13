import { expect, test, type Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// S06 gate, end to end: test-made local media registered with the deployer CLI and played in the native player;
// GIF shown only on request; allowlisted embed loads only after a click (stubbed, no real third-party traffic);
// plain links open the original site; missing file / load failure / pending have explicit states; teaching from
// the workout keeps the draft; two equal creators, saved videos, links, copy-as-plan; malicious URL + XSS;
// no horizontal scroll. Everything the test adds is hidden/deleted/archived afterwards.
const USER = 'YSG';
const PASS = process.env.E2E_PASSWORD ?? 'e2e-fixture-password';
const PERSIST = '.wrangler/e2e';
const CONFIG = 'dist/gym_trace_app/wrangler.e2e.json';
const GIF_1PX = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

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
const exByCode = async (page: Page, code: string) => (await apiCall(page, 'GET', '/exercises')).body.find((e: any) => e.code === code);

/** Deployer CLI against the e2e server's local D1 + simulated private bucket. */
function register(file: string, exercise: string, extra: string[] = []) {
  const r = spawnSync(process.execPath, ['scripts/media-register.mjs', '--file', file, '--exercise', exercise, '--license', 'S06 测试自制素材（无第三方内容）', '--author', 'e2e', '--local', '--persist-to', PERSIST, '-c', CONFIG, ...extra], { encoding: 'utf8' });
  expect(r.status, r.stderr || r.stdout).toBe(0);
  return JSON.parse(r.stdout.trim().split('\n').pop()!) as { id: string; key: string };
}

/** A 1.5 s WebM made in the browser from a canvas (test-made material). */
async function makeWebm(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    const ctx = c.getContext('2d')!;
    const rec = new MediaRecorder(c.captureStream(15), { mimeType: 'video/webm;codecs=vp8' });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    let f = 0;
    const draw = () => {
      ctx.fillStyle = f % 2 ? '#285a43' : '#f6f7f4';
      ctx.fillRect(0, 0, 160, 90);
      ctx.fillStyle = '#202722';
      ctx.fillText('S06 test ' + f++, 10, 50);
    };
    draw();
    const iv = setInterval(draw, 66);
    rec.start(250);
    await new Promise((r) => setTimeout(r, 1500));
    const stopped = new Promise((r) => (rec.onstop = r));
    rec.stop();
    await stopped;
    clearInterval(iv);
    const buf = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  });
  return Buffer.from(b64, 'base64');
}

const cleanup: { media: string[]; videos: string[]; plans: string[]; workouts: string[] } = { media: [], videos: [], plans: [], workouts: [] };
test.afterEach(async ({ page }) => {
  if (!page.url().startsWith('http')) return;
  for (const id of cleanup.media.splice(0)) await apiCall(page, 'PATCH', `/media/${id}`, { archived: true });
  for (const id of cleanup.videos.splice(0)) await apiCall(page, 'DELETE', `/saved-videos/${id}`);
  for (const id of cleanup.plans.splice(0)) await apiCall(page, 'PATCH', `/plans/${id}`, { archived: true });
  for (const id of cleanup.workouts.splice(0)) await apiCall(page, 'POST', `/workouts/${id}/discard`);
  const creators = (await apiCall(page, 'GET', '/creators')).body ?? [];
  for (const [i, c] of creators.entries()) await apiCall(page, 'PATCH', `/creators/${c.id}`, { name: i === 0 ? '博主 A' : '博主 B', note: '抖音分享短链接（预置）。昵称、头像与训练方法未核实，可自行编辑。' });
});

test('S06 teaching media (390 px): local video + GIF, embed on click, link, pending, missing, load failure, XSS', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  // Third-party players are stubbed: no request ever leaves for the real site.
  let thirdParty = 0;
  await page.route('https://www.youtube-nocookie.com/**', (r) => {
    thirdParty++;
    return r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>stub player</title><p>stub player</p>' });
  });
  await login(page);
  const dir = mkdtempSync(join(tmpdir(), 's06-media-'));
  try {
    const webm = join(dir, 'clip.webm');
    writeFileSync(webm, await makeWebm(page));
    const gif = join(dir, 'dot.gif');
    writeFileSync(gif, Buffer.from(GIF_1PX, 'base64'));
    const fake = join(dir, 'fake.webm');
    writeFileSync(fake, '<svg onload=alert(1)>');
    // CLI refuses a non-video file (magic bytes) and an SVG extension.
    expect(spawnSync(process.execPath, ['scripts/media-register.mjs', '--file', fake, '--exercise', 'db_curl', '--license', 'x', '--local', '--persist-to', PERSIST, '-c', CONFIG], { encoding: 'utf8' }).status).not.toBe(0);
    const v = register(webm, 'db_curl', ['--title', '哑铃弯举（测试自制）']);
    const g = register(gif, 'reverse_pec_deck', ['--title', '反向飞鸟动画（测试自制）']);
    // Different bytes → its own storage key (keys are content hashes), so deleting it leaves the others intact.
    const other = join(dir, 'clip2.webm');
    writeFileSync(other, Buffer.concat([await makeWebm(page), Buffer.from([0])]));
    const missing = register(other, 'lying_leg_curl', ['--title', '腿弯举（文件将被删除）']);
    cleanup.media.push(v.id, g.id, missing.id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const curl = await exByCode(page, 'db_curl');
  await page.goto(`/exercises/${curl.id}`);
  const teach = page.getByRole('region', { name: '教学' });
  const video = teach.locator('video');
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute('controls', '');
  await expect(video).toHaveAttribute('preload', 'none'); // nothing loads before the user plays
  await expect(teach).toContainText('已授权素材');
  await expect(teach).toContainText('授权：S06 测试自制素材');
  // Native player is operable: play → time advances → pause.
  await video.evaluate((el: HTMLVideoElement) => el.play());
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.1);
  await video.evaluate((el: HTMLVideoElement) => el.pause());
  expect(await video.evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
  await page.screenshot({ path: 'test-results/s06-local-video-390.png' });

  // Load failure → explicit message, no crash; the rest of the page still works.
  await page.route('**/api/v1/media/*/file', (r) => r.abort());
  await page.reload();
  await page.getByRole('region', { name: '教学' }).locator('video').evaluate((el: HTMLVideoElement) => el.play().catch(() => undefined));
  await expect(page.getByRole('region', { name: '教学' })).toContainText('视频加载失败');
  await expect(page.getByRole('heading', { name: '动作要点' })).toBeVisible();
  await page.unroute('**/api/v1/media/*/file');

  // GIF: hidden until asked, can be hidden again.
  const rpd = await exByCode(page, 'reverse_pec_deck');
  await page.goto(`/exercises/${rpd.id}`);
  const gteach = page.getByRole('region', { name: '教学' });
  await expect(gteach.getByText('动画默认不播放。')).toBeVisible();
  await expect(gteach.locator('img')).toHaveCount(0);
  await gteach.getByRole('button', { name: '显示动画' }).click();
  await expect(gteach.locator('img')).toBeVisible();
  await gteach.getByRole('button', { name: '隐藏动画' }).click();
  await expect(gteach.locator('img')).toHaveCount(0);

  // Missing file (e.g. after a restore on a new deployment) → 待补, no player.
  const llc = await exByCode(page, 'lying_leg_curl');
  const rows = (await apiCall(page, 'GET', `/exercises/${llc.id}/media`)).body;
  expect(rows.teachingStatus).toBe('available');
  const del = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'r2', 'object', 'delete', `gym-trace-media/${(await keyOf(llc.id))}`, '--local', '--persist-to', PERSIST, '-c', CONFIG], { encoding: 'utf8' });
  expect(del.status, del.stderr).toBe(0);
  await page.goto(`/exercises/${llc.id}`);
  const mteach = page.getByRole('region', { name: '教学' });
  await expect(mteach).toContainText('教学素材缺失（待补）');
  await expect(mteach).toContainText('教学待补');
  await expect(mteach.locator('video')).toHaveCount(0);

  // Pending: plain empty state + general resource that is NOT presented as this exercise's teaching.
  const legExt = await exByCode(page, 'seated_leg_extension');
  await page.goto(`/exercises/${legExt.id}`);
  const pteach = page.getByRole('region', { name: '教学' });
  await expect(pteach.getByText('还没有这个动作的教学视频或动画')).toBeVisible();
  await expect(pteach.getByRole('link', { name: /通用动作库检索.*非本动作专属/ })).toHaveAttribute('href', 'https://www.muscleandstrength.com/exercises/all.html');
  await expect(pteach.locator('video, iframe, img')).toHaveCount(0);
  // Malicious URL through the UI → refused.
  await pteach.getByLabel('教学链接（http/https）').fill('javascript:alert(1)');
  await pteach.getByRole('button', { name: '添加教学链接' }).click();
  await expect(pteach).toContainText('链接无效');
  // Allowlisted embed: only a poster until clicked, then the (stubbed) privacy-mode player; original link kept.
  await pteach.getByLabel('教学链接（http/https）').fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await pteach.getByLabel('标题（可选）').fill('<img src=x onerror="window.__xss=1">');
  await pteach.getByRole('button', { name: '添加教学链接' }).click();
  await expect(pteach.getByRole('button', { name: '播放 YouTube 视频' })).toBeVisible();
  await expect(pteach).toContainText('用户提供 · 未核实');
  expect(thirdParty).toBe(0);
  await expect(pteach.locator('iframe')).toHaveCount(0);
  await pteach.getByRole('button', { name: '播放 YouTube 视频' }).click();
  const frame = pteach.locator('iframe');
  await expect(frame).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  await expect(frame).toHaveAttribute('sandbox', /allow-scripts/);
  await expect.poll(() => thirdParty).toBeGreaterThan(0);
  await expect(pteach.getByRole('link', { name: '原站' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await expect(pteach.getByText('<img src=x onerror="window.__xss=1">')).toBeVisible(); // shown as text
  expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
  // Plain link (Douyin) → opens the original site, never embedded; mark page checked.
  await pteach.getByLabel('教学链接（http/https）').fill('https://v.douyin.com/pMy6z_9020Q/');
  await pteach.getByRole('button', { name: '添加教学链接' }).click();
  const dy = pteach.getByRole('listitem').filter({ hasText: 'douyin.com' });
  await expect(dy.getByRole('link', { name: '在原站打开' })).toHaveAttribute('target', '_blank');
  await expect(dy.getByRole('link', { name: '在原站打开' })).toHaveAttribute('rel', /noopener/);
  await dy.getByRole('button', { name: '标记页面已检查' }).click();
  await expect(pteach.getByRole('listitem').filter({ hasText: 'douyin.com' })).toContainText('页面已检查');
  for (const m of (await apiCall(page, 'GET', `/exercises/${legExt.id}/media`)).body.items) cleanup.media.push(m.id);

  // Preset: the page-checked original-site link of incline dumbbell press.
  const inc = await exByCode(page, 'incline_db_press');
  await page.goto(`/exercises/${inc.id}`);
  const iteach = page.getByRole('region', { name: '教学' });
  await expect(iteach.getByRole('link', { name: '在原站打开' })).toHaveAttribute('href', 'https://www.muscleandstrength.com/exercises/incline-dumbbell-bench-press.html');
  await expect(iteach).toContainText('页面已检查');
  await expect(iteach).toContainText('未验证视频播放与授权');

  // CSP lists exactly the allowlisted frame origins.
  const csp = (await page.request.get('/')).headers()['content-security-policy'];
  expect(csp).toContain('frame-src https://www.youtube-nocookie.com https://player.bilibili.com;');
  expect(csp).toContain("media-src 'self'");
});

async function keyOf(exerciseId: string): Promise<string> {
  // The API never exposes the storage key: read it the way the deployer would (local D1).
  const r = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'DB', '--local', '--persist-to', PERSIST, '-c', CONFIG, '--json', '--command', `SELECT asset_path FROM exercise_media WHERE exercise_id = '${exerciseId}' AND provider = 'local' AND archived_at IS NULL`], { encoding: 'utf8' });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout.slice(r.stdout.indexOf('[')))[0].results[0].asset_path;
}

test('S06 teaching from the workout keeps the draft (390 px)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const active = (await apiCall(page, 'GET', '/workouts/active')).body.draft;
  if (active) await apiCall(page, 'POST', `/workouts/${active.id}/discard`);
  const ppl = (await apiCall(page, 'GET', '/plans/current')).body;
  const w = await apiCall(page, 'POST', '/workouts', { id: crypto.randomUUID(), planDayId: ppl.days[0].id });
  expect(w.status).toBe(201);
  cleanup.workouts.push(w.body.id);
  await page.goto(`/workout/${w.body.id}`);
  const first = page.getByRole('region', { name: w.body.exercises[0].name });
  await first.getByLabel('第1组 次数', { exact: true }).fill('11');
  await first.getByRole('button', { name: `${w.body.exercises[0].name} 教学` }).click();
  const sheet = page.getByRole('dialog', { name: `${w.body.exercises[0].name} · 教学` });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('region', { name: '教学' })).toBeVisible();
  await noHorizontalScroll(page);
  await sheet.getByRole('button', { name: '返回训练' }).click();
  await expect(sheet).toBeHidden();
  await expect(first.getByLabel('第1组 次数', { exact: true })).toHaveValue('11');
  await expect(page).toHaveURL(new RegExp(`/workout/${w.body.id}$`));
});

test('S06 creators (390 px): two equal presets, save + link + filter + copy-as-plan, edit, delete', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.getByRole('link', { name: '动作' }).last().click();
  await page.getByRole('link', { name: '博主收藏' }).click();
  await expect(page.getByRole('heading', { name: '博主收藏', level: 1 })).toBeVisible();
  const a = page.getByRole('listitem', { name: '博主 A', exact: true });
  const b = page.getByRole('listitem', { name: '博主 B', exact: true });
  const [ba, bb] = [await a.boundingBox(), await b.boundingBox()];
  expect(Math.abs(ba!.width - bb!.width)).toBeLessThan(1);
  expect(Math.abs(ba!.height - bb!.height)).toBeLessThan(1);
  expect(Math.abs(ba!.y - bb!.y)).toBeLessThan(1); // side by side, no ranking
  await expect(a.getByRole('link', { name: '抖音主页' })).toHaveAttribute('href', 'https://v.douyin.com/pMy6z_9020Q/');
  await expect(b.getByRole('link', { name: '抖音主页' })).toHaveAttribute('href', 'https://v.douyin.com/N7y8cp0j4SY/');
  await expect(a.getByRole('link', { name: '抖音主页' })).toHaveAttribute('rel', /noopener/);
  await expect(a).toContainText('未核实');

  // Save a video for B with tags, note and two exercises (one needs an unconfirmed bench).
  await page.getByRole('button', { name: '添加视频链接' }).click();
  const form = page.getByRole('region', { name: '添加视频链接' });
  await form.getByLabel('视频链接（http/https）').fill('https://v.douyin.com/s06test/');
  await form.getByLabel('博主').selectOption({ label: '博主 B' });
  await form.getByLabel('标题（可选，自己写）').fill('S06 背部视频');
  await form.getByLabel('标签（逗号分隔，最多 10 个）').fill('背，下拉');
  await form.getByLabel('笔记').fill('肩胛先下沉');
  const lat = await exByCode(page, 'lat_pulldown');
  const inc = await exByCode(page, 'incline_db_press');
  await form.getByLabel('选择要关联的动作').selectOption(lat.id);
  await form.getByRole('button', { name: '关联', exact: true }).click();
  await form.getByLabel('选择要关联的动作').selectOption(inc.id);
  await form.getByRole('button', { name: '关联', exact: true }).click();
  await form.getByRole('button', { name: '保存' }).click();
  const item = page.getByRole('listitem', { name: 'S06 背部视频' });
  await expect(item).toContainText('抖音 · 博主 B');
  await expect(item).toContainText('肩胛先下沉');
  await expect(item.getByRole('list', { name: '标签' })).toContainText('下拉');
  await expect(item).toContainText('上斜哑铃卧推（器械未确认）');
  await expect(item.getByRole('link', { name: '在原站打开' })).toHaveAttribute('href', 'https://v.douyin.com/s06test/');
  cleanup.videos.push(...(await apiCall(page, 'GET', '/saved-videos')).body.map((v: any) => v.id));
  await expect(b).toContainText('1 条收藏');
  await expect(a).toContainText('0 条收藏');
  // Filter by creator.
  await a.getByRole('button', { name: '只看此博主' }).click();
  await expect(page.getByRole('listitem', { name: 'S06 背部视频' })).toHaveCount(0);
  await a.getByRole('button', { name: '显示全部' }).click();
  await expect(item).toBeVisible();

  // Copy as plan: the unconfirmed exercise cannot be chosen; the new plan is editable and not activated.
  const before = (await apiCall(page, 'GET', '/plans/current')).body.id;
  await item.getByRole('button', { name: '复制为计划' }).click();
  const dlg = page.getByRole('dialog', { name: '复制为可编辑计划' });
  await expect(dlg.getByRole('checkbox', { name: /高位下拉/ })).toBeChecked();
  await expect(dlg.getByRole('checkbox', { name: /上斜哑铃卧推/ })).toBeDisabled();
  await expect(dlg).toContainText('器械未确认，不能加入');
  await dlg.getByLabel('计划名称').fill('S06 视频计划');
  await dlg.getByRole('button', { name: '创建计划' }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}$/);
  const planId = page.url().split('/').pop()!;
  cleanup.plans.push(planId);
  await expect(page.getByText('S06 视频计划').first()).toBeVisible();
  await expect(page.getByText('高位下拉').first()).toBeVisible();
  expect((await apiCall(page, 'GET', '/plans/current')).body.id).toBe(before);

  // Edit creator + video, then delete the video.
  await page.goto('/collections');
  await page.getByRole('button', { name: '编辑 博主 B' }).click();
  const ce = page.getByRole('dialog', { name: '编辑 博主 B' });
  await ce.getByLabel('名称').fill('我关注的 B');
  await ce.getByRole('button', { name: '保存' }).click();
  await expect(page.getByRole('listitem', { name: '我关注的 B', exact: true })).toBeVisible();
  await page.getByRole('listitem', { name: 'S06 背部视频' }).getByRole('button', { name: '编辑' }).click();
  const ve = page.getByRole('dialog', { name: '编辑收藏' });
  await ve.getByLabel('视频链接（http/https）').fill('javascript:alert(1)');
  await ve.getByRole('button', { name: '保存' }).click();
  await expect(ve).toContainText('链接无效');
  await ve.getByLabel('视频链接（http/https）').fill('https://v.douyin.com/s06test2/');
  await ve.getByRole('button', { name: '取消关联 上斜哑铃卧推' }).click();
  await ve.getByRole('button', { name: '保存' }).click();
  await expect(page.getByRole('listitem', { name: 'S06 背部视频' })).not.toContainText('上斜哑铃卧推');
  await page.getByRole('listitem', { name: 'S06 背部视频' }).getByRole('button', { name: '删除' }).click();
  await page.getByRole('dialog', { name: '删除这条收藏？' }).getByRole('button', { name: '删除' }).click();
  await expect(page.getByRole('listitem', { name: 'S06 背部视频' })).toHaveCount(0);
  await noHorizontalScroll(page);
});

for (const width of [320, 1280]) {
  test(`S06 no horizontal scroll at ${width} px: collections, exercise detail with teaching`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await login(page);
    await page.goto('/collections');
    await expect(page.getByRole('heading', { name: '博主收藏', level: 1 })).toBeVisible();
    await noHorizontalScroll(page);
    for (const code of ['incline_db_press', 'seated_leg_extension']) {
      const e = await exByCode(page, code);
      await page.goto(`/exercises/${e.id}`);
      await expect(page.getByRole('region', { name: '教学' })).toBeVisible();
      await noHorizontalScroll(page);
    }
    await page.screenshot({ path: `test-results/s06-detail-${width}.png`, fullPage: true });
  });
}
