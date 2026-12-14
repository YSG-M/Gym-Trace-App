import { z } from '@hono/zod-openapi';

// API units: weight in kg with one decimal (stored as integer grams), height in whole cm, energy in whole kcal.

const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const oneDecimal = (v: number) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-6;
const kg = z.number().min(20).max(300).refine(oneDecimal, '最多一位小数');

export const ProfileSchema = z
  .object({
    heightCm: z.number().int().min(100).max(250).nullable(),
    showBodyMetrics: z.boolean(),
  })
  .strict()
  .openapi('BodyProfile');
export type Profile = z.infer<typeof ProfileSchema>;

export const WeightInputSchema = z
  .object({
    localDate,
    weightKg: kg,
    note: z.string().trim().max(200).nullable(),
  })
  .strict();
export const CreateWeightSchema = WeightInputSchema.extend({ id: z.uuid() }).strict().openapi('CreateWeight');
export type WeightInput = z.infer<typeof WeightInputSchema>;

export const WeightSchema = z
  .object({ id: z.uuid(), localDate, recordedAt: z.number().int(), weightKg: z.number(), note: z.string().nullable() })
  .openapi('Weight');
export type Weight = z.infer<typeof WeightSchema>;

export const OverrideSchema = z.object({ kcal: z.number().int().min(0).max(10000) }).strict().openapi('ActivityOverride');

export const SummarySchema = z
  .object({
    date: localDate,
    weight: z.object({
      latestKg: z.number().nullable(),
      latestDate: localDate.nullable(),
      avg7Kg: z.number().nullable().openapi({ description: 'null when fewer than 2 days in the 7-day window' }),
      avg7Days: z.number().int().nullable(),
    }),
    activity: z.object({
      source: z.enum(['estimate', 'manual', 'needs_weight']).openapi({ description: 'needs_weight: no weight on or before the day and no override' }),
      kcal: z.number().int().nullable(),
      estimateKcal: z.number().int().nullable(),
      strengthKcal: z.number().int().nullable(),
      cardioKcal: z.number().int().nullable(),
      uncounted: z.number().int().openapi({ description: 'Sessions without a usable duration (not estimated)' }),
    }),
  })
  .openapi('BodySummary');
export type Summary = z.infer<typeof SummarySchema>;

export const TrendsSchema = z
  .object({
    from: localDate,
    to: localDate,
    weight: z.array(z.object({ date: localDate, kg: z.number().nullable(), avg7Kg: z.number().nullable(), avg7Days: z.number().int().nullable() })),
    activity: z.array(z.object({ date: localDate, kcal: z.number().int().nullable(), source: z.enum(['estimate', 'manual', 'needs_weight']) })),
  })
  .openapi('BodyTrends');
export type Trends = z.infer<typeof TrendsSchema>;
