import { beforeEach, describe, expect, it } from 'vitest';
import { cardioTotals, change, computePrs, bySession, epleyG, periodRange, setCounts, volumeG, weekStart, type SetRec } from '../src/analytics/compute';
import { localDateOf } from '../src/training/service';
import { call, client, resetTraining } from './helpers';

type C = Awaited<ReturnType<typeof client>>;
const uuid = () => crypto.randomUUID();
const daysAgo = (n: number) => localDateOf(Date.now() - n * 86400000, 'Asia/Singapore');
const ex = (n: number) => `0e000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const CHEST_PRESS = ex(1);
const LATERAL = ex(3);
const OH_TRICEPS = ex(4);
const CURL = ex(8);
const CRUNCH = ex(13);

type S = { kg?: number | null; level?: number | null; reps: number; type?: 'warmup' | 'working'; status?: 'completed' | 'pending' | 'skipped'; side?: 'none' | 'left' | 'right'; mult?: 1 | 2; group?: string };
type E = { id: string; sets: S[]; skipped?: boolean };

async function patchEquipment(c: C, code: string, body: Record<string, unknown>) {
  const e = (await c.get('/equipment')).body.find((x: any) => x.code === code);
  expect((await c.patch(`/equipment/${e.id}`, body)).status).toBe(200);
}
/** Free workout on a past/today date with the given exercises; finished unless draft = true. */
async function workout(c: C, date: string, exs: E[], o: { draft?: boolean } = {}) {
  await c.get('/plans/current'); // seed
  const r = await c.post('/workouts', { id: uuid(), planDayId: null, backfill: true, localDate: date });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const w = r.body;
  const exercises = exs.map((e, i) => ({
    id: uuid(),
    exerciseId: e.id,
    position: i,
    skipped: e.skipped ?? false,
    notes: null,
    targetSets: e.sets.length,
    repMin: null,
    repMax: null,
    restSec: 60,
    sets: e.sets.map((s, j) => {
      const id = uuid();
      return {
        id,
        setIndex: j,
        groupId: s.group ?? id,
        setType: s.type ?? 'working',
        weightKg: s.kg ?? null,
        level: s.level ?? null,
        assistKg: null,
        reps: s.reps,
        side: s.side ?? 'none',
        loadMultiplier: s.mult ?? 1,
        rir: null,
        status: s.status ?? 'completed',
        completedAt: (s.status ?? 'completed') === 'completed' ? Date.now() : null,
        notes: null,
        painFlag: false,
        formFlag: false,
      };
    }),
  }));
  const saved = await c.put(`/workouts/${w.id}`, { baseRevision: w.revision, localDate: date, notes: null, exercises });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  if (o.draft) return saved.body;
  const f = await c.post(`/workouts/${w.id}/finish`, { requestId: uuid(), baseRevision: saved.body.revision });
  expect(f.status, JSON.stringify(f.body)).toBe(200);
  return f.body.workout;
}
async function series(c: C) {
  const r = await c.get('/analytics/strength/series');
  expect(r.status).toBe(200);
  return r.body as any[];
}
const keyOf = (list: any[], exerciseId: string, cfg: string) => list.find((s) => s.exerciseId === exerciseId && s.loadConfig === cfg)?.key as string;
async function strength(c: C, key: string, q: Record<string, string | number> = {}) {
  const qs = new URLSearchParams({ key, ...Object.fromEntries(Object.entries(q).map(([k, v]) => [k, String(v)])) });
  const r = await c.get('/analytics/strength?' + qs);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}
async function cardio(c: C, date: string, minutes: number, km: number | null, type = 'treadmill_run') {
  const s = await c.post('/cardio', { id: uuid(), type, backfill: true, localDate: date });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  const k = s.body;
  const saved = await c.put(`/cardio/${k.id}`, {
    baseRevision: k.revision, type: k.type, localDate: date, targetSeconds: k.targetSeconds, activeSeconds: minutes * 60, distanceKm: km,
    inclinePercent: null, resistance: null, avgHr: null, deviceKcal: null, effort: null, machineNo: null, notes: null,
    timer: { startedAt: null, pausedAt: null, pausedMs: 0, endedAt: null },
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const f = await c.post(`/cardio/${k.id}/finish`, { requestId: uuid(), baseRevision: saved.body.revision });
  expect(f.status, JSON.stringify(f.body)).toBe(200);
  return f.body.cardio;
}

beforeEach(resetTraining);

// ---------------------------------------------------------------------------------------------
describe('metric unit tests (compute.ts)', () => {
  const set = (o: Partial<SetRec> & { reps: number }): SetRec => ({ sessionId: 's1', localDate: '2026-12-01', startedAt: 1, groupId: uuid(), side: 'none', weightG: null, level: null, assistG: null, mult: 1, ...o });

  it('Epley: 30×10 = 40, 30×1 = 30, 11 reps and 0 reps give nothing', () => {
    expect(epleyG(30000, 10)).toBe(40000);
    expect(epleyG(30000, 1)).toBe(30000);
    expect(epleyG(30000, 11)).toBeNull();
    expect(epleyG(30000, 0)).toBeNull();
  });
  it('volume: machine 580, dumbbell pair 240, unilateral 152, single dumbbell 120; no kg for levels', () => {
    expect(volumeG('load', [set({ weightG: 30000, reps: 10 }), set({ weightG: 35000, reps: 8 })])).toBe(580000);
    expect(volumeG('load', [set({ weightG: 10000, reps: 12, mult: 2 })])).toBe(240000);
    const g = uuid();
    expect(volumeG('load', [set({ weightG: 8000, reps: 10, side: 'left', groupId: g }), set({ weightG: 8000, reps: 9, side: 'right', groupId: g })])).toBe(152000);
    expect(volumeG('load', [set({ weightG: 10000, reps: 12 })])).toBe(120000);
    expect(volumeG('level', [set({ level: 5, reps: 10 })])).toBeNull();
    expect(volumeG('bodyweight', [set({ reps: 10 })])).toBeNull();
    // Gram precision: 2.5 kg × 3 = 7.5 kg, never rounded per set.
    expect(volumeG('load', [set({ weightG: 2500, reps: 3 })])).toBe(7500);
  });
  it('set counts: a left/right pair is one set; a lone side is one incomplete set', () => {
    const g = uuid();
    expect(setCounts([{ groupId: g, side: 'left' }, { groupId: g, side: 'right' }])).toEqual({ sets: 1, incomplete: 0 });
    expect(setCounts([{ groupId: g, side: 'left' }, { groupId: uuid(), side: 'none' }])).toEqual({ sets: 2, incomplete: 1 });
  });
  it('PRs: first value is a baseline, equal is not a PR, only strictly better is', () => {
    const s = (sid: string, w: number, reps: number) => set({ sessionId: sid, weightG: w, reps });
    const p = computePrs('load', true, bySession([s('a', 30000, 10), s('b', 30000, 10), s('c', 32000, 8), s('d', 30000, 11)]));
    expect(p.maxValue).toMatchObject({ sessionId: 'c', value: 32000, baseline: false });
    // c: heavier top set and higher e1RM (32×8 → 40.5 > 40); 8 reps / 32 kg are first-time baselines.
    // d: 11 reps at 30 kg beats 10 reps at 30 kg; 11 reps gives no e1RM.
    expect(p.events.filter((e) => !e.baseline).map((e) => [e.kind, e.sessionId])).toEqual([
      ['max_value', 'c'],
      ['e1rm', 'c'],
      ['reps_at_value', 'd'],
    ]);
    expect(p.valueAtReps.find((x) => x.reps === 8)).toMatchObject({ baseline: true });
    const only = computePrs('load', true, bySession([s('a', 30000, 10)]));
    expect(only.events.filter((e) => !e.baseline)).toEqual([]);
    expect(only.maxValue?.baseline).toBe(true);
  });
  it('change: abs and percent; N/A when the baseline is 0 or missing', () => {
    expect(change([30, null, 33])).toEqual({ baseline: 30, latest: 33, abs: 3, pct: 10, points: 2 });
    expect(change([0, 5])?.pct).toBeNull();
    expect(change([null, null])).toBeNull();
  });
  it('weeks start on Monday; month and week ranges include empty periods', () => {
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // Sunday → previous Monday
    expect(weekStart('2026-12-14')).toBe('2026-12-14');
    expect(periodRange('2026-11-30', '2026-12-13', 'week')).toEqual(['2026-11-30', '2026-12-07']);
    expect(periodRange('2026-11-15', '2027-01-02', 'month')).toEqual(['2026-11', '2026-12', '2027-01']);
  });
  it('cardio totals: 30 min 4 km + 20 min 2 km (+10 min unknown) → 6 km, 7.2 km/h, 2 valid records', () => {
    const a = cardioTotals([{ activeSeconds: 1800, distanceM: 4000 }, { activeSeconds: 1200, distanceM: 2000 }]);
    expect(a).toMatchObject({ activeSec: 3000, distanceM: 6000, avgSpeedKmh: 7.2, validDistance: 2 });
    const b = cardioTotals([{ activeSeconds: 1800, distanceM: 4000 }, { activeSeconds: 1200, distanceM: 2000 }, { activeSeconds: 600, distanceM: null }]);
    expect(b).toMatchObject({ sessions: 3, activeSec: 3600, distanceM: 6000, avgSpeedKmh: 7.2, validDistance: 2, distanceKnown: 2 });
  });
});

// ---------------------------------------------------------------------------------------------
describe('gate 1: volume and set counting through the API', () => {
  it('580 / 240 / 152 / 120 kg; warm-up, pending, skipped, draft and deleted are excluded', async () => {
    const c = await client();
    await c.get('/plans/current');
    await patchEquipment(c, 'chest_press_machine', { scale: 'kg' });
    const d = daysAgo(1);
    const g = uuid();
    await workout(c, d, [
      { id: CHEST_PRESS, sets: [{ kg: 20, reps: 10, type: 'warmup' }, { kg: 30, reps: 10 }, { kg: 35, reps: 8 }, { kg: 40, reps: 8, status: 'pending' }] },
      { id: CURL, sets: [{ kg: 10, reps: 12, mult: 2 }] },
      { id: LATERAL, sets: [{ kg: 8, reps: 10, side: 'left', group: g }, { kg: 8, reps: 9, side: 'right', group: g }] },
      { id: OH_TRICEPS, sets: [{ kg: 10, reps: 12 }] },
      { id: CURL, skipped: true, sets: [{ kg: 50, reps: 10, mult: 2 }] },
    ]);
    // Neither a deleted workout nor a draft counts.
    const del = await workout(c, d, [{ id: CHEST_PRESS, sets: [{ kg: 100, reps: 10 }] }]);
    expect((await c.del(`/workouts/${del.id}`)).status).toBe(204);
    await workout(c, d, [{ id: CHEST_PRESS, sets: [{ kg: 100, reps: 10 }] }], { draft: true });

    const list = await series(c);
    const vol = async (id: string, cfg: string) => (await strength(c, keyOf(list, id, cfg))).points.map((p: any) => p.volumeKg);
    expect(await vol(CHEST_PRESS, 'single')).toEqual([580]);
    expect(await vol(CURL, 'pair')).toEqual([240]);
    expect(await vol(LATERAL, 'unilateral')).toEqual([152]);
    expect(await vol(OH_TRICEPS, 'single')).toEqual([120]);

    const lat = await strength(c, keyOf(list, LATERAL, 'unilateral'));
    expect(lat.points[0]).toMatchObject({ sets: 1, incompleteSets: 0 });
    expect(lat.side).toBe('left');

    const ov = (await c.get(`/analytics/overview?from=${d}&to=${d}&period=week`)).body;
    // 2 chest + 1 curl pair + 1 lateral pair + 1 triceps = 5 sets; draft/deleted/skipped/warm-up/pending excluded.
    expect(ov.totals).toMatchObject({ strengthSessions: 1, strengthSets: 5, roughVolumeKg: 1092, machineInVolume: true });
    expect(ov.muscles.primary.find((m: any) => m.name === '胸')).toEqual({ name: '胸', sets: 2 });
    expect(ov.muscles.secondary.find((m: any) => m.name === '三头')).toEqual({ name: '三头', sets: 2 }); // from the chest press
    expect(ov.muscles.primary.find((m: any) => m.name === '三头')).toEqual({ name: '三头', sets: 1 }); // listed separately
  });

  it('an incomplete unilateral set keeps the completed side and is flagged', async () => {
    const c = await client();
    const g = uuid();
    await workout(c, daysAgo(1), [{ id: LATERAL, sets: [{ kg: 8, reps: 10, side: 'left', group: g }, { kg: 8, reps: 10, side: 'right', group: g, status: 'pending' }] }]);
    const p = (await strength(c, keyOf(await series(c), LATERAL, 'unilateral'))).points[0];
    expect(p).toMatchObject({ volumeKg: 80, sets: 1, incompleteSets: 1 });
    const right = await strength(c, keyOf(await series(c), LATERAL, 'unilateral'), { side: 'right' });
    expect(right.points[0].top).toBeNull(); // no completed right side: no value invented
  });

  it('level machines: level trend only, no kg volume; bodyweight: reps, no volume or 1RM', async () => {
    const c = await client();
    await workout(c, daysAgo(1), [
      { id: CHEST_PRESS, sets: [{ level: 7, reps: 10 }] },
      { id: CRUNCH, sets: [{ reps: 15 }, { reps: 12 }] },
    ]);
    const list = await series(c);
    const lv = await strength(c, keyOf(list, CHEST_PRESS, 'single'));
    expect(lv).toMatchObject({ kind: 'level', unit: 'level', e1rmEligible: false });
    expect(lv.points[0]).toMatchObject({ top: { value: 7, reps: 10 }, volumeKg: null, e1rmKg: null });
    const bw = await strength(c, keyOf(list, CRUNCH, 'single'));
    expect(bw).toMatchObject({ kind: 'bodyweight', unit: 'reps' });
    expect(bw.points[0]).toMatchObject({ top: { value: 15, reps: 15 }, volumeKg: null, e1rmKg: null, sets: 2, reps: 27 });
  });
});

// ---------------------------------------------------------------------------------------------
describe('gate 2: estimated 1RM and PRs', () => {
  it('30×10 → 40 kg, 30×1 → 30 kg; 11 reps and isolation moves give none', async () => {
    const c = await client();
    await c.get('/plans/current');
    await patchEquipment(c, 'chest_press_machine', { scale: 'kg' });
    await workout(c, daysAgo(3), [{ id: CHEST_PRESS, sets: [{ kg: 30, reps: 10 }] }, { id: LATERAL, sets: [{ kg: 8, reps: 10, mult: 2 }] }]);
    await workout(c, daysAgo(2), [{ id: CHEST_PRESS, sets: [{ kg: 30, reps: 1 }] }]);
    await workout(c, daysAgo(1), [{ id: CHEST_PRESS, sets: [{ kg: 30, reps: 11 }] }]);
    const list = await series(c);
    const cp = await strength(c, keyOf(list, CHEST_PRESS, 'single'));
    expect(cp.e1rmEligible).toBe(true);
    expect(cp.points.map((p: any) => p.e1rmKg)).toEqual([40, 30, null]);
    const lat = await strength(c, keyOf(list, LATERAL, 'pair'));
    expect(lat.e1rmEligible).toBe(false);
    expect(lat.points[0].e1rmKg).toBeNull();
    expect(lat.change.e1rmKg).toBeNull();
  });

  it('PR baseline, ties, new record, recompute after delete; other machines are not merged', async () => {
    const c = await client();
    await c.get('/plans/current');
    await patchEquipment(c, 'chest_press_machine', { scale: 'kg' });
    await workout(c, daysAgo(5), [{ id: CHEST_PRESS, sets: [{ kg: 30, reps: 10 }] }]);
    await workout(c, daysAgo(4), [{ id: CHEST_PRESS, sets: [{ kg: 30, reps: 10 }] }]);
    const key = keyOf(await series(c), CHEST_PRESS, 'single');
    let s = await strength(c, key);
    expect(s.prs.maxValue).toMatchObject({ value: 30, reps: 10, baseline: true });
    expect(s.prs.events).toEqual([]); // equal result is not a PR
    const pr = await workout(c, daysAgo(3), [{ id: CHEST_PRESS, sets: [{ kg: 32.5, reps: 8 }, { kg: 30, reps: 12 }] }]);
    s = await strength(c, key);
    expect(s.prs.maxValue).toMatchObject({ value: 32.5, reps: 8, baseline: false, sessionId: pr.id });
    expect(s.prs.events.map((e: any) => e.kind).sort()).toEqual(['e1rm', 'max_value', 'reps_at_value']);
    expect(s.prs.events.find((e: any) => e.kind === 'reps_at_value')).toMatchObject({ value: 30, reps: 12, previous: 10 });
    expect(s.change.top).toEqual({ baseline: 30, latest: 32.5, abs: 2.5, pct: 8.3, points: 3 });
    // Delete the PR workout: records go back, the other workouts are untouched.
    expect((await c.del(`/workouts/${pr.id}`)).status).toBe(204);
    s = await strength(c, key);
    expect(s.prs.maxValue).toMatchObject({ value: 30, baseline: true });
    expect(s.prs.events).toEqual([]);
    expect(s.points).toHaveLength(2);
    // A different machine number is a different comparison key: its own curve, its own baseline.
    await patchEquipment(c, 'chest_press_machine', { machineNo: '2' });
    await workout(c, daysAgo(1), [{ id: CHEST_PRESS, sets: [{ kg: 50, reps: 10 }] }]);
    const both = (await series(c)).filter((x) => x.exerciseId === CHEST_PRESS);
    expect(both).toHaveLength(2);
    s = await strength(c, key);
    expect(s.prs.maxValue.value).toBe(30);
    const other = await strength(c, both.find((x) => x.key !== key).key);
    expect(other.prs.maxValue).toMatchObject({ value: 50, baseline: true });
    // Editing history recomputes too: the first 30 kg session becomes 31 kg → it is the baseline, 30 is no PR.
    const first = (await c.get(`/workouts/${s.points[0].sessionId}`)).body;
    const body = {
      baseRevision: first.revision,
      localDate: first.localDate,
      notes: null,
      exercises: first.exercises.map((e: any) => ({ id: e.id, exerciseId: e.exerciseId, position: e.position, skipped: e.skipped, notes: e.notes, targetSets: e.targetSets, repMin: e.repMin, repMax: e.repMax, restSec: e.restSec, sets: e.sets.map((x: any) => ({ ...x, weightKg: 31 })) })),
    };
    expect((await c.put(`/workouts/${first.id}`, body)).status).toBe(200);
    s = await strength(c, key);
    expect(s.prs.maxValue).toMatchObject({ value: 31, baseline: true, sessionId: first.id });
    expect(s.points.map((p: any) => p.top.value)).toEqual([31, 30]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('gate 3: sessions, days, fixed reps', () => {
  it('two strength + one cardio on one day → 2 / 1 / 1 day; separate local dates stay separate', async () => {
    const c = await client();
    const d = daysAgo(2);
    await workout(c, d, [{ id: CRUNCH, sets: [{ reps: 10 }] }]);
    await workout(c, d, [{ id: CRUNCH, sets: [{ reps: 12 }] }]);
    await cardio(c, d, 30, 4);
    let ov = (await c.get(`/analytics/overview?from=${d}&to=${d}`)).body;
    expect(ov.totals).toMatchObject({ strengthSessions: 2, cardioSessions: 1, trainingDays: 1 });
    // Same-day sessions keep two points.
    expect((await strength(c, keyOf(await series(c), CRUNCH, 'single'))).points).toHaveLength(2);
    // Cardio on the next local date (e.g. after midnight) is its own day.
    const d2 = daysAgo(1);
    await cardio(c, d2, 20, 2);
    ov = (await c.get(`/analytics/overview?from=${d}&to=${d2}`)).body;
    expect(ov.totals).toMatchObject({ strengthSessions: 2, cardioSessions: 2, trainingDays: 2, cardioActiveSec: 3000 });
  });

  it('fixed 10 reps never mixes 9 or 11 reps; missing is null, not 0', async () => {
    const c = await client();
    await c.get('/plans/current');
    await patchEquipment(c, 'chest_press_machine', { scale: 'kg' });
    await workout(c, daysAgo(3), [{ id: CHEST_PRESS, sets: [{ kg: 32, reps: 9 }, { kg: 28, reps: 10 }, { kg: 25, reps: 11 }] }]);
    await workout(c, daysAgo(2), [{ id: CHEST_PRESS, sets: [{ kg: 33, reps: 9 }, { kg: 26, reps: 11 }] }]);
    await workout(c, daysAgo(1), [{ id: CHEST_PRESS, sets: [{ kg: 29, reps: 10 }] }]);
    const key = keyOf(await series(c), CHEST_PRESS, 'single');
    const s = await strength(c, key, { reps: 10 });
    expect(s.points.map((p: any) => p.atReps)).toEqual([28, null, 29]);
    expect(s.change.atReps).toEqual({ baseline: 28, latest: 29, abs: 1, pct: 3.6, points: 2 });
    expect((await series(c)).find((x) => x.key === key).reps).toEqual([9, 10, 11]);
  });

  it('range filter and week/month periods (Monday first)', async () => {
    const c = await client();
    await workout(c, daysAgo(40), [{ id: CRUNCH, sets: [{ reps: 10 }] }]);
    await workout(c, daysAgo(1), [{ id: CRUNCH, sets: [{ reps: 12 }] }]);
    const key = keyOf(await series(c), CRUNCH, 'single');
    expect((await strength(c, key, { from: daysAgo(30) })).points).toHaveLength(1);
    expect((await strength(c, key)).points).toHaveLength(2);
    const ov = (await c.get(`/analytics/overview?from=${daysAgo(40)}&period=month`)).body;
    expect(ov.periods.reduce((a: number, p: any) => a + p.strengthSessions, 0)).toBe(2);
    const wk = (await c.get(`/analytics/overview?from=${daysAgo(40)}&period=week`)).body;
    for (const p of wk.periods) expect(new Date(p.key + 'T00:00:00Z').getUTCDay()).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
describe('gate 4: cardio statistics', () => {
  it('30 min 4 km + 20 min 2 km → 50 min, 6 km, 7.2 km/h; + 10 min unknown → 60 min, still 7.2, 2 valid', async () => {
    const c = await client();
    const d = daysAgo(1);
    await cardio(c, d, 30, 4);
    await cardio(c, d, 20, 2);
    let r = (await c.get(`/analytics/cardio?from=${d}&to=${d}`)).body;
    expect(r.totals).toMatchObject({ sessions: 2, activeSec: 3000, distanceM: 6000, avgSpeedKmh: 7.2, validDistance: 2 });
    await cardio(c, d, 10, null);
    r = (await c.get(`/analytics/cardio?from=${d}&to=${d}`)).body;
    expect(r.totals).toMatchObject({ sessions: 3, activeSec: 3600, distanceM: 6000, avgSpeedKmh: 7.2, validDistance: 2, distanceKnown: 2 });
    const g = r.groups[0];
    expect(g.sessions.map((s: any) => s.speedKmh)).toEqual([8, 6, null]);
    expect(g.sessions[0]).toMatchObject({ paceSecPerKm: 450, targetSeconds: 1800, activeSeconds: 1800 });
  });

  it('types are kept apart; no records → no groups; a deleted cardio disappears', async () => {
    const c = await client();
    let r = (await c.get('/analytics/cardio')).body;
    expect(r.groups).toEqual([]);
    expect(r.totals.avgSpeedKmh).toBeNull();
    const d = daysAgo(1);
    await cardio(c, d, 30, 4, 'treadmill_run');
    const walk = await cardio(c, d, 30, 3, 'treadmill_walk');
    await cardio(c, d, 30, 10, 'cycle');
    r = (await c.get('/analytics/cardio')).body;
    expect(r.groups.map((g: any) => g.type).sort()).toEqual(['cycle', 'treadmill_run', 'treadmill_walk']);
    expect(r.groups.find((g: any) => g.type === 'cycle').sessions[0].paceSecPerKm).toBeNull();
    expect((await c.del(`/cardio/${walk.id}`)).status).toBe(204);
    r = (await c.get('/analytics/cardio')).body;
    expect(r.groups.map((g: any) => g.type).sort()).toEqual(['cycle', 'treadmill_run']);
  });
});

// ---------------------------------------------------------------------------------------------
describe('empty data, home, focus, access', () => {
  it('empty history: empty lists and nulls, never invented values', async () => {
    const c = await client();
    expect((await series(c))).toEqual([]);
    const ov = (await c.get('/analytics/overview')).body;
    expect(ov.totals).toMatchObject({ strengthSessions: 0, cardioSessions: 0, trainingDays: 0 });
    expect(ov.muscles.primary).toEqual([]);
    const h = (await c.get('/analytics/home')).body;
    expect(h.focus).toBeNull();
    expect(h.week.strengthSessions).toBe(0);
    expect((await c.get('/analytics/strength?key=nope%7Cx%23single')).status).toBe(404);
    expect((await c.get('/analytics/strength?key=bad')).status).toBe(400);
    expect((await c.get('/analytics/overview?from=2026-02-30')).status).toBe(400);
    expect((await c.get(`/analytics/overview?from=${daysAgo(1)}&to=${daysAgo(3)}`)).status).toBe(400);
  });

  it('home: this week + chosen focus curve; single point stays a single point', async () => {
    const c = await client();
    await workout(c, localDateOf(Date.now(), 'Asia/Singapore'), [{ id: CRUNCH, sets: [{ reps: 20 }] }]);
    const key = keyOf(await series(c), CRUNCH, 'single');
    expect((await c.put('/settings/focus', { key })).status).toBe(200);
    const h = (await c.get('/analytics/home')).body;
    expect(h.week.strengthSessions).toBe(1);
    expect(h.focus).toMatchObject({ key, unit: 'reps' });
    expect(h.focus.points).toHaveLength(1);
    expect((await c.put('/settings/focus', { key: null })).status).toBe(200);
    expect((await c.get('/analytics/home')).body.focus).toBeNull();
  });

  it('requires a session; writing the focus needs CSRF + Origin', async () => {
    expect((await call('/api/v1/analytics/overview')).status).toBe(401);
    expect((await call('/api/v1/analytics/strength/series')).status).toBe(401);
    const c = await client();
    expect((await call('/api/v1/settings/focus', { method: 'PUT', body: { key: null }, cookie: c.cookie })).status).toBe(403);
    expect((await call('/api/v1/settings/focus', { method: 'PUT', body: { key: null }, cookie: c.cookie, csrf: c.csrfToken, origin: 'https://evil.example' })).status).toBe(403);
  });
});
