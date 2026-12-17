import { describe, expect, it } from 'vitest';
import { pickerGroups, type PickerExercise } from '../../frontend/src/lib/exercisePicker';
import { applyCopy, NO_SOURCE, NO_TARGET, planCopyLastSet } from '../../frontend/src/lib/setCopy';
import { fmtPrev, type WorkoutExercise, type WorkoutSet } from '../../frontend/src/lib/training';

// Docs/features/workout-feedback-2026-12-17.md F1, F2, F4 (pure front-end logic; runs with the backend suite).

const prev = (o: Partial<{ weightKg: number | null; level: number | null; assistKg: number | null; reps: number | null; durationSec: number | null }>) => ({
  weightKg: null,
  level: null,
  assistKg: null,
  reps: null,
  durationSec: null,
  ...o,
});
const ex = (weightMode: WorkoutExercise['weightMode'], scale: WorkoutExercise['scale'] = 'none', measure: WorkoutExercise['measure'] = 'reps') =>
  ({ weightMode, scale, measure }) as WorkoutExercise;

describe('F1 上次 numbers only', () => {
  it('drops units for every weight mode', () => {
    expect(fmtPrev(ex('machine_display', 'level'), prev({ level: 8, reps: 9 }))).toBe('8×9');
    expect(fmtPrev(ex('dumbbell_each'), prev({ weightKg: 5, reps: 9 }))).toBe('5×9');
    expect(fmtPrev(ex('assisted'), prev({ assistKg: 20, reps: 8 }))).toBe('20×8');
    expect(fmtPrev(ex('bodyweight'), prev({ reps: 10 }))).toBe('0×10');
    expect(fmtPrev(ex('bodyweight'), prev({ weightKg: 5, reps: 10 }))).toBe('5×10');
    expect(fmtPrev(ex('dumbbell_each'), prev({ reps: 9 }))).toBe('—×9');
    expect(fmtPrev(ex('external_total'), prev({ weightKg: 42.5, reps: 8 }))).toBe('42.5×8');
    expect(fmtPrev(ex('bodyweight', 'none', 'duration'), prev({ durationSec: 45 }))).toBe('0·45秒');
  });
});

let n = 0;
const set = (o: Partial<WorkoutSet>): WorkoutSet => {
  const id = o.id ?? `s${++n}`;
  return {
    id,
    setIndex: n,
    groupId: id,
    setType: 'working',
    weightKg: null,
    level: null,
    assistKg: null,
    reps: null,
    durationSec: null,
    side: 'none',
    loadMultiplier: 1,
    rir: null,
    status: 'pending',
    completedAt: null,
    notes: null,
    painFlag: false,
    formFlag: false,
    ...o,
  };
};
const workout = (sets: WorkoutSet[]) => ({ weightMode: 'dumbbell_each', scale: 'none', measure: 'reps', sets }) as unknown as WorkoutExercise;
const run = (e: WorkoutExercise, current: string | null) => {
  const plan = planCopyLastSet(e, current);
  if (plan.ok) applyCopy(e, plan);
  return plan;
};

describe('F2 复制上组', () => {
  it('overwrites the current set with the last completed set (the reported case: all rows pre-filled)', () => {
    const e = workout([
      set({ id: 'a', weightKg: 5, reps: 12, status: 'completed', completedAt: 2 }),
      set({ id: 'b', weightKg: 4, reps: 15 }),
      set({ id: 'c', weightKg: 4, reps: 15 }),
      set({ id: 'd', weightKg: 4, reps: 15 }),
    ]);
    expect(run(e, 'b')).toEqual({ ok: true, sourceId: 'a', targetId: 'b' });
    expect([e.sets[1].weightKg, e.sets[1].reps]).toEqual([5, 12]);
    expect([e.sets[2].weightKg, e.sets[2].reps]).toEqual([4, 15]);
  });
  it('uses the most recently completed working set, not the one highest up', () => {
    const e = workout([
      set({ id: 'w', setType: 'warmup', weightKg: 2, reps: 15, status: 'completed', completedAt: 9 }),
      set({ id: 'a', weightKg: 6, reps: 8, status: 'completed', completedAt: 3 }),
      set({ id: 'b', weightKg: 5, reps: 10, status: 'completed', completedAt: 5 }),
      set({ id: 'c' }),
    ]);
    expect(run(e, 'c')).toMatchObject({ sourceId: 'b', targetId: 'c' });
  });
  it('falls back to the nearest filled set above when nothing is completed', () => {
    const e = workout([set({ id: 'a', weightKg: 5, reps: 10 }), set({ id: 'b' })]);
    expect(run(e, 'b')).toMatchObject({ sourceId: 'a', targetId: 'b' });
    expect(e.sets[1].weightKg).toBe(5);
  });
  it('targets the first pending set when the current set belongs to another exercise', () => {
    const e = workout([set({ id: 'a', weightKg: 5, reps: 10, status: 'completed', completedAt: 1 }), set({ id: 'b', status: 'skipped' }), set({ id: 'c' })]);
    expect(run(e, 'elsewhere')).toMatchObject({ targetId: 'c' });
  });
  it('explains instead of doing nothing', () => {
    expect(run(workout([set({}), set({})]), null)).toEqual({ ok: false, reason: NO_SOURCE });
    expect(run(workout([set({ weightKg: 5, reps: 9 }), set({})]), null)).toEqual({ ok: false, reason: NO_SOURCE }); // target is the first pending set itself
    expect(run(workout([set({ status: 'completed', reps: 9, weightKg: 5, completedAt: 1 })]), null)).toEqual({ ok: false, reason: NO_TARGET });
  });
});

const pe = (id: string, name: string, muscle: string, o: Partial<PickerExercise> = {}): PickerExercise => ({
  id,
  name,
  nameEn: null,
  aliases: [],
  primaryMuscles: [muscle],
  available: true,
  archived: false,
  ...o,
});
describe('F4 picker groups', () => {
  const all = [
    pe('1', '上斜哑铃卧推', '胸大肌'),
    pe('2', '蝴蝶机夹胸', '胸大肌'),
    pe('3', '高位下拉', '背阔肌', { favorite: true }),
    pe('4', '杠铃划船', '背阔肌'),
    pe('5', '我的推胸', '胸大肌', { originalName: '固定器械坐姿推胸', aliases: ['坐姿推胸'], nameEn: 'Machine Chest Press' }),
    pe('6', '史密斯深蹲', '股四头肌', { available: false }),
    pe('7', '腿举', '股四头肌', { archived: true }),
  ];
  it('no query: recommended first, the rest by body part, unavailable/archived/current left out', () => {
    const g = pickerGroups(all, '', ['2', '6'], '1');
    expect(g.map((x) => [x.key, x.items.map((i) => i.id)])).toEqual([
      ['recommended', ['2']],
      ['chest', ['5']],
      ['back', ['3', '4']],
    ]);
  });
  it('search hits name, original name, alias and English name', () => {
    for (const q of ['我的', '固定器械', '坐姿推胸', 'machine chest']) expect(pickerGroups(all, q, [], null)[0].items[0].id).toBe('5');
    expect(pickerGroups(all, '深蹲', [], null)).toEqual([]);
  });
  it('search ranks recommended first at equal match rank', () => {
    const g = pickerGroups(all, '胸', ['2'], null);
    expect(g[0].key).toBe('results');
    expect(g[0].items[0].id).toBe('2');
  });
});
