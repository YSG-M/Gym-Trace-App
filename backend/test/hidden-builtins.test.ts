import { beforeEach, describe, expect, it } from 'vitest';
import { client, resetTraining } from './helpers';

// Archiving built-in exercises per user (Docs/features/archive-builtins.md): hidden from the library like an
// archived custom exercise, not addable to plans, never editable, restorable, kept in backups (contract v6).

type C = Awaited<ReturnType<typeof client>>;
const byCode = async (c: C, code: string, archived = false) =>
  (await c.get(`/exercises${archived ? '?archived=1' : ''}`)).body.find((e: any) => e.code === code);

describe('archived built-in exercises', () => {
  beforeEach(resetTraining);

  it('archive hides a built-in from the library and plans; unarchive brings it back', async () => {
    const c = await client();
    await c.get('/plans/current'); // seeds equipment + default plan
    const curl = await byCode(c, 'db_curl');
    expect(curl).toMatchObject({ custom: false, archived: false, available: true });

    const r = await c.patch(`/exercises/${curl.id}`, { archived: true });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ archived: true, available: false });
    expect(await byCode(c, 'db_curl')).toBeUndefined();
    expect(await byCode(c, 'db_curl', true)).toMatchObject({ archived: true });
    expect((await c.get(`/exercises/${curl.id}`)).body.archived).toBe(true);
    // Archiving twice keeps one record.
    expect((await c.patch(`/exercises/${curl.id}`, { archived: true })).status).toBe(200);

    // Not addable to a plan day.
    const plan = (await c.get('/plans/current')).body;
    const day = plan.days[0];
    const add = await c.post(`/plans/${plan.id}/days/${day.id}/exercises`, { exerciseId: curl.id, targetSets: 3, repMin: 8, repMax: 12, restSec: 60 });
    expect(add.status).toBe(422);

    // Existing plan rows that use it are shown as unavailable, not removed.
    const pull = (await c.get('/plans/current')).body.days.flatMap((d: any) => d.exercises).find((x: any) => x.exerciseId === curl.id);
    if (pull) expect(pull.available).toBe(false);

    const back = await c.patch(`/exercises/${curl.id}`, { archived: false });
    expect(back.body).toMatchObject({ archived: false, available: true });
    expect(await byCode(c, 'db_curl')).toBeTruthy();
  });

  it('a built-in still cannot be edited beyond its name, also not together with archiving', async () => {
    const c = await client();
    await c.get('/plans/current');
    const curl = await byCode(c, 'db_curl');
    for (const body of [{ nameEn: 'x' }, { cues: ['x'], archived: true }, { name: '改名', measure: 'duration' }]) {
      const r = await c.patch(`/exercises/${curl.id}`, body);
      expect(r.status).toBe(422);
      expect(r.body.error).toBe('builtin');
    }
    expect(await byCode(c, 'db_curl')).toMatchObject({ name: '哑铃弯举', archived: false });
  });

  it('backup v6 keeps archived built-ins; a v5 file restores with none archived', async () => {
    const c = await client();
    await c.get('/plans/current');
    const curl = await byCode(c, 'db_curl');
    await c.patch(`/exercises/${curl.id}`, { archived: true });
    const exp = (await c.get('/backup/export')).body;
    expect(exp.schemaVersion).toBe(7);
    expect(exp.data.exercise_hidden).toEqual([expect.objectContaining({ exercise_id: curl.id })]);

    await c.patch(`/exercises/${curl.id}`, { archived: false });
    const r1 = await c.post('/backup/import', { confirm: true, backup: exp });
    expect(r1.status).toBe(200);
    c.setEpoch(r1.body.epoch);
    expect(await byCode(c, 'db_curl')).toBeUndefined();

    const v5 = { ...exp, schemaVersion: 5, data: { ...exp.data } };
    delete v5.data.exercise_hidden;
    const r2 = await c.post('/backup/import', { confirm: true, backup: v5 });
    expect(r2.status).toBe(200);
    c.setEpoch(r2.body.epoch);
    expect(await byCode(c, 'db_curl')).toMatchObject({ archived: false });

    // A hidden row may only point at a built-in.
    const bad = { ...exp, data: { ...exp.data, exercise_hidden: [{ id: crypto.randomUUID(), exercise_id: crypto.randomUUID(), hidden_at: 1 }] } };
    expect((await c.post('/backup/import/preview', { backup: bad })).status).toBe(422);
  });
});
