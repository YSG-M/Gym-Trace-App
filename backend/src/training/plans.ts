// S05: plan management (templates, copies, custom plans, days, switching, archiving) and the exercise library
// (custom exercises, favourites, personal records). History is never rewritten: workouts keep their own snapshot.
import type { Env } from '../env';
import { listSeries, strengthSeries } from '../analytics/service';
import { estimateMinutes, type Measure } from './catalog';
import {
  buildPlan,
  bumpPlan,
  cardioDefault,
  checkTargets,
  exerciseAvailable,
  exerciseOut,
  HttpError,
  loadEquipment,
  loadExercises,
  planInsertStmts,
  type ExerciseRow,
  type PdeRow,
} from './service';
import { CUSTOM_SLOT, TEMPLATES, templateByCode } from './templates';

const MAX_PLANS = 30;
const MAX_DAYS = 14;
const MAX_DAY_EXERCISES = 15;

// ---- Templates --------------------------------------------------------------------------------
export async function listTemplates(env: Env, userId: string) {
  const [eq, exs] = await Promise.all([loadEquipment(env, userId), loadExercises(env, userId)]);
  const byCode = new Map(exs.map((e) => [e.code, e]));
  const usable = (code: string) => {
    const e = byCode.get(code);
    return !!e && exerciseAvailable(e, eq);
  };
  return TEMPLATES.map((t) => {
    const built = buildPlan(t, 'preview', usable, 0);
    const equipment = new Map<string, { code: string; name: string; available: boolean }>();
    let weeklySets = 0;
    let exerciseCount = 0;
    const days = t.days.map((d, di) => {
      const dayId = built.days[di].id;
      const items = built.items.filter((x) => x.day === dayId);
      const shown = d.slots.map((s, i) => {
        const item = items[i];
        const ex = exs.find((e) => e.id === item.ex)!;
        const enabled = item.enabled === 1;
        if (enabled) {
          weeklySets += s.sets;
          exerciseCount++;
          for (const c of [ex.equipment_code, ex.requires_code]) {
            const q = c ? eq.get(c) : undefined;
            if (q) equipment.set(q.code, { code: q.code, name: q.name, available: !!q.available });
          }
        }
        return {
          name: ex.name,
          sets: s.sets,
          repMin: s.repMin,
          repMax: s.repMax,
          measure: ex.measure,
          enabled,
          available: exerciseAvailable(ex, eq),
          replaced: ex.code !== s.exercise && !(s.prefer ?? []).includes(ex.code),
        };
      });
      const est = estimateMinutes(d.slots.filter((_, i) => items[i].enabled === 1).map((s) => ({ sets: s.sets, rest: s.rest })));
      return { name: d.name, dayKey: d.key, estMinutes: est, exercises: shown };
    });
    const train = days.filter((d) => d.dayKey !== 'rest');
    const mins = train.map((d) => d.estMinutes);
    return {
      code: t.code,
      name: t.name,
      frequency: t.frequency,
      description: t.description,
      isDefault: t.code === 'ppl_default',
      trainingDays: train.length,
      exerciseCount,
      weeklySets,
      estMinutes: { min: Math.min(...mins), max: Math.max(...mins) },
      equipment: [...equipment.values()],
      days,
    };
  });
}

// ---- Plans --------------------------------------------------------------------------------------
export async function listPlans(env: Env, userId: string) {
  const r = await env.DB.prepare(
    `SELECT p.id, p.name, p.template_code, p.is_active, p.archived_at, p.updated_at,
       (SELECT COUNT(*) FROM plan_days d WHERE d.plan_id = p.id AND d.day_key <> 'rest') AS train,
       (SELECT COUNT(*) FROM plan_days d WHERE d.plan_id = p.id AND d.day_key = 'rest') AS rest,
       (SELECT COUNT(*) FROM plan_day_exercises x JOIN plan_days d ON d.id = x.plan_day_id WHERE d.plan_id = p.id AND x.enabled = 1) AS ex
     FROM plans p WHERE p.user_id = ? ORDER BY p.is_active DESC, p.archived_at IS NOT NULL, p.created_at`,
  )
    .bind(userId)
    .all<{ id: string; name: string; template_code: string; is_active: number; archived_at: number | null; updated_at: number; train: number; rest: number; ex: number }>();
  return r.results.map((p) => ({
    id: p.id,
    name: p.name,
    templateCode: p.template_code.split(':')[0],
    isActive: p.is_active === 1 && p.archived_at === null,
    archived: p.archived_at !== null,
    trainingDays: p.train,
    restDays: p.rest,
    exerciseCount: p.ex,
    updatedAt: p.updated_at,
  }));
}

async function ownPlan(env: Env, userId: string, planId: string) {
  const p = await env.DB.prepare('SELECT id, name, template_code, is_active, archived_at, next_day_position FROM plans WHERE id = ? AND user_id = ?')
    .bind(planId, userId)
    .first<{ id: string; name: string; template_code: string; is_active: number; archived_at: number | null; next_day_position: number }>();
  if (!p) throw new HttpError(404, 'not_found', '计划不存在');
  return p;
}

/**
 * Creates a NEW, inactive plan: a template copy (unusable exercises swapped for an available alternative or
 * disabled), a copy of one of the user's plans (exact rows, pointer reset), or an empty custom plan.
 * Idempotent on the client id. Never switches the active plan.
 */
export async function createPlan(env: Env, userId: string, input: { id: string; name?: string; template?: string; copyOf?: string }, now: number): Promise<string> {
  const existing = await env.DB.prepare('SELECT user_id FROM plans WHERE id = ?').bind(input.id).first<{ user_id: string }>();
  if (existing) {
    if (existing.user_id !== userId) throw new HttpError(409, 'id_conflict', 'ID 冲突，请重试');
    return input.id;
  }
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM plans WHERE user_id = ?').bind(userId).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_PLANS) throw new HttpError(422, 'too_many_plans', `最多 ${MAX_PLANS} 个计划，请先归档或整理`);

  let templateCode: string;
  let name: string;
  let rows: { days: Record<string, unknown>[]; items: Record<string, unknown>[] };
  if (input.template) {
    const t = templateByCode(input.template);
    if (!t) throw new HttpError(404, 'not_found', '模板不存在');
    const [eq, exs] = await Promise.all([loadEquipment(env, userId), loadExercises(env, userId)]);
    const byCode = new Map(exs.map((e) => [e.code, e]));
    const built = buildPlan(t, input.id, (c) => !!byCode.get(c) && exerciseAvailable(byCode.get(c)!, eq), await cardioDefault(env, userId));
    templateCode = `${t.code}:${input.id}`;
    name = input.name ?? t.name;
    rows = built;
  } else if (input.copyOf) {
    const src = await ownPlan(env, userId, input.copyOf);
    const [days, items] = await Promise.all([
      env.DB.prepare('SELECT id, day_key, name, position, cardio_target_sec, cardio_type FROM plan_days WHERE plan_id = ? ORDER BY position').bind(src.id).all<{
        id: string;
        day_key: string;
        name: string;
        position: number;
        cardio_target_sec: number | null;
        cardio_type: string | null;
      }>(),
      env.DB.prepare('SELECT x.* FROM plan_day_exercises x JOIN plan_days d ON d.id = x.plan_day_id WHERE d.plan_id = ? ORDER BY x.position, x.id').bind(src.id).all<PdeRow>(),
    ]);
    const dayIds = new Map(days.results.map((d) => [d.id, crypto.randomUUID()]));
    templateCode = `${src.template_code.split(':')[0]}:${input.id}`;
    name = input.name ?? `${src.name}（副本）`.slice(0, 40);
    rows = {
      days: days.results.map((d) => ({ id: dayIds.get(d.id), key: d.day_key, name: d.name, position: d.position, cardio: d.cardio_target_sec, cardioType: d.cardio_type })),
      items: items.results.map((x) => ({
        id: crypto.randomUUID(),
        day: dayIds.get(x.plan_day_id),
        slot: x.slot_code,
        ex: x.exercise_id,
        position: x.position,
        enabled: x.enabled,
        sets: x.target_sets,
        repMin: x.rep_min,
        repMax: x.rep_max,
        rest: x.rest_sec,
        mult: x.load_multiplier,
      })),
    };
  } else {
    templateCode = `custom:${input.id}`;
    name = input.name ?? '自建计划';
    rows = { days: [{ id: crypto.randomUUID(), key: 'train', name: '训练日 1', position: 0, cardio: null, cardioType: null }], items: [] };
  }
  try {
    await env.DB.batch(planInsertStmts(env, userId, { id: input.id, templateCode, name, active: false }, rows, now));
  } catch (e) {
    const again = await env.DB.prepare('SELECT user_id FROM plans WHERE id = ?').bind(input.id).first<{ user_id: string }>();
    if (again?.user_id === userId) return input.id; // lost an idempotent race against the same request
    throw e;
  }
  return input.id;
}

/** Switch the active plan. The old plan keeps its pointer; nothing in history changes. */
export async function activatePlan(env: Env, userId: string, planId: string, now: number) {
  const p = await ownPlan(env, userId, planId);
  if (p.archived_at !== null) throw new HttpError(422, 'archived', '已归档的计划不能设为当前计划，请先取消归档');
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM plan_days WHERE plan_id = ? AND day_key <> 'rest'").bind(planId).first<{ n: number }>();
  if (!n?.n) throw new HttpError(422, 'empty_plan', '计划至少需要一个训练日');
  await env.DB.batch([
    env.DB.prepare('UPDATE plans SET is_active = 0, updated_at = ? WHERE user_id = ? AND is_active = 1 AND id <> ?').bind(now, userId, planId),
    env.DB.prepare('UPDATE plans SET is_active = 1, updated_at = ? WHERE id = ?').bind(now, planId),
  ]);
}

export async function setArchived(env: Env, userId: string, planId: string, archived: boolean, now: number) {
  const p = await ownPlan(env, userId, planId);
  if (archived && p.is_active === 1) throw new HttpError(422, 'active_plan', '当前计划不能归档，请先切换到其他计划');
  await env.DB.prepare('UPDATE plans SET archived_at = ?, updated_at = ? WHERE id = ?').bind(archived ? (p.archived_at ?? now) : null, now, planId).run();
}

async function editablePlan(env: Env, userId: string, planId: string) {
  const p = await ownPlan(env, userId, planId);
  if (p.archived_at !== null) throw new HttpError(422, 'archived', '已归档的计划不能修改，请先取消归档');
  return p;
}

type DayLite = { id: string; position: number; day_key: string };
const daysOf = (env: Env, planId: string) =>
  env.DB.prepare('SELECT id, position, day_key FROM plan_days WHERE plan_id = ? ORDER BY position').bind(planId).all<DayLite>();

/**
 * Rewrites day positions to the order of `ids` (two steps: the unique (plan, position) index is checked per row)
 * and keeps the "next day" pointer on the same day.
 */
function reorderDaysStmts(env: Env, planId: string, ids: string[], nextDayId: string | null, now: number) {
  const db = env.DB;
  return [
    db.prepare('UPDATE plan_days SET position = position + 1000 WHERE plan_id = ?').bind(planId),
    db
      .prepare('UPDATE plan_days SET position = (SELECT CAST(key AS INTEGER) FROM json_each(?1) WHERE value = plan_days.id) WHERE plan_id = ?2')
      .bind(JSON.stringify(ids), planId),
    db
      .prepare('UPDATE plans SET next_day_position = COALESCE((SELECT position FROM plan_days WHERE id = ?), 0), version = version + 1, updated_at = ? WHERE id = ?')
      .bind(nextDayId, now, planId),
  ];
}

export async function reorderDays(env: Env, userId: string, planId: string, ids: string[], now: number) {
  const p = await editablePlan(env, userId, planId);
  const days = (await daysOf(env, planId)).results;
  const have = new Set(days.map((d) => d.id));
  if (ids.length !== have.size || new Set(ids).size !== ids.length || !ids.every((x) => have.has(x))) {
    throw new HttpError(422, 'invalid_order', '排序必须包含该计划的全部训练日');
  }
  const next = days.find((d) => d.position === p.next_day_position)?.id ?? null;
  await env.DB.batch(reorderDaysStmts(env, planId, ids, next, now));
}

export async function addDay(env: Env, userId: string, planId: string, input: { name: string; rest: boolean }, now: number) {
  await editablePlan(env, userId, planId);
  const days = (await daysOf(env, planId)).results;
  if (days.length >= MAX_DAYS) throw new HttpError(422, 'too_many_days', `一个计划最多 ${MAX_DAYS} 天`);
  const pos = days.length ? Math.max(...days.map((d) => d.position)) + 1 : 0;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO plan_days (id, plan_id, user_id, day_key, name, position) VALUES (?, ?, ?, ?, ?, ?)').bind(
      crypto.randomUUID(),
      planId,
      userId,
      input.rest ? 'rest' : 'train',
      input.name,
      pos,
    ),
    bumpPlan(env, planId, now),
  ]);
}

/** Removes a day only while no workout refers to it (history keeps its references); otherwise rename it. */
export async function removeDay(env: Env, userId: string, planId: string, dayId: string, now: number) {
  const p = await editablePlan(env, userId, planId);
  const days = (await daysOf(env, planId)).results;
  const day = days.find((d) => d.id === dayId);
  if (!day) throw new HttpError(404, 'not_found', '训练日不存在');
  if (days.length <= 1) throw new HttpError(422, 'last_day', '计划至少保留一天');
  const used = await env.DB.prepare('SELECT 1 AS x FROM workout_sessions WHERE plan_day_id = ? LIMIT 1').bind(dayId).first();
  if (used) throw new HttpError(409, 'day_in_history', '已有训练记录使用这一天，不能删除（可以改名或清空动作）');
  const rest = days.filter((d) => d.id !== dayId);
  if (p.is_active === 1 && !rest.some((d) => d.day_key !== 'rest')) throw new HttpError(422, 'empty_plan', '当前计划至少需要一个训练日');
  const current = days.find((d) => d.position === p.next_day_position);
  // The pointer stays on the same day; if that day is removed it moves to the day that follows it.
  const nextId = current && current.id !== dayId ? current.id : (rest[days.indexOf(day) % rest.length]?.id ?? null);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM plan_day_exercises WHERE plan_day_id = ?').bind(dayId),
    env.DB.prepare('DELETE FROM plan_days WHERE id = ?').bind(dayId),
    ...reorderDaysStmts(
      env,
      planId,
      rest.map((d) => d.id),
      nextId,
      now,
    ),
  ]);
}

export async function addPlanExercise(
  env: Env,
  userId: string,
  planId: string,
  dayId: string,
  input: { exerciseId: string; targetSets: number; repMin: number; repMax: number; restSec: number },
  now: number,
) {
  await editablePlan(env, userId, planId);
  const day = await env.DB.prepare('SELECT id, day_key FROM plan_days WHERE id = ? AND plan_id = ?').bind(dayId, planId).first<{ id: string; day_key: string }>();
  if (!day) throw new HttpError(404, 'not_found', '训练日不存在');
  if (day.day_key === 'rest') throw new HttpError(422, 'rest_day', '休息日不能添加动作');
  const [eq, exs, cnt] = await Promise.all([
    loadEquipment(env, userId),
    loadExercises(env, userId),
    env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) AS m FROM plan_day_exercises WHERE plan_day_id = ?').bind(dayId).first<{ n: number; m: number }>(),
  ]);
  if ((cnt?.n ?? 0) >= MAX_DAY_EXERCISES) throw new HttpError(422, 'too_many', `每天最多 ${MAX_DAY_EXERCISES} 个动作`);
  const ex = exs.find((e) => e.id === input.exerciseId);
  if (!ex || ex.archived_at !== null) throw new HttpError(422, 'unknown_exercise', '动作不存在或已归档');
  if (!exerciseAvailable(ex, eq)) throw new HttpError(422, 'equipment_unavailable', '所需器械/能力未确认，请先在器械设置中启用');
  checkTargets(ex.measure, input.repMin, input.repMax);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO plan_day_exercises (id, plan_day_id, user_id, slot_code, exercise_id, position, enabled, target_sets, rep_min, rep_max, rest_sec, load_multiplier)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), dayId, userId, CUSTOM_SLOT, ex.id, (cnt?.m ?? -1) + 1, input.targetSets, input.repMin, input.repMax, input.restSec, ex.default_load_multiplier),
    bumpPlan(env, planId, now),
  ]);
}

/** Template rows are not history: removing one never touches past workouts (they hold their own snapshot). */
export async function removePlanExercise(env: Env, userId: string, id: string, now: number): Promise<string> {
  const row = await env.DB.prepare('SELECT x.id, d.plan_id FROM plan_day_exercises x JOIN plan_days d ON d.id = x.plan_day_id WHERE x.id = ? AND x.user_id = ?')
    .bind(id, userId)
    .first<{ id: string; plan_id: string }>();
  if (!row) throw new HttpError(404, 'not_found', '计划动作不存在');
  await editablePlan(env, userId, row.plan_id);
  await env.DB.batch([env.DB.prepare('DELETE FROM plan_day_exercises WHERE id = ?').bind(id), bumpPlan(env, row.plan_id, now)]);
  return row.plan_id;
}

/** Template-row edits are blocked on archived plans (checked by every edit route). */
export async function assertEditable(env: Env, userId: string, planId: string) {
  await editablePlan(env, userId, planId);
}

// ---- Exercise library --------------------------------------------------------------------------
export type ExerciseInput = {
  name: string;
  nameEn: string | null;
  aliases: string[];
  primaryMuscles: string[];
  secondaryMuscles: string[];
  equipmentCode: string | null;
  weightMode: ExerciseRow['weight_mode'];
  measure: Measure;
  defaultLoadMultiplier: 1 | 2;
  cues: string[];
  mistakes: string[];
  substitutes: string[];
  rec: { sets: number; min: number; max: number; restSec: number } | null;
};

/** `keepEquipment`: the equipment already stored on the exercise may stay even if it was switched off since. */
async function checkExercise(env: Env, userId: string, x: ExerciseInput, selfId: string | null, keepEquipment: string | null) {
  const [eq, exs] = await Promise.all([loadEquipment(env, userId), loadExercises(env, userId)]);
  if (x.equipmentCode !== null) {
    const q = eq.get(x.equipmentCode);
    if (!q) throw new HttpError(422, 'unknown_equipment', '器械不存在');
    // Only confirmed equipment can be newly chosen.
    if (!q.available && x.equipmentCode !== keepEquipment) throw new HttpError(422, 'equipment_unavailable', '该器械未确认，请先在器械设置中启用');
    if (q.kind === 'cardio') throw new HttpError(422, 'invalid_equipment', '有氧器械请在有氧中记录');
  }
  if (x.weightMode === 'machine_display' && (x.equipmentCode === null || !['machine', 'cable'].includes(eq.get(x.equipmentCode)!.kind))) {
    throw new HttpError(422, 'invalid_mode', '「器械显示重量」需要选择固定器械或绳索');
  }
  if (x.weightMode === 'dumbbell_each' && x.equipmentCode !== 'dumbbells') throw new HttpError(422, 'invalid_mode', '「哑铃每只」需要选择哑铃');
  if (x.defaultLoadMultiplier === 2 && x.weightMode !== 'dumbbell_each') throw new HttpError(422, 'invalid_multiplier', '只有哑铃（每只）口径可以设置 2 只');
  if (x.rec) checkTargets(x.measure, x.rec.min, x.rec.max);
  const subs = x.substitutes.filter((id) => id !== selfId);
  const codes = subs.map((id) => {
    const e = exs.find((r) => r.id === id);
    if (!e) throw new HttpError(422, 'unknown_exercise', '替换动作不存在');
    return e.code;
  });
  const dup = exs.find((e) => e.id !== selfId && e.archived_at === null && e.name === x.name);
  if (dup) throw new HttpError(409, 'duplicate_name', `已有同名动作「${x.name}」`);
  return { codes };
}

const exValues = (x: ExerciseInput, codes: string[]) => [
  x.name,
  x.nameEn,
  JSON.stringify(x.aliases),
  JSON.stringify(x.primaryMuscles),
  JSON.stringify(x.secondaryMuscles),
  x.equipmentCode,
  x.weightMode,
  x.defaultLoadMultiplier,
  x.measure,
  JSON.stringify(x.cues),
  JSON.stringify(x.mistakes),
  JSON.stringify(codes),
  x.rec?.sets ?? null,
  x.rec?.min ?? null,
  x.rec?.max ?? null,
  x.rec?.restSec ?? null,
];

export async function createExercise(env: Env, userId: string, x: ExerciseInput, now: number): Promise<string> {
  const { codes } = await checkExercise(env, userId, x, null, null);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO exercises (id, user_id, code, name, name_en, aliases, primary_muscles, secondary_muscles, equipment_code, requires_code, weight_mode,
       default_load_multiplier, measure, cues, mistakes, substitutes, rec_sets, rec_min, rec_max, rec_rest_sec, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, userId, `custom_${id.slice(0, 8)}${id.slice(9, 13)}`, ...exValues(x, codes), now)
    .run();
  return id;
}

async function ownOrBuiltin(env: Env, userId: string, id: string) {
  const e = await env.DB.prepare('SELECT * FROM exercises WHERE id = ?').bind(id).first<ExerciseRow>();
  if (!e || (e.user_id !== null && e.user_id !== userId)) throw new HttpError(404, 'not_found', '动作不存在');
  return e;
}

/** Built-ins are shared rows: archiving one is recorded per user in exercise_hidden; the row itself never changes. */
async function setBuiltinArchived(env: Env, userId: string, exerciseId: string, archived: boolean, now: number) {
  if (archived) {
    await env.DB.prepare('INSERT OR IGNORE INTO exercise_hidden (id, user_id, exercise_id, hidden_at) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), userId, exerciseId, now).run();
  } else {
    await env.DB.prepare('DELETE FROM exercise_hidden WHERE user_id = ? AND exercise_id = ?').bind(userId, exerciseId).run();
  }
}

/** Built-ins are shared rows: the user's own name lives in exercise_names; the built-in name again removes it. */
async function renameBuiltin(env: Env, userId: string, e: ExerciseRow, name: string, now: number) {
  if (name === e.name) {
    await env.DB.prepare('DELETE FROM exercise_names WHERE user_id = ? AND exercise_id = ?').bind(userId, e.id).run();
    return;
  }
  const dup = (await loadExercises(env, userId)).find((x) => x.id !== e.id && x.archived_at === null && x.name === name);
  if (dup) throw new HttpError(409, 'duplicate_name', `已有同名动作「${name}」`);
  await env.DB.prepare(
    `INSERT INTO exercise_names (id, user_id, exercise_id, name, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_id, exercise_id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
  )
    .bind(crypto.randomUUID(), userId, e.id, name, now)
    .run();
}

/**
 * Edits or archives a custom exercise; a built-in can only be renamed or archived (per user). Workouts keep their own snapshot
 * (name, load convention, comparison key), so history never changes. Referenced exercises are only archived, never deleted.
 */
export async function patchExercise(env: Env, userId: string, id: string, p: Partial<ExerciseInput> & { archived?: boolean }, now: number) {
  const e = await ownOrBuiltin(env, userId, id);
  const { archived, ...rest } = p;
  if (e.user_id === null) {
    const { name, ...other } = rest;
    if (Object.keys(other).length) throw new HttpError(422, 'builtin', '内置动作只能改名或归档；可以新建自定义动作');
    if (name !== undefined) await renameBuiltin(env, userId, e, name, now);
    if (archived !== undefined) await setBuiltinArchived(env, userId, id, archived, now);
    return;
  }
  if (Object.keys(rest).length) {
    const parse = (s: string) => JSON.parse(s) as string[];
    const exs = await loadExercises(env, userId);
    const cur: ExerciseInput = {
      name: e.name,
      nameEn: e.name_en,
      aliases: parse(e.aliases),
      primaryMuscles: parse(e.primary_muscles),
      secondaryMuscles: parse(e.secondary_muscles),
      equipmentCode: e.equipment_code,
      weightMode: e.weight_mode,
      measure: e.measure,
      defaultLoadMultiplier: e.default_load_multiplier as 1 | 2,
      cues: parse(e.cues),
      mistakes: parse(e.mistakes),
      substitutes: parse(e.substitutes)
        .map((c) => exs.find((x) => x.code === c)?.id)
        .filter((x): x is string => !!x),
      rec: e.rec_sets !== null && e.rec_min !== null && e.rec_max !== null ? { sets: e.rec_sets, min: e.rec_min, max: e.rec_max, restSec: e.rec_rest_sec ?? 90 } : null,
    };
    const next = { ...cur, ...rest } as ExerciseInput;
    const { codes } = await checkExercise(env, userId, next, id, e.equipment_code);
    await env.DB.prepare(
      `UPDATE exercises SET name = ?, name_en = ?, aliases = ?, primary_muscles = ?, secondary_muscles = ?, equipment_code = ?, weight_mode = ?,
         default_load_multiplier = ?, measure = ?, cues = ?, mistakes = ?, substitutes = ?, rec_sets = ?, rec_min = ?, rec_max = ?, rec_rest_sec = ?
       WHERE id = ?`,
    )
      .bind(...exValues(next, codes), id)
      .run();
  }
  if (archived !== undefined) await env.DB.prepare('UPDATE exercises SET archived_at = ? WHERE id = ?').bind(archived ? (e.archived_at ?? now) : null, id).run();
}

export async function setFavorite(env: Env, userId: string, exerciseId: string, favorite: boolean, now: number) {
  const e = await env.DB.prepare('SELECT id FROM exercises WHERE id = ? AND (user_id IS NULL OR user_id = ?)').bind(exerciseId, userId).first();
  if (!e) throw new HttpError(404, 'not_found', '动作不存在');
  if (favorite) {
    await env.DB.prepare('INSERT OR IGNORE INTO exercise_favorites (id, user_id, exercise_id, created_at) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), userId, exerciseId, now).run();
  } else {
    await env.DB.prepare('DELETE FROM exercise_favorites WHERE user_id = ? AND exercise_id = ?').bind(userId, exerciseId).run();
  }
}

export async function getExercise(env: Env, userId: string, id: string) {
  const [eq, exs, fav] = await Promise.all([
    loadEquipment(env, userId),
    loadExercises(env, userId),
    env.DB.prepare('SELECT exercise_id FROM exercise_favorites WHERE user_id = ?').bind(userId).all<{ exercise_id: string }>(),
  ]);
  const e = exs.find((x) => x.id === id);
  if (!e) throw new HttpError(404, 'not_found', '动作不存在');
  return exerciseOut(e, eq, new Map(exs.map((x) => [x.id, x])), new Set(fav.results.map((f) => f.exercise_id)));
}

/** Personal records per comparison series of one exercise, from valid history (S03 rules, nothing cached). */
export async function exerciseRecord(env: Env, userId: string, id: string) {
  const series = (await listSeries(env, userId)).filter((s) => s.exerciseId === id);
  const out = [];
  for (const s of series.slice(0, 6)) {
    const d = await strengthSeries(env, userId, { key: s.key });
    const m = d.prs.maxValue;
    out.push({
      key: s.key,
      equipment: s.equipment,
      unit: s.unit,
      sessions: s.sessions,
      lastDate: s.lastDate,
      best: m ? { value: m.value, reps: d.unit === 'reps' || d.unit === 'sec' ? null : m.reps, localDate: m.localDate } : null,
    });
  }
  return { series: out };
}
