// Body metrics: pure calculations (no I/O). Spec: Docs/features/body-metrics.md.
import type { CardioType } from '../cardio/schemas';

/** Metabolic equivalents per cardio type (Compendium of Physical Activities, rounded). */
export const CARDIO_MET: Record<CardioType, number> = { treadmill_run: 8.0, treadmill_walk: 6.0, cycle: 6.8, outdoor_walk: 3.5 };
export const STRENGTH_MET = 5.0;
/** Strength sessions longer than this were most likely left open; they are not estimated. */
export const MAX_STRENGTH_MS = 4 * 3600_000;

export type WeightEntry = { localDate: string; recordedAt: number; id: string; weightG: number };
export type StrengthSession = { startedAt: number; endedAt: number | null; isBackfill: boolean };
export type CardioSession = { type: CardioType; activeSeconds: number; deviceKcal: number | null };

/** Adds n calendar days to a YYYY-MM-DD date (UTC arithmetic, no time zone involved). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Day value = the last entry of that day (recorded_at, then id for a stable order). */
export function dailyWeights(entries: WeightEntry[]): Map<string, number> {
  const sorted = [...entries].sort((a, b) => a.recordedAt - b.recordedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out = new Map<string, number>();
  for (const e of sorted) out.set(e.localDate, e.weightG);
  return out;
}

/** Mean of the daily values in the 7 calendar days ending on `date`; null below 2 days with data. */
export function sevenDayAverage(daily: Map<string, number>, date: string): { avgG: number; days: number } | null {
  let sum = 0;
  let days = 0;
  for (let i = 0; i < 7; i++) {
    const v = daily.get(addDays(date, -i));
    if (v !== undefined) {
      sum += v;
      days++;
    }
  }
  return days >= 2 ? { avgG: Math.round(sum / days), days } : null;
}

/** Latest daily value on or before `date` (the weight used for that day's estimate). */
export function weightOnOrBefore(daily: Map<string, number>, date: string): { weightG: number; date: string } | null {
  let best: string | null = null;
  for (const d of daily.keys()) if (d <= date && (best === null || d > best)) best = d;
  return best === null ? null : { weightG: daily.get(best)!, date: best };
}

export type ActivityEstimate = { strengthKcal: number; cardioKcal: number; totalKcal: number; uncounted: number };

/**
 * Estimated activity kcal of one day: MET × kg × hours. Cardio uses the machine's kcal when entered.
 * Back-filled strength (no real duration), unfinished or > 4 h strength, and cardio without time or kcal
 * are not counted and reported in `uncounted`.
 */
export function estimateActivity(weightG: number, strength: StrengthSession[], cardio: CardioSession[]): ActivityEstimate {
  const kg = weightG / 1000;
  let strengthKcal = 0;
  let cardioKcal = 0;
  let uncounted = 0;
  for (const s of strength) {
    const ms = s.endedAt === null ? 0 : s.endedAt - s.startedAt;
    if (s.isBackfill || ms <= 0 || ms > MAX_STRENGTH_MS) uncounted++;
    else strengthKcal += STRENGTH_MET * kg * (ms / 3600_000);
  }
  for (const c of cardio) {
    if (c.deviceKcal !== null) cardioKcal += c.deviceKcal;
    else if (c.activeSeconds > 0) cardioKcal += CARDIO_MET[c.type] * kg * (c.activeSeconds / 3600);
    else uncounted++;
  }
  const s = Math.round(strengthKcal);
  const c = Math.round(cardioKcal);
  return { strengthKcal: s, cardioKcal: c, totalKcal: s + c, uncounted };
}
