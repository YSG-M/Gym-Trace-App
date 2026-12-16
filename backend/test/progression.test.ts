// S07 double progression (Docs/features/progression.md): pure rules, API, backup.
import { beforeEach, describe, expect, it } from 'vitest';
import { suggest, type RefSet, type Reference } from '../src/training/progression';
import { client, resetTraining } from './helpers';

type C = Awaited<ReturnType<typeof client>>;
const uuid = () => crypto.randomUUID();

const set = (setIndex: number, reps: number | null, weightG = 30000, extra: Partial<RefSet> = {}): RefSet => ({
  setIndex,
  groupId: `g${setIndex}`,
  side: 'none',
  status: 'completed',
  weightG,
  level: null,
  loadMultiplier: 1,
  reps,
  ...extra,
});
const ref = (sets: RefSet[], over: Partial<Reference> = {}): Reference => ({
  sessionId: '00000000-0000-4000-8000-000000000001',
  localDate: '2026-12-10',
  targetSets: 4,
  repMin: 8,
  repMax: 12,
  weightMode: 'external_total',
  scale: 'none',
  measure: 'reps',
  effort: 'ok',
  sets,
  ...over,
});
const target = { targetSets: 4, repMin: 8, repMax: 12 };
const kg = { incrementG: 2500, incrementLevel: null };
const fourAt = (reps: number[], w = 30000) => reps.map((r, i) => set(i, r, w));

describe('progression rules (S07 gate)', () => {
  it('4×8–12, 30 kg × 12/12/12/12, effort ok, step 2.5 kg → 32.5 kg', () => {
    expect(suggest(target, ref(fourAt([12, 12, 12, 12])), kg)).toMatchObject({ kind: 'increase', unit: 'kg', load: 30, suggestedLoad: 32.5 });
    expect(suggest(target, ref(fourAt([13, 12, 12, 14]), { effort: 'easy' }), kg)?.kind).toBe('increase'); // above max still counts
  });

  it('12/12/11/12 holds; missing, skipped or mixed sets and a changed target give no increase', () => {
    expect(suggest(target, ref(fourAt([12, 12, 11, 12])), kg)?.kind).toBe('hold');
    expect(suggest(target, ref(fourAt([12, 12, 12])), kg)).toBeNull(); // a target set is missing
    const skipped = fourAt([12, 12, 12, 12]);
    skipped[2] = { ...skipped[2], status: 'skipped' };
    expect(suggest(target, ref([...skipped, set(4, 12)]), kg)).toBeNull(); // an extra set does not fill the gap
    const mixed = fourAt([12, 12, 12, 12]);
    mixed[3] = { ...mixed[3], weightG: 32500 };
    expect(suggest(target, ref(mixed), kg)).toBeNull();
    expect(suggest({ ...target, repMax: 10 }, ref(fourAt([12, 12, 12, 12])), kg)).toBeNull();
  });

  it('unilateral: both sides must reach the max (halves share groupId, not setIndex, as the client saves them)', () => {
    const sides = (rightReps: number) =>
      [0, 1, 2, 3].flatMap((i) => [
        set(2 * i, 12, 10000, { side: 'left', groupId: `g${i}` }),
        set(2 * i + 1, i === 3 ? rightReps : 12, 10000, { side: 'right', groupId: `g${i}` }),
      ]);
    expect(suggest(target, ref(sides(12)), kg)?.kind).toBe('increase');
    expect(suggest(target, ref(sides(11)), kg)?.kind).toBe('hold');
    const oneSide = [0, 1, 2, 3].map((i) => set(2 * i, 12, 10000, { side: 'left', groupId: `g${i}` }));
    expect(suggest(target, ref(oneSide), kg)).toBeNull();
  });

  it('effort: none → confirm first; hard → hold; discomfort → no increase', () => {
    const all = fourAt([12, 12, 12, 12]);
    expect(suggest(target, ref(all, { effort: null }), kg)?.kind).toBe('confirm');
    expect(suggest(target, ref(all, { effort: 'hard' }), kg)?.kind).toBe('hold');
    expect(suggest(target, ref(all, { effort: 'discomfort' }), kg)?.kind).toBe('discomfort');
  });

  it('below the rep minimum → check technique or go back', () => {
    expect(suggest(target, ref(fourAt([12, 9, 7, 6])), kg)).toMatchObject({ kind: 'below_min', suggestedLoad: null });
  });

  it('unknown step → no guess; level scale steps in levels', () => {
    expect(suggest(target, ref(fourAt([12, 12, 12, 12])), { incrementG: null, incrementLevel: null })?.kind).toBe('no_increment');
    const levels = [0, 1, 2, 3].map((i) => set(i, 12, 0, { weightG: null, level: 5 }));
    expect(suggest(target, ref(levels, { weightMode: 'machine_display', scale: 'level' }), { incrementG: 5000, incrementLevel: 1 })).toMatchObject({
      kind: 'increase',
      unit: 'level',
      load: 5,
      suggestedLoad: 6,
    });
  });

  it('bodyweight, assisted and timed exercises get no load suggestion', () => {
    const all = fourAt([12, 12, 12, 12]);
    expect(suggest(target, ref(all, { weightMode: 'bodyweight' }), kg)).toBeNull();
    expect(suggest(target, ref(all, { weightMode: 'assisted' }), kg)).toBeNull();
    expect(suggest(target, ref(all, { measure: 'duration' }), kg)).toBeNull();
  });
});

/** Push day; the first exercise's working sets all at its rep max with `load`, effort as given; the rest skipped. */
async function pushDay(c: C, effort: string | null) {
  const p = (await c.get('/plans/current')).body;
  const r = await c.post('/workouts', { id: uuid(), planDayId: p.days.find((d: any) => d.dayKey === 'push').id });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const w = r.body;
  const [first, ...rest] = w.exercises;
  const lvl = first.scale === 'level';
  for (const s of first.sets) {
    if (s.setType !== 'working') continue;
    Object.assign(s, { weightKg: lvl ? null : 20, level: lvl ? 5 : null, reps: first.repMax, status: 'completed', completedAt: Date.now() });
  }
  const exercises = [{ ...first, effort }, ...rest.map((e: any) => ({ ...e, skipped: true }))].map((e: any) => ({
    id: e.id,
    exerciseId: e.exerciseId,
    position: e.position,
    skipped: e.skipped,
    notes: e.notes,
    targetSets: e.targetSets,
    repMin: e.repMin,
    repMax: e.repMax,
    restSec: e.restSec,
    effort: e.effort ?? null,
    sets: e.sets,
  }));
  const saved = await c.put(`/workouts/${w.id}`, { baseRevision: w.revision, localDate: w.localDate, notes: null, exercises });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect(saved.body.exercises[0].effort).toBe(effort);
  const f = await c.post(`/workouts/${w.id}/finish`, { requestId: uuid(), baseRevision: saved.body.revision });
  expect(f.status, JSON.stringify(f.body)).toBe(200);
  return { first, lvl };
}

async function nextDraftSuggestion(c: C) {
  const p = (await c.get('/plans/current')).body;
  await c.put(`/plans/${p.id}/next-day`, { position: p.days.find((d: any) => d.dayKey === 'push').position });
  const p2 = (await c.get('/plans/current')).body;
  const r = await c.post('/workouts', { id: uuid(), planDayId: p2.days.find((d: any) => d.dayKey === 'push').id });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}

describe('progression API', () => {
  beforeEach(resetTraining);

  it('effort ok → the next draft suggests one step up; nothing is stored or changed in history', async () => {
    const c = await client();
    const { first, lvl } = await pushDay(c, 'ok');
    const draft = await nextDraftSuggestion(c);
    const ex = draft.exercises.find((e: any) => e.exerciseId === first.exerciseId);
    expect(draft.suggestions[ex.id]).toMatchObject(lvl ? { kind: 'increase', unit: 'level', load: 5, suggestedLoad: 6 } : { kind: 'increase', unit: 'kg', load: 20 });
    expect(ex.sets.every((s: any) => s.weightKg === null && s.level === null)).toBe(true); // suggestion only
  });

  it('no effort check → confirm; an equipment step cleared → no guess', async () => {
    const c = await client();
    const { first } = await pushDay(c, null);
    let draft = await nextDraftSuggestion(c);
    let ex = draft.exercises.find((e: any) => e.exerciseId === first.exerciseId);
    expect(draft.suggestions[ex.id].kind).toBe('confirm');
    await c.post(`/workouts/${draft.id}/discard`, {});

    await pushDay(c, 'easy');
    const eq = (await c.get('/equipment')).body.find((e: any) => e.code === ex.equipment.code);
    expect(eq.incrementLevel === 1 || eq.incrementKg === 5).toBe(true); // defaults from migration/seed
    const patched = await c.patch(`/equipment/${eq.id}`, { incrementKg: null, incrementLevel: null });
    expect(patched.body).toMatchObject({ incrementKg: null, incrementLevel: null });
    expect((await c.patch(`/equipment/${eq.id}`, { incrementLevel: 0 })).status).toBe(400);
    draft = await nextDraftSuggestion(c);
    ex = draft.exercises.find((e: any) => e.exerciseId === first.exerciseId);
    expect(draft.suggestions[ex.id].kind).toBe('no_increment');
  });

  it('the display switch is saved', async () => {
    const c = await client();
    expect((await c.get('/settings/progression')).body).toEqual({ enabled: true });
    expect((await c.put('/settings/progression', { enabled: false })).body).toEqual({ enabled: false });
    expect((await c.get('/settings/progression')).body).toEqual({ enabled: false });
  });

  it('backup round trip keeps effort, steps and the switch', async () => {
    const c = await client();
    await pushDay(c, 'hard');
    await c.put('/settings/progression', { enabled: false });
    const exp = (await c.get('/backup/export')).body;
    expect(exp.data.workout_exercises.some((r: any) => r.effort === 'hard')).toBe(true);
    expect(exp.data.equipment_profiles.some((r: any) => r.increment_g !== null)).toBe(true);
    expect(exp.data.settings.show_progression).toBe(0);
    const r = await c.post('/backup/import', { confirm: true, backup: exp });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    c.setEpoch(r.body.epoch);
    expect((await c.get('/backup/export')).body.data).toEqual(exp.data);
  });
});
