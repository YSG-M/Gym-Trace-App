// S03 statistics contract: the ONE implementation of every metric. Pure functions, unit-tested.
// Inputs are already-filtered valid rows (completed, not deleted session; not skipped exercise;
// completed working set). Weights stay integer grams until output; nothing is rounded per set.

export type WeightMode = 'machine_display' | 'dumbbell_each' | 'external_total' | 'bodyweight' | 'assisted';
// S05: 'duration' = timed exercise; compared on seconds held, never in volume, 1RM or rep counts.
export type Kind = 'load' | 'level' | 'bodyweight' | 'assisted' | 'duration';
export type LoadConfig = 'pair' | 'single' | 'unilateral';
export type Side = 'none' | 'left' | 'right';

/** Exercises where an estimated 1RM makes sense (compound, real external load). Isolation moves are excluded. */
export const E1RM_CODES = new Set(['machine_chest_press', 'lat_pulldown', 'seated_cable_row', 'seated_leg_press', 'db_rdl', 'incline_db_press']);

export type SetRec = {
  sessionId: string;
  localDate: string;
  startedAt: number;
  groupId: string;
  side: Side;
  weightG: number | null;
  level: number | null;
  assistG: number | null;
  reps: number;
  mult: number;
  durationSec?: number | null;
};

export function kindOf(mode: WeightMode, scale: string, measure: string = 'reps'): Kind {
  if (measure === 'duration') return 'duration';
  if (mode === 'bodyweight') return 'bodyweight';
  if (mode === 'assisted') return 'assisted';
  if (mode === 'machine_display' && scale !== 'kg') return 'level';
  return 'load';
}
export const loadConfigOf = (s: Pick<SetRec, 'side' | 'mult'>): LoadConfig => (s.side !== 'none' ? 'unilateral' : s.mult === 2 ? 'pair' : 'single');
export const seriesKey = (comparisonKey: string, cfg: LoadConfig) => `${comparisonKey}#${cfg}`;

/** Epley: w × (1 + reps/30); reps = 1 → w. Only 1–10 reps. Returns grams (unrounded) or null. */
export function epleyG(weightG: number, reps: number): number | null {
  if (!Number.isInteger(reps) || reps < 1 || reps > 10) return null;
  return reps === 1 ? weightG : weightG * (1 + reps / 30);
}

/** Training volume in grams: Σ weight × reps × multiplier, for real-kg loads only (level/bodyweight/assisted → null). */
export function volumeG(kind: Kind, sets: SetRec[]): number | null {
  if (kind !== 'load') return null;
  let g = 0;
  for (const s of sets) if (s.weightG !== null) g += s.weightG * s.reps * s.mult;
  return g;
}

/** Working-set count: left/right halves sharing a group count once; a group with one side only is "incomplete". */
export function setCounts(sets: Pick<SetRec, 'groupId' | 'side'>[]) {
  const groups = new Map<string, Set<Side>>();
  for (const s of sets) {
    const g = groups.get(s.groupId) ?? new Set<Side>();
    g.add(s.side);
    groups.set(s.groupId, g);
  }
  let incomplete = 0;
  for (const sides of groups.values()) {
    const uni = sides.has('left') || sides.has('right');
    if (uni && !(sides.has('left') && sides.has('right'))) incomplete++;
  }
  return { sets: groups.size, incomplete };
}

/** The value a set is compared on: grams (load), level, assist grams (lower is better) or reps (bodyweight). */
export function valueOf(kind: Kind, s: SetRec): number | null {
  if (kind === 'load') return s.weightG;
  if (kind === 'level') return s.level;
  if (kind === 'assisted') return s.assistG;
  if (kind === 'duration') return s.durationSec ?? null;
  return s.reps;
}
const better = (kind: Kind, a: number, b: number) => (kind === 'assisted' ? a < b : a > b);

/** Top set: best value; ties → more reps; then the first in stable order. */
export function topSet(kind: Kind, sets: SetRec[]): { value: number; reps: number } | null {
  let best: { value: number; reps: number } | null = null;
  for (const s of sets) {
    const v = valueOf(kind, s);
    if (v === null) continue;
    if (!best || better(kind, v, best.value) || (v === best.value && s.reps > best.reps)) best = { value: v, reps: s.reps };
  }
  return best;
}

/** Best value among sets with EXACTLY n reps (no approximation; null when none). Not for bodyweight. */
export function bestAtReps(kind: Kind, sets: SetRec[], n: number): number | null {
  if (kind === 'bodyweight' || kind === 'duration') return null;
  let best: number | null = null;
  for (const s of sets) {
    if (s.reps !== n) continue;
    const v = valueOf(kind, s);
    if (v !== null && (best === null || better(kind, v, best))) best = v;
  }
  return best;
}

export function bestE1rmG(kind: Kind, eligible: boolean, sets: SetRec[]): number | null {
  if (kind !== 'load' || !eligible) return null;
  let best: number | null = null;
  for (const s of sets) {
    if (s.weightG === null) continue;
    const e = epleyG(s.weightG, s.reps);
    if (e !== null && (best === null || e > best)) best = e;
  }
  return best;
}

/** Groups rows by session, preserving the stable (date, start, id, set order) input order. */
export function bySession(sets: SetRec[]): { sessionId: string; localDate: string; startedAt: number; sets: SetRec[] }[] {
  const out: { sessionId: string; localDate: string; startedAt: number; sets: SetRec[] }[] = [];
  const idx = new Map<string, number>();
  for (const s of sets) {
    let i = idx.get(s.sessionId);
    if (i === undefined) {
      i = out.length;
      idx.set(s.sessionId, i);
      out.push({ sessionId: s.sessionId, localDate: s.localDate, startedAt: s.startedAt, sets: [] });
    }
    out[i].sets.push(s);
  }
  return out;
}

// ---- PRs -----------------------------------------------------------------------------------
export type PrKind = 'max_value' | 'reps_at_value' | 'value_at_reps' | 'e1rm';
export type PrEvent = { kind: PrKind; sessionId: string; localDate: string; value: number; reps: number | null; previous: number | null; baseline: boolean };
export type PrRecord = { value: number; reps: number | null; sessionId: string; localDate: string; baseline: boolean };

/**
 * Walks sessions in chronological (stable) order. The first valid value of each category is the baseline
 * (not a PR); only a strictly better later value is a PR. Recomputed from scratch on every read.
 */
export function computePrs(kind: Kind, eligible: boolean, sessions: ReturnType<typeof bySession>) {
  const events: PrEvent[] = [];
  let maxRec: PrRecord | null = null;
  let e1Rec: PrRecord | null = null;
  const repsAt = new Map<number, PrRecord>(); // value → best reps (load/level/assisted)
  const valueAt = new Map<number, PrRecord>(); // reps → best value (load/level/assisted)

  for (const ses of sessions) {
    const at = { sessionId: ses.sessionId, localDate: ses.localDate };
    const top = topSet(kind, ses.sets);
    if (top) {
      if (!maxRec) {
        maxRec = { ...at, value: top.value, reps: top.reps, baseline: true };
        events.push({ kind: 'max_value', ...at, value: top.value, reps: top.reps, previous: null, baseline: true });
      } else if (better(kind, top.value, maxRec.value)) {
        events.push({ kind: 'max_value', ...at, value: top.value, reps: top.reps, previous: maxRec.value, baseline: false });
        maxRec = { ...at, value: top.value, reps: top.reps, baseline: false };
      }
    }
    const e1 = bestE1rmG(kind, eligible, ses.sets);
    if (e1 !== null) {
      if (!e1Rec) {
        e1Rec = { ...at, value: e1, reps: null, baseline: true };
        events.push({ kind: 'e1rm', ...at, value: e1, reps: null, previous: null, baseline: true });
      } else if (e1 > e1Rec.value) {
        events.push({ kind: 'e1rm', ...at, value: e1, reps: null, previous: e1Rec.value, baseline: false });
        e1Rec = { ...at, value: e1, reps: null, baseline: false };
      }
    }
    if (kind === 'bodyweight' || kind === 'duration') continue;
    // Session bests per value and per rep count, then compare with history.
    const sRepsAt = new Map<number, number>();
    const sValueAt = new Map<number, number>();
    for (const s of ses.sets) {
      const v = valueOf(kind, s);
      if (v === null) continue;
      sRepsAt.set(v, Math.max(sRepsAt.get(v) ?? 0, s.reps));
      const cur = sValueAt.get(s.reps);
      if (cur === undefined || better(kind, v, cur)) sValueAt.set(s.reps, v);
    }
    for (const [v, reps] of sRepsAt) {
      const prev = repsAt.get(v);
      if (!prev) repsAt.set(v, { ...at, value: v, reps, baseline: true });
      else if (reps > (prev.reps ?? 0)) {
        events.push({ kind: 'reps_at_value', ...at, value: v, reps, previous: prev.reps, baseline: false });
        repsAt.set(v, { ...at, value: v, reps, baseline: false });
      }
    }
    for (const [reps, v] of sValueAt) {
      const prev = valueAt.get(reps);
      if (!prev) valueAt.set(reps, { ...at, value: v, reps, baseline: true });
      else if (better(kind, v, prev.value)) {
        events.push({ kind: 'value_at_reps', ...at, value: v, reps, previous: prev.value, baseline: false });
        valueAt.set(reps, { ...at, value: v, reps, baseline: false });
      }
    }
  }
  return {
    maxValue: maxRec,
    e1rm: e1Rec,
    repsAtValue: [...repsAt.values()].sort((a, b) => a.value - b.value),
    valueAtReps: [...valueAt.values()].sort((a, b) => (a.reps ?? 0) - (b.reps ?? 0)),
    events,
  };
}

/** Change from the first to the last value of a range. pct is null when the baseline is 0 or missing. */
export function change(values: (number | null)[]) {
  const present = values.filter((v): v is number => v !== null);
  if (present.length === 0) return null;
  const baseline = present[0];
  const latest = present[present.length - 1];
  const abs = latest - baseline;
  return { baseline, latest, abs, pct: baseline === 0 ? null : Math.round((abs / baseline) * 1000) / 10, points: present.length };
}

// ---- Dates / periods ------------------------------------------------------------------------
const toUtc = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, day);
};
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Monday of the week containing local date d (weeks start on Monday). */
export function weekStart(d: string): string {
  const ms = toUtc(d);
  const dow = (new Date(ms).getUTCDay() + 6) % 7; // Monday = 0
  return fromUtc(ms - dow * 86400000);
}
export const periodOf = (d: string, period: 'week' | 'month') => (period === 'week' ? weekStart(d) : d.slice(0, 7));
/** Every period key from `from` to `to` inclusive (a real 0 week is a real 0). */
export function periodRange(from: string, to: string, period: 'week' | 'month'): string[] {
  const out: string[] = [];
  if (period === 'week') {
    for (let ms = toUtc(weekStart(from)); ms <= toUtc(to); ms += 7 * 86400000) out.push(fromUtc(ms));
  } else {
    let [y, m] = from.slice(0, 7).split('-').map(Number);
    const end = to.slice(0, 7);
    for (;;) {
      const k = `${y}-${String(m).padStart(2, '0')}`;
      if (k > end) break;
      out.push(k);
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
  }
  return out.slice(-200);
}
export const addDays = (d: string, n: number) => fromUtc(toUtc(d) + n * 86400000);

// ---- Cardio -----------------------------------------------------------------------------------
export type CardioRec = { activeSeconds: number; distanceM: number | null };
/**
 * Totals: all active time; distance only from known distances; average speed = Σ distance of records with
 * distance > 0 ÷ Σ their active time (never an average of speeds).
 */
export function cardioTotals(rs: CardioRec[]) {
  let activeSec = 0;
  let distanceM = 0;
  let known = 0;
  let validM = 0;
  let validSec = 0;
  let valid = 0;
  for (const r of rs) {
    activeSec += r.activeSeconds;
    if (r.distanceM !== null) {
      known++;
      distanceM += r.distanceM;
    }
    if (r.distanceM !== null && r.distanceM > 0 && r.activeSeconds > 0) {
      valid++;
      validM += r.distanceM;
      validSec += r.activeSeconds;
    }
  }
  const avgSpeedKmh = validSec > 0 ? Math.round((validM / 1000 / (validSec / 3600)) * 100) / 100 : null;
  const avgPaceSecPerKm = validM > 0 ? Math.round(validSec / (validM / 1000)) : null;
  return { sessions: rs.length, activeSec, distanceM, distanceKnown: known, validDistance: valid, avgSpeedKmh, avgPaceSecPerKm };
}
