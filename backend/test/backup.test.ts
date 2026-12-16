import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { csvText, restoreBackup } from '../src/backup/service';
import { localDateOf } from '../src/training/service';
import { call, client, resetTraining } from './helpers';

type C = Awaited<ReturnType<typeof client>>;
const uuid = () => crypto.randomUUID();
const daysAgo = (n: number) => localDateOf(Date.now() - n * 86400000, 'Asia/Singapore');

/** Starts the plan day with this key, completes every set (+ one warm-up on the first exercise) and finishes. */
async function doStrength(c: C, dayKey: string, notes: string | null = null) {
  const p = (await c.get('/plans/current')).body;
  const r = await c.post('/workouts', { id: uuid(), planDayId: p.days.find((d: any) => d.dayKey === dayKey).id });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  let w = r.body;
  for (const e of w.exercises) {
    for (const s of e.sets) {
      const lvl = e.weightMode === 'machine_display' && e.scale !== 'kg';
      Object.assign(s, { weightKg: lvl || e.weightMode === 'bodyweight' ? null : 12.5, level: lvl ? 5 : null, reps: 10, status: 'completed', completedAt: Date.now(), notes });
    }
  }
  const first = w.exercises[0];
  const wid = uuid();
  first.sets.unshift({ ...first.sets[0], id: wid, groupId: wid, setType: 'warmup', setIndex: 0 });
  first.sets.forEach((s: any, i: number) => (s.setIndex = i));
  const body = { baseRevision: w.revision, localDate: w.localDate, notes: null, exercises: w.exercises.map((e: any) => ({ id: e.id, exerciseId: e.exerciseId, position: e.position, skipped: e.skipped, notes: e.notes, targetSets: e.targetSets, repMin: e.repMin, repMax: e.repMax, restSec: e.restSec, sets: e.sets })) };
  const saved = await c.put(`/workouts/${w.id}`, body);
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  w = saved.body;
  const f = await c.post(`/workouts/${w.id}/finish`, { requestId: uuid(), baseRevision: w.revision });
  expect(f.status, JSON.stringify(f.body)).toBe(200);
  return f.body.workout;
}

async function linkedCardio(c: C, strengthId: string, notes: string | null) {
  const s = await c.post('/cardio', { id: uuid(), type: 'treadmill_run', strengthSessionId: strengthId, backfill: true, localDate: daysAgo(0) });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  const k = s.body;
  const saved = await c.put(`/cardio/${k.id}`, {
    baseRevision: k.revision, type: k.type, localDate: k.localDate, targetSeconds: k.targetSeconds, activeSeconds: 1800, distanceKm: 4,
    inclinePercent: -1.5, resistance: null, avgHr: 140, deviceKcal: 250, effort: 6, machineNo: '3', notes,
    timer: { startedAt: null, pausedAt: null, pausedMs: 0, endedAt: null },
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const f = await c.post(`/cardio/${k.id}/finish`, { requestId: uuid(), baseRevision: saved.body.revision });
  expect(f.status, JSON.stringify(f.body)).toBe(200);
  return f.body.cardio;
}

/** A realistic account: edited equipment, two finished plan days (pointer moved), linked cardio, offers, focus, settings. */
async function seedRealData(c: C) {
  const eq = (await c.get('/equipment')).body.find((x: any) => x.code === 'chest_press_machine');
  expect((await c.patch(`/equipment/${eq.id}`, { scale: 'kg', machineNo: '7', seatSetting: '4' })).status).toBe(200);
  expect((await c.put('/settings/cardio', { targetMinutes: 35 })).status).toBe(200);
  const push = await doStrength(c, 'push', '=HYPERLINK("http://x")');
  await doStrength(c, 'pull');
  await linkedCardio(c, push.id, '+1 formula? @SUM(A1)');
  const series = (await c.get('/analytics/strength/series')).body;
  expect((await c.put('/settings/focus', { key: series[0].key })).status).toBe(200);
  return { push };
}

async function exportFile(c: C) {
  const r = await call('/api/v1/backup/export', { cookie: c.cookie });
  expect(r.status).toBe(200);
  expect(r.headers.get('Content-Disposition')).toMatch(/attachment; filename="replog-backup-\d{4}-\d{2}-\d{2}\.json"/);
  expect(r.headers.get('Cache-Control')).toBe('no-store');
  const text = await r.text();
  return { text, json: JSON.parse(text) };
}
const importReq = (c: C, backup: unknown, o: { confirm?: boolean; epoch?: number } = {}) =>
  call('/api/v1/backup/import', { method: 'POST', cookie: c.cookie, csrf: c.csrfToken, epoch: o.epoch ?? c.epoch, body: { confirm: o.confirm ?? true, backup } });
const previewReq = (c: C, backup: unknown) => call('/api/v1/backup/import/preview', { method: 'POST', cookie: c.cookie, csrf: c.csrfToken, epoch: c.epoch, body: { backup } });
const bodyOf = async (r: Response) => JSON.parse(await r.text());

/** Wipes ALL business data of the account (an empty test database for that user). */
async function wipe() {
  await resetTraining();
  await env.DB.prepare('DELETE FROM exercises WHERE user_id IS NOT NULL').run();
}

beforeEach(async () => {
  await wipe();
  await env.DB.prepare('UPDATE data_state SET lock_until = NULL').run();
});

describe('S04 JSON backup', () => {
  it('exports every business entity, settings incl. focus, and no credentials or sessions', async () => {
    const c = await client();
    await seedRealData(c);
    const { text, json } = await exportFile(c);
    expect(json).toMatchObject({ format: 'replog-backup', schemaVersion: 5, app: 'gym-trace-app' }); // S07 + kcal removal: v5
    expect(json.data.settings).toMatchObject({ cardio_target_sec: 2100, timezone: 'Asia/Singapore' });
    expect(json.data.settings.focus_series).toBeTruthy();
    for (const t of ['equipment_profiles', 'plans', 'plan_days', 'plan_day_exercises', 'workout_sessions', 'workout_exercises', 'workout_sets', 'cardio_sessions', 'cardio_offers']) {
      expect(json.data[t].length, t).toBeGreaterThan(0);
      expect(json.counts[t]).toBe(json.data[t].length);
    }
    // No account, credential, session or log data; no user ids.
    expect(text).not.toContain(env.APP_PASSWORD!);
    expect(text).not.toContain(env.SESSION_SECRET!);
    expect(text).not.toContain(c.cookie.split('=')[1]);
    expect(text).not.toContain(c.csrfToken);
    for (const banned of ['token_hash', 'credential_fp', 'password', 'auth_sessions', 'login_failures', 'user_id', 'ip_key']) expect(text).not.toContain(banned);
  });

  it('restores into an empty database with equal entities and snapshots; importing the same file again does not duplicate', async () => {
    const c = await client();
    await seedRealData(c);
    const before = (await exportFile(c)).json;
    const historyBefore = (await c.get(`/workouts?from=${daysAgo(30)}&to=${daysAgo(0)}`)).body;
    expect(historyBefore.length).toBe(2);
    const homeBefore = (await c.get('/analytics/home')).body;

    await wipe();
    expect((await exportFile(c)).json.data.workout_sets).toHaveLength(0);

    const pv = await previewReq(c, before);
    expect(pv.status).toBe(200);
    const p = await bodyOf(pv);
    expect(p.incoming.workout_sets).toBe(before.data.workout_sets.length);
    expect(p.blockers).toEqual([]);

    const r = await importReq(c, before);
    expect(r.status, await r.clone().text()).toBe(200);
    const res = await bodyOf(r);
    expect(res.epoch).toBe(c.epoch + 1);
    c.setEpoch(res.epoch);

    const after = (await exportFile(c)).json;
    expect(after.data).toEqual(before.data);
    expect((await c.get(`/workouts?from=${daysAgo(30)}&to=${daysAgo(0)}`)).body).toEqual(historyBefore);
    expect((await c.get('/analytics/home')).body).toEqual(homeBefore);

    // Same file again: replaced, not duplicated.
    const again = await importReq(c, before);
    expect(again.status).toBe(200);
    c.setEpoch((await bodyOf(again)).epoch);
    expect((await exportFile(c)).json.data).toEqual(before.data);
    // The restored app keeps working (writes with the new epoch).
    expect((await c.put('/settings/cardio', { targetMinutes: 30 })).status).toBe(200);
  });

  it('rejects bad files with nothing changed: not JSON, not a backup, unknown version, broken references, bad values, duplicate UUIDs', async () => {
    const c = await client();
    await seedRealData(c);
    const good = (await exportFile(c)).json;
    const snapshot = JSON.stringify(good.data);

    const notJson = await call('/api/v1/backup/import', { method: 'POST', cookie: c.cookie, csrf: c.csrfToken, epoch: c.epoch, raw: '{"confirm":true,"backup":' });
    expect(notJson.status).toBe(400);
    expect((await importReq(c, { hello: 1 })).status).toBe(422);
    const v2 = await importReq(c, { ...good, schemaVersion: 6 }); // newer than this build (v5)
    expect(v2.status).toBe(422);
    expect((await bodyOf(v2)).error).toBe('unsupported_version');

    const clone = () => structuredClone(good);
    const fk = clone();
    fk.data.workout_sets[0].workout_exercise_id = uuid();
    const neg = clone();
    neg.data.workout_sets[1].weight_g = -5;
    const dup = clone();
    dup.data.workout_sessions.push({ ...dup.data.workout_sessions[0] });
    const nan = clone();
    nan.data.cardio_sessions[0].distance_m = 'NaN';
    const unknownCol = clone();
    unknownCol.data.plans[0].password = 'x';
    const pointer = clone();
    pointer.data.plans[0].next_day_position = 99;
    const twoDrafts = clone();
    twoDrafts.data.workout_sessions[0].status = 'draft';
    twoDrafts.data.workout_sessions[1].status = 'draft';
    const builtinClash = clone();
    builtinClash.data.exercises.push({ id: '0e000000-0000-4000-8000-000000000001', code: 'mine', name: 'x', aliases: '[]', primary_muscles: '[]', secondary_muscles: '[]', equipment_code: null, requires_code: null, weight_mode: 'bodyweight', default_load_multiplier: 1, archived_at: null });
    for (const [name, bad] of Object.entries({ fk, neg, dup, nan, unknownCol, pointer, twoDrafts, builtinClash })) {
      const r = await importReq(c, bad);
      expect(r.status, name).toBe(422);
      const b = await bodyOf(r);
      expect(b.error, name).toBe('invalid_backup');
      expect(b.issues.length, name).toBeGreaterThan(0);
    }
    const pv = await previewReq(c, fk);
    expect(pv.status).toBe(422);
    expect(JSON.stringify((await exportFile(c)).json.data)).toBe(snapshot);
    // Rejections never bump the epoch: the same client still writes.
    expect((await c.put('/settings/cardio', { targetMinutes: 35 })).status).toBe(200);
  });

  it('a failure inside the restore transaction rolls everything back (fault injection)', async () => {
    const c = await client();
    await seedRealData(c);
    const good = (await exportFile(c)).json;
    const other = structuredClone(good);
    other.data.workout_sets = [];
    other.data.workout_exercises = [];
    const userId = (await env.DB.prepare('SELECT id FROM users').first<{ id: string }>())!.id;
    await expect(restoreBackup(env, userId, other, c.epoch, Date.now(), { injectFault: true })).rejects.toMatchObject({ code: 'restore_failed' });
    const after = (await exportFile(c)).json;
    expect(after.data).toEqual(good.data);
    const st = await env.DB.prepare('SELECT epoch, lock_until FROM data_state WHERE user_id = ?').bind(userId).first<{ epoch: number; lock_until: number | null }>();
    expect(st!.lock_until).toBeNull(); // unlocked again
  });

  it('old-epoch writes, writes without an epoch and writes during a restore are rejected; reads still work', async () => {
    const stale = await client();
    await seedRealData(stale);
    const backup = (await exportFile(stale)).json;
    const fresh = await client();
    const r = await importReq(fresh, backup);
    expect(r.status).toBe(200);
    // The other device still sends the old epoch.
    const w = await stale.put('/settings/cardio', { targetMinutes: 50 });
    expect(w.status).toBe(409);
    expect(w.body.error).toBe('stale_epoch');
    const noHeader = await call('/api/v1/settings/cardio', { method: 'PUT', cookie: stale.cookie, csrf: stale.csrfToken, body: { targetMinutes: 50 } });
    expect(noHeader.status).toBe(409);
    expect((await stale.get('/settings/cardio')).status).toBe(200);
    // After a refresh (new session data) the device writes again.
    const s = await bodyOf(await call('/api/v1/auth/session', { cookie: stale.cookie }));
    expect(s.dataEpoch).toBe(stale.epoch + 1);
    stale.setEpoch(s.dataEpoch);
    expect((await stale.put('/settings/cardio', { targetMinutes: 50 })).status).toBe(200);

    // During a running restore every business write (even with the right epoch) waits for it.
    const userId = (await env.DB.prepare('SELECT id FROM users').first<{ id: string }>())!.id;
    const running = restoreBackup(env, userId, backup, stale.epoch, Date.now(), { graceMs: 400 });
    for (let i = 0; i < 50; i++) {
      const st = await env.DB.prepare('SELECT lock_until FROM data_state WHERE user_id = ?').bind(userId).first<{ lock_until: number | null }>();
      if (st?.lock_until) break;
      await new Promise((ok) => setTimeout(ok, 10));
    }
    const during = await call('/api/v1/settings/cardio', { method: 'PUT', cookie: stale.cookie, csrf: stale.csrfToken, epoch: stale.epoch + 1, body: { targetMinutes: 55 } });
    expect(during.status).toBe(409);
    expect((await bodyOf(during)).error).toBe('restore_in_progress');
    const concurrent = await importReq(stale, backup, { epoch: stale.epoch + 1 });
    expect(concurrent.status).toBe(409);
    expect((await stale.get(`/workouts?from=${daysAgo(30)}&to=${daysAgo(0)}`)).status).toBe(200);
    await running;
    stale.setEpoch(stale.epoch + 1);
    expect((await stale.put('/settings/cardio', { targetMinutes: 55 })).status).toBe(200);
    // Logout is never blocked by the epoch.
    expect((await call('/api/v1/auth/logout', { method: 'POST', cookie: fresh.cookie, csrf: fresh.csrfToken })).status).toBe(204);
  });

  it('live server drafts block the import until handled; confirm, session, CSRF and size are enforced', async () => {
    const c = await client();
    await seedRealData(c);
    const backup = (await exportFile(c)).json;
    const p = (await c.get('/plans/current')).body;
    const d = await c.post('/workouts', { id: uuid(), planDayId: p.days[0].id });
    expect(d.status).toBe(201);
    const pv = await bodyOf(await previewReq(c, backup));
    expect(pv.blockers.length).toBe(1);
    const blocked = await importReq(c, backup);
    expect(blocked.status).toBe(409);
    expect((await bodyOf(blocked)).error).toBe('drafts_pending');
    expect((await c.post(`/workouts/${d.body.id}/discard`)).status).toBe(204);

    expect((await importReq(c, backup, { confirm: false })).status).toBe(400);
    expect((await call('/api/v1/backup/import', { method: 'POST', body: { confirm: true, backup } })).status).toBe(401);
    expect((await call('/api/v1/backup/import', { method: 'POST', cookie: c.cookie, epoch: c.epoch, body: { confirm: true, backup } })).status).toBe(403);
    expect((await call('/api/v1/backup/export')).status).toBe(401);
    const huge = await call('/api/v1/backup/import/preview', { method: 'POST', cookie: c.cookie, csrf: c.csrfToken, epoch: c.epoch, raw: JSON.stringify({ backup: { pad: 'x'.repeat(9 * 1024 * 1024) } }) });
    expect(huge.status).toBe(422);
    expect((await bodyOf(huge)).error).toBe('too_large');
  });

  it('keeps a downloadable restore point of the data as it was before the import', async () => {
    const c = await client();
    await seedRealData(c);
    const before = (await exportFile(c)).json;
    const empty = structuredClone(before);
    for (const k of Object.keys(empty.data)) if (k !== 'settings') empty.data[k] = [];
    const r = await importReq(c, empty);
    expect(r.status).toBe(200);
    const { restorePointId, epoch } = await bodyOf(r);
    c.setEpoch(epoch);
    expect((await exportFile(c)).json.data.workout_sets).toHaveLength(0);
    const list = (await c.get('/backup/restore-points')).body;
    expect(list[0].id).toBe(restorePointId);
    const dl = await call(`/api/v1/backup/restore-points/${restorePointId}`, { cookie: c.cookie });
    expect(dl.status).toBe(200);
    expect(dl.headers.get('Content-Disposition')).toContain('attachment');
    const point = JSON.parse(await dl.text());
    expect(point.data).toEqual(before.data);
    // And it can be imported back.
    const back = await importReq(c, point);
    expect(back.status).toBe(200);
    c.setEpoch((await bodyOf(back)).epoch);
    expect((await exportFile(c)).json.data).toEqual(before.data);
  });
});

describe('S04 CSV export', () => {
  it('csvText neutralises formulas and quotes text', () => {
    expect(csvText('=1+1')).toBe(`"'=1+1"`);
    expect(csvText('+1')).toBe(`"'+1"`);
    expect(csvText('-2')).toBe(`"'-2"`);
    expect(csvText('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(csvText('\tx')).toBe(`"'\tx"`);
    expect(csvText('say "hi", ok')).toBe(`"say ""hi"", ok"`);
    expect(csvText(null)).toBe('');
  });

  it('strength and cardio CSV: BOM, units, set types, status, formula-safe notes, date filter, deleted excluded', async () => {
    const c = await client();
    const { push } = await seedRealData(c);
    const s = await call('/api/v1/export/strength.csv', { cookie: c.cookie });
    expect(s.status).toBe(200);
    expect(s.headers.get('Content-Type')).toContain('text/csv');
    expect(s.headers.get('Content-Disposition')).toContain('attachment');
    const buf = new Uint8Array(await s.arrayBuffer());
    expect([...buf.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(buf.slice(3));
    const lines = text.trim().split('\r\n');
    expect(lines[0]).toContain('"重量(kg)"');
    expect(lines.some((l) => l.includes('"热身"'))).toBe(true);
    expect(lines.some((l) => l.includes('"正式"') && l.includes('"已完成"'))).toBe(true);
    expect(text).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(text).not.toMatch(/(^|,)"=/m);
    expect(lines.some((l) => l.includes(',12.5,'))).toBe(true);

    const k = await call('/api/v1/export/cardio.csv', { cookie: c.cookie });
    const ktext = new TextDecoder().decode(new Uint8Array(await k.arrayBuffer()).slice(3));
    const kl = ktext.trim().split('\r\n');
    expect(kl).toHaveLength(2);
    expect(kl[1]).toContain('"跑步机跑步"');
    expect(kl[1]).toContain(',30,4,8,"7:30",-1.5,');
    expect(kl[1]).toContain(`"'+1 formula? @SUM(A1)"`);

    // Date filter and deleted sessions.
    const none = await call(`/api/v1/export/strength.csv?from=${daysAgo(30)}&to=${daysAgo(10)}`, { cookie: c.cookie });
    expect((await none.text()).trim().split('\r\n')).toHaveLength(1);
    expect((await call('/api/v1/export/strength.csv?from=2026-13-01', { cookie: c.cookie })).status).toBe(400);
    const allBefore = (await (await call('/api/v1/export/strength.csv', { cookie: c.cookie })).text()).trim().split('\r\n').length;
    expect((await c.del(`/workouts/${push.id}`)).status).toBe(204);
    const allAfter = (await (await call('/api/v1/export/strength.csv', { cookie: c.cookie })).text()).trim().split('\r\n').length;
    expect(allAfter).toBeLessThan(allBefore);
    expect((await call('/api/v1/export/cardio.csv')).status).toBe(401);
  });
});

describe('S04 production transport and headers', () => {
  const prod = () => ({ ...env, APP_ENV: 'production' });
  const fetchProd = async (url: string, init: RequestInit = {}) => {
    const { createExecutionContext, waitOnExecutionContext } = await import('cloudflare:test');
    const app = (await import('../src/index')).default;
    const ctx = createExecutionContext();
    const res = await app.fetch(new Request(url, init), prod() as never, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  };
  it('production API: plain HTTP GET is redirected to HTTPS, plain HTTP writes are refused; HTTPS works with security headers', async () => {
    const r = await fetchProd('http://app.example/api/v1/health', { redirect: 'manual' });
    expect(r.status).toBe(308);
    expect(r.headers.get('Location')).toBe('https://app.example/api/v1/health');
    const w = await fetchProd('http://app.example/api/v1/auth/login', { method: 'POST', headers: { Origin: 'http://app.example', 'Content-Type': 'application/json' }, body: '{}' });
    expect(w.status).toBe(403);
    const ok = await fetchProd('https://app.example/api/v1/health');
    expect(ok.status).toBe(200);
    for (const [h, v] of [['Cache-Control', 'no-store'], ['X-Content-Type-Options', 'nosniff'], ['X-Frame-Options', 'DENY'], ['Strict-Transport-Security', 'max-age=31536000'], ['Referrer-Policy', 'same-origin']]) expect(ok.headers.get(h), h).toBe(v);
    expect(ok.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
  });
  it('production login sets a __Host- Secure HttpOnly SameSite=Lax cookie', async () => {
    const r = await fetchProd('https://app.example/api/v1/auth/login', {
      method: 'POST',
      headers: { Origin: 'https://app.example', 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.7' },
      body: JSON.stringify({ username: env.APP_USERNAME, password: env.APP_PASSWORD }),
    });
    expect(r.status).toBe(200);
    const cookie = r.headers.getSetCookie().join(';');
    expect(cookie).toMatch(/^__Host-gt_session=/);
    for (const part of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax']) expect(cookie).toContain(part);
    expect(cookie).not.toMatch(/Domain=/i);
  });
});
