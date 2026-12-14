// Body metrics (Docs/features/body-metrics.md): pure rules, API, backup v4.
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, dailyWeights, estimateActivity, sevenDayAverage } from '../src/body/compute';
import { localDateOf } from '../src/training/service';
import { call, client, env, resetTraining } from './helpers';

type C = Awaited<ReturnType<typeof client>>;
const uuid = () => crypto.randomUUID();
const today = () => localDateOf(Date.now(), 'Asia/Singapore');
const HOUR = 3600_000;

async function userId() {
  return (await env.DB.prepare('SELECT id FROM users LIMIT 1').first<{ id: string }>())!.id;
}
const addWeight = (c: C, localDate: string, weightKg: number, note: string | null = null) => c.post('/body/weights', { id: uuid(), localDate, weightKg, note });

/** Completed sessions written directly: the estimate only reads them. */
async function strengthRow(localDate: string, ms: number, isBackfill = false) {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO workout_sessions (id, user_id, local_date, timezone, started_at, ended_at, status, is_backfill, created_at, updated_at)
     VALUES (?, ?, ?, 'Asia/Singapore', ?, ?, 'completed', ?, ?, ?)`,
  )
    .bind(uuid(), await userId(), localDate, now - ms, now, isBackfill ? 1 : 0, now, now)
    .run();
}
async function cardioRow(localDate: string, type: string, activeSeconds: number, deviceKcal: number | null = null) {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO cardio_sessions (id, user_id, type, local_date, timezone, active_seconds, device_kcal, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'Asia/Singapore', ?, ?, 'completed', ?, ?)`,
  )
    .bind(uuid(), await userId(), type, localDate, activeSeconds, deviceKcal, now, now)
    .run();
}

describe('body metrics: pure rules', () => {
  it('7-day average: 70 and 72 on two days → 71, coverage 2/7; one day → none', () => {
    const d = '2026-12-10';
    const daily = dailyWeights([
      { id: 'a', localDate: addDays(d, -4), recordedAt: 1, weightG: 70000 },
      { id: 'b', localDate: d, recordedAt: 2, weightG: 72000 },
    ]);
    expect(sevenDayAverage(daily, d)).toEqual({ avgG: 71000, days: 2 });
    expect(sevenDayAverage(daily, addDays(d, -1))).toBeNull(); // only one day in that window
    expect(sevenDayAverage(daily, addDays(d, 3))).toBeNull(); // day -4 is now 7 days back: outside
  });

  it('the day value is the last entry of that day', () => {
    const daily = dailyWeights([
      { id: 'b', localDate: '2026-12-10', recordedAt: 5, weightG: 71000 },
      { id: 'a', localDate: '2026-12-10', recordedAt: 1, weightG: 70000 },
    ]);
    expect(daily.get('2026-12-10')).toBe(71000);
  });

  it('80 kg: 30 min treadmill run ≈ 320 kcal, plus 60 min strength ≈ 720 kcal; machine kcal wins; bad sessions not counted', () => {
    const run = { type: 'treadmill_run' as const, activeSeconds: 1800, deviceKcal: null };
    expect(estimateActivity(80000, [], [run]).totalKcal).toBe(320);
    expect(estimateActivity(80000, [{ startedAt: 0, endedAt: HOUR, isBackfill: false }], [run])).toEqual({ strengthKcal: 400, cardioKcal: 320, totalKcal: 720, uncounted: 0 });
    expect(estimateActivity(80000, [], [{ ...run, deviceKcal: 250 }]).totalKcal).toBe(250);
    const bad = estimateActivity(
      80000,
      [
        { startedAt: 0, endedAt: HOUR, isBackfill: true },
        { startedAt: 0, endedAt: null, isBackfill: false },
        { startedAt: 0, endedAt: 5 * HOUR, isBackfill: false },
      ],
      [{ type: 'cycle', activeSeconds: 0, deviceKcal: null }],
    );
    expect(bad).toEqual({ strengthKcal: 0, cardioKcal: 0, totalKcal: 0, uncounted: 4 });
  });
});

describe('body metrics: API', () => {
  beforeEach(resetTraining);
  beforeEach(async () => {
    await env.DB.prepare('DELETE FROM body_weights').run();
    await env.DB.prepare('DELETE FROM daily_activity_overrides').run();
  });

  it('profile: height and switch are saved; out-of-range height is rejected', async () => {
    const c = await client();
    expect((await c.get('/settings/profile')).body).toEqual({ heightCm: null, showBodyMetrics: true });
    expect((await c.put('/settings/profile', { heightCm: 178, showBodyMetrics: false })).status).toBe(200);
    expect((await c.get('/settings/profile')).body).toEqual({ heightCm: 178, showBodyMetrics: false });
    for (const heightCm of [300, 99, 170.5]) expect((await c.put('/settings/profile', { heightCm, showBodyMetrics: true })).status).toBe(400);
    expect((await c.get('/settings/profile')).body.heightCm).toBe(178);
  });

  it('weights: same-day last entry wins, edit and delete recompute; invalid values store nothing', async () => {
    const c = await client();
    const d = today();
    const a = await addWeight(c, d, 70);
    expect(a.status).toBe(201);
    const b = await addWeight(c, d, 71);
    expect((await c.get('/body/summary')).body.weight).toMatchObject({ latestKg: 71, latestDate: d });
    await c.del(`/body/weights/${b.body.id}`);
    expect((await c.get('/body/summary')).body.weight.latestKg).toBe(70);
    expect((await c.put(`/body/weights/${a.body.id}`, { localDate: d, weightKg: 69.5, note: '早上' })).body).toMatchObject({ weightKg: 69.5, note: '早上' });
    expect((await c.get('/body/summary')).body.weight.latestKg).toBe(69.5);
    for (const weightKg of [0, -1, 19.9, 300.1, 70.25]) expect((await addWeight(c, d, weightKg)).status).toBe(400);
    expect((await addWeight(c, addDays(d, 1), 70)).status).toBe(422); // future date
    expect((await c.get('/body/weights')).body).toHaveLength(1);
  });

  it('create is idempotent on the id; unknown ids are 404', async () => {
    const c = await client();
    const id = uuid();
    const input = { id, localDate: today(), weightKg: 80, note: null };
    expect((await c.post('/body/weights', input)).status).toBe(201);
    expect((await c.post('/body/weights', input)).status).toBe(200);
    expect((await c.get('/body/weights')).body).toHaveLength(1);
    expect((await c.del(`/body/weights/${uuid()}`)).status).toBe(404);
    expect((await c.put(`/body/weights/${uuid()}`, { localDate: today(), weightKg: 80, note: null })).status).toBe(404);
  });

  it('7-day average via the API: 70 and 72 → 71 over 2/7 days', async () => {
    const c = await client();
    const d = today();
    await addWeight(c, addDays(d, -2), 70);
    await addWeight(c, d, 72);
    expect((await c.get('/body/summary')).body.weight).toEqual({ latestKg: 72, latestDate: d, avg7Kg: 71, avg7Days: 2 });
  });

  it('activity: needs a weight, then estimates, override wins and can be cleared', async () => {
    const c = await client();
    const d = today();
    await cardioRow(d, 'treadmill_run', 1800);
    await strengthRow(d, HOUR);
    expect((await c.get('/body/summary')).body.activity).toMatchObject({ source: 'needs_weight', kcal: null });
    await addWeight(c, d, 80);
    expect((await c.get('/body/summary')).body.activity).toEqual({ source: 'estimate', kcal: 720, estimateKcal: 720, strengthKcal: 400, cardioKcal: 320, uncounted: 0 });
    const o = await c.put(`/body/activity/${d}`, { kcal: 500 });
    expect(o.body.activity).toMatchObject({ source: 'manual', kcal: 500, estimateKcal: 720 });
    expect((await c.put(`/body/activity/${d}`, { kcal: 10001 })).status).toBe(400);
    expect((await c.put(`/body/activity/${addDays(d, 1)}`, { kcal: 1 })).status).toBe(422);
    expect((await c.del(`/body/activity/${d}`)).body.activity).toMatchObject({ source: 'estimate', kcal: 720 });
  });

  it('back-filled strength is not estimated and is counted as uncounted', async () => {
    const c = await client();
    const d = today();
    await addWeight(c, d, 80);
    await strengthRow(d, HOUR, true);
    expect((await c.get('/body/summary')).body.activity).toMatchObject({ kcal: 0, uncounted: 1 });
  });

  it('trends: days without data are gaps (null), never 0', async () => {
    const c = await client();
    const d = today();
    await addWeight(c, addDays(d, -3), 80);
    await cardioRow(d, 'outdoor_walk', 3600);
    const t = (await c.get('/body/trends?days=7')).body;
    expect(t.weight).toHaveLength(7);
    expect(t.weight.find((x: any) => x.date === addDays(d, -3)).kg).toBe(80);
    expect(t.weight.find((x: any) => x.date === d).kg).toBeNull();
    expect(t.activity.find((x: any) => x.date === d)).toEqual({ date: d, kcal: 280, source: 'estimate' });
    expect(t.activity.find((x: any) => x.date === addDays(d, -1)).kcal).toBeNull();
    expect((await c.get('/body/trends?days=8')).status).toBe(400);
  });

  it('requires a session', async () => {
    expect((await call('/api/v1/body/summary')).status).toBe(401);
    expect((await call('/api/v1/settings/profile')).status).toBe(401);
  });

  it('backup v4 round trip keeps weights, height, overrides; duplicate override dates are rejected; weights CSV', async () => {
    const c = await client();
    const d = today();
    await c.put('/settings/profile', { heightCm: 180, showBodyMetrics: false });
    await addWeight(c, d, 80.5, '=cmd');
    await c.put(`/body/activity/${d}`, { kcal: 400 });
    const exp = (await c.get('/backup/export')).body;
    expect(exp.schemaVersion).toBe(4);
    expect(exp.data.body_weights).toHaveLength(1);
    expect(exp.data.daily_activity_overrides).toEqual([{ id: expect.any(String), local_date: d, kcal: 400, updated_at: expect.any(Number) }]);
    expect(exp.data.settings).toMatchObject({ height_cm: 180, show_body_metrics: 0 });
    await addWeight(c, d, 90);
    const r = await c.post('/backup/import', { confirm: true, backup: exp });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    c.setEpoch(r.body.epoch);
    expect((await c.get('/backup/export')).body.data).toEqual(exp.data);

    const dup = structuredClone(exp);
    dup.data.daily_activity_overrides.push({ ...dup.data.daily_activity_overrides[0] });
    expect((await c.post('/backup/import/preview', { backup: dup })).status).toBe(422);

    const csv = await call('/api/v1/export/weights.csv', { cookie: c.cookie, csrf: c.csrfToken });
    const text = await csv.text();
    expect(text).toContain('"日期","体重(kg)","备注","记录ID"');
    expect(text).toContain(`"${d}",80.5,"'=cmd"`); // formula neutralised
  });

  it('a v3 backup restores with empty body data and default profile', async () => {
    const c = await client();
    await addWeight(c, today(), 80);
    const exp = (await c.get('/backup/export')).body;
    const v3 = structuredClone(exp);
    v3.schemaVersion = 3;
    delete v3.data.body_weights;
    delete v3.data.daily_activity_overrides;
    delete v3.data.settings.height_cm;
    delete v3.data.settings.show_body_metrics;
    const r = await c.post('/backup/import', { confirm: true, backup: v3 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    c.setEpoch(r.body.epoch);
    expect((await c.get('/body/weights')).body).toEqual([]);
    expect((await c.get('/settings/profile')).body).toEqual({ heightCm: null, showBodyMetrics: true });
  });
});
