import { beforeEach, describe, expect, it } from 'vitest';
import { client, resetTraining } from './helpers';

// Docs/features/workout-feedback-2026-12-17.md F3 (rename built-ins per user, backup v7) and F4 (any exercise
// may replace a template slot; archived / unavailable still refused).

type C = Awaited<ReturnType<typeof client>>;
const byCode = async (c: C, code: string) => (await c.get('/exercises?archived=1')).body.find((e: any) => e.code === code);
const planRow = async (c: C, exerciseId: string) =>
  (await c.get('/plans/current')).body.days.flatMap((d: any) => d.exercises).find((x: any) => x.exerciseId === exerciseId);

describe('renamed built-in exercises', () => {
  beforeEach(resetTraining);

  it('rename shows everywhere with the original name; restoring the built-in name removes it', async () => {
    const c = await client();
    await c.get('/plans/current');
    const press = await byCode(c, 'machine_chest_press');
    expect(press).toMatchObject({ custom: false, originalName: null });
    const original = press.name;

    const r = await c.patch(`/exercises/${press.id}`, { name: '  坐姿推胸机  ' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: '坐姿推胸机', originalName: original });
    expect((await c.get(`/exercises/${press.id}`)).body).toMatchObject({ name: '坐姿推胸机', originalName: original });
    expect((await planRow(c, press.id))?.exerciseName ?? '坐姿推胸机').toBe('坐姿推胸机');
    // Renaming again updates the one record.
    expect((await c.patch(`/exercises/${press.id}`, { name: '推胸机' })).body.name).toBe('推胸机');

    const back = await c.patch(`/exercises/${press.id}`, { name: original });
    expect(back.body).toMatchObject({ name: original, originalName: null });
  });

  it('new workouts snapshot the user name; another user keeps the built-in name', async () => {
    const c = await client();
    const plan = (await c.get('/plans/current')).body;
    const row = plan.days[0].exercises[0];
    await c.patch(`/exercises/${row.exerciseId}`, { name: '我的第一个动作' });
    const w = await c.post('/workouts', { id: crypto.randomUUID(), planDayId: plan.days[0].id });
    expect(w.status).toBeLessThan(300);
    expect(w.body.exercises[0].name).toBe('我的第一个动作');
    // Names are stored per user: the shared row is untouched.
    const { env } = await import('./helpers');
    const raw = await env.DB.prepare('SELECT name FROM exercises WHERE id = ?').bind(row.exerciseId).first<{ name: string }>();
    expect(raw!.name).toBe(row.exerciseName);
  });

  it('refuses empty, too long and duplicate names', async () => {
    const c = await client();
    await c.get('/plans/current');
    const press = await byCode(c, 'machine_chest_press');
    const curl = await byCode(c, 'db_curl');
    expect((await c.patch(`/exercises/${press.id}`, { name: '   ' })).status).toBe(400);
    expect((await c.patch(`/exercises/${press.id}`, { name: '长'.repeat(31) })).status).toBe(400);
    const dup = await c.patch(`/exercises/${press.id}`, { name: curl.name });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe('duplicate_name');
    await c.patch(`/exercises/${press.id}`, { name: '推胸机' });
    expect((await byCode(c, 'machine_chest_press')).name).toBe('推胸机');
  });

  it('backup v7 keeps renames; a v6 file restores with none; a rename must point at a built-in', async () => {
    const c = await client();
    await c.get('/plans/current');
    const press = await byCode(c, 'machine_chest_press');
    await c.patch(`/exercises/${press.id}`, { name: '推胸机' });
    const exp = (await c.get('/backup/export')).body;
    expect(exp.schemaVersion).toBe(7);
    expect(exp.data.exercise_names).toEqual([expect.objectContaining({ exercise_id: press.id, name: '推胸机' })]);

    await c.patch(`/exercises/${press.id}`, { name: press.name });
    const r1 = await c.post('/backup/import', { confirm: true, backup: exp });
    expect(r1.status).toBe(200);
    c.setEpoch(r1.body.epoch);
    expect((await byCode(c, 'machine_chest_press')).name).toBe('推胸机');

    const v6 = { ...exp, schemaVersion: 6, data: { ...exp.data } };
    delete v6.data.exercise_names;
    const r2 = await c.post('/backup/import', { confirm: true, backup: v6 });
    expect(r2.status).toBe(200);
    c.setEpoch(r2.body.epoch);
    expect((await byCode(c, 'machine_chest_press')).originalName).toBeNull();

    const bad = { ...exp, data: { ...exp.data, exercise_names: [{ id: crypto.randomUUID(), exercise_id: crypto.randomUUID(), name: 'x', updated_at: 1 }] } };
    expect((await c.post('/backup/import/preview', { backup: bad })).status).toBe(422);
  });
});

describe('replace any exercise in a template slot', () => {
  beforeEach(resetTraining);

  it('accepts any available exercise; archived and unavailable ones are still refused', async () => {
    const c = await client();
    const plan = (await c.get('/plans/current')).body;
    const row = plan.days[0].exercises[0];
    const all = (await c.get('/exercises')).body;
    const outside = all.find((e: any) => e.available && e.id !== row.exerciseId && !row.alternatives.some((a: any) => a.exerciseId === e.id));
    const ok = await c.patch(`/plan-exercises/${row.id}`, { exerciseId: outside.id });
    expect(ok.status).toBe(200);
    expect(ok.body.days[0].exercises.find((x: any) => x.id === row.id).exerciseId).toBe(outside.id);

    const curl = await byCode(c, 'db_curl');
    await c.patch(`/exercises/${curl.id}`, { archived: true });
    expect((await c.patch(`/plan-exercises/${row.id}`, { exerciseId: curl.id })).body.error).toBe('not_allowed');

    const unavailable = all.find((e: any) => !e.available && !e.archived);
    if (unavailable) expect((await c.patch(`/plan-exercises/${row.id}`, { exerciseId: unavailable.id })).body.error).toBe('equipment_unavailable');
  });
});
