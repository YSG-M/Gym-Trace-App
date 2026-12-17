// Types mirror backend/src/training/schemas.ts (the OpenAPI contract at /api/v1/openapi.json).
export type WeightMode = 'machine_display' | 'dumbbell_each' | 'external_total' | 'bodyweight' | 'assisted';
export type Scale = 'kg' | 'level' | 'none';

export type Equipment = {
  id: string;
  code: string;
  name: string;
  kind: string;
  available: boolean;
  scale: Scale;
  machineNo: string | null;
  seatSetting: string | null;
  handle: string | null;
  notes: string | null;
  /** S07 smallest load step (kg; per dumbbell for dumbbells). null = unknown → no increase suggested. */
  incrementKg: number | null;
  /** S07 smallest step in stack levels (scale 'level'). */
  incrementLevel: number | null;
};

export type Measure = 'reps' | 'duration';
export type Ref = { exerciseId: string; name: string; available: boolean };

export type Exercise = {
  id: string;
  code: string;
  name: string;
  /** Built-in's own name while the user has renamed it. */
  originalName: string | null;
  nameEn: string | null;
  aliases: string[];
  primaryMuscles: string[];
  secondaryMuscles: string[];
  equipmentCode: string | null;
  equipmentName: string | null;
  requiresCode: string | null;
  requiresName: string | null;
  weightMode: WeightMode;
  defaultLoadMultiplier: number;
  measure: Measure;
  available: boolean;
  custom: boolean;
  archived: boolean;
  favorite: boolean;
  cues: string[];
  mistakes: string[];
  substitutes: Ref[];
  rec: { sets: number; min: number; max: number; restSec: number } | null;
};
export type ExerciseRecord = {
  series: { key: string; equipment: string | null; unit: string; sessions: number; lastDate: string; best: { value: number; reps: number | null; localDate: string } | null }[];
};

export type PlanExercise = {
  id: string;
  slotCode: string;
  exerciseId: string;
  exerciseName: string;
  weightMode: WeightMode;
  measure: Measure;
  available: boolean;
  position: number;
  enabled: boolean;
  targetSets: number;
  repMin: number;
  repMax: number;
  restSec: number;
  loadMultiplier: number;
  alternatives: Ref[];
};
export type DayKey = 'push' | 'pull' | 'legs' | 'rest' | 'train';
export type PlanDay = {
  id: string;
  dayKey: DayKey;
  name: string;
  position: number;
  cardioTargetSec: number | null;
  cardioType: string | null;
  estMinutes: number;
  exercises: PlanExercise[];
};
export type Plan = { id: string; name: string; version: number; nextDayPosition: number; templateCode: string; isActive: boolean; archived: boolean; days: PlanDay[] };
export type PlanSummary = {
  id: string;
  name: string;
  templateCode: string;
  isActive: boolean;
  archived: boolean;
  trainingDays: number;
  restDays: number;
  exerciseCount: number;
  updatedAt: number;
};
export type Template = {
  code: string;
  name: string;
  frequency: string;
  description: string;
  isDefault: boolean;
  trainingDays: number;
  exerciseCount: number;
  weeklySets: number;
  estMinutes: { min: number; max: number };
  equipment: { code: string; name: string; available: boolean }[];
  days: {
    name: string;
    dayKey: DayKey;
    estMinutes: number;
    exercises: { name: string; sets: number; repMin: number; repMax: number; measure: Measure; enabled: boolean; available: boolean; replaced: boolean }[];
  }[];
};

export type WorkoutSet = {
  id: string;
  setIndex: number;
  groupId: string;
  setType: 'warmup' | 'working';
  weightKg: number | null;
  level: number | null;
  assistKg: number | null;
  reps: number | null;
  durationSec: number | null;
  side: 'none' | 'left' | 'right';
  loadMultiplier: 1 | 2;
  rir: number | null;
  status: 'pending' | 'completed' | 'skipped';
  completedAt: number | null;
  notes: string | null;
  painFlag: boolean;
  formFlag: boolean;
};
export type WorkoutExercise = {
  id: string;
  exerciseId: string;
  position: number;
  skipped: boolean;
  notes: string | null;
  targetSets: number | null;
  repMin: number | null;
  repMax: number | null;
  restSec: number | null;
  sets: WorkoutSet[];
  name: string;
  primaryMuscles: string[];
  weightMode: WeightMode;
  scale: Scale;
  measure: Measure;
  comparisonKey: string;
  equipment: { code: string; name: string; machineNo: string | null; seatSetting: string | null; handle: string | null } | null;
  /** S07 one-tap effort check (older local drafts may lack the field). */
  effort?: Effort | null;
};
export type Effort = 'easy' | 'ok' | 'hard' | 'discomfort';
/** S07 load suggestion (mirrors ProgressionSuggestion in backend/src/training/schemas.ts). */
export type Suggestion = {
  kind: 'increase' | 'confirm' | 'hold' | 'discomfort' | 'below_min' | 'no_increment';
  unit: 'kg' | 'level';
  load: number;
  suggestedLoad: number | null;
  repMin: number;
  repMax: number;
  referenceDate: string;
  referenceSessionId: string;
};
export type Previous = {
  sessionId: string;
  localDate: string;
  sets: { setIndex: number; side: string; weightKg: number | null; level: number | null; assistKg: number | null; reps: number | null; durationSec: number | null }[];
};
export type Workout = {
  id: string;
  status: 'draft' | 'completed' | 'discarded';
  revision: number;
  planId: string | null;
  planDayId: string | null;
  planName: string | null;
  planVersion: number | null;
  dayKey: string | null;
  dayName: string | null;
  isPlannedDay: boolean;
  isBackfill: boolean;
  localDate: string;
  timezone: string;
  startedAt: number;
  endedAt: number | null;
  notes: string | null;
  advancedPlan: boolean;
  /** Cardio suggestion snapshot from the plan day at start (null = none). */
  cardioTargetSec: number | null;
  exercises: WorkoutExercise[];
  previous: Record<string, Previous>;
  /** S07: per workout-exercise id; drafts only, refreshed from the server like `previous`. */
  suggestions?: Record<string, Suggestion>;
};
export type WorkoutSummary = {
  id: string;
  localDate: string;
  startedAt: number;
  endedAt: number | null;
  dayName: string | null;
  planName: string | null;
  isBackfill: boolean;
  exerciseCount: number;
  completedSets: number;
};

/** Body for PUT /workouts/:id (full replacement; server keeps snapshots of unchanged rows). */
export function toSaveBody(w: Workout, baseRevision: number) {
  return {
    baseRevision,
    localDate: w.localDate,
    notes: w.notes,
    exercises: w.exercises.map((e, position) => ({
      id: e.id,
      exerciseId: e.exerciseId,
      position,
      skipped: e.skipped,
      notes: e.notes,
      targetSets: e.targetSets,
      repMin: e.repMin,
      repMax: e.repMax,
      restSec: e.restSec,
      effort: e.effort ?? null,
      sets: e.sets.map((s, i) => ({ ...s, setIndex: i })), // array order is the display order
    })),
  };
}

export const uuid = () => crypto.randomUUID();

/** Which number the load column holds for an exercise. */
export function loadField(e: Pick<WorkoutExercise, 'weightMode' | 'scale'>): { key: 'weightKg' | 'level' | 'assistKg'; label: string; step: number; integer: boolean } {
  if (e.weightMode === 'machine_display' && e.scale !== 'kg') return { key: 'level', label: '档位', step: 1, integer: true };
  if (e.weightMode === 'assisted') return { key: 'assistKg', label: '辅助kg', step: 2.5, integer: false };
  if (e.weightMode === 'bodyweight') return { key: 'weightKg', label: '加重kg', step: 2.5, integer: false };
  if (e.weightMode === 'dumbbell_each') return { key: 'weightKg', label: '每只kg', step: 1, integer: false };
  return { key: 'weightKg', label: 'kg', step: 2.5, integer: false };
}

/** Why a set cannot be marked complete yet (null = OK). Mirrors the server rules. */
export function completeBlocker(e: WorkoutExercise, s: WorkoutSet): string | null {
  if (e.measure === 'duration') return s.durationSec === null || s.durationSec < 1 ? '请先填写秒数' : null; // load is optional (bodyweight)
  if (s.reps === null || s.reps < 1) return '请先填写次数';
  const f = loadField(e);
  const needsLoad = e.weightMode !== 'bodyweight';
  if (needsLoad && s[f.key] === null) return `请先填写${f.label}`;
  return null;
}

export const fmtNum = (n: number | null) => (n === null ? '' : String(Math.round(n * 1000) / 1000));

export function fmtLoad(e: Pick<WorkoutExercise, 'weightMode' | 'scale'>, s: { weightKg: number | null; level: number | null; assistKg: number | null }): string {
  const f = loadField(e);
  const v = s[f.key];
  if (v === null) return e.weightMode === 'bodyweight' ? '自重' : '—';
  if (f.key === 'level') return `${fmtNum(v)}档`;
  if (f.key === 'assistKg') return `辅助${fmtNum(v)}`;
  if (e.weightMode === 'bodyweight') return v === 0 ? '自重' : `+${fmtNum(v)}`;
  return fmtNum(v);
}

/** Bare load number for the 上次 column (no 档/辅助/kg); bodyweight without extra load is 0. */
export function fmtPrevLoad(e: Pick<WorkoutExercise, 'weightMode' | 'scale'>, s: { weightKg: number | null; level: number | null; assistKg: number | null }): string {
  const v = s[loadField(e).key];
  if (v === null) return e.weightMode === 'bodyweight' ? '0' : '—';
  return fmtNum(v);
}

/** 上次 cell: `8×9`, or `0·45秒` for timed exercises. */
export const fmtPrev = (
  e: Pick<WorkoutExercise, 'weightMode' | 'scale' | 'measure'>,
  p: { weightKg: number | null; level: number | null; assistKg: number | null; reps: number | null; durationSec: number | null },
) => (e.measure === 'duration' ? `${fmtPrevLoad(e, p)}·${p.durationSec ?? '—'}秒` : `${fmtPrevLoad(e, p)}×${p.reps ?? '—'}`);

export const DAY_LABEL: Record<string, string> = { push: '推', pull: '拉', legs: '腿', rest: '休息', train: '训练' };

/** "8–12 次" or "30–60 秒" for a target range. */
export const fmtTarget = (measure: Measure, min: number | null, max: number | null) =>
  min === null || max === null ? '' : `${min === max ? min : `${min}–${max}`} ${measure === 'duration' ? '秒' : '次'}`;
/** The reps or seconds of one set, with unit. */
export const fmtCount = (measure: Measure, s: { reps: number | null; durationSec?: number | null }) =>
  measure === 'duration' ? (s.durationSec ? `${s.durationSec} 秒` : '—') : s.reps !== null ? `${s.reps}` : '—';

export const CARDIO_TYPE_LABEL: Record<string, string> = { treadmill_run: '跑步机跑步', treadmill_walk: '跑步机快走', cycle: '单车', outdoor_walk: '户外步行' };
/** Heading for a plan day: one-character PPL names read "推日", longer names stay as they are. */
export const dayTitle = (name: string) => (name.length === 1 ? `${name}日` : name);
/** "推日训练" for PPL days, "全身 A 训练" for longer names. */
export const workoutTitle = (dayName: string) => (dayName.length === 1 ? `${dayName}日训练` : `${dayName} 训练`);
