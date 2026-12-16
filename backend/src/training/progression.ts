// S07 double-progression rules (pure, no I/O). Spec: Docs/features/progression.md;
// source rules: Docs/Project Architecture Design/docs/stages/S07.md. Suggestions are shown only;
// nothing here changes history or loads by itself.
import type { Measure, Scale, WeightMode } from './catalog';

export type Effort = 'easy' | 'ok' | 'hard' | 'discomfort';

/** One working set of the reference workout (any status: missing target sets must be visible). */
export type RefSet = {
  setIndex: number;
  groupId: string; // left and right halves of one unilateral set share it (their setIndex differs)
  side: 'none' | 'left' | 'right';
  status: 'pending' | 'completed' | 'skipped';
  weightG: number | null;
  level: number | null;
  loadMultiplier: number;
  reps: number | null;
};

export type Target = { targetSets: number | null; repMin: number | null; repMax: number | null };

export type Reference = Target & {
  sessionId: string;
  localDate: string;
  weightMode: WeightMode;
  scale: Scale;
  measure: Measure;
  effort: Effort | null;
  sets: RefSet[]; // working sets only, ordered by setIndex
};

export type Increment = { incrementG: number | null; incrementLevel: number | null };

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

/** Loads that use an external, steppable weight. Bodyweight, assisted and timed work get no load suggestion. */
const LOADED: WeightMode[] = ['machine_display', 'dumbbell_each', 'external_total'];

/**
 * Suggestion for the current draft exercise from its last finished workout (same comparison key).
 * Returns null when the rules do not apply (different target, missing sets, mixed loads, …).
 */
export function suggest(current: Target, ref: Reference, inc: Increment): Suggestion | null {
  const { targetSets, repMin, repMax } = ref;
  if (!LOADED.includes(ref.weightMode) || ref.measure !== 'reps') return null;
  if (targetSets === null || repMin === null || repMax === null || targetSets < 1 || repMin > repMax) return null;
  if (current.targetSets !== targetSets || current.repMin !== repMin || current.repMax !== repMax) return null;

  const groups = targetGroups(ref.sets, targetSets);
  if (!groups) return null; // a target set is missing, skipped or incomplete (extra sets never fill the gap)
  const done = groups.flat();
  const unit: 'kg' | 'level' = ref.scale === 'level' ? 'level' : 'kg';
  const load = loadOf(done[0], unit);
  if (load === null || done.some((x) => loadOf(x, unit) !== load || x.loadMultiplier !== done[0].loadMultiplier)) return null;

  const base = { unit, load: unit === 'kg' ? load / 1000 : load, suggestedLoad: null, repMin, repMax, referenceDate: ref.localDate, referenceSessionId: ref.sessionId };
  if (ref.effort === 'discomfort') return { kind: 'discomfort', ...base };
  if (done.some((x) => (x.reps ?? 0) < repMin)) return { kind: 'below_min', ...base };
  if (!done.every((x) => (x.reps ?? 0) >= repMax)) return { kind: 'hold', ...base };
  if (ref.effort === null) return { kind: 'confirm', ...base };
  if (ref.effort === 'hard') return { kind: 'hold', ...base };
  const step = unit === 'kg' ? inc.incrementG : inc.incrementLevel;
  if (step === null || step <= 0) return { kind: 'no_increment', ...base };
  const next = load + step;
  return { kind: 'increase', ...base, suggestedLoad: unit === 'kg' ? next / 1000 : next };
}

/** The first `n` working-set groups (a unilateral set = left + right), all completed; null otherwise. */
function targetGroups(sets: RefSet[], n: number): RefSet[][] | null {
  const byGroup = new Map<string, RefSet[]>();
  for (const s of sets) byGroup.set(s.groupId, [...(byGroup.get(s.groupId) ?? []), s]);
  const first = (g: RefSet[]) => Math.min(...g.map((x) => x.setIndex));
  const groups = [...byGroup.values()].sort((a, b) => first(a) - first(b)).slice(0, n);
  if (groups.length < n) return null;
  for (const g of groups) {
    if (g.some((x) => x.status !== 'completed')) return null;
    const sides = new Set(g.map((x) => x.side));
    const unilateral = sides.has('left') || sides.has('right');
    if (unilateral && !(sides.has('left') && sides.has('right'))) return null; // both sides must be done
  }
  return groups;
}

function loadOf(s: RefSet, unit: 'kg' | 'level'): number | null {
  return unit === 'level' ? s.level : s.weightG;
}
