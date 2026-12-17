import { beforeEach, describe, expect, it } from 'vitest';
import { localDateOf } from '../src/training/service';
import { call, client, env, resetTraining } from './helpers';

type C = Awaited<ReturnType<typeof client>>;
const uuid = () => crypto.randomUUID();
const today = () => localDateOf(Date.now(), 'Asia/Singapore');
const daysAgo = (n: number) => localDateOf(Date.now() - n * 86400000, 'Asia/Singapore');

const UNCONFIRMED_DEFAULTS = ['上斜哑铃卧推', '单臂低位向上夹胸', '绳索三头下压', '跪姿绳索卷腹'];

async function plan(c: C) {
  const r = await c.get('/plans/current');
  expect(r.status).toBe(200);
  return r.body;
}
const day = (p: any, key: string) => p.days.find((d: any) => d.dayKey === key);
async function equipment(c: C, code: string) {
  const r = await c.get('/equipment');
  return r.body.find((e: any) => e.code === code);
}
async function confirmKg(c: C, code: string) {
  const e = await equipment(c, code);
  const r = await c.patch(`/equipment/${e.id}`, { scale: 'kg' });
  expect(r.status).toBe(200);
}
async function start(c: C, dayKey: string | null, extra: Record<string, unknown> = {}) {
  const p = await plan(c);
  const r = await c.post('/workouts', { id: uuid(), planDayId: dayKey ? day(p, dayKey).id : null, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
/** The full-replace body for PUT /workouts/:id from a server workout. */
const toSave = (src: any) => { const w = structuredClone(src); return {
  baseRevision: w.revision,
  localDate: w.localDate,
  notes: w.notes,
  exercises: w.exercises.map((e: any) => ({
    id: e.id,
    exerciseId: e.exerciseId,
    position: e.position,
    skipped: e.skipped,
    notes: e.notes,
    targetSets: e.targetSets,
    repMin: e.repMin,
    repMax: e.repMax,
    restSec: e.restSec,
    sets: e.sets,
  })),
}; };
/** Completes set n of exercise i with weight/reps (kg mode) and saves. */
async function completeSet(c: C, w: any, i: number, n: number, kg: number | null, reps: number, level: number | null = null) {
  const body = toSave(w);
  Object.assign(body.exercises[i].sets[n], { weightKg: kg, level, reps, status: 'completed', completedAt: Date.now() });
  const r = await c.put(`/workouts/${w.id}`, body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}
async function finish(c: C, w: any, extra: Record<string, unknown> = {}) {
  return c.post(`/workouts/${w.id}/finish`, { requestId: uuid(), baseRevision: w.revision, ...extra });
}
/** Completes every target set of a workout (12 kg / 10 reps, or level 5 on unconfirmed machines). */
async function completeAll(c: C, w: any) {
  const body = toSave(w);
  w.exercises.forEach((e: any, i: number) =>
    body.exercises[i].sets.forEach((s: any) => {
      const lvl = e.weightMode === 'machine_display' && e.scale !== 'kg';
      Object.assign(s, { weightKg: lvl || e.weightMode === 'bodyweight' ? null : 12, level: lvl ? 5 : null, reps: 10, status: 'completed', completedAt: Date.now() });
    }),
  );
  const r = await c.put(`/workouts/${w.id}`, body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}

beforeEach(resetTraining);

describe('default PPL plan and equipment', () => {
  it('seeds 4/4/5 exercises from confirmed equipment only, idempotently', async () => {
    const c = await client();
    const p = await plan(c);
    expect(p.days.map((d: any) => d.dayKey)).toEqual(['push', 'pull', 'legs', 'rest']);
    const enabled = (k: string) => day(p, k).exercises.filter((e: any) => e.enabled);
    expect(enabled('push').map((e: any) => e.exerciseName)).toEqual(['固定器械坐姿推胸', '蝴蝶机夹胸', '哑铃侧平举', '哑铃过头臂屈伸']);
    expect(enabled('pull').map((e: any) => e.exerciseName)).toEqual(['高位下拉', '坐姿绳索划船', '反向蝴蝶机飞鸟', '哑铃弯举']);
    expect(enabled('legs').map((e: any) => e.exerciseName)).toEqual(['坐姿蹬腿', '双哑铃罗马尼亚硬拉', '俯卧腿弯举', '哑铃站姿提踵', '地面卷腹']);
    expect(enabled('push').map((e: any) => `${e.targetSets}x${e.repMin}-${e.repMax}/${e.restSec}`)).toEqual(['4x8-12/120', '3x10-15/75', '4x12-15/75', '4x10-15/75']);
    // Leg extension is optional only: present but off.
    expect(day(p, 'legs').exercises.find((e: any) => e.exerciseName === '坐姿腿屈伸').enabled).toBe(false);
    for (const d of p.days) for (const e of d.exercises) {
      if (e.enabled) expect(e.available, e.exerciseName).toBe(true);
      expect(UNCONFIRMED_DEFAULTS).not.toContain(e.exerciseName);
    }
    // Load conventions: overhead extension = one dumbbell ×1, laterals/RDL/calf/curl ×2.
    const mult = (k: string, n: string) => day(p, k).exercises.find((e: any) => e.exerciseName === n).loadMultiplier;
    expect(mult('push', '哑铃过头臂屈伸')).toBe(1);
    expect([mult('push', '哑铃侧平举'), mult('legs', '双哑铃罗马尼亚硬拉'), mult('legs', '哑铃站姿提踵'), mult('pull', '哑铃弯举')]).toEqual([2, 2, 2, 2]);
    expect(day(p, 'push').estMinutes).toBeGreaterThan(20);
    const again = await plan(c);
    expect(again.id).toBe(p.id);
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM plans').first<{ n: number }>();
    expect(n?.n).toBe(1);
    // Unconfirmed capabilities start disabled.
    for (const code of ['adjustable_bench', 'low_pulley', 'triceps_attachment', 'crunch_attachment']) expect((await equipment(c, code)).available).toBe(false);
  });

  it('replacements need the capability; enabling it allows the swap without touching history', async () => {
    const c = await client();
    // History first: a finished push workout with the pec deck.
    let w = await start(c, 'push');
    w = await completeSet(c, w, 1, 0, null, 12, 4);
    expect((await finish(c, w)).status).toBe(200);

    let p = await plan(c);
    const fly = day(p, 'push').exercises.find((e: any) => e.slotCode === 'push_fly');
    const incline = fly.alternatives.find((a: any) => a.name === '上斜哑铃卧推');
    expect(incline.available).toBe(false);
    const denied = await c.patch(`/plan-exercises/${fly.id}`, { exerciseId: incline.exerciseId });
    expect(denied.status).toBe(422);
    // Since 2026-12-17 a slot may take any available exercise (alternatives are only recommendations); switch back.
    const curl = day(p, 'pull').exercises.find((e: any) => e.exerciseName === '哑铃弯举');
    expect((await c.patch(`/plan-exercises/${fly.id}`, { exerciseId: curl.exerciseId })).status).toBe(200);
    expect((await c.patch(`/plan-exercises/${fly.id}`, { exerciseId: fly.exerciseId })).status).toBe(200);

    const bench = await equipment(c, 'adjustable_bench');
    expect((await c.patch(`/equipment/${bench.id}`, { available: true })).status).toBe(200);
    const ok = await c.patch(`/plan-exercises/${fly.id}`, { exerciseId: incline.exerciseId });
    expect(ok.status).toBe(200);
    p = ok.body;
    // Incline press moves before the machine chest press, sets 4×8–12 kept editable; multiplier ×2.
    const push = day(p, 'push').exercises.sort((a: any, b: any) => a.position - b.position);
    expect(push.map((e: any) => e.exerciseName).slice(0, 2)).toEqual(['上斜哑铃卧推', '固定器械坐姿推胸']);
    expect(push[0].loadMultiplier).toBe(2);
    expect(p.version).toBeGreaterThan(1);

    const old = await c.get(`/workouts/${w.id}`);
    expect(old.body.exercises.map((e: any) => e.name)).toContain('蝴蝶机夹胸');
    expect(old.body.exercises.map((e: any) => e.name)).not.toContain('上斜哑铃卧推');
  });

  it('machine scale: levels until kg is confirmed; settings change the comparison key', async () => {
    const c = await client();
    let w = await start(c, 'push');
    expect(w.exercises[0].scale).toBe('level');
    const body = toSave(w);
    Object.assign(body.exercises[0].sets[0], { weightKg: 30, reps: 10, status: 'completed', completedAt: Date.now() });
    const r = await c.put(`/workouts/${w.id}`, body);
    expect(r.status).toBe(422); // no invented kg
    w = await completeSet(c, w, 0, 0, null, 10, 7);
    expect(w.exercises[0].sets[0].level).toBe(7);
    const keyLevel = w.exercises[0].comparisonKey;
    await c.post(`/workouts/${w.id}/discard`);

    await confirmKg(c, 'chest_press_machine');
    const w2 = await start(c, 'push');
    expect(w2.exercises[0].scale).toBe('kg');
    expect(w2.exercises[0].comparisonKey).not.toBe(keyLevel);
    const eq = await equipment(c, 'chest_press_machine');
    await c.patch(`/equipment/${eq.id}`, { machineNo: '3', seatSetting: '4' });
    const w2b = await c.get(`/workouts/${w2.id}`);
    // The draft keeps its start snapshot.
    expect(w2b.body.exercises[0].equipment.machineNo).toBe(null);
    await c.post(`/workouts/${w2.id}/discard`);
    const w3 = await start(c, 'push');
    expect(w3.exercises[0].equipment).toMatchObject({ machineNo: '3', seatSetting: '4' });
    expect(w3.exercises[0].comparisonKey).not.toBe(w2.exercises[0].comparisonKey);
    // Dumbbells cannot get a machine scale.
    const db = await equipment(c, 'dumbbells');
    expect((await c.patch(`/equipment/${db.id}`, { scale: 'level' })).status).toBe(422);
  });
});

describe('workout lifecycle', () => {
  it('start is idempotent and only one draft may exist', async () => {
    const c = await client();
    const p = await plan(c);
    const id = uuid();
    const a = await c.post('/workouts', { id, planDayId: day(p, 'push').id });
    expect(a.status).toBe(201);
    expect(a.body.exercises).toHaveLength(4);
    expect(a.body.exercises[0].sets).toHaveLength(4);
    expect(a.body.exercises[0].sets.every((s: any) => s.status === 'pending' && s.weightKg === null)).toBe(true);
    expect(a.body.isPlannedDay).toBe(true);
    expect(a.body.localDate).toBe(today());
    const again = await c.post('/workouts', { id, planDayId: day(p, 'push').id });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(id);
    const other = await c.post('/workouts', { id: uuid(), planDayId: day(p, 'pull').id });
    expect(other.status).toBe(409);
    expect(other.body).toMatchObject({ error: 'draft_exists', draftId: id });
    expect((await c.get('/workouts/active')).body.draft.id).toBe(id);
    expect((await c.post('/workouts', { id: uuid(), planDayId: day(p, 'rest').id })).status).toBe(409);
    await c.post(`/workouts/${id}/discard`);
    expect((await c.get('/workouts/active')).body.draft).toBe(null);
    expect((await c.post('/workouts', { id: uuid(), planDayId: day(p, 'rest').id })).status).toBe(422);
  });

  it('push day: first set 30 kg × 10, finish advances the plan exactly once', async () => {
    const c = await client();
    await confirmKg(c, 'chest_press_machine');
    let w = await start(c, 'push');
    w = await completeSet(c, w, 0, 0, 30, 10);
    expect(w.exercises[0].sets[0]).toMatchObject({ weightKg: 30, reps: 10, status: 'completed' });
    expect(w.revision).toBe(2);
    expect((await env.DB.prepare('SELECT weight_g FROM workout_sets WHERE id = ?').bind(w.exercises[0].sets[0].id).first<{ weight_g: number }>())?.weight_g).toBe(30000);
    w = await completeAll(c, w);
    const f1 = await finish(c, w);
    expect(f1.status).toBe(200);
    expect(f1.body).toMatchObject({ alreadyFinished: false, partial: false });
    expect(f1.body.workout).toMatchObject({ status: 'completed', advancedPlan: true });
    expect((await plan(c)).nextDayPosition).toBe(1);
    // Repeating finish (same or new request id) never advances again.
    const f2 = await c.post(`/workouts/${w.id}/finish`, { requestId: uuid(), baseRevision: w.revision });
    expect(f2.status).toBe(200);
    expect(f2.body.alreadyFinished).toBe(true);
    expect((await plan(c)).nextDayPosition).toBe(1);
  });

  it('finish needs a completed working set; partial asks before advancing', async () => {
    const c = await client();
    let w = await start(c, 'push');
    expect((await finish(c, w)).status).toBe(422);
    // A warm-up alone is not enough.
    const body = toSave(w);
    body.exercises[1].sets.push({ ...body.exercises[1].sets[0], id: uuid(), groupId: uuid(), setIndex: 9, setType: 'warmup', level: 2, reps: 10, status: 'completed', completedAt: Date.now() });
    w = (await c.put(`/workouts/${w.id}`, body)).body;
    expect((await finish(c, w)).status).toBe(422);
    w = await completeSet(c, w, 1, 0, null, 12, 4);
    const f = await finish(c, w); // partial, no advance flag
    expect(f.body).toMatchObject({ partial: true });
    expect(f.body.workout.advancedPlan).toBe(false);
    expect((await plan(c)).nextDayPosition).toBe(0);

    let w2 = await start(c, 'push');
    w2 = await completeSet(c, w2, 1, 0, null, 12, 4);
    const f2 = await finish(c, w2, { advance: true });
    expect(f2.body.workout.advancedPlan).toBe(true);
    expect((await plan(c)).nextDayPosition).toBe(1);
  });

  it('backfill, manual day swap and free workouts never advance the plan', async () => {
    const c = await client();
    let p = await plan(c);
    // Backfill (due day, but a past date).
    let b = await start(c, 'push', { backfill: true, localDate: daysAgo(2) });
    expect(b).toMatchObject({ isBackfill: true, isPlannedDay: false, localDate: daysAgo(2) });
    b = await completeAll(c, b);
    expect((await finish(c, b)).body.workout.advancedPlan).toBe(false);
    // Not today and not backfill → rejected; future backfill → rejected.
    expect((await c.post('/workouts', { id: uuid(), planDayId: day(p, 'push').id, localDate: daysAgo(1) })).status).toBe(422);
    expect((await c.post('/workouts', { id: uuid(), planDayId: day(p, 'push').id, backfill: true, localDate: '2999-01-01' })).status).toBe(422);
    // Manual swap: legs while push is due.
    let l = await start(c, 'legs');
    expect(l.isPlannedDay).toBe(false);
    l = await completeAll(c, l);
    expect((await finish(c, l)).body.workout.advancedPlan).toBe(false);
    // Free workout: add an exercise by hand.
    let fr = await start(c, null);
    expect(fr.exercises).toHaveLength(0);
    const ex = (await c.get('/exercises')).body.find((e: any) => e.code === 'db_curl');
    const body = toSave(fr);
    const setId = uuid();
    body.exercises.push({
      id: uuid(), exerciseId: ex.id, position: 0, skipped: false, notes: null, targetSets: null, repMin: null, repMax: null, restSec: 60,
      sets: [{ id: setId, setIndex: 0, groupId: setId, setType: 'working', weightKg: 10, level: null, assistKg: null, reps: 12, side: 'none', loadMultiplier: 2, rir: 2, status: 'completed', completedAt: Date.now(), notes: null, painFlag: false, formFlag: false }],
    });
    fr = (await c.put(`/workouts/${fr.id}`, body)).body;
    expect(fr.exercises[0].name).toBe('哑铃弯举');
    expect((await finish(c, fr)).body.workout.advancedPlan).toBe(false);
    p = await plan(c);
    expect(p.nextDayPosition).toBe(0);
  });

  it('revision conflict returns 409 with the server version and writes nothing', async () => {
    const c = await client();
    await confirmKg(c, 'chest_press_machine');
    const w = await start(c, 'push');
    const deviceA = toSave(w);
    const deviceB = toSave(w);
    Object.assign(deviceA.exercises[0].sets[0], { weightKg: 30, reps: 10, status: 'completed', completedAt: Date.now() });
    Object.assign(deviceB.exercises[0].sets[0], { weightKg: 50, reps: 5, status: 'completed', completedAt: Date.now() });
    expect((await c.put(`/workouts/${w.id}`, deviceA)).status).toBe(200);
    const stale = await c.put(`/workouts/${w.id}`, deviceB);
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('revision_conflict');
    expect(stale.body.server.revision).toBe(2);
    expect(stale.body.server.exercises[0].sets[0].weightKg).toBe(30);
    // Explicit overwrite: resend on top of the server revision.
    const overwrite = await c.put(`/workouts/${w.id}`, { ...deviceB, baseRevision: 2 });
    expect(overwrite.status).toBe(200);
    expect(overwrite.body.exercises[0].sets[0].weightKg).toBe(50);
    // Finish with a stale revision is refused too.
    expect((await finish(c, { ...w, revision: 2 })).status).toBe(409);
  });

  it('previous performance comes from the same comparison key and is only a suggestion', async () => {
    const c = await client();
    await confirmKg(c, 'chest_press_machine');
    let w = await start(c, 'push');
    w = await completeSet(c, w, 0, 0, 30, 10);
    await finish(c, w);
    const next = await start(c, 'push');
    const key = next.exercises[0].comparisonKey;
    expect(next.previous[key].sets[0]).toMatchObject({ weightKg: 30, reps: 10 });
    expect(next.previous[key].localDate).toBe(today());
    // Prefill is never auto-completed.
    expect(next.exercises[0].sets.every((s: any) => s.status === 'pending' && s.weightKg === null)).toBe(true);
    // Unrelated exercises have no history.
    expect(next.previous[next.exercises[2].comparisonKey]).toBeUndefined();
    await c.post(`/workouts/${next.id}/discard`);
    // A soft-deleted workout no longer counts.
    expect((await c.del(`/workouts/${w.id}`)).status).toBe(204);
    const after = await start(c, 'push');
    expect(after.previous[key]).toBeUndefined();
  });
});

describe('history', () => {
  it('lists same-day workouts, edits explicitly, soft-deletes, and template edits do not rewrite it', async () => {
    const c = await client();
    let a = await start(c, 'push');
    a = await completeAll(c, a);
    a = (await finish(c, a)).body.workout;
    let b = await start(c, 'push', { backfill: true, localDate: today() }); // same-day second workout
    b = await completeSet(c, b, 2, 0, 6, 15);
    b = (await finish(c, b)).body.workout;
    const list = await c.get(`/workouts?from=${daysAgo(31)}&to=${today()}`);
    expect(list.body.map((x: any) => x.id)).toEqual([b.id, a.id]);
    expect(list.body[1]).toMatchObject({ dayName: '推', exerciseCount: 4, completedSets: 15 });

    // Template edits after the fact.
    const p = await plan(c);
    await c.patch(`/plans/${p.id}`, { name: '新名字' });
    await c.patch(`/plans/${p.id}/days/${day(p, 'push').id}`, { name: '推（胸肩）' });
    await c.patch(`/plan-exercises/${day(p, 'push').exercises[0].id}`, { targetSets: 2, repMin: 5, repMax: 6 });
    const old = (await c.get(`/workouts/${a.id}`)).body;
    expect(old).toMatchObject({ planName: '推拉腿三分化', dayName: '推', planVersion: 1 });
    expect(old.exercises[0]).toMatchObject({ targetSets: 4, repMin: 8, repMax: 12 });
    expect(old.exercises[0].sets).toHaveLength(4);

    // Explicit history edit: change date and one value; must keep ≥1 completed working set.
    const edit = toSave(old);
    edit.localDate = daysAgo(3);
    edit.exercises[0].sets[0].reps = 11;
    const saved = await c.put(`/workouts/${a.id}`, edit);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ status: 'completed', localDate: daysAgo(3) });
    expect((await plan(c)).nextDayPosition).toBe(1); // editing history never moves the pointer
    const emptied = toSave(saved.body);
    emptied.exercises.forEach((e: any) => e.sets.forEach((s: any) => Object.assign(s, { status: 'pending', completedAt: null })));
    expect((await c.put(`/workouts/${a.id}`, emptied)).status).toBe(422);
    expect((await c.put(`/workouts/${a.id}`, { ...edit, localDate: '2999-01-01', baseRevision: saved.body.revision })).status).toBe(422);

    expect((await c.del(`/workouts/${b.id}`)).status).toBe(204);
    expect((await c.del(`/workouts/${b.id}`)).status).toBe(204);
    expect((await c.get(`/workouts/${b.id}`)).status).toBe(404);
    const list2 = await c.get(`/workouts?from=${daysAgo(31)}&to=${today()}`);
    expect(list2.body.map((x: any) => x.id)).toEqual([a.id]);
  });
});

describe('plan editing', () => {
  it('light version needs confirmation; next day changes only explicitly; reorder validates', async () => {
    const c = await client();
    const p = await plan(c);
    expect((await c.post(`/plans/${p.id}/light`, {})).status).toBe(400);
    const light = await c.post(`/plans/${p.id}/light`, { confirm: true });
    expect(light.status).toBe(200);
    expect(day(light.body, 'push').exercises.map((e: any) => e.targetSets)).toEqual([3, 2, 3, 3]);
    expect((await c.put(`/plans/${p.id}/next-day`, { position: 3 })).body.nextDayPosition).toBe(3);
    expect((await c.put(`/plans/${p.id}/next-day`, { position: 9 })).status).toBe(422);
    const push = day(p, 'push');
    const ids = push.exercises.map((e: any) => e.id).reverse();
    const re = await c.put(`/plans/${p.id}/days/${push.id}/order`, { ids });
    expect(day(re.body, 'push').exercises.map((e: any) => e.id)).toEqual(ids);
    expect((await c.put(`/plans/${p.id}/days/${push.id}/order`, { ids: ids.slice(1) })).status).toBe(422);
    expect((await c.patch(`/plan-exercises/${push.exercises[0].id}`, { repMin: 15, repMax: 8 })).status).toBe(422);
    expect((await c.patch(`/plan-exercises/${push.exercises[0].id}`, { loadMultiplier: 2 })).status).toBe(422); // machine ×2
  });
});

describe('validation and access', () => {
  it('rejects bad values and load conventions', async () => {
    const c = await client();
    const w = await start(c, 'push');
    const put = (mut: (b: any) => void) => {
      const b = toSave(w);
      mut(b);
      return c.put(`/workouts/${w.id}`, b);
    };
    const s = (b: any, i: number) => b.exercises[i].sets[0];
    expect((await put((b) => Object.assign(s(b, 2), { weightKg: -5 }))).status).toBe(400);
    expect((await put((b) => Object.assign(s(b, 2), { weightKg: 5.0001 }))).status).toBe(400);
    expect((await put((b) => Object.assign(s(b, 2), { reps: 1.5 }))).status).toBe(400);
    expect((await put((b) => Object.assign(s(b, 2), { side: 'middle' }))).status).toBe(400);
    expect((await put((b) => Object.assign(s(b, 2), { assistKg: 5 }))).status).toBe(422);
    expect((await put((b) => Object.assign(s(b, 0), { level: 3, loadMultiplier: 2 }))).status).toBe(422);
    expect((await put((b) => Object.assign(s(b, 2), { status: 'completed', reps: 10, weightKg: null }))).status).toBe(422);
    expect((await put((b) => Object.assign(s(b, 2), { status: 'completed', reps: null, weightKg: 5 }))).status).toBe(422);
    expect((await put((b) => (b.exercises[2].exerciseId = uuid()))).status).toBe(422);
    expect((await put((b) => (b.exercises[1].sets[0].id = b.exercises[2].sets[0].id))).status).toBe(400);
    // Unconfirmed capability cannot be added in a workout either.
    const incline = (await c.get('/exercises')).body.find((e: any) => e.code === 'incline_db_press');
    expect(incline.available).toBe(false);
    expect((await put((b) => (b.exercises[1].exerciseId = incline.id))).status).toBe(422);
    // Unilateral: left/right are separate rows sharing a group id, each with its own values.
    const g = uuid();
    const uni = await put((b) => {
      const base = s(b, 2);
      b.exercises[2].sets = [
        { ...base, id: uuid(), groupId: g, side: 'left', weightKg: 6, reps: 12, status: 'completed', completedAt: Date.now() },
        { ...base, id: uuid(), groupId: g, side: 'right', weightKg: 6, reps: 10, status: 'completed', completedAt: Date.now() },
      ];
    });
    expect(uni.status).toBe(200);
    expect(uni.body.exercises[2].sets.map((x: any) => `${x.side}:${x.reps}`)).toEqual(['left:12', 'right:10']);
  });

  it('requires a session and the CSRF token', async () => {
    const c = await client();
    expect((await call('/api/v1/plans/current')).status).toBe(401);
    expect((await call('/api/v1/workouts', { method: 'POST', body: { id: uuid(), planDayId: null }, cookie: c.cookie })).status).toBe(403);
    expect((await call('/api/v1/workouts', { method: 'POST', body: { id: uuid(), planDayId: null }, cookie: c.cookie, csrf: c.csrfToken, origin: 'https://evil.example' })).status).toBe(403);
    expect((await c.get(`/workouts/${uuid()}`)).status).toBe(404);
    expect((await c.get('/workouts/not-a-uuid')).status).toBe(400);
  });
});
