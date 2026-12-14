import { beforeEach, describe, expect, it } from 'vitest';
import { EXERCISES } from '../src/training/catalog';
import { LIBRARY } from '../src/training/library';
import { ASSET_PATH_RE, assetExt, classifyUrl, cleanHttpUrl } from '../src/media/urls';
import { call, client, env, resetTraining } from './helpers';

// S06 gate (backend): teaching media states (pending / provided_unverified / page_checked / authorized_asset),
// allowlisted embeds derived server-side, malicious URL / embed / XSS / path traversal rejected, private local
// assets served only to the session owner (fixed type, Range, missing file → pending), two equal preset
// creators with nothing invented, saved videos + exercise links + copy-as-plan with equipment confirmation,
// backup v3 round trip + v2 upgrade + malicious backup rejection.

type C = Awaited<ReturnType<typeof client>>;
const uuid = () => crypto.randomUUID();
const exId = (code: string) => EXERCISES.find((e) => e.code === code)!.id;
const INCLINE = exId('incline_db_press');
const PULLDOWN = exId('lat_pulldown');
const CURL = exId('db_curl');

const userId = async () => (await env.DB.prepare('SELECT id FROM users LIMIT 1').first<{ id: string }>())!.id;
/** What scripts/media-register.mjs does: object in the private bucket + an authorized_asset row. */
async function registerAsset(path: string, bytes: Uint8Array, exerciseId = CURL) {
  const id = uuid();
  await env.MEDIA!.put(path, bytes);
  await env.DB.prepare(
    `INSERT INTO exercise_media (id, user_id, exercise_id, provider, asset_path, asset_sha256, asset_bytes, title, author, license, verification_status, verified_at, created_at, updated_at)
     VALUES (?, ?, ?, 'local', ?, ?, ?, '测试自制', 'e2e', '测试自制素材', 'authorized_asset', 1, 1, 1)`,
  )
    .bind(id, await userId(), exerciseId, path, 'a'.repeat(64), bytes.length)
    .run();
  return id;
}
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...Array.from({ length: 60 }, (_, i) => i)]);

beforeEach(async () => {
  await resetTraining();
});

describe('S06 URL rules (pure)', () => {
  it('accepts only clean http/https URLs', () => {
    expect(cleanHttpUrl('https://v.douyin.com/pMy6z_9020Q/')).toBe('https://v.douyin.com/pMy6z_9020Q/');
    expect(cleanHttpUrl('  http://example.com/a?b=1  ')).toBe('http://example.com/a?b=1');
    for (const bad of [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:x',
      'file:///etc/passwd',
      'ftp://example.com/x',
      '//example.com/x',
      '/relative',
      'https://user:pw@example.com/',
      'https://example.com/"><script>alert(1)</script>',
      "https://example.com/'onerror='x",
      'https://exa mple.com/',
      'https://example.com/\u0000',
      'https://localhost/',
      'https://' + 'a'.repeat(2050) + '.com',
      '',
    ]) {
      expect(cleanHttpUrl(bad), bad).toBeNull();
    }
  });

  it('derives embeds only for allowlisted video URLs', () => {
    const yt = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ';
    expect(classifyUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({ provider: 'youtube', embedUrl: yt });
    expect(classifyUrl('https://youtu.be/dQw4w9WgXcQ')).toEqual({ provider: 'youtube', embedUrl: yt });
    expect(classifyUrl('https://m.youtube.com/shorts/dQw4w9WgXcQ').embedUrl).toBe(yt);
    expect(classifyUrl('https://www.bilibili.com/video/BV1xx411c7mD')).toEqual({ provider: 'bilibili', embedUrl: 'https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&autoplay=0' });
    for (const link of [
      'https://v.douyin.com/N7y8cp0j4SY/',
      'https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
      'https://evil.example/?u=https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/watch?v=short',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ"onload',
      'https://www.muscleandstrength.com/exercises/all.html',
    ]) {
      expect(classifyUrl(link).provider, link).toBe('link');
    }
  });

  it('asset paths are a flat key in media/ with an allowed video/GIF extension', () => {
    expect(assetExt('media/incline-press_01.webm')).toBe('webm');
    expect(assetExt('media/a.mp4')).toBe('mp4');
    expect(assetExt('media/a.gif')).toBe('gif');
    for (const bad of ['media/../secret.mp4', '../media/a.mp4', '/media/a.mp4', 'media/sub/a.mp4', 'media/a.svg', 'media/a.html', 'media/a.mp4.html', 'media/A.mp4', 'media/.mp4', 'other/a.mp4', 'media\\a.mp4', 'media/a.mp4%00']) {
      expect(ASSET_PATH_RE.test(bad), bad).toBe(false);
    }
  });
});

describe('S06 teaching media API', () => {
  it('preset: incline press has the page-checked original-site link; others are pending; nothing is resurrected', async () => {
    const c = await client();
    const inc = await c.get(`/exercises/${INCLINE}/media`);
    expect(inc.status).toBe(200);
    expect(inc.body.teachingStatus).toBe('available');
    expect(inc.body.items).toHaveLength(1);
    expect(inc.body.items[0]).toMatchObject({
      provider: 'link',
      sourceUrl: 'https://www.muscleandstrength.com/exercises/incline-dumbbell-bench-press.html',
      embedUrl: null,
      mediaType: 'page',
      verificationStatus: 'page_checked',
      verifiedAt: Date.UTC(2026, 11, 13),
      preset: true,
      license: null,
      fileUrl: null,
    });
    // Every other built-in starts pending (no invented links).
    for (const e of EXERCISES.filter((x) => x.code !== 'incline_db_press')) {
      const r = await c.get(`/exercises/${e.id}/media`);
      expect(r.body, e.code).toMatchObject({ teachingStatus: 'pending', items: [] });
    }
    // Hiding the preset sticks (seeding never re-creates it).
    const hid = await c.patch(`/media/${inc.body.items[0].id}`, { archived: true });
    expect(hid.status).toBe(200);
    expect((await c.get(`/exercises/${INCLINE}/media`)).body).toMatchObject({ teachingStatus: 'pending', items: [] });
    expect((await c.get(`/exercises/${INCLINE}/media?archived=1`)).body.items).toHaveLength(1);
    expect((await c.get(`/exercises/${uuid()}/media`)).status).toBe(404);
  });

  it('user links: stored as provided_unverified, embeds derived from the allowlist, malicious input rejected', async () => {
    const c = await client();
    const add = (url: string, extra: Record<string, unknown> = {}) => c.post(`/exercises/${PULLDOWN}/media`, { id: uuid(), url, ...extra });
    const dy = await add('https://v.douyin.com/pMy6z_9020Q/', { title: '<img src=x onerror=alert(1)>' });
    expect(dy.status, JSON.stringify(dy.body)).toBe(200);
    expect(dy.body.items[0]).toMatchObject({ provider: 'link', embedUrl: null, verificationStatus: 'provided_unverified', verifiedAt: null, title: '<img src=x onerror=alert(1)>' });
    const yt = await add('https://youtu.be/dQw4w9WgXcQ');
    expect(yt.body.items.find((m: any) => m.provider === 'youtube')).toMatchObject({ embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', mediaType: 'video', verificationStatus: 'provided_unverified' });
    for (const bad of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'https://x.example/"><script>', 'ftp://x.example/a']) {
      const r = await add(bad);
      expect(r.status, bad).toBe(422);
      expect(r.body.error).toBe('bad_url');
    }
    // The client can never supply an embed URL, asset path or status.
    expect((await add('https://x.example/a', { embedUrl: 'https://evil.example/' })).status).toBe(400);
    expect((await add('https://x.example/a', { assetPath: 'media/a.mp4' })).status).toBe(400);
    expect((await add('https://x.example/a', { verificationStatus: 'authorized_asset' })).status).toBe(400);
    // Idempotent by id.
    const id = uuid();
    await c.post(`/exercises/${PULLDOWN}/media`, { id, url: 'https://x.example/one' });
    await c.post(`/exercises/${PULLDOWN}/media`, { id, url: 'https://x.example/one' });
    const list = (await c.get(`/exercises/${PULLDOWN}/media`)).body.items;
    expect(list.filter((m: any) => m.id === id)).toHaveLength(1);
    // Page checked is the user's own statement with a timestamp; authorized_asset cannot be set by the API.
    const chk = await c.patch(`/media/${id}`, { status: 'page_checked' });
    expect(chk.body).toMatchObject({ verificationStatus: 'page_checked' });
    expect(chk.body.verifiedAt).toBeGreaterThan(0);
    expect((await c.patch(`/media/${id}`, { status: 'provided_unverified' })).body.verifiedAt).toBeNull();
    expect((await c.patch(`/media/${id}`, { status: 'authorized_asset' })).status).toBe(400);
    // Auth: anonymous 401, missing CSRF 403.
    expect((await call(`/api/v1/exercises/${PULLDOWN}/media`)).status).toBe(401);
    expect((await call(`/api/v1/exercises/${PULLDOWN}/media`, { method: 'POST', cookie: c.cookie, epoch: c.epoch, body: { id: uuid(), url: 'https://x.example/' } })).status).toBe(403);
  });

  it('local assets: served to the owner only, fixed type + nosniff, Range, missing file → pending, traversal refused', async () => {
    const c = await client();
    const id = await registerAsset('media/s06-test.webm', WEBM);
    const list = (await c.get(`/exercises/${CURL}/media`)).body;
    expect(list.teachingStatus).toBe('available');
    expect(list.items[0]).toMatchObject({ provider: 'local', mediaType: 'video', fileStatus: 'ok', fileUrl: `/api/v1/media/${id}/file`, verificationStatus: 'authorized_asset', license: '测试自制素材' });
    expect(JSON.stringify(list)).not.toContain('media/s06-test.webm'); // the storage key is not exposed

    const full = await call(`/api/v1/media/${id}/file`, { cookie: c.cookie });
    expect(full.status).toBe(200);
    expect(full.headers.get('Content-Type')).toBe('video/webm');
    expect(full.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(full.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect(full.headers.get('Accept-Ranges')).toBe('bytes');
    expect(new Uint8Array(await full.arrayBuffer())).toEqual(WEBM);
    const rangeRes = await fetchWithRange(c.cookie, id, 'bytes=4-9');
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('Content-Range')).toBe(`bytes 4-9/${WEBM.length}`);
    expect(new Uint8Array(await rangeRes.arrayBuffer())).toEqual(WEBM.slice(4, 10));
    expect((await fetchWithRange(c.cookie, id, 'bytes=9999-')).status).toBe(416);

    // Owner only.
    expect((await call(`/api/v1/media/${id}/file`)).status).toBe(401);
    expect((await call(`/api/v1/media/${uuid()}/file`, { cookie: c.cookie })).status).toBe(404);
    expect((await call(`/api/v1/media/not-a-uuid/file`, { cookie: c.cookie })).status).toBe(404);
    // Its status cannot be changed through the API.
    expect((await c.patch(`/media/${id}`, { status: 'page_checked' })).status).toBe(422);

    // File missing (e.g. after restoring on a new deployment) → pending, file 404, no crash.
    await env.MEDIA!.delete('media/s06-test.webm');
    const gone = (await c.get(`/exercises/${CURL}/media`)).body;
    expect(gone.teachingStatus).toBe('pending');
    expect(gone.items[0].fileStatus).toBe('missing');
    const g = await call(`/api/v1/media/${id}/file`, { cookie: c.cookie });
    expect(g.status).toBe(404);
    expect((await g.json<any>()).error).toBe('media_missing');

    // A row whose key escapes media/ or has a dangerous type is never served, even if such an object exists.
    for (const p of ['media/../secret.mp4', 'media/evil.svg', 'media/page.html']) {
      const bad = await registerAsset(p, new TextEncoder().encode('<svg onload=alert(1)>'));
      const r = await call(`/api/v1/media/${bad}/file`, { cookie: c.cookie });
      expect(r.status, p).toBe(404);
      expect((await r.json<any>()).error).toBe('media_invalid');
    }
  });
});

async function fetchWithRange(cookie: string, id: string, range: string) {
  const { default: app } = await import('../src/index');
  const { createExecutionContext, waitOnExecutionContext } = await import('cloudflare:test');
  const ctx = createExecutionContext();
  const res = await app.fetch(new Request(`http://localhost/api/v1/media/${id}/file`, { headers: { Cookie: cookie, Range: range, 'CF-Connecting-IP': '203.0.113.9' } }), env as never, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe('S06 creators + saved videos', () => {
  it('two preset creators of equal standing, nothing invented, editable and never reset', async () => {
    const c = await client();
    const list = (await c.get('/creators')).body;
    expect(list).toHaveLength(2);
    expect(list.map((x: any) => [x.name, x.profileUrl, x.preset])).toEqual([
      ['博主 A', 'https://v.douyin.com/pMy6z_9020Q/', true],
      ['博主 B', 'https://v.douyin.com/N7y8cp0j4SY/', true],
    ]);
    // Same shape for both: no ranking / weight / avatar / method fields.
    expect(Object.keys(list[0]).sort()).toEqual(Object.keys(list[1]).sort());
    expect(Object.keys(list[0]).sort()).toEqual(['id', 'name', 'note', 'preset', 'profileUrl', 'videoCount']);
    const e = await c.patch(`/creators/${list[1].id}`, { name: '我关注的 B', note: '练背' });
    expect(e.body).toMatchObject({ name: '我关注的 B', note: '练背', profileUrl: 'https://v.douyin.com/N7y8cp0j4SY/' });
    expect((await c.patch(`/creators/${list[1].id}`, { profileUrl: 'javascript:alert(1)' })).status).toBe(422);
    const again = (await c.get('/creators')).body;
    expect(again).toHaveLength(2);
    expect(again[1].name).toBe('我关注的 B');
  });

  it('save videos with tags/notes/exercises, filter by creator, edit links, copy confirmed exercises into an editable plan', async () => {
    const c = await client();
    const [a, b] = (await c.get('/creators')).body;
    const vid = uuid();
    const r = await c.post('/saved-videos', { id: vid, url: 'https://v.douyin.com/abc123/', creatorId: b.id, title: '背部训练', tags: ['背', '背', '下拉'], note: '注意肩胛', exerciseIds: [PULLDOWN, INCLINE] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ creatorId: b.id, site: '抖音', tags: ['背', '下拉'], note: '注意肩胛' });
    expect(r.body.exercises.map((x: any) => [x.exerciseId, x.available])).toEqual([
      [PULLDOWN, true],
      [INCLINE, false], // adjustable bench not confirmed yet
    ]);
    await c.post('/saved-videos', { id: uuid(), url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', creatorId: a.id });
    expect((await c.get(`/saved-videos?creatorId=${b.id}`)).body.map((v: any) => v.id)).toEqual([vid]);
    expect((await c.get('/saved-videos')).body).toHaveLength(2);
    expect((await c.get('/creators')).body.map((x: any) => x.videoCount)).toEqual([1, 1]);
    // Bad input.
    expect((await c.post('/saved-videos', { id: uuid(), url: 'javascript:alert(1)' })).status).toBe(422);
    expect((await c.post('/saved-videos', { id: uuid(), url: 'https://x.example/', creatorId: uuid() })).status).toBe(422);
    expect((await c.post('/saved-videos', { id: uuid(), url: 'https://x.example/', exerciseIds: [uuid()] })).status).toBe(422);

    // Copy as plan: an unconfirmed-equipment exercise is refused with its name; the confirmed subset works.
    const blocked = await c.post(`/saved-videos/${vid}/plan`, { planId: uuid(), exerciseIds: [PULLDOWN, INCLINE] });
    expect(blocked.status).toBe(422);
    expect(blocked.body).toMatchObject({ error: 'equipment_unavailable', exerciseIds: [INCLINE] });
    const before = (await c.get('/plans/current')).body;
    const planId = uuid();
    const made = await c.post(`/saved-videos/${vid}/plan`, { planId, exerciseIds: [PULLDOWN] });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect((await c.post(`/saved-videos/${vid}/plan`, { planId, exerciseIds: [PULLDOWN] })).body.planId).toBe(planId); // idempotent
    const plan = (await c.get(`/plans/${planId}`)).body;
    expect(plan).toMatchObject({ name: '背部训练', isActive: false });
    expect(plan.days).toHaveLength(1);
    expect(plan.days[0].exercises.map((x: any) => [x.exerciseId, x.targetSets])).toEqual([[PULLDOWN, LIBRARY.lat_pulldown.rec[0]]]); // library recommendation, nothing invented
    expect((await c.get('/plans/current')).body.id).toBe(before.id); // not switched automatically
    // Editable like any custom plan.
    expect((await c.patch(`/plans/${planId}`, { name: '我的背部计划' })).status).toBe(200);

    // Replace links; delete removes the video and its links.
    const p = await c.patch(`/saved-videos/${vid}`, { exerciseIds: [CURL], tags: ['手臂'] });
    expect(p.body.exercises.map((x: any) => x.exerciseId)).toEqual([CURL]);
    expect((await c.del(`/saved-videos/${vid}`)).status).toBe(200);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM video_exercise_links WHERE video_id = ?').bind(vid).first<{ n: number }>())!.n).toBe(0);
    expect((await c.get(`/saved-videos?creatorId=${b.id}`)).body).toEqual([]);
  });
});

describe('S06 backup', () => {
  async function richAccount(c: C) {
    const [, b] = (await c.get('/creators')).body;
    await c.patch(`/creators/${b.id}`, { note: '练背' });
    await c.post(`/exercises/${PULLDOWN}/media`, { id: uuid(), url: 'https://youtu.be/dQw4w9WgXcQ', title: '下拉' });
    await c.post('/saved-videos', { id: uuid(), url: 'https://v.douyin.com/abc123/', creatorId: b.id, tags: ['背'], exerciseIds: [PULLDOWN] });
    await registerAsset('media/s06-backup.webm', WEBM);
    await c.get(`/exercises/${INCLINE}/media`);
  }

  it('round trip covers media metadata (incl. asset path/sha256 manifest) and favourites; missing files degrade', async () => {
    const c = await client();
    await richAccount(c);
    const exp = (await c.get('/backup/export')).body;
    expect(exp.schemaVersion).toBe(4);
    expect(exp.data.creators).toHaveLength(2);
    expect(exp.data.saved_videos).toHaveLength(1);
    expect(exp.data.video_exercise_links).toHaveLength(1);
    expect(exp.data.exercise_media.map((m: any) => m.provider).sort()).toEqual(['link', 'local', 'youtube']);
    const local = exp.data.exercise_media.find((m: any) => m.provider === 'local');
    expect(local).toMatchObject({ asset_path: 'media/s06-backup.webm', asset_sha256: 'a'.repeat(64), asset_bytes: WEBM.length });
    // Change things, restore, compare.
    await c.post('/saved-videos', { id: uuid(), url: 'https://x.example/later' });
    const r = await c.post('/backup/import', { confirm: true, backup: exp });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    c.setEpoch(r.body.epoch);
    expect((await c.get('/backup/export')).body.data).toEqual(exp.data);
    // The JSON never carries the file: without the object the restored entry shows as missing/pending.
    await env.MEDIA!.delete('media/s06-backup.webm');
    expect((await c.get(`/exercises/${CURL}/media`)).body).toMatchObject({ teachingStatus: 'pending', items: [{ fileStatus: 'missing' }] });
    await env.MEDIA!.put('media/s06-backup.webm', WEBM);
    expect((await c.get(`/exercises/${CURL}/media`)).body.teachingStatus).toBe('available');
  });

  it('a v2 backup is upgraded (no media; presets re-seeded on use); malicious media rows are rejected', async () => {
    const c = await client();
    await richAccount(c);
    const exp = (await c.get('/backup/export')).body;
    const v2 = structuredClone(exp);
    v2.schemaVersion = 2;
    for (const t of ['exercise_media', 'creators', 'saved_videos', 'video_exercise_links']) delete v2.data[t];
    const r = await c.post('/backup/import', { confirm: true, backup: v2 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    c.setEpoch(r.body.epoch);
    expect((await c.get('/saved-videos')).body).toEqual([]);
    expect((await c.get('/creators')).body.map((x: any) => x.name)).toEqual(['博主 A', '博主 B']);
    expect((await c.get(`/exercises/${INCLINE}/media`)).body.items[0].verificationStatus).toBe('page_checked');

    const cases: [string, (d: any) => void][] = [
      ['javascript URL', (d) => (d.saved_videos[0].url = 'javascript:alert(1)')],
      ['data URL media', (d) => (d.exercise_media.find((m: any) => m.provider === 'youtube').source_url = 'data:text/html,<script>alert(1)</script>')],
      ['foreign embed', (d) => (d.exercise_media.find((m: any) => m.provider === 'youtube').embed_url = 'https://evil.example/embed')],
      ['link claims embed', (d) => (d.exercise_media.find((m: any) => m.provider === 'youtube').provider = 'link')],
      ['path traversal', (d) => (d.exercise_media.find((m: any) => m.provider === 'local').asset_path = 'media/../../secret.mp4')],
      ['svg asset', (d) => (d.exercise_media.find((m: any) => m.provider === 'local').asset_path = 'media/x.svg')],
      ['link as authorized', (d) => (d.exercise_media.find((m: any) => m.provider === 'link').verification_status = 'authorized_asset')],
      ['bad creator ref', (d) => (d.saved_videos[0].creator_id = crypto.randomUUID())],
      ['bad link ref', (d) => (d.video_exercise_links[0].exercise_id = crypto.randomUUID())],
      ['creator javascript', (d) => (d.creators[0].profile_url = 'javascript:alert(1)')],
    ];
    for (const [label, mutate] of cases) {
      const bad = structuredClone(exp);
      mutate(bad.data);
      const pv = await c.post('/backup/import/preview', { backup: bad });
      expect(pv.status, label).toBe(422);
    }
  });
});
