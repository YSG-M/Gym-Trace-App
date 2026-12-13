import { z } from '@hono/zod-openapi';

// API units: distance in km (stored as integer metres), durations in seconds, timer timestamps UTC epoch ms,
// incline in percent (may be negative on treadmills that support decline). null = not entered, never 0.

const uuid = z.uuid();
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const note = z.string().max(500).nullable();
const decimals = (n: number) => (v: number) => Math.abs(v * 10 ** n - Math.round(v * 10 ** n)) < 1e-6;
const ts = z.number().int().min(946684800000); // >= 2000-01-01

export const CardioTypeSchema = z.enum(['treadmill_run', 'treadmill_walk', 'cycle', 'outdoor_walk']);
export type CardioType = z.infer<typeof CardioTypeSchema>;

export const TimerSchema = z
  .object({
    startedAt: ts.nullable().openapi({ description: 'First start of the timer; null = not started (manual entry)' }),
    pausedAt: ts.nullable().openapi({ description: 'Set while paused' }),
    pausedMs: z.number().int().min(0).max(86_400_000).openapi({ description: 'Accumulated pause time of finished pauses' }),
    endedAt: ts.nullable().openapi({ description: 'Set when the timer was stopped' }),
  })
  .strict()
  .openapi('CardioTimer');
export type Timer = z.infer<typeof TimerSchema>;

const fields = {
  type: CardioTypeSchema,
  localDate,
  targetSeconds: z.number().int().min(60).max(36_000).nullable(),
  activeSeconds: z
    .number()
    .int()
    .min(0)
    .max(86_400)
    .nullable()
    .openapi({ description: 'Actual moving time; null = derive from the timer (absolute times minus pauses)' }),
  distanceKm: z.number().min(0).max(300).refine(decimals(3), '最多精确到米').nullable(),
  inclinePercent: z.number().min(-10).max(40).refine(decimals(1), '最多一位小数').nullable(),
  resistance: z.number().int().min(0).max(100).nullable(),
  avgHr: z.number().int().min(30).max(250).nullable(),
  deviceKcal: z.number().int().min(0).max(5000).nullable(),
  effort: z.number().int().min(1).max(10).nullable(),
  machineNo: z.string().trim().max(40).nullable(),
  notes: note,
  timer: TimerSchema,
};

export const SaveCardioSchema = z
  .object({ baseRevision: z.number().int().min(1), ...fields })
  .strict()
  .openapi('SaveCardio');
export type SaveCardioInput = z.infer<typeof SaveCardioSchema>;

export const StartCardioSchema = z
  .object({
    id: uuid.openapi({ description: 'Client-generated UUID; repeating the same id is idempotent' }),
    type: CardioTypeSchema,
    strengthSessionId: uuid.nullable().default(null).openapi({ description: 'Link to a completed strength session of this user' }),
    backfill: z.boolean().default(false),
    localDate: localDate.optional().openapi({ description: 'Required for backfill' }),
    targetSeconds: z.number().int().min(60).max(36_000).nullable().optional().openapi({ description: 'Omitted = offer target or the default setting' }),
  })
  .strict()
  .openapi('StartCardio');
export type StartCardioInput = z.infer<typeof StartCardioSchema>;

export const FinishCardioSchema = z.object({ requestId: uuid, baseRevision: z.number().int().min(1) }).strict().openapi('FinishCardio');

const metrics = {
  speedKmh: z.number().nullable().openapi({ description: 'distance / active time; null when distance or time is unknown' }),
  paceSecPerKm: z.number().int().nullable().openapi({ description: 'Running/walking only, only when distance > 0 and time > 0' }),
};

export const CardioSchema = z
  .object({
    id: uuid,
    status: z.enum(['draft', 'completed', 'discarded']),
    revision: z.number().int(),
    strengthSessionId: uuid.nullable(),
    strength: z.object({ id: uuid, dayName: z.string().nullable(), localDate }).nullable(),
    equipmentName: z.string().nullable(),
    isBackfill: z.boolean(),
    timezone: z.string(),
    createdAt: z.number().int(),
    ...fields,
    activeSeconds: z.number().int(),
    ...metrics,
  })
  .openapi('Cardio');
export type Cardio = z.infer<typeof CardioSchema>;

export const CardioSummarySchema = z
  .object({
    id: uuid,
    type: CardioTypeSchema,
    localDate,
    startedAt: z.number().int().nullable(),
    createdAt: z.number().int(),
    isBackfill: z.boolean(),
    strengthSessionId: uuid.nullable(),
    activeSeconds: z.number().int(),
    distanceKm: z.number().nullable(),
    ...metrics,
  })
  .openapi('CardioSummary');

export const CardioOfferSchema = z
  .object({
    id: uuid,
    strengthSessionId: uuid,
    status: z.enum(['pending', 'skipped', 'done']),
    targetSeconds: z.number().int(),
    cardioType: CardioTypeSchema,
    strengthLocalDate: localDate,
    strengthDayName: z.string().nullable(),
  })
  .openapi('CardioOffer');

export const CardioHomeSchema = z
  .object({
    draft: CardioSchema.nullable(),
    pendingOffer: CardioOfferSchema.nullable().openapi({ description: 'Pending suggestion for a strength session done today' }),
    targetSeconds: z.number().int(),
  })
  .openapi('CardioHome');

export const StrengthCardioSchema = z
  .object({ offer: CardioOfferSchema.nullable(), sessions: z.array(CardioSummarySchema) })
  .openapi('StrengthCardio');

export const CardioSettingsSchema = z.object({ targetMinutes: z.number().int().min(5).max(240) }).strict().openapi('CardioSettings');
