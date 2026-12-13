import { z } from '@hono/zod-openapi';

// Units in responses: kg (0.1 precision, computed from integer grams), levels, reps, seconds, km.
// null always means "missing / not applicable", never 0.

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const kind = z.enum(['load', 'level', 'bodyweight', 'assisted', 'duration']);
const unit = z.enum(['kg', 'level', 'assist_kg', 'reps', 'sec']);
const cfg = z.enum(['pair', 'single', 'unilateral']);
const n = z.number();
const nn = z.number().nullable();

export const RangeQuery = z.object({
  from: date.optional().openapi({ description: 'Local date (inclusive); omitted = all history' }),
  to: date.optional().openapi({ description: 'Local date (inclusive); omitted = today' }),
});
export const PeriodQuery = RangeQuery.extend({ period: z.enum(['week', 'month']).default('week') });
export const StrengthQuery = RangeQuery.extend({
  key: z.string().min(3).max(300).openapi({ description: 'Series key from /analytics/strength/series' }),
  side: z.enum(['left', 'right']).optional().openapi({ description: 'Unilateral series only (default left)' }),
  reps: z.coerce.number().int().min(1).max(100).optional().openapi({ description: 'Fixed rep count for the same-reps curve (exact match only)' }),
});

export const SeriesSchema = z
  .object({
    key: z.string(),
    exerciseId: z.string(),
    name: z.string(),
    equipment: z.string().nullable(),
    weightMode: z.string(),
    scale: z.string(),
    kind,
    unit,
    loadConfig: cfg,
    e1rm: z.boolean(),
    sessions: z.number().int(),
    lastDate: date,
    reps: z.array(z.number().int()),
  })
  .openapi('AnalyticsSeries');

const Change = z.object({ baseline: n, latest: n, abs: n, pct: nn, points: z.number().int() }).nullable();
const Pr = z.object({ value: n, reps: nn, sessionId: z.string(), localDate: date, baseline: z.boolean() });

export const StrengthSeriesSchema = z
  .object({
    key: z.string(),
    exerciseId: z.string(),
    name: z.string(),
    weightMode: z.string(),
    scale: z.string(),
    kind,
    unit,
    loadConfig: cfg,
    side: z.enum(['none', 'left', 'right']),
    e1rmEligible: z.boolean(),
    range: z.object({ from: date.nullable(), to: date.nullable() }),
    points: z.array(
      z.object({
        sessionId: z.string(),
        localDate: date,
        startedAt: n,
        equipment: z.string().nullable(),
        top: z.object({ value: n, reps: n }).nullable(),
        atReps: nn,
        volumeKg: nn,
        e1rmKg: nn,
        sets: z.number().int(),
        incompleteSets: z.number().int(),
        reps: z.number().int(),
        detail: z.array(z.object({ value: nn, reps: n, mult: n })),
      }),
    ),
    change: z.object({ top: Change, atReps: Change, volumeKg: Change, e1rmKg: Change }),
    prs: z.object({
      maxValue: Pr.nullable(),
      e1rmKg: Pr.nullable(),
      repsAtValue: z.array(Pr),
      valueAtReps: z.array(Pr),
      events: z.array(z.object({ kind: z.enum(['max_value', 'reps_at_value', 'value_at_reps', 'e1rm']), sessionId: z.string(), localDate: date, value: n, reps: nn, previous: nn })),
    }),
  })
  .openapi('StrengthSeries');

const PeriodStats = z.object({
  key: z.string(),
  strengthSessions: z.number().int(),
  cardioSessions: z.number().int(),
  trainingDays: z.number().int(),
  strengthSets: z.number().int(),
  incompleteSets: z.number().int(),
  strengthDurationSec: z.number().int(),
  sessionsWithoutDuration: z.number().int(),
  cardioActiveSec: z.number().int(),
  roughVolumeKg: n,
});
const Totals = PeriodStats.omit({ key: true }).extend({ machineInVolume: z.boolean() });
export const OverviewSchema = z
  .object({
    period: z.enum(['week', 'month']),
    range: z.object({ from: date, to: date }),
    periods: z.array(PeriodStats),
    totals: Totals,
    muscles: z.object({ primary: z.array(z.object({ name: z.string(), sets: z.number().int() })), secondary: z.array(z.object({ name: z.string(), sets: z.number().int() })) }),
    planDays: z.array(z.object({ name: z.string(), count: z.number().int() })),
  })
  .openapi('AnalyticsOverview');

const CardioTotals = z.object({
  sessions: z.number().int(),
  activeSec: z.number().int(),
  distanceM: z.number().int(),
  distanceKnown: z.number().int(),
  validDistance: z.number().int(),
  avgSpeedKmh: nn,
  avgPaceSecPerKm: nn,
});
export const CardioAnalyticsSchema = z
  .object({
    period: z.enum(['week', 'month']),
    range: z.object({ from: date, to: date }),
    thisWeek: CardioTotals.extend({ weekStart: date }),
    totals: CardioTotals,
    groups: z.array(
      z.object({
        type: z.string(),
        equipment: z.string().nullable(),
        totals: CardioTotals,
        periods: z.array(CardioTotals.extend({ key: z.string() })),
        sessions: z.array(
          z.object({
            id: z.string(),
            localDate: date,
            startedAt: nn,
            activeSeconds: z.number().int(),
            targetSeconds: nn,
            distanceKm: nn,
            speedKmh: nn,
            paceSecPerKm: nn,
            inclinePercent: nn,
            resistance: nn,
            avgHr: nn,
            linkedStrength: z.boolean(),
          }),
        ),
      }),
    ),
  })
  .openapi('CardioAnalytics');

export const HomeAnalyticsSchema = z
  .object({
    weekStart: date,
    week: Totals,
    focus: z
      .object({
        key: z.string(),
        name: z.string().nullable(),
        unit: unit.nullable(),
        kind: kind.nullable(),
        loadConfig: cfg.nullable(),
        side: z.enum(['none', 'left', 'right']).nullable(),
        points: z.array(z.object({ localDate: date, sessionId: z.string(), value: nn, reps: nn })),
      })
      .nullable(),
  })
  .openapi('HomeAnalytics');

export const FocusSchema = z.object({ key: z.string().min(3).max(300).nullable() }).strict().openapi('FocusSetting');
