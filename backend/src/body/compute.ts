// Body metrics: pure calculations (no I/O). Specs: Docs/features/body-metrics.md, remove-activity-kcal.md.
export type WeightEntry = { localDate: string; recordedAt: number; id: string; weightG: number };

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

/** Latest daily value on or before `date`. */
export function weightOnOrBefore(daily: Map<string, number>, date: string): { weightG: number; date: string } | null {
  let best: string | null = null;
  for (const d of daily.keys()) if (d <= date && (best === null || d > best)) best = d;
  return best === null ? null : { weightG: daily.get(best)!, date: best };
}
