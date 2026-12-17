import { beforeEach, describe, expect, it } from 'vitest';
import { EQUIPMENT, EXERCISES } from '../src/training/catalog';
import { LIBRARY } from '../src/training/library';
import { TEMPLATES } from '../src/training/templates';
import { call, client, env, resetTraining } from './helpers';

// S05 gate: templates copy/edit/switch (default PPL unchanged), unconfirmed equipment never selectable,
// history snapshots + comparison keys stable, quick plan records only what was done, custom + timed exercises,
// archived history, cardio rule snapshot, plan pointer never advanced twice or on a plan switched away from,
// backup round trip of the new entities (+ v1 upgrade).

type C = Awaited<ReturnType<typeof client>>;
const uuid = () => crypto.randomUUID();

const current = async (c: C) => (await c.get('/plans/current')).body;
const exByCode = async (c: C, code: string) => (await c.get('/exercises?archived=1')).body.find((e: any) => e.code === code);
async function equip(c: C, code: string, patch: Record<string, unknown>) {
  const e = (await c.get('/equipment')).body.find((x: any) => x.code === code);
  const r = await c.patch(`/equipment/${e.id}`, patch);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}
async function copyTemplate(c: C, template: string, name?: string) {
  const r = await c.post('/plans', { id: uuid(), template, ...(name ? { name } : {}) });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
async function startDay(c: C, dayId: string | null, extra: Record<string, unknown> = {}) {
  const r = await c.post('/workouts', { id: uuid(), planDayId: dayId, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
const toSave = (src: any) => {
  const w = structuredClone(src);
  return {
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
  };
};
/** Completes every set of the exercises at `which` (all when omitted) with a value that fits the load convention. */
async function completeAll(c: C, w: any, which?: number[]) {
  const body = toSave(w);
  body.exercises.forEach((e: any, i: number) => {
    if (which && !which.includes(i)) return;
    const src = w.exercises[i];
    for (const s of e.sets) {
      const lvl = src.weightMode === 'machine_display' && src.scale !== 'kg';
      if (src.measure === 'duration') Object.assign(s, { durationSec: 45, reps: null });
      else Object.assign(s, { weightKg: lvl || src.weightMode === 'bodyweight' ? null : 10, level: lvl ? 6 : null, reps: 10 });
      Object.assign(s, { status: 'completed', completedAt: Date.now() });
    }
  });
  const r = await c.put(`/workouts/${w.id}`, body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}
async function finish(c: C, w: any, extra: Record<string, unknown> = {}) {
  const r = await c.post(`/workouts/${w.id}/finish`, { requestId: uuid(), baseRevision: w.revision, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}
const customInput = (over: Record<string, unknown> = {}) => ({
  name: '哑铃俯身划船（自定义）',
  nameEn: 'DB Bent-over Row',
  aliases: ['双手划船'],
  primaryMuscles: ['背'],
  secondaryMuscles: ['二头'],
  equipmentCode: 'dumbbells',
  weightMode: 'dumbbell_each',
  measure: 'reps',
  defaultLoadMultiplier: 2,
  cues: ['背部平直', '手肘贴身'],
  mistakes: ['耸肩'],
  substitutes: [],
  rec: { sets: 3, min: 8, max: 12, restSec: 90 },
  ...over,
});

beforeEach(resetTraining);

describe('S05 library content', () => {
  it('every built-in exercise has original library text, valid substitutes and a sane recommendation', () => {
    const codes = new Set(EXERCISES.map((e) => e.code));
    expect(EXERCISES.length).toBeGreaterThanOrEqual(33); // 19 (S01) + 14 new; 腿屈伸 already existed
    for (const e of EXERCISES) {
      const l = LIBRARY[e.code];
      expect(l, e.code).toBeTruthy();
      expect(l.nameEn.length).toBeGreaterThan(2);
      expect(l.cues.length, e.code).toBeGreaterThanOrEqual(3);
      expect(l.cues.length, e.code).toBeLessThanOrEqual(5);
      expect(l.mistakes.length, e.code).toBeGreaterThanOrEqual(1);
      for (const s of l.substitutes) expect(codes.has(s), `${e.code} → ${s}`).toBe(true);
      const [sets, min, max] = l.rec;
      expect(sets).toBeGreaterThan(0);
      expect(min).toBeLessThanOrEqual(max);
      if (e.measure === 'duration') expect(min).toBeGreaterThanOrEqual(5);
      else expect(max).toBeLessThanOrEqual(100);
    }
    // No default template slot needs an unconfirmed device or a double cable.
    const off = new Set(EQUIPMENT.filter((q) => !q.available).map((q) => q.code));
    for (const t of TEMPLATES)
      for (const d of t.days)
        for (const s of d.slots) {
          const ex = EXERCISES.find((x) => x.code === s.exercise)!;
          expect(off.has(ex.equipment ?? '') || off.has(ex.requires ?? ''), `${t.code}/${s.slot}`).toBe(false);
        }
  });

  it('an older database gains the new built-ins and equipment without touching edits', async () => {
    const c = await client();
    await equip(c, 'dumbbells', { notes: '最大 30kg' });
    await env.DB.batch([
      env.DB.prepare("DELETE FROM exercises WHERE code IN ('straight_arm_pulldown', 'plank')"),
      env.DB.prepare("DELETE FROM equipment_profiles WHERE code = 'straight_bar'"),
    ]);
    const list = (await c.get('/exercises')).body;
    expect(list.find((e: any) => e.code === 'plank')).toMatchObject({ measure: 'duration', available: true, nameEn: 'Plank' });
    expect(list.find((e: any) => e.code === 'straight_arm_pulldown')).toMatchObject({ available: false, requiresName: '高位直杆/长杆附件' });
    const eq = (await c.get('/equipment')).body;
    expect(eq.find((e: any) => e.code === 'straight_bar')).toMatchObject({ available: false });
    expect(eq.find((e: any) => e.code === 'dumbbells').notes).toBe('最大 30kg');
  });
});

describe('S05 templates and plans', () => {
  it('lists templates with frequency, counts, time, equipment; copies are editable and the default PPL stays current', async () => {
    const c = await client();
    const before = await current(c);
    expect(before).toMatchObject({ templateCode: 'ppl_default', isActive: true, archived: false });
    const t = (await c.get('/plan-templates')).body;
    expect(t.map((x: any) => x.code)).toEqual(['ppl_default', 'full_body_ab', 'upper_lower', 'five_split', 'quick_30']);
    const fb = t.find((x: any) => x.code === 'full_body_ab');
    expect(fb).toMatchObject({ trainingDays: 2, exerciseCount: 12, weeklySets: 30 }); // A 3+3+3+2+2+2, B 3+2+3+3+2+2
    expect(fb.frequency).toContain('2–3');
    expect(fb.equipment.every((e: any) => e.available)).toBe(true);
    expect(fb.days.map((d: any) => d.name)).toEqual(['全身 A', '休息', '全身 B', '休息']);
    const quick = t.find((x: any) => x.code === 'quick_30');
    for (const d of quick.days) expect(d.estMinutes).toBeGreaterThanOrEqual(20), expect(d.estMinutes).toBeLessThanOrEqual(30);
    expect(quick.days[2].exercises.find((e: any) => e.name.includes('罗马尼亚'))).toMatchObject({ enabled: false });
    expect(t.find((x: any) => x.code === 'five_split').description).toContain('不是默认推荐');

    for (const code of ['full_body_ab', 'upper_lower', 'five_split', 'quick_30', 'ppl_default']) {
      const p = await copyTemplate(c, code);
      expect(p).toMatchObject({ templateCode: code, isActive: false });
    }
    // Copying is idempotent on the client id.
    const id = uuid();
    expect((await c.post('/plans', { id, template: 'full_body_ab' })).status).toBe(201);
    expect((await c.post('/plans', { id, template: 'full_body_ab' })).status).toBe(201);
    const list = (await c.get('/plans')).body;
    expect(list).toHaveLength(7);
    expect(list[0]).toMatchObject({ id: before.id, isActive: true });
    expect(list.filter((p: any) => p.isActive)).toHaveLength(1);
    // The default plan itself did not change.
    const after = await current(c);
    expect(after.id).toBe(before.id);
    expect(after.version).toBe(before.version);
    expect(after.days.map((d: any) => [d.name, d.cardioTargetSec])).toEqual([['推', 1800], ['拉', 1800], ['腿', null], ['休息', null]]);
  });

  it('never selects unconfirmed equipment: template copy swaps or disables, add/replace/custom are refused', async () => {
    const c = await client();
    await equip(c, 'pec_deck', { available: false }); // both 夹胸 and 反向飞鸟 machines now unconfirmed
    const fb = await copyTemplate(c, 'full_body_ab');
    const b = fb.days.find((d: any) => d.name === '全身 B');
    const rear = b.exercises.find((e: any) => e.slotCode === 'fb_b_rear');
    expect(rear).toMatchObject({ exerciseName: '俯身哑铃反向飞鸟', enabled: true, available: true }); // swapped to an available alternative
    const fs = await copyTemplate(c, 'five_split');
    const fly = fs.days[0].exercises.find((e: any) => e.slotCode === 'fs_chest_fly');
    expect(fly).toMatchObject({ exerciseName: '蝴蝶机夹胸', enabled: false, available: false }); // nothing usable → disabled
    // The template preview says so too.
    const t = (await c.get('/plan-templates')).body.find((x: any) => x.code === 'full_body_ab');
    expect(t.days[2].exercises.find((e: any) => e.name === '俯身哑铃反向飞鸟')).toMatchObject({ replaced: true, available: true });

    const incline = await exByCode(c, 'incline_db_press');
    expect(incline.available).toBe(false);
    const day = fb.days[0];
    expect((await c.post(`/plans/${fb.id}/days/${day.id}/exercises`, { exerciseId: incline.id, targetSets: 3, repMin: 8, repMax: 12, restSec: 90 })).body.error).toBe('equipment_unavailable');
    const press = day.exercises.find((e: any) => e.slotCode === 'fb_a_press');
    expect((await c.patch(`/plan-exercises/${press.id}`, { exerciseId: incline.id })).body.error).toBe('equipment_unavailable');
    expect((await c.post('/exercises', customInput({ name: '低位飞鸟', equipmentCode: 'low_pulley', weightMode: 'machine_display', defaultLoadMultiplier: 1 }))).body.error).toBe(
      'equipment_unavailable',
    );
    // Once confirmed, the preferred incline press is chosen for 全身 B on a new copy.
    await equip(c, 'adjustable_bench', { available: true });
    const fb2 = await copyTemplate(c, 'full_body_ab');
    expect(fb2.days[2].exercises.find((e: any) => e.slotCode === 'fb_b_press').exerciseName).toBe('上斜哑铃卧推');
  });

  it('edits a copy (days, order, exercises, cardio), switches to it, and history keeps snapshots + comparison keys', async () => {
    const c = await client();
    const ppl = await current(c);
    // A PPL push workout first: its snapshot must survive every later template edit.
    let w = await startDay(c, ppl.days[0].id);
    w = await completeAll(c, w);
    const pplPush = (await finish(c, w)).workout;
    const pplKey = pplPush.exercises.find((e: any) => e.name === '固定器械坐姿推胸').comparisonKey;

    let p = await copyTemplate(c, 'full_body_ab', '我的全身');
    expect(p.name).toBe('我的全身');
    // Rename a day, set its cardio, add a day, reorder days, remove the added rest day.
    const a = p.days[0];
    p = (await c.patch(`/plans/${p.id}/days/${a.id}`, { name: '全身甲', cardioTargetSec: 1200, cardioType: 'cycle' })).body;
    expect(p.days[0]).toMatchObject({ name: '全身甲', cardioTargetSec: 1200, cardioType: 'cycle' });
    p = (await c.post(`/plans/${p.id}/days`, { name: '加练', rest: false })).body;
    expect(p.days.map((d: any) => d.name)).toEqual(['全身甲', '休息', '全身 B', '休息', '加练']);
    const ids = p.days.map((d: any) => d.id);
    p = (await c.put(`/plans/${p.id}/day-order`, { ids: [ids[2], ids[0], ids[1], ids[3], ids[4]] })).body;
    expect(p.days.map((d: any) => d.name)).toEqual(['全身 B', '全身甲', '休息', '休息', '加练']);
    expect(p.nextDayPosition).toBe(1); // pointer stayed on 全身甲
    p = (await c.del(`/plans/${p.id}/days/${ids[3]}`)).body;
    expect(p.days.map((d: any) => [d.name, d.position])).toEqual([['全身 B', 0], ['全身甲', 1], ['休息', 2], ['加练', 3]]);
    expect((await c.patch(`/plans/${p.id}/days/${ids[1]}`, { cardioTargetSec: 600 })).body.error).toBe('rest_day');
    // Exercises on the user's own day: any available exercise, any sets/reps; remove; move.
    const extra = p.days[3];
    const pushUp = await exByCode(c, 'push_up');
    p = (await c.post(`/plans/${p.id}/days/${extra.id}/exercises`, { exerciseId: pushUp.id, targetSets: 4, repMin: 5, repMax: 20, restSec: 60 })).body;
    const row = p.days[3].exercises[0];
    expect(row).toMatchObject({ exerciseName: '俯卧撑', targetSets: 4, repMin: 5, repMax: 20 });
    const shrug = await exByCode(c, 'db_shrug');
    p = (await c.patch(`/plan-exercises/${row.id}`, { exerciseId: shrug.id })).body;
    expect(p.days[3].exercises[0].exerciseName).toBe('哑铃耸肩');
    expect((await c.post(`/plans/${p.id}/days/${extra.id}/exercises`, { exerciseId: pushUp.id, targetSets: 3, repMin: 12, repMax: 8, restSec: 60 })).body.error).toBe('invalid_reps');
    p = (await c.del(`/plan-exercises/${p.days[3].exercises[0].id}`)).body;
    expect(p.days[3].exercises).toHaveLength(0);
    const fbPress = p.days[0].exercises.find((e: any) => e.slotCode === 'fb_b_press');
    // Template slot: any exercise is accepted (2026-12-17); switch away and back.
    p = (await c.patch(`/plan-exercises/${fbPress.id}`, { exerciseId: shrug.id })).body;
    expect(p.days[0].exercises.find((e: any) => e.id === fbPress.id).exerciseName).toBe('哑铃耸肩');
    p = (await c.patch(`/plan-exercises/${fbPress.id}`, { exerciseId: fbPress.exerciseId })).body;
    p = (await c.patch(`/plan-exercises/${fbPress.id}`, { targetSets: 4, repMin: 6, repMax: 10 })).body;

    // Switch: the copy becomes current, PPL keeps its pointer.
    const sw = await c.post(`/plans/${p.id}/activate`);
    expect(sw.status).toBe(200);
    expect((await current(c)).id).toBe(p.id);
    const pplNow = (await c.get(`/plans/${ppl.id}`)).body;
    expect(pplNow).toMatchObject({ isActive: false, nextDayPosition: 1 });
    // Start the due day (全身甲) of the new plan: planned, cardio snapshot = 20 min cycle.
    w = await startDay(c, p.days[1].id);
    expect(w).toMatchObject({ isPlannedDay: true, planName: '我的全身', dayName: '全身甲', cardioTargetSec: 1200 });
    // Same exercise + equipment → same comparison key as in PPL history.
    expect(w.exercises.find((e: any) => e.name === '固定器械坐姿推胸').comparisonKey).toBe(pplKey);
    // Template edits now do not reach this draft or the PPL history.
    const press = p.days[1].exercises.find((e: any) => e.slotCode === 'fb_a_press');
    await c.patch(`/plan-exercises/${press.id}`, { targetSets: 5 });
    await c.patch(`/plans/${p.id}/days/${p.days[1].id}`, { cardioTargetSec: null, name: '改名了' });
    w = await completeAll(c, (await c.get(`/workouts/${w.id}`)).body);
    expect(w.exercises.find((e: any) => e.name === '固定器械坐姿推胸').targetSets).toBe(3);
    const done = await finish(c, w);
    expect(done.workout).toMatchObject({ advancedPlan: true, dayName: '全身甲' });
    const offer = (await c.get(`/workouts/${w.id}/cardio`)).body.offer;
    expect(offer).toMatchObject({ targetSeconds: 1200, cardioType: 'cycle', status: 'pending' });
    expect((await c.get(`/workouts/${pplPush.id}`)).body.exercises.map((e: any) => e.name)).toEqual(pplPush.exercises.map((e: any) => e.name));
    expect((await current(c)).nextDayPosition).toBe(2);
    // The used day can no longer be deleted (history refers to it), only renamed.
    expect((await c.del(`/plans/${p.id}/days/${p.days[1].id}`)).body.error).toBe('day_in_history');
  });

  it('a plan switched away from (or archived) during a workout is not advanced; archive rules', async () => {
    const c = await client();
    const ppl = await current(c);
    const fb = await copyTemplate(c, 'full_body_ab');
    let w = await startDay(c, ppl.days[0].id);
    expect(w.isPlannedDay).toBe(true);
    expect((await c.post(`/plans/${fb.id}/activate`)).status).toBe(200);
    w = await completeAll(c, w);
    const f = await finish(c, w);
    expect(f.workout.advancedPlan).toBe(false);
    expect((await c.get(`/plans/${ppl.id}`)).body.nextDayPosition).toBe(0);
    expect((await current(c)).nextDayPosition).toBe(0);
    // Starting a day of a plan that is not current is never "planned".
    const w2 = await startDay(c, ppl.days[1].id);
    expect(w2.isPlannedDay).toBe(false);
    await c.post(`/workouts/${w2.id}/discard`);

    expect((await c.patch(`/plans/${fb.id}`, { archived: true })).body.error).toBe('active_plan');
    const arch = await c.patch(`/plans/${ppl.id}`, { archived: true });
    expect(arch.body).toMatchObject({ archived: true, isActive: false });
    expect((await c.post(`/plans/${ppl.id}/activate`)).body.error).toBe('archived');
    expect((await c.patch(`/plans/${ppl.id}`, { name: 'x' })).body.error).toBe('archived');
    expect((await c.patch(`/plan-exercises/${ppl.days[0].exercises[0].id}`, { targetSets: 2 })).body.error).toBe('archived');
    expect((await c.get('/plans')).body.at(-1)).toMatchObject({ id: ppl.id, archived: true });
    // History of the archived plan stays.
    expect((await c.get(`/workouts/${w.id}`)).body.planName).toBe('推拉腿三分化');
    expect((await c.patch(`/plans/${ppl.id}`, { archived: false })).body.archived).toBe(false);
    expect((await c.post(`/plans/${ppl.id}/activate`)).status).toBe(200);
  });

  it('quick plan: no cardio unless chosen, only completed work is recorded, no double advance', async () => {
    const c = await client();
    const q = await copyTemplate(c, 'quick_30');
    expect(q.days.map((d: any) => [d.name, d.cardioTargetSec])).toEqual([['快速推', null], ['快速拉', null], ['快速腿', null]]);
    await c.post(`/plans/${q.id}/activate`);
    // Quick push without cardio: no suggestion.
    let w = await startDay(c, q.days[0].id);
    expect(w.cardioTargetSec).toBeNull();
    w = await completeAll(c, w, [0]); // only the first exercise was done
    const f = await finish(c, w, { advance: true });
    expect(f.partial).toBe(true);
    expect(f.workout.advancedPlan).toBe(true);
    expect((await c.get(`/workouts/${w.id}/cardio`)).body.offer).toBeNull();
    const list = (await c.get(`/workouts?from=2000-01-01&to=2100-01-01`)).body.find((x: any) => x.id === w.id);
    expect(list).toMatchObject({ exerciseCount: 1, completedSets: 3 });
    const ov = (await c.get('/analytics/overview?period=week')).body;
    expect(ov.totals.strengthSets).toBe(3);
    // Repeat finish: no second advance.
    expect((await c.post(`/workouts/${w.id}/finish`, { requestId: uuid(), baseRevision: f.workout.revision, advance: true })).body.alreadyFinished).toBe(true);
    expect((await current(c)).nextDayPosition).toBe(1);
    // Choosing to inherit the original pull-day cardio (30 min) applies from the next start on.
    const pulled = (await c.patch(`/plans/${q.id}/days/${q.days[1].id}`, { cardioTargetSec: 1800 })).body;
    expect(pulled.days[1]).toMatchObject({ cardioTargetSec: 1800, cardioType: 'treadmill_run' });
    w = await startDay(c, q.days[1].id);
    w = await completeAll(c, w);
    await finish(c, w);
    expect((await c.get(`/workouts/${w.id}/cardio`)).body.offer).toMatchObject({ targetSeconds: 1800 });
    expect((await current(c)).nextDayPosition).toBe(2);
  });

  it('copy of an own plan, empty custom plan, rest-only plan cannot become current, limits and auth', async () => {
    const c = await client();
    const ppl = await current(c);
    const copy = (await c.post('/plans', { id: uuid(), copyOf: ppl.id })).body;
    expect(copy).toMatchObject({ name: '推拉腿三分化（副本）', templateCode: 'ppl_default', isActive: false, nextDayPosition: 0 });
    expect(copy.days.map((d: any) => d.exercises.length)).toEqual(ppl.days.map((d: any) => d.exercises.length));
    expect(copy.days[0].cardioTargetSec).toBe(1800);
    const blank = (await c.post('/plans', { id: uuid(), name: '空计划' })).body;
    expect(blank).toMatchObject({ name: '空计划', templateCode: 'custom' });
    expect(blank.days).toHaveLength(1);
    const restOnly = (await c.post(`/plans/${blank.id}/days`, { name: '休', rest: true })).body;
    await c.del(`/plans/${blank.id}/days/${restOnly.days[0].id}`);
    expect((await c.post(`/plans/${blank.id}/activate`)).body.error).toBe('empty_plan');
    expect((await c.post('/plans', { id: uuid(), template: 'nope' })).status).toBe(404);
    expect((await c.post('/plans', { id: uuid(), template: 'quick_30', copyOf: ppl.id })).status).toBe(400);
    expect((await call('/api/v1/plans')).status).toBe(401);
    expect((await call('/api/v1/plans', { method: 'POST', cookie: c.cookie, epoch: c.epoch, body: { id: uuid() } })).status).toBe(403);
  });
});

describe('S05 custom, timed and archived exercises', () => {
  it('custom exercise: create, favourite, filterable fields, edit keeps history, archive keeps history', async () => {
    const c = await client();
    const r = await c.post('/exercises', customInput());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const ex = r.body;
    expect(ex).toMatchObject({ custom: true, archived: false, available: true, favorite: false, measure: 'reps', nameEn: 'DB Bent-over Row', rec: { sets: 3, min: 8, max: 12, restSec: 90 } });
    expect((await c.post('/exercises', customInput())).body.error).toBe('duplicate_name');
    expect((await c.post('/exercises', customInput({ name: 'x', weightMode: 'machine_display' }))).body.error).toBe('invalid_mode');
    expect((await c.post('/exercises', customInput({ name: 'y', primaryMuscles: [] }))).status).toBe(400);
    const builtin = await exByCode(c, 'db_curl');
    expect((await c.patch(`/exercises/${builtin.id}`, { nameEn: 'x' })).body.error).toBe('builtin');
    expect((await c.put(`/exercises/${ex.id}/favorite`, { favorite: true })).body.favorite).toBe(true);
    expect((await c.put(`/exercises/${builtin.id}/favorite`, { favorite: true })).body.favorite).toBe(true);
    expect((await c.put(`/exercises/${builtin.id}/favorite`, { favorite: true })).status).toBe(200); // idempotent
    expect((await c.get('/exercises')).body.filter((e: any) => e.favorite).map((e: any) => e.code).sort()).toEqual([builtin.code, ex.code].sort());

    // Use it in a free workout, then rename + archive: the workout keeps its snapshot.
    let w = await startDay(c, null);
    const body = toSave(w);
    const sid = uuid();
    body.exercises.push({
      id: uuid(), exerciseId: ex.id, position: 0, skipped: false, notes: null, targetSets: 3, repMin: 8, repMax: 12, restSec: 90,
      sets: [{ id: sid, setIndex: 0, groupId: sid, setType: 'working', weightKg: 14, level: null, assistKg: null, reps: 10, durationSec: null, side: 'none', loadMultiplier: 2, rir: null, status: 'completed', completedAt: Date.now(), notes: null, painFlag: false, formFlag: false }],
    });
    w = (await c.put(`/workouts/${w.id}`, body)).body;
    await finish(c, w);
    expect((await c.patch(`/exercises/${ex.id}`, { name: '新名字', cues: ['新要点'] })).body).toMatchObject({ name: '新名字', cues: ['新要点'] });
    const arch = await c.patch(`/exercises/${ex.id}`, { archived: true });
    expect(arch.body).toMatchObject({ archived: true, available: false });
    expect((await c.get('/exercises')).body.some((e: any) => e.id === ex.id)).toBe(false);
    expect((await c.get('/exercises?archived=1')).body.some((e: any) => e.id === ex.id)).toBe(true);
    const hist = (await c.get(`/workouts/${w.id}`)).body;
    expect(hist.exercises[0]).toMatchObject({ name: '哑铃俯身划船（自定义）', exerciseId: ex.id });
    expect((await c.get('/analytics/strength/series')).body.some((s: any) => s.exerciseId === ex.id)).toBe(true);
    const rec = (await c.get(`/exercises/${ex.id}/record`)).body;
    expect(rec.series[0]).toMatchObject({ unit: 'kg', sessions: 1, best: { value: 14, reps: 10 } });
    // An archived exercise cannot be added to a plan or a new workout row; the row is still in the database.
    const ppl = await current(c);
    expect((await c.post(`/plans/${ppl.id}/days/${ppl.days[0].id}/exercises`, { exerciseId: ex.id, targetSets: 3, repMin: 8, repMax: 12, restSec: 90 })).body.error).toBe('unknown_exercise');
    const w2 = await startDay(c, null);
    const b2 = toSave(w2);
    b2.exercises.push({ id: uuid(), exerciseId: ex.id, position: 0, skipped: false, notes: null, targetSets: null, repMin: null, repMax: null, restSec: 90, sets: [] });
    expect((await c.put(`/workouts/${w2.id}`, b2)).body.error).toBe('equipment_unavailable');
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM exercises WHERE id = ?').bind(ex.id).first('n')).toBe(1);
    expect((await c.patch(`/exercises/${ex.id}`, { archived: false })).body.archived).toBe(false);
  });

  it('timed exercise: seconds per set, reps refused, kept out of volume, own seconds series', async () => {
    const c = await client();
    const p = await copyTemplate(c, 'full_body_ab');
    const plank = await exByCode(c, 'plank');
    expect((await c.post(`/plans/${p.id}/days/${p.days[0].id}/exercises`, { exerciseId: plank.id, targetSets: 2, repMin: 3, repMax: 60, restSec: 60 })).body.error).toBe('invalid_duration');
    const added = (await c.post(`/plans/${p.id}/days/${p.days[0].id}/exercises`, { exerciseId: plank.id, targetSets: 2, repMin: 30, repMax: 60, restSec: 60 })).body;
    const row = added.days[0].exercises.at(-1);
    expect(row).toMatchObject({ measure: 'duration', repMin: 30, repMax: 60 });
    let w = await startDay(c, p.days[0].id);
    const we = w.exercises.at(-1);
    expect(we).toMatchObject({ measure: 'duration', name: '平板支撑', repMin: 30, repMax: 60, targetSets: 2 });
    const idx = w.exercises.length - 1;
    // Reps on a timed set → 422; completed without seconds → 422; duration on a counted exercise → 422.
    let body = toSave(w);
    Object.assign(body.exercises[idx].sets[0], { reps: 10, status: 'pending' });
    expect((await c.put(`/workouts/${w.id}`, body)).body.error).toBe('invalid_set');
    body = toSave(w);
    Object.assign(body.exercises[idx].sets[0], { status: 'completed', completedAt: Date.now() });
    expect((await c.put(`/workouts/${w.id}`, body)).body.error).toBe('invalid_set');
    body = toSave(w);
    Object.assign(body.exercises[0].sets[0], { durationSec: 30 });
    expect((await c.put(`/workouts/${w.id}`, body)).body.error).toBe('invalid_set');
    w = await completeAll(c, w);
    expect(w.exercises[idx].sets[0]).toMatchObject({ durationSec: 45, reps: null, status: 'completed' });
    await finish(c, w);
    const series = (await c.get('/analytics/strength/series')).body.find((s: any) => s.name === '平板支撑');
    expect(series).toMatchObject({ unit: 'sec', kind: 'duration', e1rm: false });
    const d = (await c.get(`/analytics/strength?key=${encodeURIComponent(series.key)}`)).body;
    expect(d.points[0]).toMatchObject({ top: { value: 45 }, volumeKg: null, e1rmKg: null, sets: 2 });
    expect(d.change.volumeKg).toBeNull();
    // Overview: the plank adds 2 sets and no volume (other exercises are machine levels / 10 kg dumbbells).
    const ov = (await c.get('/analytics/overview?period=week')).body;
    const nonTimed = w.exercises.filter((e: any) => e.measure !== 'duration').reduce((a: number, e: any) => a + e.sets.length, 0);
    expect(ov.totals.strengthSets).toBe(nonTimed + 2);
    // CSV has the seconds in their own column, reps empty.
    const csv = await (await call('/api/v1/export/strength.csv', { cookie: c.cookie })).text();
    expect(csv).toContain('"时长(秒)"');
    expect(csv.split('\r\n').filter((l) => l.includes('"平板支撑"')).every((l) => l.includes(',,45,'))).toBe(true);
    // Previous performance for the next plank uses seconds.
    const next = await startDay(c, p.days[0].id, {});
    expect(Object.values(next.previous).some((x: any) => x.sets.some((s: any) => s.durationSec === 45))).toBe(true);
  });
});

describe('S05 backup', () => {
  async function richAccount(c: C) {
    const ex = (await c.post('/exercises', customInput())).body;
    await c.put(`/exercises/${ex.id}/favorite`, { favorite: true });
    const p = await copyTemplate(c, 'upper_lower');
    const plank = await exByCode(c, 'plank');
    await c.patch(`/plans/${p.id}/days/${p.days[0].id}`, { cardioTargetSec: 900, cardioType: 'treadmill_walk' });
    await c.post(`/plans/${p.id}/days/${p.days[0].id}/exercises`, { exerciseId: plank.id, targetSets: 2, repMin: 30, repMax: 60, restSec: 60 });
    await c.post(`/plans/${p.id}/days/${p.days[0].id}/exercises`, { exerciseId: ex.id, targetSets: 3, repMin: 8, repMax: 12, restSec: 90 });
    await c.post(`/plans/${p.id}/activate`);
    let w = await startDay(c, (await current(c)).days[0].id);
    w = await completeAll(c, w);
    await finish(c, w);
    return { ex, plan: p, workout: w };
  }

  it('round trip: custom exercise, favourite, plan days with cardio, timed sets survive export → restore → export', async () => {
    const c = await client();
    await richAccount(c);
    const exp = (await c.get('/backup/export')).body;
    expect(exp.schemaVersion).toBe(7);
    expect(exp.data.exercise_favorites).toHaveLength(1);
    expect(exp.data.exercises[0]).toMatchObject({ measure: 'reps', name_en: 'DB Bent-over Row' });
    expect(exp.data.plan_days.some((d: any) => d.cardio_target_sec === 900 && d.cardio_type === 'treadmill_walk')).toBe(true);
    expect(exp.data.workout_sets.some((s: any) => s.duration_sec === 45 && s.reps === null)).toBe(true);
    expect(exp.data.workout_exercises.some((e: any) => e.measure === 'duration')).toBe(true);
    expect(exp.data.workout_sessions[0].cardio_target_sec).toBe(900);
    // Change things, then restore the export.
    await c.post('/exercises', customInput({ name: '之后加的' }));
    const r = await c.post('/backup/import', { confirm: true, backup: exp });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    c.setEpoch(r.body.epoch);
    const again = (await c.get('/backup/export')).body;
    expect(again.data).toEqual(exp.data);
    expect((await c.get('/exercises')).body.find((e: any) => e.custom)).toMatchObject({ favorite: true, name: '哑铃俯身划船（自定义）' });
    // A favourite pointing at an unknown exercise is rejected.
    const bad = structuredClone(exp);
    bad.data.exercise_favorites[0].exercise_id = uuid();
    const br = await c.post('/backup/import/preview', { backup: bad });
    expect(br.status).toBe(422);
    expect(JSON.stringify(br.body.issues)).toContain('exercise_favorites');
  });

  it('a v1 backup (before S05) is upgraded: push/pull keep their cardio rule, everything else gets defaults', async () => {
    const c = await client();
    await c.put('/settings/cardio', { targetMinutes: 25 });
    const ppl = await current(c);
    let w = await startDay(c, ppl.days[1].id); // pull
    w = await completeAll(c, w);
    await finish(c, w);
    const v2 = (await c.get('/backup/export')).body;
    // Build the v1 shape: drop every S05 field and table.
    const v1 = structuredClone(v2);
    v1.schemaVersion = 1;
    delete v1.data.exercise_favorites;
    for (const t of ['exercise_media', 'creators', 'saved_videos', 'video_exercise_links']) delete v1.data[t]; // S06 tables
    for (const e of v1.data.exercises) for (const k of ['measure', 'name_en', 'cues', 'mistakes', 'substitutes', 'rec_sets', 'rec_min', 'rec_max', 'rec_rest_sec', 'created_at']) delete e[k];
    for (const t of ['plan_days', 'workout_sessions']) for (const r of v1.data[t]) delete r.cardio_target_sec, delete r.cardio_type;
    for (const r of v1.data.workout_exercises) delete r.measure;
    for (const r of v1.data.workout_sets) delete r.duration_sec;
    const pv = await c.post('/backup/import/preview', { backup: v1 });
    expect(pv.status, JSON.stringify(pv.body)).toBe(200);
    expect(pv.body.schemaVersion).toBe(7); // upgraded v1 → v2 → v3 → v4 → v5 → v6
    const r = await c.post('/backup/import', { confirm: true, backup: v1 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    c.setEpoch(r.body.epoch);
    const after = (await c.get('/backup/export')).body;
    expect(after.data).toEqual(v2.data);
    expect((await current(c)).days.map((d: any) => d.cardioTargetSec)).toEqual([1500, 1500, null, null]);
  });
});
