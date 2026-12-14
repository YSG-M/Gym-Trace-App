// Body metrics data layer (Docs/features/body-metrics.md): types, API calls, form validation.
// UI components call these; they hold no markup.
import { api } from './api';
import { uuid } from './training';

export type Profile = { heightCm: number | null; showBodyMetrics: boolean };
export type Weight = { id: string; localDate: string; recordedAt: number; weightKg: number; note: string | null };
export type ActivitySource = 'estimate' | 'manual' | 'needs_weight';
export type BodySummary = {
  date: string;
  weight: { latestKg: number | null; latestDate: string | null; avg7Kg: number | null; avg7Days: number | null };
  activity: {
    source: ActivitySource;
    kcal: number | null;
    estimateKcal: number | null;
    strengthKcal: number | null;
    cardioKcal: number | null;
    uncounted: number;
  };
};
export type TrendDays = 7 | 30 | 90;
export type BodyTrends = {
  from: string;
  to: string;
  weight: { date: string; kg: number | null; avg7Kg: number | null; avg7Days: number | null }[];
  activity: { date: string; kcal: number | null; source: ActivitySource }[];
};
export type WeightForm = { localDate: string; weightKg: string; note: string };

export const getProfile = () => api<Profile>('/settings/profile');
export const saveProfile = (p: Profile, csrf: string) => api<Profile>('/settings/profile', { method: 'PUT', body: p, csrf });
export const getSummary = (date?: string) => api<BodySummary>('/body/summary' + (date ? `?date=${encodeURIComponent(date)}` : ''));
export const getTrends = (days: TrendDays) => api<BodyTrends>(`/body/trends?days=${days}`);
export const listWeights = () => api<Weight[]>('/body/weights');
export const setActivityOverride = (date: string, kcal: number, csrf: string) =>
  api<BodySummary>(`/body/activity/${date}`, { method: 'PUT', body: { kcal }, csrf });
export const clearActivityOverride = (date: string, csrf: string) => api<BodySummary>(`/body/activity/${date}`, { method: 'DELETE', csrf });
export const deleteWeight = (id: string, csrf: string) => api<void>(`/body/weights/${id}`, { method: 'DELETE', csrf });

/** Create (new id each time the form is opened, so a retry of the same submit is idempotent) or edit. */
export function saveWeight(form: { localDate: string; weightKg: number; note: string | null }, csrf: string, editId?: string, createId?: string) {
  if (editId) return api<Weight>(`/body/weights/${editId}`, { method: 'PUT', body: form, csrf });
  return api<Weight>('/body/weights', { method: 'POST', body: { id: createId ?? uuid(), ...form }, csrf });
}

// ---- Validation (mirrors the server limits; the server stays authoritative) ------------------------
export type FieldErrors<K extends string> = Partial<Record<K, string>>;

/** Returns parsed values or field errors in Chinese. `today` is the local date (YYYY-MM-DD). */
export function validateWeightForm(f: WeightForm, today: string): { ok: true; value: { localDate: string; weightKg: number; note: string | null } } | { ok: false; errors: FieldErrors<keyof WeightForm> } {
  const errors: FieldErrors<keyof WeightForm> = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.localDate)) errors.localDate = '请选择日期';
  else if (f.localDate > today) errors.localDate = '日期不能晚于今天';
  const raw = f.weightKg.trim().replace(',', '.');
  const kg = Number(raw);
  if (raw === '') errors.weightKg = '请输入体重';
  else if (!Number.isFinite(kg) || !/^\d+(\.\d)?$/.test(raw)) errors.weightKg = '体重最多一位小数';
  else if (kg < 20 || kg > 300) errors.weightKg = '体重应在 20–300 kg 之间';
  const note = f.note.trim();
  if (note.length > 200) errors.note = '备注最多 200 字';
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { localDate: f.localDate, weightKg: kg, note: note === '' ? null : note } };
}

export function validateHeight(v: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const raw = v.trim();
  if (raw === '') return { ok: true, value: null };
  if (!/^\d+$/.test(raw)) return { ok: false, error: '身高请填整数（cm）' };
  const cm = Number(raw);
  if (cm < 100 || cm > 250) return { ok: false, error: '身高应在 100–250 cm 之间' };
  return { ok: true, value: cm };
}

export function validateKcal(v: string): { ok: true; value: number } | { ok: false; error: string } {
  const raw = v.trim();
  if (!/^\d+$/.test(raw)) return { ok: false, error: '请输入整数热量' };
  const n = Number(raw);
  if (n > 10000) return { ok: false, error: '热量应在 0–10000 kcal 之间' };
  return { ok: true, value: n };
}

// ---- Display helpers (text only, no markup) --------------------------------------------------------
export const fmtKg = (v: number | null) => (v === null ? '—' : v.toFixed(1));
export function activityLabel(a: BodySummary['activity']): string {
  if (a.source === 'needs_weight') return '先记录体重才能估算';
  if (a.source === 'manual') return `${a.kcal} kcal（手动）`;
  return `约 ${a.kcal} kcal（估算）`;
}
export const uncountedNote = (n: number) => (n > 0 ? `${n} 次无时长未计入` : '');
export const coverageLabel = (days: number | null) => (days === null ? '' : `${days}/7 天`);
