import { beforeEach, describe, expect, it } from 'vitest';
import { cardioMetrics, timerSeconds } from '../src/cardio/service';
import { localDateOf } from '../src/training/service';
import { call, client, resetTraining } from './helpers';

type C = Awaited<ReturnType<typeof client>>;
const uuid = () => crypto.randomUUID();
const today = () => localDateOf(Date.now(), 'Asia/Singapore');
const daysAgo = (n: number) => localDateOf(Date.now() - n * 86400000, 'Asia/Singapore');
const MIN = 60_000;

async function plan(c: C) {
  return (await c.get('/plans/current')).body;
}
/** Starts the plan day with this key (or a free workout), completes every set and finishes it. */
async function doStrength(c: C, dayKey: string | null, extra: Record<string, unknown> = {}) {
  const p = await plan(c);
  const r = await c.post('/workouts', { id: uuid(), planDayId: dayKey ? p.days.find((d: any) => d.dayKey === dayKey).id : null, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  let w = r.body;
  if (w.exercises.length === 0) {
    // Free workout: add one bodyweight exercise with one completed set.
    const ex = (await c.get('/exercises')).body.find((e: any) => e.weightMode === 'bodyweight' && e.available);
    const sid = uuid();
    w.exercises = [{ id: uuid(), exerciseId: ex.id, position: 0, skipped: false, notes: null, targetSets: 1, repMin: null, repMax: null, restSec: 60, sets: [{ id: sid, setIndex: 0, groupId: sid, setType: 'working', weightKg: null, level: null, assistKg: null, reps: 10, side: 'none', loadMultiplier: 1, rir: null, status: 'completed', completedAt: Date.now(), notes: null, painFlag: false, formFlag: false }] }];
  } else {
    for (const e of w.exercises) {
      for (const s of e.sets) {
        const lvl = e.weightMode === 'machine_display' && e.scale !== 'kg';
        Object.assign(s, { weightKg: lvl || e.weightMode === 'bodyweight' ? null : 12, level: lvl ? 5 : null, reps: 10, status: 'completed', completedAt: Date.now() });
      }
    }
  }
  const body = { baseRevision: w.revision, localDate: w.localDate, notes: null, exercises: w.exercises.map((e: any) => ({ id: e.id, exerciseId: e.exerciseId, position: e.position, skipped: e.skipped, notes: e.notes, targetSets: e.targetSets, repMin: e.repMin, repMax: e.repMax, restSec: e.restSec, sets: e.sets })) };
  const saved = await c.put(`/workouts/${w.id}`, body);
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  w = saved.body;
  const f = await c.post(`/workouts/${w.id}/finish`, { requestId: uuid(), baseRevision: w.revision });
  expect(f.status, JSON.stringify(f.body)).toBe(200);
  return f.body.workout;
}
async function startCardio(c: C, body: Record<string, unknown>) {
  return c.post('/cardio', { id: uuid(), type: 'treadmill_run', ...body });
}
/** PUT body built from a server cardio, with overrides. */
const save = (k: any, o: Record<string, unknown> = {}) => ({
  baseRevision: k.revision,
  type: k.type,
  localDate: k.localDate,
  targetSeconds: k.targetSeconds,
  activeSeconds: k.activeSeconds,
  distanceKm: k.distanceKm,
  inclinePercent: k.inclinePercent,
  resistance: k.resistance,
  avgHr: k.avgHr,
  deviceKcal: k.deviceKcal,
  effort: k.effort,
  machineNo: k.machineNo,
  notes: k.notes,
  timer: k.timer,
  ...o,
});
/** Live timer: started 40 min ago, paused 5 min, stopped after 30 active minutes. */
const timer30with5pause = () => {
  const t0 = Date.now() - 40 * MIN;
  return { startedAt: t0, pausedAt: null, pausedMs: 5 * MIN, endedAt: t0 + 35 * MIN };
};
async function recordAndFinish(c: C, k: any, o: Record<string, unknown>) {
  const s = await c.put(`/cardio/${k.id}`, save(k, o));
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const f = await c.post(`/cardio/${k.id}/finish`, { requestId: uuid(), baseRevision: s.body.revision });
  expect(f.status, JSON.stringify(f.body)).toBe(200);
  return f.body.cardio;
}

beforeEach(resetTraining);

describe('cardio calculations', () => {
  it('speed and pace: 30 min + 4 km → 8 km/h and 7:30 min/km; unknown and zero distance', () => {
    expect(cardioMetrics('treadmill_run', 1800, 4000)).toEqual({ speedKmh: 8, paceSecPerKm: 450 });
    expect(cardioMetrics('treadmill_run', 1800, null)).toEqual({ speedKmh: null, paceSecPerKm: null });
    expect(cardioMetrics('treadmill_run', 1800, 0)).toEqual({ speedKmh: 0, paceSecPerKm: null });
    expect(cardioMetrics('cycle', 1800, 10000)).toEqual({ speedKmh: 20, paceSecPerKm: null }); // bikes show speed, not pace
    expect(cardioMetrics('treadmill_walk', 0, 1000)).toEqual({ speedKmh: null, paceSecPerKm: null });
  });

  it('timer uses absolute times minus pauses: 5 min pause + 30 min moving = 30 min, not 35', () => {
    const t0 = 1_800_000_000_000;
    expect(timerSeconds({ startedAt: t0, pausedAt: null, pausedMs: 5 * MIN, endedAt: t0 + 35 * MIN }, t0 + 99 * MIN)).toBe(1800);
    // While paused the clock stands still, whatever "now" is (e.g. the tab was in the background).
    expect(timerSeconds({ startedAt: t0, pausedAt: t0 + 10 * MIN, pausedMs: 0, endedAt: null }, t0 + 60 * MIN)).toBe(600);
    // Running: now − start − finished pauses.
    expect(timerSeconds({ startedAt: t0, pausedAt: null, pausedMs: 5 * MIN, endedAt: null }, t0 + 20 * MIN)).toBe(900);
    expect(timerSeconds({ startedAt: null, pausedAt: null, pausedMs: 0, endedAt: null }, t0)).toBe(0);
  });
});

describe('post-strength suggestion', () => {
  it('push and pull get one 30-minute treadmill suggestion; legs and free workouts get none', async () => {
    const c = await client();
    const push = await doStrength(c, 'push');
    const a = await c.get(`/workouts/${push.id}/cardio`);
    expect(a.status).toBe(200);
    expect(a.body.offer).toMatchObject({ status: 'pending', targetSeconds: 1800, cardioType: 'treadmill_run', strengthSessionId: push.id });
    expect(a.body.sessions).toEqual([]);
    // Visiting again (or the idempotent re-create) never duplicates it.
    const again = await c.get(`/workouts/${push.id}/cardio`);
    expect(again.body.offer.id).toBe(a.body.offer.id);
    const home = await c.get('/cardio/active');
    expect(home.body).toMatchObject({ draft: null, targetSeconds: 1800 });
    expect(home.body.pendingOffer.strengthSessionId).toBe(push.id);

    const pull = await doStrength(c, 'pull');
    expect((await c.get(`/workouts/${pull.id}/cardio`)).body.offer).toMatchObject({ status: 'pending', targetSeconds: 1800 });

    const legs = await doStrength(c, 'legs');
    expect((await c.get(`/workouts/${legs.id}/cardio`)).body.offer).toBeNull();
    const free = await doStrength(c, null);
    expect((await c.get(`/workouts/${free.id}/cardio`)).body.offer).toBeNull();

    // A repeated strength finish neither duplicates the offer nor advances the plan again.
    const before = (await plan(c)).nextDayPosition;
    const rep = await c.post(`/workouts/${push.id}/finish`, { requestId: uuid(), baseRevision: push.revision });
    expect(rep.body.alreadyFinished).toBe(true);
    expect((await plan(c)).nextDayPosition).toBe(before);
    expect((await c.get(`/workouts/${push.id}/cardio`)).body.offer.id).toBe(a.body.offer.id);
  });

  it('the default target comes from settings and only affects new suggestions', async () => {
    const c = await client();
    expect((await c.get('/settings/cardio')).body).toEqual({ targetMinutes: 30 });
    const first = await doStrength(c, 'push');
    expect((await c.put('/settings/cardio', { targetMinutes: 40 })).status).toBe(200);
    expect((await c.put('/settings/cardio', { targetMinutes: 0 })).status).toBe(400);
    expect((await c.get('/settings/cardio')).body).toEqual({ targetMinutes: 40 });
    const second = await doStrength(c, 'pull');
    expect((await c.get(`/workouts/${first.id}/cardio`)).body.offer.targetSeconds).toBe(1800);
    expect((await c.get(`/workouts/${second.id}/cardio`)).body.offer.targetSeconds).toBe(2400);
    const k = await startCardio(c, {});
    expect(k.body.targetSeconds).toBe(2400); // standalone cardio also defaults to the setting
  });

  it('skip keeps the strength workout completed, creates no cardio and does not move the plan; restore', async () => {
    const c = await client();
    const push = await doStrength(c, 'push');
    const pos = (await plan(c)).nextDayPosition;
    const s = await c.post(`/workouts/${push.id}/cardio-offer/skip`);
    expect(s.status).toBe(200);
    expect(s.body.offer.status).toBe('skipped');
    expect(s.body.sessions).toEqual([]);
    expect((await c.post(`/workouts/${push.id}/cardio-offer/skip`)).status).toBe(200); // idempotent
    expect((await c.get(`/cardio?from=${daysAgo(30)}&to=${today()}`)).body).toEqual([]);
    expect((await c.get(`/workouts/${push.id}`)).body.status).toBe('completed');
    expect((await plan(c)).nextDayPosition).toBe(pos);
    expect((await c.get('/cardio/active')).body.pendingOffer).toBeNull();
    const r = await c.post(`/workouts/${push.id}/cardio-offer/restore`);
    expect(r.body.offer.status).toBe('pending');
  });
});

describe('cardio sessions', () => {
  it('linked to push: offer target, 30 min with a 5 min pause and 4 km → 8 km/h, 7:30; offer done; idempotent', async () => {
    const c = await client();
    const push = await doStrength(c, 'push');
    const id = uuid();
    const start = await c.post('/cardio', { id, type: 'treadmill_run', strengthSessionId: push.id });
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    expect(start.body).toMatchObject({ status: 'draft', targetSeconds: 1800, equipmentName: '跑步机', localDate: today(), strength: { id: push.id } });
    expect(start.body.timer).toEqual({ startedAt: null, pausedAt: null, pausedMs: 0, endedAt: null }); // never auto-starts
    expect((await c.post('/cardio', { id, type: 'treadmill_run', strengthSessionId: push.id })).status).toBe(200); // repeat start
    expect((await startCardio(c, {})).body.error).toBe('cardio_draft_exists'); // one cardio draft = one timer

    // activeSeconds null → derived from the timer.
    const saved = await c.put(`/cardio/${id}`, save(start.body, { activeSeconds: null, distanceKm: 4, inclinePercent: 1.5, timer: timer30with5pause(), avgHr: 140, effort: 5, deviceKcal: 320 }));
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toMatchObject({ activeSeconds: 1800, distanceKm: 4, speedKmh: 8, paceSecPerKm: 450, inclinePercent: 1.5, avgHr: 140, deviceKcal: 320 });
    const fin = await c.post(`/cardio/${id}/finish`, { requestId: uuid(), baseRevision: saved.body.revision });
    expect(fin.status).toBe(200);
    expect(fin.body).toMatchObject({ alreadyFinished: false, cardio: { status: 'completed', activeSeconds: 1800 } });
    const rep = await c.post(`/cardio/${id}/finish`, { requestId: uuid(), baseRevision: saved.body.revision });
    expect(rep.body.alreadyFinished).toBe(true);

    const link = await c.get(`/workouts/${push.id}/cardio`);
    expect(link.body.offer.status).toBe('done');
    expect(link.body.sessions.map((x: any) => x.id)).toEqual([id]);
    expect((await c.post(`/workouts/${push.id}/cardio-offer/skip`)).status).toBe(409);
    expect((await c.get('/cardio/active')).body).toMatchObject({ draft: null, pendingOffer: null });
  });

  it('unknown distance → unknown speed/pace; 0 km → 0 km/h, no pace; bikes have resistance, not incline', async () => {
    const c = await client();
    let k = (await startCardio(c, { type: 'outdoor_walk' })).body;
    k = await recordAndFinish(c, k, { activeSeconds: 1200, distanceKm: null });
    expect(k).toMatchObject({ distanceKm: null, speedKmh: null, paceSecPerKm: null, equipmentName: null });
    let z = (await startCardio(c, {})).body;
    z = await recordAndFinish(c, z, { activeSeconds: 600, distanceKm: 0 });
    expect(z).toMatchObject({ distanceKm: 0, speedKmh: 0, paceSecPerKm: null });
    const b = (await startCardio(c, { type: 'cycle' })).body;
    expect((await c.put(`/cardio/${b.id}`, save(b, { inclinePercent: 2 }))).status).toBe(422);
    const bike = await recordAndFinish(c, b, { activeSeconds: 1800, distanceKm: 10, resistance: 6 });
    expect(bike).toMatchObject({ equipmentName: '固定自行车', speedKmh: 20, paceSecPerKm: null, resistance: 6 });
    const t = (await startCardio(c, {})).body;
    expect((await c.put(`/cardio/${t.id}`, save(t, { resistance: 3 }))).status).toBe(422);
    expect((await c.put(`/cardio/${t.id}`, save(t, { inclinePercent: -3 }))).status).toBe(200); // decline is allowed
  });

  it('standalone, leg day and same-day cardio; changing the date; validation', async () => {
    const c = await client();
    const legs = await doStrength(c, 'legs');
    expect((await c.get(`/workouts/${legs.id}/cardio`)).body.offer).toBeNull();
    // Leg day: no suggestion, but a manual, linked walk is fine.
    let walk = (await startCardio(c, { type: 'treadmill_walk', strengthSessionId: legs.id, targetSeconds: null })).body;
    expect(walk.targetSeconds).toBeNull();
    walk = await recordAndFinish(c, walk, { activeSeconds: 900, distanceKm: 1.5 });
    expect((await c.get(`/workouts/${legs.id}/cardio`)).body).toMatchObject({ offer: null, sessions: [{ id: walk.id }] });
    // Another standalone cardio the same day.
    let solo = (await startCardio(c, { type: 'cycle' })).body;
    expect(solo.strengthSessionId).toBeNull();
    solo = await recordAndFinish(c, solo, { activeSeconds: 600 });
    expect((await c.get(`/cardio?from=${today()}&to=${today()}`)).body).toHaveLength(2);
    // Move the standalone one to an earlier day (explicit history edit).
    const moved = await c.put(`/cardio/${solo.id}`, save(solo, { localDate: daysAgo(2) }));
    expect(moved.status).toBe(200);
    expect((await c.get(`/cardio?from=${daysAgo(2)}&to=${daysAgo(2)}`)).body.map((x: any) => x.id)).toEqual([solo.id]);
    expect((await c.put(`/cardio/${solo.id}`, save(moved.body, { localDate: daysAgo(-2) }))).status).toBe(422); // future
    expect((await c.put(`/cardio/${solo.id}`, save(moved.body, { activeSeconds: 0 }))).status).toBe(422); // completed needs time
    expect((await c.put(`/cardio/${solo.id}`, save(solo, {}))).status).toBe(409); // stale revision
    // Backfill needs a past date and skips the timer.
    const bf = await startCardio(c, { backfill: true, localDate: daysAgo(3) });
    expect(bf.status).toBe(201);
    expect(bf.body).toMatchObject({ isBackfill: true, localDate: daysAgo(3) });
    expect((await c.post(`/cardio/${bf.body.id}/finish`, { requestId: uuid(), baseRevision: bf.body.revision })).body.error).toBe('no_active_time');
    for (const bad of [{ avgHr: 300 }, { distanceKm: -1 }, { effort: 11 }, { deviceKcal: -5 }, { distanceKm: 1.23456 }, { activeSeconds: -1 }]) {
      expect((await c.put(`/cardio/${bf.body.id}`, save(bf.body, bad))).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await startCardio(c, { backfill: true, localDate: daysAgo(-1) })).status).toBe(409); // a draft already exists
    await c.post(`/cardio/${bf.body.id}/discard`);
    expect((await startCardio(c, { backfill: true, localDate: daysAgo(-1) })).status).toBe(422);
    expect((await startCardio(c, { strengthSessionId: uuid() })).status).toBe(422); // no such strength session
  });

  it('timer state survives reloads; running timers must be stopped before finishing', async () => {
    const c = await client();
    const k = (await startCardio(c, {})).body;
    const t0 = Date.now() - 10 * MIN;
    const s1 = await c.put(`/cardio/${k.id}`, save(k, { activeSeconds: null, timer: { startedAt: t0, pausedAt: t0 + 4 * MIN, pausedMs: 0, endedAt: null } }));
    expect(s1.body.activeSeconds).toBe(240); // paused at 4 min
    const reload = (await c.get('/cardio/active')).body.draft;
    expect(reload.timer).toEqual({ startedAt: t0, pausedAt: t0 + 4 * MIN, pausedMs: 0, endedAt: null });
    const running = await c.put(`/cardio/${k.id}`, save(reload, { activeSeconds: null, timer: { startedAt: t0, pausedAt: null, pausedMs: 2 * MIN, endedAt: null } }));
    expect(running.body.activeSeconds).toBeGreaterThanOrEqual(480);
    expect((await c.post(`/cardio/${k.id}/finish`, { requestId: uuid(), baseRevision: running.body.revision })).body.error).toBe('timer_running');
    // Inconsistent timers are rejected.
    for (const timer of [
      { startedAt: null, pausedAt: null, pausedMs: 1000, endedAt: null },
      { startedAt: t0, pausedAt: t0 + MIN, pausedMs: 0, endedAt: t0 + 2 * MIN },
      { startedAt: t0, pausedAt: null, pausedMs: 0, endedAt: t0 - MIN },
      { startedAt: Date.now() + 60 * MIN, pausedAt: null, pausedMs: 0, endedAt: null },
    ]) {
      expect((await c.put(`/cardio/${k.id}`, save(running.body, { timer }))).status, JSON.stringify(timer)).toBe(422);
    }
    // The user may correct the measured time when stopping.
    const done = await recordAndFinish(c, running.body, { activeSeconds: 1500, timer: { startedAt: t0, pausedAt: null, pausedMs: 2 * MIN, endedAt: t0 + 10 * MIN } });
    expect(done.activeSeconds).toBe(1500);
  });

  it('a strength draft blocks starting live cardio (backfill is fine)', async () => {
    const c = await client();
    const p = await plan(c);
    const w = await c.post('/workouts', { id: uuid(), planDayId: p.days[0].id });
    expect(w.status).toBe(201);
    const r = await startCardio(c, {});
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: 'strength_draft_exists', draftId: w.body.id });
    expect((await startCardio(c, { backfill: true, localDate: today() })).status).toBe(201);
    // And a strength draft can never be linked.
    await c.post(`/workouts/${w.body.id}/discard`);
  });

  it('deleting strength keeps cardio (unlinked, suggestion removed); deleting cardio keeps strength and reopens the suggestion', async () => {
    const c = await client();
    const push = await doStrength(c, 'push');
    let k = (await startCardio(c, { strengthSessionId: push.id })).body;
    k = await recordAndFinish(c, k, { activeSeconds: 1800, distanceKm: 4 });
    // Delete the cardio: strength untouched, offer back to pending (no record is re-created).
    expect((await c.del(`/cardio/${k.id}`)).status).toBe(204);
    expect((await c.del(`/cardio/${k.id}`)).status).toBe(204);
    expect((await c.get(`/cardio/${k.id}`)).status).toBe(404);
    expect((await c.get(`/workouts/${push.id}`)).body.status).toBe('completed');
    expect((await c.get(`/workouts/${push.id}/cardio`)).body).toMatchObject({ offer: { status: 'pending' }, sessions: [] });

    let k2 = (await startCardio(c, { strengthSessionId: push.id })).body;
    k2 = await recordAndFinish(c, k2, { activeSeconds: 1800, distanceKm: 4 });
    expect((await c.del(`/workouts/${push.id}`)).status).toBe(204);
    const kept = await c.get(`/cardio/${k2.id}`);
    expect(kept.status).toBe(200);
    expect(kept.body).toMatchObject({ strengthSessionId: null, strength: null, activeSeconds: 1800, speedKmh: 8 });
    expect((await c.get(`/cardio?from=${today()}&to=${today()}`)).body.map((x: any) => x.id)).toEqual([k2.id]);
    expect((await c.get(`/workouts/${push.id}/cardio`)).status).toBe(404);
    expect((await startCardio(c, { strengthSessionId: push.id })).status).toBe(422); // deleted strength cannot be linked
  });

  it('requires a session, CSRF and same origin; drafts cannot be deleted, completed cannot be discarded', async () => {
    const c = await client();
    expect((await call('/api/v1/cardio/active')).status).toBe(401);
    expect((await call('/api/v1/cardio', { method: 'POST', body: { id: uuid(), type: 'cycle' }, cookie: c.cookie })).status).toBe(403);
    expect((await call('/api/v1/cardio', { method: 'POST', body: { id: uuid(), type: 'cycle' }, cookie: c.cookie, csrf: c.csrfToken, origin: 'https://evil.example' })).status).toBe(403);
    expect((await c.post('/cardio', { id: uuid(), type: 'swim' })).status).toBe(400);
    const k = (await startCardio(c, {})).body;
    expect((await c.del(`/cardio/${k.id}`)).status).toBe(409);
    const done = await recordAndFinish(c, k, { activeSeconds: 60 });
    expect((await c.post(`/cardio/${done.id}/discard`)).status).toBe(409);
    expect((await c.get(`/cardio/${uuid()}`)).status).toBe(404);
  });
});
