// S07 double progression: API calls, texts and the pure draft helpers the UI uses.
// Rules live on the server (backend/src/training/progression.ts); this file only presents them.
// Spec: Docs/features/progression.md.
import { useEffect, useState } from 'react';
import { api } from './api';
import type { Effort, Suggestion, WorkoutExercise } from './training';

export const EFFORT_OPTIONS: { value: Effort; label: string }[] = [
  { value: 'easy', label: '轻松' },
  { value: 'ok', label: '正好' },
  { value: 'hard', label: '吃力' },
  { value: 'discomfort', label: '有不适' },
];

export const getProgressionSetting = () => api<{ enabled: boolean }>('/settings/progression');
export const setProgressionSetting = (enabled: boolean, csrf: string) =>
  api<{ enabled: boolean }>('/settings/progression', { method: 'PUT', body: { enabled }, csrf });

/** Reads the setting once; `enabled` is null while loading or after an error (controls stay hidden). */
export function useProgressionSetting() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    getProgressionSetting()
      .then((r) => { if (active) setEnabled(r.enabled); })
      .catch(() => { if (active) setError('加重建议设置加载失败'); });
    return () => { active = false; };
  }, []);
  return { enabled, setEnabled, error, setError };
}

const fmtLoad = (v: number, unit: Suggestion['unit']) => (unit === 'level' ? `${v} 档` : `${v} kg`);

/** One-line explanation shown next to "上次". */
export function suggestionText(s: Suggestion, targetSets: number | null): string {
  const load = fmtLoad(s.load, s.unit);
  switch (s.kind) {
    case 'increase':
      return `上次 ${targetSets ?? ''}×${s.repMax} @ ${load} 都到上限 → 建议 ${fmtLoad(s.suggestedLoad!, s.unit)}`;
    case 'confirm':
      return '达到次数目标，先确认余力与动作质量';
    case 'hold':
      return `保持 ${load}，继续加次数（目标每组 ${s.repMax} 次）`;
    case 'discomfort':
      return '上次有不适：先检查技术或减轻重量';
    case 'below_min':
      return `上次有组低于 ${s.repMin} 次：检查技术、负重或回退`;
    case 'no_increment':
      return '都到上限，但器械的最小加重未设置：在器械设置里填写后才会建议加重';
  }
}

/** Only an increase can be adopted. */
export const canAdopt = (s: Suggestion | undefined): s is Suggestion => s?.kind === 'increase' && s.suggestedLoad !== null;

/**
 * Adopt (for `onEdit`, which passes a draft to mutate): fills the suggested load into the not-yet-completed
 * working sets of this draft exercise. Completed sets and history are never changed.
 */
export function adoptSuggestion(e: WorkoutExercise, s: Suggestion): void {
  if (!canAdopt(s)) return;
  const key = s.unit === 'level' ? 'level' : 'weightKg';
  for (const x of e.sets) if (x.setType === 'working' && x.status === 'pending') x[key] = s.suggestedLoad;
}

/** The effort check appears once every working set of the exercise is completed or skipped. */
export function effortReady(e: WorkoutExercise): boolean {
  const working = e.sets.filter((x) => x.setType === 'working');
  return !e.skipped && e.measure === 'reps' && working.length > 0 && working.every((x) => x.status !== 'pending');
}

/** For `onEdit`: sets (or clears with null) the effort check on the draft exercise. */
export function setEffort(e: WorkoutExercise, effort: Effort | null): void {
  e.effort = effort;
}

type Parsed = { ok: true; value: number | null } | { ok: false; error: string };

/** Equipment "最小加重 (kg)": empty = unknown (no increase suggested); 0 < v ≤ 100, gram precision. */
export function validateIncrementKg(v: string): Parsed {
  const t = v.trim();
  if (t === '') return { ok: true, value: null };
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0 || n > 100) return { ok: false, error: '请输入 0–100 之间的 kg 数' };
  if (Math.abs(n * 1000 - Math.round(n * 1000)) > 1e-6) return { ok: false, error: '最多精确到克' };
  return { ok: true, value: n };
}

/** Equipment "最小加重 (档)": empty = unknown; whole number 1–50. */
export function validateIncrementLevel(v: string): Parsed {
  const t = v.trim();
  if (t === '') return { ok: true, value: null };
  const n = Number(t);
  if (!Number.isInteger(n) || n < 1 || n > 50) return { ok: false, error: '请输入 1–50 的整数档位' };
  return { ok: true, value: n };
}
