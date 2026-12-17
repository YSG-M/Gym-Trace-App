import { z } from '@hono/zod-openapi';

// API units: weights in kg (converted to integer grams server-side), times as UTC epoch ms,
// local dates as YYYY-MM-DD in the user's timezone.

export const ErrorSchema = z.object({ error: z.string(), message: z.string() });

const uuid = z.uuid();
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const note = z.string().max(500).nullable();
/** Non-negative kg with at most gram precision. Zod 4 numbers reject NaN/Infinity. */
const kg = z
  .number()
  .min(0)
  .max(1000)
  .refine((v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, '最多精确到克');

export const WeightModeSchema = z.enum(['machine_display', 'dumbbell_each', 'external_total', 'bodyweight', 'assisted']);
export const ScaleSchema = z.enum(['kg', 'level', 'none']);
export const DayKeySchema = z.enum(['push', 'pull', 'legs', 'rest', 'train']);
export const MeasureSchema = z.enum(['reps', 'duration']);
export const EffortSchema = z.enum(['easy', 'ok', 'hard', 'discomfort']);
export const CardioTypeSchema = z.enum(['treadmill_run', 'treadmill_walk', 'cycle', 'outdoor_walk']);

// ---- Equipment / exercises --------------------------------------------------
export const EquipmentSchema = z
  .object({
    id: uuid,
    code: z.string(),
    name: z.string(),
    kind: z.string(),
    available: z.boolean(),
    scale: ScaleSchema,
    machineNo: z.string().nullable(),
    seatSetting: z.string().nullable(),
    handle: z.string().nullable(),
    notes: z.string().nullable(),
    incrementKg: z.number().nullable().openapi({ description: 'S07 smallest load step in kg (per dumbbell for dumbbells); null = unknown' }),
    incrementLevel: z.number().int().nullable().openapi({ description: "S07 smallest step in stack levels (scale 'level'); null = unknown" }),
  })
  .openapi('Equipment');

const shortText = z.string().trim().max(40).nullable();
export const EquipmentPatchSchema = z
  .object({
    available: z.boolean().optional(),
    scale: ScaleSchema.optional(),
    machineNo: shortText.optional(),
    seatSetting: shortText.optional(),
    handle: shortText.optional(),
    notes: note.optional(),
    incrementKg: kg.refine((v) => v > 0 && v <= 100, '0–100 kg').nullable().optional(),
    incrementLevel: z.number().int().min(1).max(50).nullable().optional(),
  })
  .strict()
  .openapi('EquipmentPatch');

const Ref = z.object({ exerciseId: uuid, name: z.string(), available: z.boolean() });
export const ExerciseSchema = z
  .object({
    id: uuid,
    code: z.string(),
    name: z.string(),
    originalName: z.string().nullable().openapi({ description: "Built-in's own name while the user has renamed it" }),
    nameEn: z.string().nullable(),
    aliases: z.array(z.string()),
    primaryMuscles: z.array(z.string()),
    secondaryMuscles: z.array(z.string()),
    equipmentCode: z.string().nullable(),
    equipmentName: z.string().nullable(),
    requiresCode: z.string().nullable(),
    requiresName: z.string().nullable(),
    weightMode: WeightModeSchema,
    defaultLoadMultiplier: z.number().int(),
    measure: MeasureSchema.openapi({ description: "'duration' = timed sets (seconds), reps not used" }),
    available: z.boolean().openapi({ description: 'Not archived and every needed equipment/capability is confirmed' }),
    custom: z.boolean(),
    archived: z.boolean(),
    favorite: z.boolean(),
    cues: z.array(z.string()),
    mistakes: z.array(z.string()),
    substitutes: z.array(Ref),
    rec: z
      .object({ sets: z.number().int(), min: z.number().int(), max: z.number().int(), restSec: z.number().int() })
      .nullable()
      .openapi({ description: 'Suggested sets × min–max reps (seconds when timed) and rest' }),
  })
  .openapi('Exercise');

const listText = (max: number, len: number) => z.array(z.string().trim().min(1).max(len)).max(max);
const muscle = z.string().trim().min(1).max(12);
export const ExerciseInputSchema = z
  .object({
    name: z.string().trim().min(1).max(30),
    nameEn: z.string().trim().max(60).nullable(),
    aliases: listText(5, 20),
    primaryMuscles: z.array(muscle).min(1).max(4),
    secondaryMuscles: z.array(muscle).max(4),
    equipmentCode: z.string().max(40).nullable(),
    weightMode: WeightModeSchema,
    measure: MeasureSchema,
    defaultLoadMultiplier: z.union([z.literal(1), z.literal(2)]),
    cues: listText(5, 80),
    mistakes: listText(5, 80),
    substitutes: z.array(uuid).max(5),
    rec: z
      .object({ sets: z.number().int().min(1).max(10), min: z.number().int().min(1).max(600), max: z.number().int().min(1).max(600), restSec: z.number().int().min(0).max(600) })
      .nullable(),
  })
  .strict()
  .openapi('ExerciseInput');
export const ExercisePatchSchema = ExerciseInputSchema.partial()
  .extend({ archived: z.boolean().optional() })
  .strict()
  .openapi('ExercisePatch');
export const FavoriteSchema = z.object({ favorite: z.boolean() }).strict().openapi('Favorite');

export const ExerciseRecordSchema = z
  .object({
    series: z.array(
      z.object({
        key: z.string(),
        equipment: z.string().nullable(),
        unit: z.string(),
        sessions: z.number().int(),
        lastDate: localDate,
        best: z.object({ value: z.number(), reps: z.number().nullable(), localDate }).nullable(),
      }),
    ),
  })
  .openapi('ExerciseRecord');

// ---- Plans --------------------------------------------------------------------
export const PlanExerciseSchema = z
  .object({
    id: uuid,
    slotCode: z.string(),
    exerciseId: uuid,
    exerciseName: z.string(),
    weightMode: WeightModeSchema,
    measure: MeasureSchema.openapi({ description: "For 'duration', repMin/repMax are target seconds" }),
    available: z.boolean(),
    position: z.number().int(),
    enabled: z.boolean(),
    targetSets: z.number().int(),
    repMin: z.number().int(),
    repMax: z.number().int(),
    restSec: z.number().int(),
    loadMultiplier: z.number().int(),
    alternatives: z.array(z.object({ exerciseId: uuid, name: z.string(), available: z.boolean() })),
  })
  .openapi('PlanExercise');

export const PlanDaySchema = z
  .object({
    id: uuid,
    dayKey: DayKeySchema,
    name: z.string(),
    position: z.number().int(),
    cardioTargetSec: z.number().int().nullable().openapi({ description: 'Post-strength cardio suggestion; null = none' }),
    cardioType: z.string().nullable(),
    estMinutes: z.number().int(),
    exercises: z.array(PlanExerciseSchema),
  })
  .openapi('PlanDay');

export const PlanSchema = z
  .object({
    id: uuid,
    name: z.string(),
    version: z.number().int(),
    nextDayPosition: z.number().int(),
    templateCode: z.string().openapi({ description: 'Source template (ppl_default, full_body_ab, …, custom)' }),
    isActive: z.boolean(),
    archived: z.boolean(),
    days: z.array(PlanDaySchema),
  })
  .openapi('Plan');

export const PlanSummarySchema = z
  .object({
    id: uuid,
    name: z.string(),
    templateCode: z.string(),
    isActive: z.boolean(),
    archived: z.boolean(),
    trainingDays: z.number().int(),
    restDays: z.number().int(),
    exerciseCount: z.number().int(),
    updatedAt: z.number().int(),
  })
  .openapi('PlanSummary');

export const TemplateSchema = z
  .object({
    code: z.string(),
    name: z.string(),
    frequency: z.string(),
    description: z.string(),
    isDefault: z.boolean(),
    trainingDays: z.number().int(),
    exerciseCount: z.number().int(),
    weeklySets: z.number().int().openapi({ description: 'Working sets over one cycle of the template (enabled rows)' }),
    estMinutes: z.object({ min: z.number().int(), max: z.number().int() }),
    equipment: z.array(z.object({ code: z.string(), name: z.string(), available: z.boolean() })),
    days: z.array(
      z.object({
        name: z.string(),
        dayKey: DayKeySchema,
        estMinutes: z.number().int(),
        exercises: z.array(
          z.object({
            name: z.string(),
            sets: z.number().int(),
            repMin: z.number().int(),
            repMax: z.number().int(),
            measure: MeasureSchema,
            enabled: z.boolean(),
            available: z.boolean(),
            replaced: z.boolean().openapi({ description: 'Default exercise unavailable, an available alternative was chosen' }),
          }),
        ),
      }),
    ),
  })
  .openapi('PlanTemplate');

export const CreatePlanSchema = z
  .object({
    id: uuid.openapi({ description: 'Client UUID of the new plan; repeating it is idempotent' }),
    name: z.string().trim().min(1).max(40).optional(),
    template: z.string().max(40).optional().openapi({ description: 'Copy a template' }),
    copyOf: uuid.optional().openapi({ description: 'Copy one of your plans' }),
  })
  .strict()
  .refine((v) => [v.template, v.copyOf].filter((x) => x !== undefined).length <= 1, '只能选择一个来源')
  .openapi('CreatePlan');

export const PlanPatchSchema = z
  .object({ name: z.string().trim().min(1).max(40).optional(), archived: z.boolean().optional() })
  .strict()
  .openapi('PlanPatch');
export const PlanDayPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(20).optional(),
    cardioTargetSec: z.number().int().min(60).max(7200).nullable().optional(),
    cardioType: CardioTypeSchema.optional(),
  })
  .strict()
  .openapi('PlanDayPatch');
export const AddDaySchema = z.object({ name: z.string().trim().min(1).max(20), rest: z.boolean() }).strict().openapi('AddDay');
export const AddPlanExerciseSchema = z
  .object({
    exerciseId: uuid,
    targetSets: z.number().int().min(1).max(10),
    repMin: z.number().int().min(1).max(600),
    repMax: z.number().int().min(1).max(600),
    restSec: z.number().int().min(0).max(600),
  })
  .strict()
  .openapi('AddPlanExercise');
export const PlanExercisePatchSchema = z
  .object({
    exerciseId: uuid.optional(),
    enabled: z.boolean().optional(),
    targetSets: z.number().int().min(1).max(10).optional(),
    repMin: z.number().int().min(1).max(600).optional().openapi({ description: 'Reps (1–100), or seconds for timed exercises' }),
    repMax: z.number().int().min(1).max(600).optional(),
    restSec: z.number().int().min(0).max(600).optional(),
    loadMultiplier: z.union([z.literal(1), z.literal(2)]).optional(),
  })
  .strict()
  .openapi('PlanExercisePatch');
export const OrderSchema = z.object({ ids: z.array(uuid).min(1).max(30) }).strict().openapi('Order');
export const NextDaySchema = z.object({ position: z.number().int().min(0).max(20) }).strict().openapi('NextDay');
export const ConfirmSchema = z.object({ confirm: z.literal(true) }).strict().openapi('Confirm');

// ---- Workouts -------------------------------------------------------------------
export const SetSchema = z
  .object({
    id: uuid,
    setIndex: z.number().int().min(0).max(99),
    groupId: uuid,
    setType: z.enum(['warmup', 'working']),
    weightKg: kg.nullable(),
    level: z.number().int().min(0).max(999).nullable(),
    assistKg: kg.nullable(),
    reps: z.number().int().min(0).max(1000).nullable(),
    durationSec: z.number().int().min(0).max(7200).nullable().default(null).openapi({ description: 'Timed exercises only (seconds); reps stay null' }),
    side: z.enum(['none', 'left', 'right']),
    loadMultiplier: z.union([z.literal(1), z.literal(2)]),
    rir: z.number().int().min(0).max(10).nullable(),
    status: z.enum(['pending', 'completed', 'skipped']),
    completedAt: z.number().int().nullable(),
    notes: note,
    painFlag: z.boolean(),
    formFlag: z.boolean(),
  })
  .openapi('WorkoutSet');

export const WorkoutExerciseInputSchema = z
  .object({
    id: uuid,
    exerciseId: uuid,
    position: z.number().int().min(0).max(99),
    skipped: z.boolean(),
    notes: note,
    targetSets: z.number().int().min(0).max(20).nullable(),
    repMin: z.number().int().min(0).max(600).nullable(),
    repMax: z.number().int().min(0).max(600).nullable(),
    restSec: z.number().int().min(0).max(900).nullable(),
    effort: EffortSchema.nullable()
      .default(null)
      .openapi({ description: 'S07 one-tap effort check after the last set; older clients omit it' }),
    sets: z.array(SetSchema).max(40),
  })
  .openapi('WorkoutExerciseInput');

export const WorkoutExerciseSchema = WorkoutExerciseInputSchema.extend({
  measure: MeasureSchema.openapi({ description: "Snapshot. 'duration': repMin/repMax are target seconds, sets carry durationSec" }),
  name: z.string(),
  primaryMuscles: z.array(z.string()),
  weightMode: WeightModeSchema,
  scale: ScaleSchema,
  comparisonKey: z.string(),
  equipment: z
    .object({ code: z.string(), name: z.string(), machineNo: z.string().nullable(), seatSetting: z.string().nullable(), handle: z.string().nullable() })
    .nullable(),
}).openapi('WorkoutExercise');

export const PreviousSchema = z
  .object({
    sessionId: uuid,
    localDate,
    sets: z.array(
      z.object({
        setIndex: z.number().int(),
        side: z.string(),
        weightKg: z.number().nullable(),
        level: z.number().nullable(),
        assistKg: z.number().nullable(),
        reps: z.number().nullable(),
        durationSec: z.number().nullable(),
      }),
    ),
  })
  .openapi('PreviousPerformance');

/** S07 suggestion. Loads are kg for 'kg' units and stack levels for 'level'. */
export const SuggestionSchema = z
  .object({
    kind: z.enum(['increase', 'confirm', 'hold', 'discomfort', 'below_min', 'no_increment']),
    unit: z.enum(['kg', 'level']),
    load: z.number().openapi({ description: 'Load of the reference workout' }),
    suggestedLoad: z.number().nullable().openapi({ description: "Only for 'increase'" }),
    repMin: z.number().int(),
    repMax: z.number().int(),
    referenceDate: localDate,
    referenceSessionId: uuid,
  })
  .openapi('ProgressionSuggestion');

export const ProgressionSettingSchema = z.object({ enabled: z.boolean() }).strict().openapi('ProgressionSetting');

export const WorkoutSchema = z
  .object({
    id: uuid,
    status: z.enum(['draft', 'completed', 'discarded']),
    revision: z.number().int(),
    planId: z.string().nullable(),
    planDayId: z.string().nullable(),
    planName: z.string().nullable(),
    planVersion: z.number().int().nullable(),
    dayKey: z.string().nullable(),
    dayName: z.string().nullable(),
    isPlannedDay: z.boolean(),
    isBackfill: z.boolean(),
    localDate,
    timezone: z.string(),
    startedAt: z.number().int(),
    endedAt: z.number().int().nullable(),
    notes: z.string().nullable(),
    advancedPlan: z.boolean(),
    cardioTargetSec: z.number().int().nullable().openapi({ description: 'Plan-day cardio rule copied at start (null = no suggestion)' }),
    exercises: z.array(WorkoutExerciseSchema),
    previous: z.record(z.string(), PreviousSchema).openapi({ description: 'Last valid working sets per comparison key (suggestion only)' }),
    suggestions: z
      .record(z.string(), SuggestionSchema)
      .openapi({ description: 'S07 load suggestion per workout-exercise id (drafts only; computed on read)' }),
  })
  .openapi('Workout');

export const StartWorkoutSchema = z
  .object({
    id: uuid.openapi({ description: 'Client-generated UUID; repeating the same id is idempotent' }),
    planDayId: uuid.nullable().openapi({ description: 'null = free workout without plan exercises' }),
    backfill: z.boolean().default(false),
    localDate: localDate.optional().openapi({ description: 'Required for backfill' }),
  })
  .strict()
  .openapi('StartWorkout');

export const SaveWorkoutSchema = z
  .object({
    baseRevision: z.number().int().min(1),
    localDate,
    notes: note,
    exercises: z.array(WorkoutExerciseInputSchema).max(30),
  })
  .strict()
  .openapi('SaveWorkout');

export const FinishWorkoutSchema = z
  .object({
    requestId: uuid,
    baseRevision: z.number().int().min(1),
    advance: z.boolean().optional().openapi({ description: 'Partial workouts advance the plan only with advance=true' }),
  })
  .strict()
  .openapi('FinishWorkout');

export const WorkoutSummarySchema = z
  .object({
    id: uuid,
    localDate,
    startedAt: z.number().int(),
    endedAt: z.number().int().nullable(),
    dayName: z.string().nullable(),
    planName: z.string().nullable(),
    isBackfill: z.boolean(),
    exerciseCount: z.number().int(),
    completedSets: z.number().int(),
  })
  .openapi('WorkoutSummary');

export type SetInput = z.infer<typeof SetSchema>;
export type WorkoutExerciseInput = z.infer<typeof WorkoutExerciseInputSchema>;
export type SaveWorkoutInput = z.infer<typeof SaveWorkoutSchema>;
export type Workout = z.infer<typeof WorkoutSchema>;
export type Plan = z.infer<typeof PlanSchema>;
