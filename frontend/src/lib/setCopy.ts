// 复制上组 (Docs/features/workout-feedback-2026-12-17.md F2). Pure, no I/O.
import { loadField, type WorkoutExercise, type WorkoutSet } from './training';

export type CopyResult = { ok: true; sourceId: string; targetId: string } | { ok: false; reason: string };

export const NO_SOURCE = '还没有可复制的组';
export const NO_TARGET = '没有待完成的组';

const VALUES = ['weightKg', 'level', 'assistKg', 'reps', 'durationSec'] as const;

/**
 * Picks what 复制上组 copies. Target: the current set, else the first pending set. Source: the most recently
 * completed set (working sets before warm-ups), else the nearest set above the target with a load or count.
 */
export function planCopyLastSet(e: WorkoutExercise, currentSetId: string | null | undefined): CopyResult {
  const target = e.sets.find((s) => s.id === currentSetId && s.status === 'pending') ?? e.sets.find((s) => s.status === 'pending');
  if (!target) return { ok: false, reason: NO_TARGET };
  const completed = e.sets.filter((s) => s.status === 'completed' && s.id !== target.id);
  const latest = (sets: WorkoutSet[]) => sets.reduce<WorkoutSet | null>((a, s) => (!a || (s.completedAt ?? 0) >= (a.completedAt ?? 0) ? s : a), null);
  const field = loadField(e).key;
  const count = e.measure === 'duration' ? 'durationSec' : 'reps';
  const above = e.sets
    .slice(0, e.sets.indexOf(target))
    .reverse()
    .find((s) => s.status !== 'skipped' && (s[field] !== null || s[count] !== null));
  const source = latest(completed.filter((s) => s.setType === 'working')) ?? latest(completed) ?? above;
  if (!source) return { ok: false, reason: NO_SOURCE };
  return { ok: true, sourceId: source.id, targetId: target.id };
}

/** Applies a planned copy in place (load and count only). */
export function applyCopy(e: WorkoutExercise, plan: Extract<CopyResult, { ok: true }>) {
  const source = e.sets.find((s) => s.id === plan.sourceId);
  const target = e.sets.find((s) => s.id === plan.targetId);
  if (!source || !target) return;
  for (const k of VALUES) target[k] = source[k];
}
