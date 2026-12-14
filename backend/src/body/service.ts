import type { Env } from '../env';
import { checkPastDate, HttpError, localDateOf, userTimezone } from '../training/service';
import type { CardioType } from '../cardio/schemas';
import { addDays, dailyWeights, estimateActivity, sevenDayAverage, weightOnOrBefore, type CardioSession, type StrengthSession, type WeightEntry } from './compute';
import type { Profile, Summary, Trends, Weight, WeightInput } from './schemas';

// Body metrics (Docs/features/body-metrics.md). Estimates are computed on read and never stored.

const toKg = (g: number) => Math.round(g / 100) / 10;
const toG = (kg: number) => Math.round(kg * 1000);

// ---- Profile ------------------------------------------------------------------------------
export async function getProfile(env: Env, userId: string): Promise<Profile> {
  const r = await env.DB.prepare('SELECT height_cm, show_body_metrics FROM user_settings WHERE user_id = ?')
    .bind(userId)
    .first<{ height_cm: number | null; show_body_metrics: number }>();
  return { heightCm: r?.height_cm ?? null, showBodyMetrics: r ? r.show_body_metrics === 1 : true };
}

export async function setProfile(env: Env, userId: string, p: Profile, now: number): Promise<Profile> {
  await env.DB.prepare(
    `INSERT INTO user_settings (user_id, timezone, height_cm, show_body_metrics, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(user_id) DO UPDATE SET height_cm = ?3, show_body_metrics = ?4, updated_at = ?5`,
  )
    .bind(userId, env.APP_TIMEZONE || 'Asia/Singapore', p.heightCm, p.showBodyMetrics ? 1 : 0, now)
    .run();
  return p;
}

// ---- Weights ------------------------------------------------------------------------------
type WeightRow = { id: string; local_date: string; recorded_at: number; weight_g: number; note: string | null };
const toWeight = (r: WeightRow): Weight => ({ id: r.id, localDate: r.local_date, recordedAt: r.recorded_at, weightKg: toKg(r.weight_g), note: r.note });
const cleanNote = (n: string | null) => (n === null || n === '' ? null : n);

export async function today(env: Env, userId: string, now: number) {
  return localDateOf(now, await userTimezone(env, userId));
}

export async function listWeights(env: Env, userId: string, from: string, to: string): Promise<Weight[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, local_date, recorded_at, weight_g, note FROM body_weights
     WHERE user_id = ? AND deleted_at IS NULL AND local_date BETWEEN ? AND ? ORDER BY local_date DESC, recorded_at DESC, id DESC`,
  )
    .bind(userId, from, to)
    .all<WeightRow>();
  return results.map(toWeight);
}

async function findWeight(env: Env, id: string) {
  return env.DB.prepare('SELECT id, local_date, recorded_at, weight_g, note, user_id, deleted_at FROM body_weights WHERE id = ?')
    .bind(id)
    .first<WeightRow & { user_id: string; deleted_at: number | null }>();
}

/** Idempotent on the client id: repeating the same create returns the stored entry. */
export async function createWeight(env: Env, userId: string, id: string, i: WeightInput, now: number): Promise<{ created: boolean; weight: Weight }> {
  checkPastDate(i.localDate, await today(env, userId, now));
  const existing = await findWeight(env, id);
  if (existing) {
    if (existing.user_id !== userId || existing.deleted_at !== null) throw new HttpError(409, 'id_conflict', '记录编号冲突，请重试');
    return { created: false, weight: toWeight(existing) };
  }
  const row: WeightRow = { id, local_date: i.localDate, recorded_at: now, weight_g: toG(i.weightKg), note: cleanNote(i.note) };
  await env.DB.prepare(
    'INSERT INTO body_weights (id, user_id, local_date, recorded_at, weight_g, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(row.id, userId, row.local_date, row.recorded_at, row.weight_g, row.note, now, now)
    .run();
  return { created: true, weight: toWeight(row) };
}

/** Editing keeps recorded_at, so the entry's place within its day does not change. */
export async function updateWeight(env: Env, userId: string, id: string, i: WeightInput, now: number): Promise<Weight> {
  checkPastDate(i.localDate, await today(env, userId, now));
  const r = await findWeight(env, id);
  if (!r || r.user_id !== userId || r.deleted_at !== null) throw new HttpError(404, 'not_found', '体重记录不存在');
  await env.DB.prepare('UPDATE body_weights SET local_date = ?, weight_g = ?, note = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .bind(i.localDate, toG(i.weightKg), cleanNote(i.note), now, id, userId)
    .run();
  return toWeight({ ...r, local_date: i.localDate, weight_g: toG(i.weightKg), note: cleanNote(i.note) });
}

export async function deleteWeight(env: Env, userId: string, id: string, now: number): Promise<void> {
  const res = await env.DB.prepare('UPDATE body_weights SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .bind(now, now, id, userId)
    .run();
  if (!res.meta.changes) throw new HttpError(404, 'not_found', '体重记录不存在');
}

// ---- Activity overrides -----------------------------------------------------------------------
export async function setOverride(env: Env, userId: string, date: string, kcal: number, now: number): Promise<void> {
  checkPastDate(date, await today(env, userId, now));
  await env.DB.prepare(
    `INSERT INTO daily_activity_overrides (id, user_id, local_date, kcal, updated_at) VALUES (?5, ?1, ?2, ?3, ?4)
     ON CONFLICT(user_id, local_date) DO UPDATE SET kcal = ?3, updated_at = ?4`,
  )
    .bind(userId, date, kcal, now, crypto.randomUUID())
    .run();
}

export async function clearOverride(env: Env, userId: string, date: string, now: number): Promise<void> {
  checkPastDate(date, await today(env, userId, now));
  await env.DB.prepare('DELETE FROM daily_activity_overrides WHERE user_id = ? AND local_date = ?').bind(userId, date).run();
}

// ---- Summary and trends ---------------------------------------------------------------------
type DayInputs = { strength: Map<string, StrengthSession[]>; cardio: Map<string, CardioSession[]>; overrides: Map<string, number> };

/** All entries up to `to` (weights before the range are needed for the 7-day window and the estimate weight). */
async function loadRange(env: Env, userId: string, from: string, to: string): Promise<{ daily: Map<string, number> } & DayInputs> {
  const db = env.DB;
  const [w, s, c, o] = await db.batch([
    db.prepare('SELECT id, local_date, recorded_at, weight_g FROM body_weights WHERE user_id = ? AND deleted_at IS NULL AND local_date <= ?').bind(userId, to),
    db.prepare(
      `SELECT local_date, started_at, ended_at, is_backfill FROM workout_sessions
       WHERE user_id = ? AND status = 'completed' AND deleted_at IS NULL AND local_date BETWEEN ? AND ?`,
    ).bind(userId, from, to),
    db.prepare(
      `SELECT local_date, type, active_seconds, device_kcal FROM cardio_sessions
       WHERE user_id = ? AND status = 'completed' AND deleted_at IS NULL AND local_date BETWEEN ? AND ?`,
    ).bind(userId, from, to),
    db.prepare('SELECT local_date, kcal FROM daily_activity_overrides WHERE user_id = ? AND local_date BETWEEN ? AND ?').bind(userId, from, to),
  ]);
  const entries = (w.results as { id: string; local_date: string; recorded_at: number; weight_g: number }[]).map(
    (r): WeightEntry => ({ id: r.id, localDate: r.local_date, recordedAt: r.recorded_at, weightG: r.weight_g }),
  );
  const push = <T>(m: Map<string, T[]>, k: string, v: T) => m.set(k, [...(m.get(k) ?? []), v]);
  const strength = new Map<string, StrengthSession[]>();
  for (const r of s.results as { local_date: string; started_at: number; ended_at: number | null; is_backfill: number }[])
    push(strength, r.local_date, { startedAt: r.started_at, endedAt: r.ended_at, isBackfill: r.is_backfill === 1 });
  const cardio = new Map<string, CardioSession[]>();
  for (const r of c.results as { local_date: string; type: CardioType; active_seconds: number; device_kcal: number | null }[])
    push(cardio, r.local_date, { type: r.type, activeSeconds: r.active_seconds, deviceKcal: r.device_kcal });
  const overrides = new Map((o.results as { local_date: string; kcal: number }[]).map((r) => [r.local_date, r.kcal]));
  return { daily: dailyWeights(entries), strength, cardio, overrides };
}

function activityOf(date: string, daily: Map<string, number>, d: DayInputs): Summary['activity'] {
  const weight = weightOnOrBefore(daily, date);
  const est = weight ? estimateActivity(weight.weightG, d.strength.get(date) ?? [], d.cardio.get(date) ?? []) : null;
  const manual = d.overrides.get(date);
  const uncounted = est?.uncounted ?? 0;
  const base = { estimateKcal: est?.totalKcal ?? null, strengthKcal: est?.strengthKcal ?? null, cardioKcal: est?.cardioKcal ?? null, uncounted };
  if (manual !== undefined) return { source: 'manual', kcal: manual, ...base };
  if (!est) return { source: 'needs_weight', kcal: null, ...base };
  return { source: 'estimate', kcal: est.totalKcal, ...base };
}

export async function summary(env: Env, userId: string, date: string | undefined, now: number): Promise<Summary> {
  const day = date ?? (await today(env, userId, now));
  checkPastDate(day, await today(env, userId, now));
  const r = await loadRange(env, userId, day, day);
  const latest = weightOnOrBefore(r.daily, day);
  const avg = sevenDayAverage(r.daily, day);
  return {
    date: day,
    weight: { latestKg: latest ? toKg(latest.weightG) : null, latestDate: latest?.date ?? null, avg7Kg: avg ? toKg(avg.avgG) : null, avg7Days: avg?.days ?? null },
    activity: activityOf(day, r.daily, r),
  };
}

export async function trends(env: Env, userId: string, days: 7 | 30 | 90, now: number): Promise<Trends> {
  const to = await today(env, userId, now);
  const from = addDays(to, -(days - 1));
  const r = await loadRange(env, userId, from, to);
  const weight: Trends['weight'] = [];
  const activity: Trends['activity'] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const v = r.daily.get(d);
    const avg = sevenDayAverage(r.daily, d);
    weight.push({ date: d, kg: v === undefined ? null : toKg(v), avg7Kg: avg ? toKg(avg.avgG) : null, avg7Days: avg?.days ?? null });
    // A day without sessions or override is a gap, never 0.
    const hasData = r.overrides.has(d) || r.strength.has(d) || r.cardio.has(d);
    const a = activityOf(d, r.daily, r);
    activity.push({ date: d, kcal: hasData ? a.kcal : null, source: a.source });
  }
  return { from, to, weight, activity };
}
