import type { Env } from '../env';
import { suggestionsFor, type DraftExercise } from './suggestions';
import type { Effort } from './progression';
import { defaultIncrement, EQUIPMENT, EXERCISES, estimateMinutes, LAST_BUILTIN_ID, PPL_TEMPLATE_CODE, type Measure, type Scale, type WeightMode } from './catalog';
import { LIBRARY } from './library';
import type { Plan, SaveWorkoutInput, SetInput, Workout } from './schemas';
import { CUSTOM_SLOT, slotByCode, templateByCode, type TemplateSeed } from './templates';
import { offerInsert } from '../cardio/service';

// Write path notes (D1):
// - db.batch() is one atomic transaction. Every multi-row write is a batch.
// - Bulk rows go in as ONE JSON parameter read with json_each() (D1 allows ~100 bound params per query).
// - Revision checks: the first statement bumps revision and stores a random write_token only if the
//   base revision still matches; every later statement runs only "WHERE EXISTS(... write_token = ?)".
//   So a stale write changes nothing at all, without a read-then-write race.

export class HttpError extends Error {
  constructor(
    public status: 400 | 404 | 409 | 422,
    public code: string,
    message: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const J = (f: string) => `json_extract(value, '$.${f}')`;
const parse = <T>(s: string | null, fallback: T): T => {
  if (s === null) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};
const toKg = (g: number | null) => (g === null ? null : g / 1000);
const toG = (kg: number | null) => (kg === null ? null : Math.round(kg * 1000));
const bool = (v: unknown) => v === 1 || v === true;

// ---- Dates --------------------------------------------------------------------
export function localDateOf(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}
export function isRealDate(d: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return false;
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return dt.getUTCFullYear() === +m[1] && dt.getUTCMonth() === +m[2] - 1 && dt.getUTCDate() === +m[3] && +m[1] >= 2000;
}
export async function userTimezone(env: Env, userId: string): Promise<string> {
  const r = await env.DB.prepare('SELECT timezone FROM user_settings WHERE user_id = ?').bind(userId).first<{ timezone: string }>();
  return r?.timezone || env.APP_TIMEZONE || 'Asia/Singapore';
}
export function checkPastDate(d: string, today: string) {
  if (!isRealDate(d)) throw new HttpError(400, 'invalid_date', '日期无效');
  if (d > today) throw new HttpError(422, 'future_date', '日期不能晚于今天');
}

// ---- Seed -----------------------------------------------------------------------
/** Idempotently creates built-in exercises, the user's equipment and the default PPL plan. Never overwrites edits. */
export async function ensureTraining(env: Env, userId: string, now: number): Promise<void> {
  // One indexed read per request: default plan present, newest built-in present, all built-in equipment present.
  const st = await env.DB.prepare(
    `SELECT (SELECT 1 FROM plans WHERE user_id = ?1 AND template_code = ?2) AS plan, (SELECT 1 FROM exercises WHERE id = ?3) AS cat,
            (SELECT COUNT(*) FROM equipment_profiles WHERE user_id = ?1) AS eq`,
  )
    .bind(userId, PPL_TEMPLATE_CODE, LAST_BUILTIN_ID)
    .first<{ plan: number | null; cat: number | null; eq: number }>();
  if (st?.plan && st.cat && st.eq >= EQUIPMENT.length) return;
  const exRows = EXERCISES.map((e) => ({
    id: e.id,
    code: e.code,
    name: e.name,
    aliases: JSON.stringify(e.aliases),
    primary: JSON.stringify(e.primary),
    secondary: JSON.stringify(e.secondary),
    equipment: e.equipment,
    requires: e.requires,
    mode: e.weightMode,
    mult: e.multiplier,
    measure: e.measure ?? 'reps',
  }));
  const eqRows = EQUIPMENT.map((e) => {
    const inc = defaultIncrement(e.kind);
    return { id: crypto.randomUUID(), code: e.code, name: e.name, kind: e.kind, available: e.available ? 1 : 0, scale: e.scale, incG: inc.incrementG, incLevel: inc.incrementLevel };
  });
  const db = env.DB;
  // INSERT OR IGNORE: an older database only gains the new catalogue rows; user edits are never overwritten.
  const base = [
    db
      .prepare(
        `INSERT OR IGNORE INTO exercises (id, user_id, code, name, aliases, primary_muscles, secondary_muscles, equipment_code, requires_code, weight_mode, default_load_multiplier, measure)
         SELECT ${J('id')}, NULL, ${J('code')}, ${J('name')}, ${J('aliases')}, ${J('primary')}, ${J('secondary')}, ${J('equipment')}, ${J('requires')}, ${J('mode')}, ${J('mult')}, ${J('measure')} FROM json_each(?)`,
      )
      .bind(JSON.stringify(exRows)),
    db
      .prepare(
        `INSERT OR IGNORE INTO equipment_profiles (id, user_id, code, name, kind, available, scale, increment_g, increment_level, updated_at)
         SELECT ${J('id')}, ?, ${J('code')}, ${J('name')}, ${J('kind')}, ${J('available')}, ${J('scale')}, ${J('incG')}, ${J('incLevel')}, ? FROM json_each(?)`,
      )
      .bind(userId, now, JSON.stringify(eqRows)),
  ];
  if (st?.plan) {
    await db.batch(base);
    return;
  }
  const cardioSec = await cardioDefault(env, userId);
  const built = buildPlan(templateByCode(PPL_TEMPLATE_CODE)!, crypto.randomUUID(), null, cardioSec);
  try {
    // Plain INSERT: a concurrent seed hits the unique (user_id, template_code) index and the whole batch rolls back.
    await db.batch([...base, ...planInsertStmts(env, userId, { id: built.planId, templateCode: PPL_TEMPLATE_CODE, name: built.name, active: true }, built, now)]);
  } catch (e) {
    const again = await env.DB.prepare('SELECT 1 AS x FROM plans WHERE user_id = ? AND template_code = ?').bind(userId, PPL_TEMPLATE_CODE).first();
    if (!again) throw e;
  }
}

export async function cardioDefault(env: Env, userId: string): Promise<number> {
  const r = await env.DB.prepare('SELECT cardio_target_sec AS t FROM user_settings WHERE user_id = ?').bind(userId).first<{ t: number }>();
  return r?.t ?? 1800;
}
export const DEFAULT_CARDIO_TYPE = 'treadmill_run';

export type BuiltPlan = { planId: string; name: string; days: Record<string, unknown>[]; items: Record<string, unknown>[] };

/**
 * Turns a template into plan rows. `available` (exercise code → usable?) picks, per slot, the first usable of
 * prefer → default → alternatives; a slot with nothing usable keeps its default exercise but starts disabled.
 * Without `available` (the initial PPL seed) slots keep their defaults.
 */
export function buildPlan(t: TemplateSeed, planId: string, available: ((code: string) => boolean) | null, cardioSec: number): BuiltPlan {
  const byCode = new Map(EXERCISES.map((e) => [e.code, e]));
  const days: Record<string, unknown>[] = [];
  const items: Record<string, unknown>[] = [];
  t.days.forEach((d, position) => {
    const dayId = crypto.randomUUID();
    days.push({ id: dayId, key: d.key, name: d.name, position, cardio: d.cardio ? cardioSec : null, cardioType: d.cardio ? DEFAULT_CARDIO_TYPE : null });
    d.slots.forEach((s, i) => {
      let code = s.exercise;
      let enabled = s.enabled !== false;
      if (available) {
        const pick = [...new Set([...(s.prefer ?? []), s.exercise, ...s.alternatives])].find((c) => available(c));
        if (pick) code = pick;
        else enabled = false;
      }
      const ex = byCode.get(code)!;
      items.push({
        id: crypto.randomUUID(),
        day: dayId,
        slot: s.slot,
        ex: ex.id,
        position: i,
        enabled: enabled ? 1 : 0,
        sets: s.sets,
        repMin: s.repMin,
        repMax: s.repMax,
        rest: s.rest,
        mult: ex.multiplier,
      });
    });
  });
  return { planId, name: t.name, days, items };
}

export function planInsertStmts(
  env: Env,
  userId: string,
  p: { id: string; templateCode: string; name: string; active: boolean; nextDay?: number },
  rows: Pick<BuiltPlan, 'days' | 'items'>,
  now: number,
): D1PreparedStatement[] {
  const db = env.DB;
  return [
    db
      .prepare('INSERT INTO plans (id, user_id, template_code, name, version, next_day_position, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)')
      .bind(p.id, userId, p.templateCode, p.name, p.nextDay ?? 0, p.active ? 1 : 0, now, now),
    db
      .prepare(
        `INSERT INTO plan_days (id, plan_id, user_id, day_key, name, position, cardio_target_sec, cardio_type)
         SELECT ${J('id')}, ?, ?, ${J('key')}, ${J('name')}, ${J('position')}, ${J('cardio')}, ${J('cardioType')} FROM json_each(?)`,
      )
      .bind(p.id, userId, JSON.stringify(rows.days)),
    db
      .prepare(
        `INSERT INTO plan_day_exercises (id, plan_day_id, user_id, slot_code, exercise_id, position, enabled, target_sets, rep_min, rep_max, rest_sec, load_multiplier)
         SELECT ${J('id')}, ${J('day')}, ?, ${J('slot')}, ${J('ex')}, ${J('position')}, ${J('enabled')}, ${J('sets')}, ${J('repMin')}, ${J('repMax')}, ${J('rest')}, ${J('mult')} FROM json_each(?)`,
      )
      .bind(userId, JSON.stringify(rows.items)),
  ];
}

// ---- Equipment & exercises ------------------------------------------------------
type EquipRow = {
  id: string;
  code: string;
  name: string;
  kind: string;
  available: number;
  scale: Scale;
  machine_no: string | null;
  seat_setting: string | null;
  handle: string | null;
  notes: string | null;
  increment_g: number | null;
  increment_level: number | null;
};
export type ExerciseRow = {
  id: string;
  user_id: string | null;
  code: string;
  name: string;
  aliases: string;
  primary_muscles: string;
  secondary_muscles: string;
  equipment_code: string | null;
  requires_code: string | null;
  weight_mode: WeightMode;
  default_load_multiplier: number;
  archived_at: number | null;
  measure: Measure;
  name_en: string | null;
  cues: string;
  mistakes: string;
  substitutes: string;
  rec_sets: number | null;
  rec_min: number | null;
  rec_max: number | null;
  rec_rest_sec: number | null;
  /** Built-in's own name while the user has renamed it (exercise_names); set by loadExercises only. */
  original_name?: string | null;
};

export async function loadEquipment(env: Env, userId: string): Promise<Map<string, EquipRow>> {
  const r = await env.DB.prepare('SELECT * FROM equipment_profiles WHERE user_id = ? ORDER BY rowid').bind(userId).all<EquipRow>();
  return new Map(r.results.map((e) => [e.code, e]));
}
/**
 * The user's view of the exercise table: built-ins plus their own custom exercises. A built-in the user archived
 * (exercise_hidden) comes back with archived_at set, so every archived check treats it like an archived custom one.
 * A built-in the user renamed (exercise_names) comes back with that name and original_name = the built-in name.
 */
export async function loadExercises(env: Env, userId: string): Promise<ExerciseRow[]> {
  const r = await env.DB.prepare(
    `SELECT e.*, h.hidden_at AS hidden_at, n.name AS user_name FROM exercises e
     LEFT JOIN exercise_hidden h ON h.exercise_id = e.id AND h.user_id = ?1
     LEFT JOIN exercise_names n ON n.exercise_id = e.id AND n.user_id = ?1
     WHERE e.user_id IS NULL OR e.user_id = ?1 ORDER BY e.rowid`,
  )
    .bind(userId)
    .all<ExerciseRow & { hidden_at: number | null; user_name: string | null }>();
  return r.results.map(({ hidden_at, user_name, ...e }) =>
    e.user_id === null ? { ...e, archived_at: hidden_at, name: user_name ?? e.name, original_name: user_name === null ? null : e.name } : e,
  );
}
export const exerciseAvailable = (ex: ExerciseRow, eq: Map<string, EquipRow>) =>
  ex.archived_at === null &&
  (ex.equipment_code === null || bool(eq.get(ex.equipment_code)?.available)) &&
  (ex.requires_code === null || bool(eq.get(ex.requires_code)?.available));

const equipmentOut = (e: EquipRow) => ({
  id: e.id,
  code: e.code,
  name: e.name,
  kind: e.kind,
  available: bool(e.available),
  scale: e.scale,
  machineNo: e.machine_no,
  seatSetting: e.seat_setting,
  handle: e.handle,
  notes: e.notes,
  incrementKg: e.increment_g === null ? null : e.increment_g / 1000,
  incrementLevel: e.increment_level,
});

export async function listEquipment(env: Env, userId: string) {
  return [...(await loadEquipment(env, userId)).values()].map(equipmentOut);
}

export async function patchEquipment(
  env: Env,
  userId: string,
  id: string,
  p: {
    available?: boolean;
    scale?: Scale;
    machineNo?: string | null;
    seatSetting?: string | null;
    handle?: string | null;
    notes?: string | null;
    incrementKg?: number | null;
    incrementLevel?: number | null;
  },
  now: number,
) {
  const row = await env.DB.prepare('SELECT * FROM equipment_profiles WHERE id = ? AND user_id = ?').bind(id, userId).first<EquipRow>();
  if (!row) throw new HttpError(404, 'not_found', '器械不存在');
  const weighted = row.kind === 'machine' || row.kind === 'cable';
  if (p.scale !== undefined && p.scale !== row.scale && (!weighted || p.scale === 'none')) {
    throw new HttpError(422, 'invalid_scale', '只有固定器械/绳索可以设置刻度（kg 或档位）');
  }
  const v = (k: keyof typeof p, cur: unknown) => (p[k] === undefined ? cur : p[k] === '' ? null : p[k]);
  await env.DB.prepare(
    'UPDATE equipment_profiles SET available = ?, scale = ?, machine_no = ?, seat_setting = ?, handle = ?, notes = ?, increment_g = ?, increment_level = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  )
    .bind(
      (p.available ?? bool(row.available)) ? 1 : 0,
      p.scale ?? row.scale,
      v('machineNo', row.machine_no),
      v('seatSetting', row.seat_setting),
      v('handle', row.handle),
      v('notes', row.notes),
      p.incrementKg === undefined ? row.increment_g : p.incrementKg === null ? null : Math.round(p.incrementKg * 1000),
      p.incrementLevel === undefined ? row.increment_level : p.incrementLevel,
      now,
      id,
      userId,
    )
    .run();
  const out = await env.DB.prepare('SELECT * FROM equipment_profiles WHERE id = ?').bind(id).first<EquipRow>();
  return equipmentOut(out!);
}

/** Library view of an exercise: built-ins take their text from LIBRARY (code), custom ones from their row. */
export function exerciseOut(e: ExerciseRow, eq: Map<string, EquipRow>, all: Map<string, ExerciseRow>, favorites: Set<string>) {
  const lib = e.user_id === null ? LIBRARY[e.code] : undefined;
  const subs = lib ? lib.substitutes : parse<string[]>(e.substitutes, []);
  const rec = lib ? lib.rec : e.rec_sets !== null && e.rec_min !== null && e.rec_max !== null ? [e.rec_sets, e.rec_min, e.rec_max, e.rec_rest_sec ?? 90] : null;
  const byCode = new Map([...all.values()].map((x) => [x.code, x]));
  return {
    id: e.id,
    code: e.code,
    name: e.name,
    originalName: e.original_name ?? null,
    nameEn: lib?.nameEn ?? e.name_en,
    aliases: parse<string[]>(e.aliases, []),
    primaryMuscles: parse<string[]>(e.primary_muscles, []),
    secondaryMuscles: parse<string[]>(e.secondary_muscles, []),
    equipmentCode: e.equipment_code,
    equipmentName: e.equipment_code ? (eq.get(e.equipment_code)?.name ?? e.equipment_code) : null,
    requiresCode: e.requires_code,
    requiresName: e.requires_code ? (eq.get(e.requires_code)?.name ?? e.requires_code) : null,
    weightMode: e.weight_mode,
    defaultLoadMultiplier: e.default_load_multiplier,
    measure: e.measure,
    available: exerciseAvailable(e, eq),
    custom: e.user_id !== null,
    archived: e.archived_at !== null,
    favorite: favorites.has(e.id),
    cues: lib ? lib.cues : parse<string[]>(e.cues, []),
    mistakes: lib ? lib.mistakes : parse<string[]>(e.mistakes, []),
    substitutes: subs
      .map((c) => byCode.get(c))
      .filter((x): x is ExerciseRow => !!x && x.archived_at === null)
      .map((x) => ({ exerciseId: x.id, name: x.name, available: exerciseAvailable(x, eq) })),
    rec: rec ? { sets: rec[0], min: rec[1], max: rec[2], restSec: rec[3] } : null,
  };
}

export async function listExercises(env: Env, userId: string, includeArchived = false) {
  const [eq, exs, fav] = await Promise.all([
    loadEquipment(env, userId),
    loadExercises(env, userId),
    env.DB.prepare('SELECT exercise_id FROM exercise_favorites WHERE user_id = ?').bind(userId).all<{ exercise_id: string }>(),
  ]);
  const all = new Map(exs.map((e) => [e.id, e]));
  const favorites = new Set(fav.results.map((f) => f.exercise_id));
  return exs.filter((e) => includeArchived || e.archived_at === null).map((e) => exerciseOut(e, eq, all, favorites));
}

/** Settings that change what a number means split history: exercise, load convention, equipment, scale, machine no., handle. */
export function comparisonKey(ex: ExerciseRow, equip: EquipRow | undefined): string {
  const e = equip ? `${equip.code}:${equip.scale}:${equip.machine_no ?? ''}:${equip.handle ?? ''}` : '-';
  return `${ex.code}|${ex.weight_mode}|${e}`;
}

// ---- Plans ------------------------------------------------------------------------
type PlanRow = { id: string; name: string; version: number; next_day_position: number; template_code: string; is_active: number; archived_at: number | null };
type DayRow = { id: string; day_key: 'push' | 'pull' | 'legs' | 'rest' | 'train'; name: string; position: number; cardio_target_sec: number | null; cardio_type: string | null };
export type PdeRow = {
  id: string;
  plan_day_id: string;
  slot_code: string;
  exercise_id: string;
  position: number;
  enabled: number;
  target_sets: number;
  rep_min: number;
  rep_max: number;
  rest_sec: number;
  load_multiplier: number;
};

const PLAN_COLS = 'id, name, version, next_day_position, template_code, is_active, archived_at';
async function activePlan(env: Env, userId: string): Promise<PlanRow> {
  const p = await env.DB.prepare(`SELECT ${PLAN_COLS} FROM plans WHERE user_id = ? AND is_active = 1 AND archived_at IS NULL ORDER BY created_at LIMIT 1`)
    .bind(userId)
    .first<PlanRow>();
  if (!p) throw new HttpError(404, 'no_plan', '没有可用计划');
  return p;
}

/** Template the plan came from: 'ppl_default' for the seeded plan, '<template>:<planId>' for copies, 'custom:<id>'. */
const sourceOf = (templateCode: string) => templateCode.split(':')[0];

/** The active plan, or one plan by id (any state, for editing). */
export async function getPlan(env: Env, userId: string, planId?: string): Promise<Plan> {
  let plan: PlanRow;
  if (planId) {
    const p = await env.DB.prepare(`SELECT ${PLAN_COLS} FROM plans WHERE id = ? AND user_id = ?`).bind(planId, userId).first<PlanRow>();
    if (!p) throw new HttpError(404, 'not_found', '计划不存在');
    plan = p;
  } else plan = await activePlan(env, userId);
  const [days, pdes, eq, exs] = await Promise.all([
    env.DB.prepare('SELECT id, day_key, name, position, cardio_target_sec, cardio_type FROM plan_days WHERE plan_id = ? ORDER BY position').bind(plan.id).all<DayRow>(),
    env.DB.prepare('SELECT * FROM plan_day_exercises WHERE plan_day_id IN (SELECT id FROM plan_days WHERE plan_id = ?) ORDER BY position, id')
      .bind(plan.id)
      .all<PdeRow>(),
    loadEquipment(env, userId),
    loadExercises(env, userId),
  ]);
  const exById = new Map(exs.map((e) => [e.id, e]));
  const exByCode = new Map(exs.map((e) => [e.code, e]));
  return {
    id: plan.id,
    name: plan.name,
    version: plan.version,
    nextDayPosition: plan.next_day_position,
    templateCode: sourceOf(plan.template_code),
    isActive: bool(plan.is_active) && plan.archived_at === null,
    archived: plan.archived_at !== null,
    days: days.results.map((d) => {
      const items = pdes.results
        .filter((x) => x.plan_day_id === d.id)
        .map((x) => {
          const ex = exById.get(x.exercise_id)!;
          const slot = slotByCode(x.slot_code);
          const altCodes = slot ? [slot.exercise, ...slot.alternatives].filter((c) => c !== ex.code) : [];
          return {
            id: x.id,
            slotCode: x.slot_code,
            exerciseId: ex.id,
            exerciseName: ex.name,
            weightMode: ex.weight_mode,
            measure: ex.measure,
            available: exerciseAvailable(ex, eq),
            position: x.position,
            enabled: bool(x.enabled),
            targetSets: x.target_sets,
            repMin: x.rep_min,
            repMax: x.rep_max,
            restSec: x.rest_sec,
            loadMultiplier: x.load_multiplier,
            alternatives: altCodes
              .map((c) => exByCode.get(c))
              .filter((a): a is ExerciseRow => !!a)
              .map((a) => ({ exerciseId: a.id, name: a.name, available: exerciseAvailable(a, eq) })),
          };
        });
      return {
        id: d.id,
        dayKey: d.day_key,
        name: d.name,
        position: d.position,
        cardioTargetSec: d.cardio_target_sec,
        cardioType: d.cardio_type,
        estMinutes: estimateMinutes(items.filter((i) => i.enabled).map((i) => ({ sets: i.targetSets, rest: i.restSec }))),
        exercises: items,
      };
    }),
  };
}

export const bumpPlan = (env: Env, planId: string, now: number) =>
  env.DB.prepare('UPDATE plans SET version = version + 1, updated_at = ? WHERE id = ?').bind(now, planId);

export async function renamePlan(env: Env, userId: string, planId: string, name: string, now: number) {
  const r = await env.DB.prepare('UPDATE plans SET name = ?, version = version + 1, updated_at = ? WHERE id = ? AND user_id = ?').bind(name, now, planId, userId).run();
  if (!r.meta.changes) throw new HttpError(404, 'not_found', '计划不存在');
}

/** Rename a day and/or set its cardio rule (null = no automatic suggestion). Only future workouts see it. */
export async function patchDay(
  env: Env,
  userId: string,
  planId: string,
  dayId: string,
  p: { name?: string; cardioTargetSec?: number | null; cardioType?: string },
  now: number,
) {
  const day = await env.DB.prepare('SELECT id, day_key, name, cardio_target_sec, cardio_type FROM plan_days WHERE id = ? AND plan_id = ? AND user_id = ?')
    .bind(dayId, planId, userId)
    .first<DayRow>();
  if (!day) throw new HttpError(404, 'not_found', '训练日不存在');
  if (day.day_key === 'rest' && p.cardioTargetSec) throw new HttpError(422, 'rest_day', '休息日没有力量训练，不能设置训练后有氧');
  const cardio = p.cardioTargetSec === undefined ? day.cardio_target_sec : p.cardioTargetSec;
  const type = cardio === null ? null : (p.cardioType ?? day.cardio_type ?? DEFAULT_CARDIO_TYPE);
  await env.DB.batch([
    env.DB.prepare('UPDATE plan_days SET name = ?, cardio_target_sec = ?, cardio_type = ? WHERE id = ?').bind(p.name ?? day.name, cardio, type, dayId),
    bumpPlan(env, planId, now),
  ]);
}

/** Target ranges: reps 1–100, or seconds 5–600 for timed exercises. */
export function checkTargets(measure: Measure, repMin: number, repMax: number) {
  if (repMin > repMax) throw new HttpError(422, 'invalid_reps', measure === 'duration' ? '最短时长不能大于最长时长' : '次数下限不能大于上限');
  if (measure === 'reps' && repMax > 100) throw new HttpError(422, 'invalid_reps', '次数不能超过 100');
  if (measure === 'duration' && (repMin < 5 || repMax > 600)) throw new HttpError(422, 'invalid_duration', '计时动作的目标时长须在 5–600 秒之间');
}

export async function patchPlanExercise(
  env: Env,
  userId: string,
  id: string,
  p: { exerciseId?: string; enabled?: boolean; targetSets?: number; repMin?: number; repMax?: number; restSec?: number; loadMultiplier?: 1 | 2 },
  now: number,
) {
  const row = await env.DB.prepare(
    `SELECT x.*, d.plan_id AS plan_id, p.archived_at AS plan_archived FROM plan_day_exercises x JOIN plan_days d ON d.id = x.plan_day_id JOIN plans p ON p.id = d.plan_id
     WHERE x.id = ? AND x.user_id = ?`,
  )
    .bind(id, userId)
    .first<PdeRow & { plan_id: string; plan_archived: number | null }>();
  if (!row) throw new HttpError(404, 'not_found', '计划动作不存在');
  if (row.plan_archived !== null) throw new HttpError(422, 'archived', '已归档的计划不能修改，请先取消归档');
  const planId = row.plan_id;
  const next = {
    exerciseId: row.exercise_id,
    enabled: p.enabled ?? bool(row.enabled),
    targetSets: p.targetSets ?? row.target_sets,
    repMin: p.repMin ?? row.rep_min,
    repMax: p.repMax ?? row.rep_max,
    restSec: p.restSec ?? row.rest_sec,
    loadMultiplier: p.loadMultiplier ?? row.load_multiplier,
  };
  const stmts: D1PreparedStatement[] = [];
  const exs = await loadExercises(env, userId);
  if (p.exerciseId !== undefined && p.exerciseId !== row.exercise_id) {
    const slot = slotByCode(row.slot_code);
    const target = exs.find((e) => e.id === p.exerciseId);
    // Any exercise may take any row (user decision 2026-12-17); the slot's alternatives are only recommendations.
    if (!target || target.archived_at !== null) throw new HttpError(422, 'not_allowed', '该动作不能替换到这个位置');
    if (!exerciseAvailable(target, await loadEquipment(env, userId))) {
      throw new HttpError(422, 'equipment_unavailable', '所需器械/能力未确认，请先在器械设置中启用');
    }
    next.exerciseId = target.id;
    if (p.loadMultiplier === undefined) next.loadMultiplier = target.default_load_multiplier;
    // e.g. incline dumbbell press goes before the machine chest press.
    const before = slot?.moveBefore?.[target.code];
    if (before) {
      const siblings = await env.DB.prepare('SELECT id, slot_code FROM plan_day_exercises WHERE plan_day_id = ? ORDER BY position, id')
        .bind(row.plan_day_id)
        .all<{ id: string; slot_code: string }>();
      const ids = siblings.results.map((s) => s.id).filter((x) => x !== row.id);
      const at = siblings.results.findIndex((s) => s.slot_code === before);
      const idx = ids.indexOf(siblings.results[at]?.id ?? '');
      if (idx >= 0) {
        ids.splice(idx, 0, row.id);
        stmts.push(reorderStmt(env, row.plan_day_id, ids));
      }
    }
  }
  const finalEx = exs.find((e) => e.id === next.exerciseId)!;
  if (next.loadMultiplier === 2 && finalEx.weight_mode !== 'dumbbell_each') throw new HttpError(422, 'invalid_multiplier', '只有哑铃（每只）口径可以设置重量倍数 2');
  if (p.exerciseId !== undefined && p.exerciseId !== row.exercise_id && finalEx.measure !== (exs.find((e) => e.id === row.exercise_id)?.measure ?? 'reps') && p.repMin === undefined) {
    // Switching between counted and timed exercises: start from the new exercise's suggested targets.
    const rec = LIBRARY[finalEx.code]?.rec;
    next.repMin = rec?.[1] ?? finalEx.rec_min ?? (finalEx.measure === 'duration' ? 30 : 8);
    next.repMax = rec?.[2] ?? finalEx.rec_max ?? (finalEx.measure === 'duration' ? 60 : 12);
  }
  checkTargets(finalEx.measure, next.repMin, next.repMax);
  stmts.unshift(
    env.DB.prepare(
      'UPDATE plan_day_exercises SET exercise_id = ?, enabled = ?, target_sets = ?, rep_min = ?, rep_max = ?, rest_sec = ?, load_multiplier = ? WHERE id = ?',
    ).bind(next.exerciseId, next.enabled ? 1 : 0, next.targetSets, next.repMin, next.repMax, next.restSec, next.loadMultiplier, id),
  );
  stmts.push(bumpPlan(env, row.plan_id, now));
  await env.DB.batch(stmts);
  return planId;
}

const reorderStmt = (env: Env, dayId: string, ids: string[]) =>
  env.DB.prepare(
    'UPDATE plan_day_exercises SET position = (SELECT CAST(key AS INTEGER) FROM json_each(?1) WHERE value = plan_day_exercises.id) WHERE plan_day_id = ?2',
  ).bind(JSON.stringify(ids), dayId);

export async function reorderDay(env: Env, userId: string, planId: string, dayId: string, ids: string[], now: number) {
  const r = await env.DB.prepare(
    'SELECT x.id FROM plan_day_exercises x JOIN plan_days d ON d.id = x.plan_day_id WHERE d.id = ? AND d.plan_id = ? AND x.user_id = ?',
  )
    .bind(dayId, planId, userId)
    .all<{ id: string }>();
  const have = new Set(r.results.map((x) => x.id));
  if (have.size === 0) throw new HttpError(404, 'not_found', '训练日不存在或没有动作');
  if (ids.length !== have.size || new Set(ids).size !== ids.length || !ids.every((x) => have.has(x))) {
    throw new HttpError(422, 'invalid_order', '排序必须包含该训练日的全部动作');
  }
  await env.DB.batch([reorderStmt(env, dayId, ids), bumpPlan(env, planId, now)]);
}

/** Light version: 4 sets → 3, 3 → 2 (never below 2). Needs explicit confirmation from the client. */
export async function applyLightVersion(env: Env, userId: string, planId: string, now: number) {
  const plan = await env.DB.prepare('SELECT id FROM plans WHERE id = ? AND user_id = ?').bind(planId, userId).first();
  if (!plan) throw new HttpError(404, 'not_found', '计划不存在');
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE plan_day_exercises SET target_sets = MAX(2, MIN(3, target_sets - 1)) WHERE target_sets > 2 AND plan_day_id IN (SELECT id FROM plan_days WHERE plan_id = ?)',
    ).bind(planId),
    bumpPlan(env, planId, now),
  ]);
}

/** Explicit pointer change (reset next day, skip rest). Never done implicitly. */
export async function setNextDay(env: Env, userId: string, planId: string, position: number, now: number) {
  const day = await env.DB.prepare('SELECT d.id FROM plan_days d JOIN plans p ON p.id = d.plan_id WHERE p.id = ? AND p.user_id = ? AND d.position = ?')
    .bind(planId, userId, position)
    .first();
  if (!day) throw new HttpError(422, 'invalid_day', '训练日不存在');
  await env.DB.prepare('UPDATE plans SET next_day_position = ?, updated_at = ? WHERE id = ?').bind(position, now, planId).run();
}

// ---- Workouts ---------------------------------------------------------------------
type SessionRow = {
  id: string;
  user_id: string;
  plan_id: string | null;
  plan_day_id: string | null;
  plan_name: string | null;
  plan_version: number | null;
  day_key: string | null;
  day_name: string | null;
  is_planned_day: number;
  is_backfill: number;
  local_date: string;
  timezone: string;
  started_at: number;
  ended_at: number | null;
  status: 'draft' | 'completed' | 'discarded';
  revision: number;
  notes: string | null;
  advanced_plan: number;
  deleted_at: number | null;
  cardio_target_sec: number | null;
  cardio_type: string | null;
};
type WeRow = {
  id: string;
  exercise_id: string;
  name: string;
  primary_muscles: string;
  target_sets: number | null;
  rep_min: number | null;
  rep_max: number | null;
  rest_sec: number | null;
  equipment_snapshot: string;
  weight_mode: WeightMode;
  scale: Scale;
  comparison_key: string;
  position: number;
  skipped: number;
  notes: string | null;
  measure: Measure;
  effort: Effort | null;
};
type WsRow = {
  id: string;
  workout_exercise_id: string;
  set_index: number;
  group_id: string;
  set_type: 'warmup' | 'working';
  weight_g: number | null;
  level: number | null;
  assist_g: number | null;
  reps: number | null;
  side: 'none' | 'left' | 'right';
  load_multiplier: number;
  rir: number | null;
  status: 'pending' | 'completed' | 'skipped';
  completed_at: number | null;
  notes: string | null;
  pain_flag: number;
  form_flag: number;
  duration_sec: number | null;
};

const EX_COLS =
  'id, session_id, user_id, exercise_id, name, primary_muscles, target_sets, rep_min, rep_max, rest_sec, equipment_snapshot, weight_mode, scale, comparison_key, position, skipped, notes, measure, effort';
const SET_COLS =
  'id, workout_exercise_id, session_id, user_id, set_index, group_id, set_type, weight_g, level, assist_g, reps, side, load_multiplier, rir, status, completed_at, notes, pain_flag, form_flag, duration_sec';
const exInsertSql = (guard: boolean) =>
  `INSERT INTO workout_exercises (${EX_COLS}) SELECT ${J('id')}, ?1, ?2, ${J('exercise_id')}, ${J('name')}, ${J('primary_muscles')}, ${J('target_sets')}, ${J('rep_min')}, ${J('rep_max')}, ${J('rest_sec')}, ${J('equipment_snapshot')}, ${J('weight_mode')}, ${J('scale')}, ${J('comparison_key')}, ${J('position')}, ${J('skipped')}, ${J('notes')}, ${J('measure')}, ${J('effort')} FROM json_each(?3)` +
  (guard ? ' WHERE EXISTS (SELECT 1 FROM workout_sessions WHERE id = ?1 AND write_token = ?4)' : '');
const setInsertSql = (guard: boolean) =>
  `INSERT INTO workout_sets (${SET_COLS}) SELECT ${J('id')}, ${J('workout_exercise_id')}, ?1, ?2, ${J('set_index')}, ${J('group_id')}, ${J('set_type')}, ${J('weight_g')}, ${J('level')}, ${J('assist_g')}, ${J('reps')}, ${J('side')}, ${J('load_multiplier')}, ${J('rir')}, ${J('status')}, ${J('completed_at')}, ${J('notes')}, ${J('pain_flag')}, ${J('form_flag')}, ${J('duration_sec')} FROM json_each(?3)` +
  (guard ? ' WHERE EXISTS (SELECT 1 FROM workout_sessions WHERE id = ?1 AND write_token = ?4)' : '');

function snapshotFor(ex: ExerciseRow, eq: Map<string, EquipRow>) {
  const equip = ex.equipment_code ? eq.get(ex.equipment_code) : undefined;
  return {
    exercise_id: ex.id,
    name: ex.name,
    primary_muscles: ex.primary_muscles,
    equipment_snapshot: JSON.stringify(
      equip ? { code: equip.code, name: equip.name, machineNo: equip.machine_no, seatSetting: equip.seat_setting, handle: equip.handle } : null,
    ),
    weight_mode: ex.weight_mode,
    scale: (equip?.scale ?? 'none') as Scale,
    comparison_key: comparisonKey(ex, equip),
    measure: ex.measure,
  };
}

async function getSessionRow(env: Env, userId: string, id: string) {
  return env.DB.prepare('SELECT * FROM workout_sessions WHERE id = ? AND user_id = ?').bind(id, userId).first<SessionRow>();
}

export async function getWorkout(env: Env, userId: string, id: string): Promise<Workout> {
  const s = await getSessionRow(env, userId, id);
  if (!s || s.deleted_at !== null || s.status === 'discarded') throw new HttpError(404, 'not_found', '训练不存在或已删除');
  const [exs, sets] = await Promise.all([
    env.DB.prepare('SELECT * FROM workout_exercises WHERE session_id = ? ORDER BY position, id').bind(id).all<WeRow>(),
    env.DB.prepare('SELECT * FROM workout_sets WHERE session_id = ? ORDER BY set_index, side, id').bind(id).all<WsRow>(),
  ]);
  const draft = s.status === 'draft';
  const [previous, suggestions] = draft
    ? await Promise.all([
        previousFor(env, userId, id, [...new Set(exs.results.map((e) => e.comparison_key))]),
        suggestionsFor(env, userId, id, exs.results.map(draftExercise)),
      ])
    : [{}, {}];
  return {
    id: s.id,
    status: s.status,
    revision: s.revision,
    planId: s.plan_id,
    planDayId: s.plan_day_id,
    planName: s.plan_name,
    planVersion: s.plan_version,
    dayKey: s.day_key,
    dayName: s.day_name,
    isPlannedDay: bool(s.is_planned_day),
    isBackfill: bool(s.is_backfill),
    localDate: s.local_date,
    timezone: s.timezone,
    startedAt: s.started_at,
    endedAt: s.ended_at,
    notes: s.notes,
    advancedPlan: bool(s.advanced_plan),
    cardioTargetSec: s.cardio_target_sec,
    previous,
    suggestions,
    exercises: exs.results.map((e) => ({
      id: e.id,
      exerciseId: e.exercise_id,
      measure: e.measure,
      name: e.name,
      primaryMuscles: parse<string[]>(e.primary_muscles, []),
      targetSets: e.target_sets,
      repMin: e.rep_min,
      repMax: e.rep_max,
      restSec: e.rest_sec,
      equipment: parse(e.equipment_snapshot, null),
      weightMode: e.weight_mode,
      scale: e.scale,
      comparisonKey: e.comparison_key,
      position: e.position,
      skipped: bool(e.skipped),
      notes: e.notes,
      effort: e.effort,
      sets: sets.results
        .filter((x) => x.workout_exercise_id === e.id)
        .map((x) => ({
          id: x.id,
          setIndex: x.set_index,
          groupId: x.group_id,
          setType: x.set_type,
          weightKg: toKg(x.weight_g),
          level: x.level,
          assistKg: toKg(x.assist_g),
          reps: x.reps,
          durationSec: x.duration_sec,
          side: x.side,
          loadMultiplier: x.load_multiplier as 1 | 2,
          rir: x.rir,
          status: x.status,
          completedAt: x.completed_at,
          notes: x.notes,
          painFlag: bool(x.pain_flag),
          formFlag: bool(x.form_flag),
        })),
    })),
  };
}

const draftExercise = (e: WeRow): DraftExercise => ({
  id: e.id,
  comparisonKey: e.comparison_key,
  equipmentCode: parse<{ code: string } | null>(e.equipment_snapshot, null)?.code ?? null,
  targetSets: e.target_sets,
  repMin: e.rep_min,
  repMax: e.rep_max,
});

/** Most recent valid (completed, not deleted) working sets for each comparison key. Suggestion only. */
async function previousFor(env: Env, userId: string, excludeId: string, keys: string[]): Promise<Workout['previous']> {
  if (keys.length === 0) return {};
  const valid = `s.user_id = ?1 AND s.status = 'completed' AND s.deleted_at IS NULL AND s.id <> ?2 AND we.skipped = 0 AND ws.set_type = 'working' AND ws.status = 'completed'`;
  const r = await env.DB.prepare(
    `WITH ranked AS (
       SELECT we.comparison_key AS k, s.id AS sid, s.local_date AS d,
              ROW_NUMBER() OVER (PARTITION BY we.comparison_key ORDER BY s.local_date DESC, s.started_at DESC, s.id DESC) AS rn
       FROM workout_sets ws JOIN workout_exercises we ON we.id = ws.workout_exercise_id JOIN workout_sessions s ON s.id = ws.session_id
       WHERE ${valid} AND we.comparison_key IN (SELECT value FROM json_each(?3))
     )
     SELECT r.k, r.sid, r.d, ws.set_index, ws.side, ws.weight_g, ws.level, ws.assist_g, ws.reps, ws.duration_sec
     FROM (SELECT DISTINCT k, sid, d FROM ranked WHERE rn = 1) r
     JOIN workout_exercises we ON we.session_id = r.sid AND we.comparison_key = r.k AND we.skipped = 0
     JOIN workout_sets ws ON ws.workout_exercise_id = we.id AND ws.set_type = 'working' AND ws.status = 'completed'
     ORDER BY r.k, we.position, ws.set_index, ws.side`,
  )
    .bind(userId, excludeId, JSON.stringify(keys))
    .all<{ k: string; sid: string; d: string; set_index: number; side: string; weight_g: number | null; level: number | null; assist_g: number | null; reps: number | null; duration_sec: number | null }>();
  const out: Workout['previous'] = {};
  for (const x of r.results) {
    const p = (out[x.k] ??= { sessionId: x.sid, localDate: x.d, sets: [] });
    p.sets.push({ setIndex: x.set_index, side: x.side, weightKg: toKg(x.weight_g), level: x.level, assistKg: toKg(x.assist_g), reps: x.reps, durationSec: x.duration_sec });
  }
  return out;
}

export async function activeDraft(env: Env, userId: string): Promise<Workout | null> {
  const r = await env.DB.prepare("SELECT id FROM workout_sessions WHERE user_id = ? AND status = 'draft' AND deleted_at IS NULL").bind(userId).first<{ id: string }>();
  return r ? getWorkout(env, userId, r.id) : null;
}

export async function startWorkout(
  env: Env,
  userId: string,
  input: { id: string; planDayId: string | null; backfill: boolean; localDate?: string },
  now: number,
): Promise<{ workout: Workout; created: boolean }> {
  const existing = await env.DB.prepare('SELECT user_id FROM workout_sessions WHERE id = ?').bind(input.id).first<{ user_id: string }>();
  if (existing) {
    if (existing.user_id !== userId) throw new HttpError(409, 'id_conflict', 'ID 冲突，请重试');
    return { workout: await getWorkout(env, userId, input.id), created: false }; // idempotent repeat
  }
  const draft = await env.DB.prepare("SELECT id FROM workout_sessions WHERE user_id = ? AND status = 'draft' AND deleted_at IS NULL").bind(userId).first<{ id: string }>();
  if (draft) throw new HttpError(409, 'draft_exists', '已有未完成的训练草稿，请先恢复或放弃', { draftId: draft.id });

  const tz = await userTimezone(env, userId);
  const today = localDateOf(now, tz);
  let localDate = today;
  if (input.backfill) {
    if (!input.localDate) throw new HttpError(400, 'invalid_request', '补录需要日期');
    checkPastDate(input.localDate, today);
    localDate = input.localDate;
  } else if (input.localDate && input.localDate !== today) {
    throw new HttpError(422, 'use_backfill', '非今天的训练请使用补录');
  }

  let session = {
    planId: null as string | null,
    planName: null as string | null,
    planVersion: null as number | null,
    dayKey: null as string | null,
    dayName: null as string | null,
    planned: false,
    cardioSec: null as number | null,
    cardioType: null as string | null,
  };
  const exRows: Record<string, unknown>[] = [];
  const setRows: Record<string, unknown>[] = [];
  if (input.planDayId) {
    const day = await env.DB.prepare(
      `SELECT d.id, d.day_key, d.name, d.position, d.cardio_target_sec, d.cardio_type, p.id AS plan_id, p.name AS plan_name, p.version, p.next_day_position,
              p.is_active, p.archived_at
       FROM plan_days d JOIN plans p ON p.id = d.plan_id WHERE d.id = ? AND d.user_id = ?`,
    )
      .bind(input.planDayId, userId)
      .first<{
        id: string;
        day_key: string;
        name: string;
        position: number;
        cardio_target_sec: number | null;
        cardio_type: string | null;
        plan_id: string;
        plan_name: string;
        version: number;
        next_day_position: number;
        is_active: number;
        archived_at: number | null;
      }>();
    if (!day) throw new HttpError(404, 'not_found', '训练日不存在');
    if (day.day_key === 'rest') throw new HttpError(422, 'rest_day', '休息日没有力量动作');
    session = {
      planId: day.plan_id,
      planName: day.plan_name,
      planVersion: day.version,
      dayKey: day.day_key,
      dayName: day.name,
      // Only the ACTIVE plan's current due day, done live (not backfilled), may advance the plan later.
      planned: !input.backfill && bool(day.is_active) && day.archived_at === null && day.next_day_position === day.position,
      // S05: the cardio rule is copied now; later template edits never change this workout's suggestion.
      cardioSec: day.cardio_target_sec,
      cardioType: day.cardio_target_sec === null ? null : (day.cardio_type ?? DEFAULT_CARDIO_TYPE),
    };
    const [pdes, eq, exs] = await Promise.all([
      env.DB.prepare('SELECT * FROM plan_day_exercises WHERE plan_day_id = ? AND enabled = 1 ORDER BY position, id').bind(day.id).all<PdeRow>(),
      loadEquipment(env, userId),
      loadExercises(env, userId),
    ]);
    const exById = new Map(exs.map((e) => [e.id, e]));
    pdes.results.forEach((x, position) => {
      const ex = exById.get(x.exercise_id)!;
      const weId = crypto.randomUUID();
      exRows.push({ id: weId, ...snapshotFor(ex, eq), target_sets: x.target_sets, rep_min: x.rep_min, rep_max: x.rep_max, rest_sec: x.rest_sec, position, skipped: 0, notes: null });
      for (let i = 0; i < x.target_sets; i++) {
        const sid = crypto.randomUUID();
        setRows.push(blankSet(sid, weId, i, x.load_multiplier));
      }
    });
  }
  const db = env.DB;
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO workout_sessions (id, user_id, kind, plan_id, plan_day_id, plan_name, plan_version, day_key, day_name, is_planned_day, is_backfill, local_date, timezone, started_at, status, revision, created_at, updated_at, cardio_target_sec, cardio_type)
           VALUES (?, ?, 'strength', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', 1, ?, ?, ?, ?)`,
        )
        .bind(
          input.id,
          userId,
          session.planId,
          input.planDayId,
          session.planName,
          session.planVersion,
          session.dayKey,
          session.dayName,
          session.planned ? 1 : 0,
          input.backfill ? 1 : 0,
          localDate,
          tz,
          now,
          now,
          now,
          session.cardioSec,
          session.cardioType,
        ),
      db.prepare(exInsertSql(false)).bind(input.id, userId, JSON.stringify(exRows)),
      db.prepare(setInsertSql(false)).bind(input.id, userId, JSON.stringify(setRows)),
    ]);
  } catch (e) {
    // Lost a race against another start: the one-draft unique index rejected this one.
    const other = await env.DB.prepare("SELECT id FROM workout_sessions WHERE user_id = ? AND status = 'draft' AND deleted_at IS NULL").bind(userId).first<{ id: string }>();
    if (other && other.id !== input.id) throw new HttpError(409, 'draft_exists', '已有未完成的训练草稿，请先恢复或放弃', { draftId: other.id });
    if (other?.id === input.id) return { workout: await getWorkout(env, userId, input.id), created: false };
    throw e;
  }
  return { workout: await getWorkout(env, userId, input.id), created: true };
}

const blankSet = (id: string, weId: string, i: number, mult: number) => ({
  id,
  workout_exercise_id: weId,
  set_index: i,
  group_id: id,
  set_type: 'working',
  weight_g: null,
  level: null,
  assist_g: null,
  reps: null,
  side: 'none',
  load_multiplier: mult,
  rir: null,
  status: 'pending',
  completed_at: null,
  notes: null,
  pain_flag: 0,
  form_flag: 0,
  duration_sec: null,
});

/** Validates one set against its exercise's load convention. Returns the DB row or throws 422. */
function setRow(set: SetInput, weId: string, mode: WeightMode, scale: Scale, measure: Measure, now: number, label: string) {
  const fail = (m: string) => {
    throw new HttpError(422, 'invalid_set', `${label}：${m}`);
  };
  // Timed exercises record seconds, never reps; counted exercises never carry a duration.
  if (measure === 'duration') {
    if (set.reps !== null) fail('计时动作请记录秒数，不填次数');
    if (set.status === 'completed' && (set.durationSec === null || set.durationSec < 1)) fail('完成的组需要时长（秒）');
  } else if (set.durationSec !== null) fail('该动作按次数记录，不能填写时长');
  const usesLevel = mode === 'machine_display' && scale !== 'kg';
  if (usesLevel && set.weightKg !== null) fail('该器械未确认 kg 刻度，请记录档位');
  if (!usesLevel && set.level !== null) fail('该动作不使用档位');
  if (mode === 'assisted' && set.weightKg !== null) fail('辅助口径请填写辅助重量');
  if (mode !== 'assisted' && set.assistKg !== null) fail('只有辅助口径可以填写辅助重量');
  if (set.loadMultiplier === 2 && mode !== 'dumbbell_each') fail('只有哑铃（每只）口径可以使用倍数 2');
  if (set.status === 'completed') {
    if (measure === 'reps' && (set.reps === null || set.reps < 1)) fail('完成的组需要次数');
    const needsLoad = mode === 'machine_display' || mode === 'dumbbell_each' || mode === 'external_total';
    if (needsLoad && (usesLevel ? set.level === null : set.weightKg === null)) fail(usesLevel ? '完成的组需要档位' : '完成的组需要重量');
    if (mode === 'assisted' && set.assistKg === null) fail('完成的组需要辅助重量');
  }
  const completedAt = set.status === 'completed' ? (set.completedAt !== null && set.completedAt <= now + 5 * 60_000 && set.completedAt > 946684800000 ? set.completedAt : now) : null;
  return {
    id: set.id,
    workout_exercise_id: weId,
    set_index: set.setIndex,
    group_id: set.groupId,
    set_type: set.setType,
    weight_g: toG(set.weightKg),
    level: set.level,
    assist_g: toG(set.assistKg),
    reps: set.reps,
    side: set.side,
    load_multiplier: set.loadMultiplier,
    rir: set.rir,
    status: set.status,
    completed_at: completedAt,
    notes: set.notes,
    pain_flag: set.painFlag ? 1 : 0,
    form_flag: set.formFlag ? 1 : 0,
    duration_sec: set.durationSec,
  };
}

async function conflict(env: Env, userId: string, id: string): Promise<never> {
  const server = await getWorkout(env, userId, id).catch(() => null);
  throw new HttpError(409, 'revision_conflict', '训练已在其他设备或页面被修改', { server });
}

/** Full replacement of a draft (sync) or of a completed workout (explicit history edit). Optimistic lock on revision. */
export async function saveWorkout(env: Env, userId: string, id: string, input: SaveWorkoutInput, now: number): Promise<Workout> {
  const s = await getSessionRow(env, userId, id);
  if (!s || s.deleted_at !== null || s.status === 'discarded') throw new HttpError(404, 'not_found', '训练不存在或已删除');
  if (s.revision !== input.baseRevision) await conflict(env, userId, id);
  checkPastDate(input.localDate, localDateOf(now, s.timezone));

  const exIds = new Set<string>();
  const setIds = new Set<string>();
  for (const e of input.exercises) {
    if (exIds.has(e.id)) throw new HttpError(400, 'duplicate_id', '动作行 ID 重复');
    exIds.add(e.id);
    for (const x of e.sets) {
      if (setIds.has(x.id)) throw new HttpError(400, 'duplicate_id', '组 ID 重复');
      setIds.add(x.id);
    }
  }
  const [existingRows, eq, catalog, foreign] = await Promise.all([
    env.DB.prepare('SELECT * FROM workout_exercises WHERE session_id = ?').bind(id).all<WeRow>(),
    loadEquipment(env, userId),
    loadExercises(env, userId),
    env.DB.prepare(
      `SELECT 1 AS x FROM workout_exercises WHERE session_id <> ?1 AND id IN (SELECT value FROM json_each(?2))
       UNION ALL SELECT 1 FROM workout_sets WHERE session_id <> ?1 AND id IN (SELECT value FROM json_each(?3)) LIMIT 1`,
    )
      .bind(id, JSON.stringify([...exIds]), JSON.stringify([...setIds]))
      .first(),
  ]);
  if (foreign) throw new HttpError(409, 'id_conflict', 'ID 已被其他训练使用');
  const existing = new Map(existingRows.results.map((r) => [r.id, r]));
  const catalogById = new Map(catalog.map((c) => [c.id, c]));

  const exRows: Record<string, unknown>[] = [];
  const setRows: Record<string, unknown>[] = [];
  let completedWorking = 0;
  for (const e of input.exercises) {
    const old = existing.get(e.id);
    let snap: Omit<ReturnType<typeof snapshotFor>, 'exercise_id'> & { exercise_id: string };
    if (old && old.exercise_id === e.exerciseId) {
      // Keep the snapshot taken at start: later equipment/template edits never rewrite it.
      snap = {
        exercise_id: old.exercise_id,
        name: old.name,
        primary_muscles: old.primary_muscles,
        equipment_snapshot: old.equipment_snapshot,
        weight_mode: old.weight_mode,
        scale: old.scale,
        comparison_key: old.comparison_key,
        measure: old.measure,
      };
    } else {
      const ex = catalogById.get(e.exerciseId);
      if (!ex) throw new HttpError(422, 'unknown_exercise', '动作不存在');
      if (!exerciseAvailable(ex, eq)) throw new HttpError(422, 'equipment_unavailable', `${ex.name} 所需器械/能力未确认`);
      snap = snapshotFor(ex, eq);
    }
    exRows.push({
      id: e.id,
      ...snap,
      target_sets: e.targetSets,
      rep_min: e.repMin,
      rep_max: e.repMax,
      rest_sec: e.restSec,
      position: e.position,
      skipped: e.skipped ? 1 : 0,
      notes: e.notes,
      effort: e.effort ?? null,
    });
    for (const x of e.sets) {
      setRows.push(setRow(x, e.id, snap.weight_mode, snap.scale, snap.measure, now, `${snap.name} 第 ${x.setIndex + 1} 组`));
      if (!e.skipped && x.status === 'completed' && x.setType === 'working') completedWorking++;
    }
  }
  if (s.status === 'completed' && completedWorking === 0) {
    throw new HttpError(422, 'no_completed_sets', '已完成的训练至少要保留一组已完成的正式组');
  }

  const token = crypto.randomUUID();
  const db = env.DB;
  const guard = 'EXISTS (SELECT 1 FROM workout_sessions WHERE id = ?1 AND write_token = ?2)';
  const res = await db.batch([
    db
      .prepare(
        `UPDATE workout_sessions SET revision = revision + 1, write_token = ?, local_date = ?, notes = ?, updated_at = ?
         WHERE id = ? AND user_id = ? AND revision = ? AND status = ? AND deleted_at IS NULL`,
      )
      .bind(token, input.localDate, input.notes, now, id, userId, input.baseRevision, s.status),
    db.prepare(`DELETE FROM workout_sets WHERE session_id = ?1 AND ${guard}`).bind(id, token),
    db.prepare(`DELETE FROM workout_exercises WHERE session_id = ?1 AND ${guard}`).bind(id, token),
    db.prepare(exInsertSql(true)).bind(id, userId, JSON.stringify(exRows), token),
    db.prepare(setInsertSql(true)).bind(id, userId, JSON.stringify(setRows), token),
  ]);
  if (!res[0].meta.changes) await conflict(env, userId, id);
  return getWorkout(env, userId, id);
}

export async function finishWorkout(
  env: Env,
  userId: string,
  id: string,
  input: { requestId: string; baseRevision: number; advance?: boolean },
  now: number,
): Promise<{ workout: Workout; alreadyFinished: boolean; partial: boolean }> {
  const s = await getSessionRow(env, userId, id);
  if (!s || s.deleted_at !== null || s.status === 'discarded') throw new HttpError(404, 'not_found', '训练不存在或已删除');
  // A repeated finish (retry, double tap, second device) is a no-op: it never advances the plan again.
  if (s.status === 'completed') return { workout: await getWorkout(env, userId, id), alreadyFinished: true, partial: false };
  if (s.revision !== input.baseRevision) await conflict(env, userId, id);

  const rows = await env.DB.prepare(
    `SELECT we.id, we.target_sets, we.skipped,
            COUNT(DISTINCT CASE WHEN ws.status = 'completed' AND ws.set_type = 'working' THEN ws.group_id END) AS done
     FROM workout_exercises we LEFT JOIN workout_sets ws ON ws.workout_exercise_id = we.id
     WHERE we.session_id = ? GROUP BY we.id`,
  )
    .bind(id)
    .all<{ id: string; target_sets: number | null; skipped: number; done: number }>();
  const total = rows.results.filter((r) => !bool(r.skipped)).reduce((a, r) => a + r.done, 0);
  if (total === 0) throw new HttpError(422, 'no_completed_sets', '至少完成一组正式组才能结束训练');
  const partial = rows.results.some((r) => bool(r.skipped) || (r.target_sets ?? 0) > r.done);

  let advance: { planId: string; from: number; count: number } | null = null;
  if (bool(s.is_planned_day) && s.plan_id && s.plan_day_id) {
    const p = await env.DB.prepare(
      `SELECT p.next_day_position AS nextPos, d.position AS dayPos, (SELECT COUNT(*) FROM plan_days WHERE plan_id = p.id) AS n, p.is_active AS active, p.archived_at AS archived
       FROM plans p JOIN plan_days d ON d.plan_id = p.id WHERE p.id = ? AND d.id = ?`,
    )
      .bind(s.plan_id, s.plan_day_id)
      .first<{ nextPos: number; dayPos: number; n: number; active: number; archived: number | null }>();
    const wanted = partial ? input.advance === true : input.advance !== false;
    // A plan switched away from (or archived) during the workout is never advanced by it.
    if (p && bool(p.active) && p.archived === null && p.nextPos === p.dayPos && wanted) advance = { planId: s.plan_id, from: p.nextPos, count: p.n };
  }

  const token = crypto.randomUUID();
  const db = env.DB;
  const stmts = [
    db
      .prepare(
        `UPDATE workout_sessions SET status = 'completed', ended_at = ?, finish_request_id = ?, revision = revision + 1, write_token = ?, updated_at = ?
         WHERE id = ? AND user_id = ? AND status = 'draft' AND revision = ? AND deleted_at IS NULL`,
      )
      .bind(now, input.requestId, token, now, id, userId, input.baseRevision),
  ];
  if (advance) {
    stmts.push(
      db
        .prepare(
          `UPDATE plans SET next_day_position = (next_day_position + 1) % ?, last_advanced_session_id = ?, updated_at = ?
           WHERE id = ? AND next_day_position = ? AND is_active = 1 AND archived_at IS NULL AND EXISTS (SELECT 1 FROM workout_sessions WHERE id = ? AND write_token = ?)`,
        )
        .bind(advance.count, id, now, advance.planId, advance.from, id, token),
      db
        .prepare(
          `UPDATE workout_sessions SET advanced_plan = 1
           WHERE id = ? AND write_token = ? AND EXISTS (SELECT 1 FROM plans WHERE id = ? AND last_advanced_session_id = ?)`,
        )
        .bind(id, token, advance.planId, id),
    );
  }
  // S02: push/pull days get one post-strength cardio suggestion, created in the same atomic batch.
  stmts.push(offerInsert(env, userId, id, now, 'write_token = ?', [token]));
  const res = await db.batch(stmts);
  if (!res[0].meta.changes) {
    const again = await getSessionRow(env, userId, id);
    if (again?.status === 'completed') return { workout: await getWorkout(env, userId, id), alreadyFinished: true, partial };
    await conflict(env, userId, id);
  }
  return { workout: await getWorkout(env, userId, id), alreadyFinished: false, partial };
}

export async function discardWorkout(env: Env, userId: string, id: string, now: number) {
  const r = await env.DB.prepare(
    "UPDATE workout_sessions SET status = 'discarded', revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'draft'",
  )
    .bind(now, id, userId)
    .run();
  if (r.meta.changes) return;
  const s = await getSessionRow(env, userId, id);
  if (!s) throw new HttpError(404, 'not_found', '训练不存在');
  if (s.status !== 'discarded') throw new HttpError(409, 'not_draft', '只能放弃未完成的草稿');
}

export async function deleteWorkout(env: Env, userId: string, id: string, now: number) {
  const db = env.DB;
  const deleted = 'EXISTS (SELECT 1 FROM workout_sessions WHERE id = ?1 AND user_id = ?2 AND deleted_at IS NOT NULL)';
  const [r] = await db.batch([
    db
      .prepare("UPDATE workout_sessions SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'completed' AND deleted_at IS NULL")
      .bind(now, now, id, userId),
    // S02: cardio records stay (unlinked); the suggestion for this strength session goes away.
    db.prepare(`UPDATE cardio_sessions SET strength_session_id = NULL, updated_at = ?3 WHERE strength_session_id = ?1 AND user_id = ?2 AND ${deleted}`).bind(id, userId, now),
    db.prepare(`DELETE FROM cardio_offers WHERE strength_session_id = ?1 AND user_id = ?2 AND ${deleted}`).bind(id, userId),
  ]);
  if (r.meta.changes) return;
  const s = await getSessionRow(env, userId, id);
  if (!s || s.status === 'discarded') throw new HttpError(404, 'not_found', '训练不存在');
  if (s.deleted_at !== null) return; // already deleted: idempotent
  throw new HttpError(409, 'not_completed', '草稿请使用「放弃」');
}

export async function listWorkouts(env: Env, userId: string, from: string, to: string) {
  const r = await env.DB.prepare(
    `SELECT s.id, s.local_date, s.started_at, s.ended_at, s.day_name, s.plan_name, s.is_backfill,
       (SELECT COUNT(*) FROM workout_exercises we WHERE we.session_id = s.id AND we.skipped = 0
          AND EXISTS (SELECT 1 FROM workout_sets ws WHERE ws.workout_exercise_id = we.id AND ws.status = 'completed')) AS exercise_count,
       (SELECT COUNT(DISTINCT ws.group_id) FROM workout_sets ws JOIN workout_exercises we ON we.id = ws.workout_exercise_id
          WHERE ws.session_id = s.id AND we.skipped = 0 AND ws.status = 'completed' AND ws.set_type = 'working') AS completed_sets
     FROM workout_sessions s
     WHERE s.user_id = ? AND s.status = 'completed' AND s.deleted_at IS NULL AND s.local_date BETWEEN ? AND ?
     ORDER BY s.local_date DESC, s.started_at DESC, s.id DESC LIMIT 400`,
  )
    .bind(userId, from, to)
    .all<{ id: string; local_date: string; started_at: number; ended_at: number | null; day_name: string | null; plan_name: string | null; is_backfill: number; exercise_count: number; completed_sets: number }>();
  return r.results.map((x) => ({
    id: x.id,
    localDate: x.local_date,
    startedAt: x.started_at,
    endedAt: x.ended_at,
    dayName: x.day_name,
    planName: x.plan_name,
    isBackfill: bool(x.is_backfill),
    exerciseCount: x.exercise_count,
    completedSets: x.completed_sets,
  }));
}
