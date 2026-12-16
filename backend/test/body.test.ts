// Body metrics (Docs/features/body-metrics.md, remove-activity-kcal.md): pure rules, API, backup.
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, dailyWeights, sevenDayAverage } from '../src/body/compute';
import { localDateOf } from '../src/training/service';
import { call, client, env, resetTraining } from './helpers';

type C = Awaited<ReturnType<typeof client>>;
const uuid = () => crypto.randomUUID();
const today = () => localDateOf(Date.now(), 'Asia/Singapore');

async function userId() {
  return (await env.DB.prepare('SELECT id FROM users LIMIT 1').first<{ id: string }>())!.id;
}
const addWeight = (c: C, localDate: string, weightKg: number, note: string | null = null) => c.post('/body/weights', { id: uuid(), localDate, weightKg, note });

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
});

describe('body metrics: API', () => {
  beforeEach(resetTraining);
  beforeEach(async () => {
    await env.DB.prepare('DELETE FROM body_weights').run();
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

  it('activity kcal is gone: no activity in summary or trends, override routes are 404', async () => {
    const c = await client();
    const d = today();
    await addWeight(c, addDays(d, -3), 80);
    expect((await c.get('/body/summary')).body).not.toHaveProperty('activity');
    expect((await c.put(`/body/activity/${d}`, { kcal: 500 })).status).toBe(404);
    expect((await c.del(`/body/activity/${d}`)).status).toBe(404);
    const t = (await c.get('/body/trends?days=7')).body;
    expect(t).not.toHaveProperty('activity');
    expect(t.weight).toHaveLength(7);
    expect(t.weight.find((x: any) => x.date === addDays(d, -3)).kg).toBe(80);
    expect(t.weight.find((x: any) => x.date === d).kg).toBeNull(); // a day without data is a gap, never 0
    expect((await c.get('/body/trends?days=8')).status).toBe(400);
  });

  it('requires a session', async () => {
    expect((await call('/api/v1/body/summary')).status).toBe(401);
    expect((await call('/api/v1/settings/profile')).status).toBe(401);
  });

  it('backup v5 round trip keeps weights and height; weights CSV', async () => {
    const c = await client();
    const d = today();
    await c.put('/settings/profile', { heightCm: 180, showBodyMetrics: false });
    await addWeight(c, d, 80.5, '=cmd');
    const exp = (await c.get('/backup/export')).body;
    expect(exp.schemaVersion).toBe(6);
    expect(exp.data.body_weights).toHaveLength(1);
    expect(exp.data).not.toHaveProperty('daily_activity_overrides');
    expect(exp.data.settings).toMatchObject({ height_cm: 180, show_body_metrics: 0 });
    await addWeight(c, d, 90);
    const r = await c.post('/backup/import', { confirm: true, backup: exp });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    c.setEpoch(r.body.epoch);
    expect((await c.get('/backup/export')).body.data).toEqual(exp.data);

    const csv = await call('/api/v1/export/weights.csv', { cookie: c.cookie, csrf: c.csrfToken });
    const text = await csv.text();
    expect(text).toContain('"日期","体重(kg)","备注","记录ID"');
    expect(text).toContain(`"${d}",80.5,"'=cmd"`); // formula neutralised
  });

  it('a v4 backup with activity overrides restores; overrides are discarded, weights and height kept', async () => {
    const c = await client();
    const d = today();
    await c.put('/settings/profile', { heightCm: 175, showBodyMetrics: true });
    await addWeight(c, d, 81);
    const v4 = toV4((await c.get('/backup/export')).body);
    v4.data.daily_activity_overrides = [{ id: uuid(), local_date: d, kcal: 400, updated_at: Date.now() }];
    const r = await c.post('/backup/import', { confirm: true, backup: v4 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    c.setEpoch(r.body.epoch);
    expect((await c.get('/body/weights')).body).toMatchObject([{ weightKg: 81 }]);
    expect((await c.get('/settings/profile')).body).toEqual({ heightCm: 175, showBodyMetrics: true });
    expect((await c.get('/backup/export')).body.data).not.toHaveProperty('daily_activity_overrides');
  });

  it('a v3 backup restores with empty body data and default profile', async () => {
    const c = await client();
    await addWeight(c, today(), 80);
    const exp = (await c.get('/backup/export')).body;
    const v3 = toV4(exp);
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

/** A current (v5) export turned into the v4 shape: no S07 columns, an empty overrides table. */
function toV4(exp: any): any {
  const v4 = structuredClone(exp);
  v4.schemaVersion = 4;
  delete v4.data.settings.show_progression;
  for (const r of v4.data.equipment_profiles) {
    delete r.increment_g;
    delete r.increment_level;
  }
  for (const r of v4.data.workout_exercises) delete r.effort;
  v4.data.daily_activity_overrides = [];
  return v4;
}
