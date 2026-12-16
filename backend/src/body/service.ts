import type { Env } from '../env';
import { checkPastDate, HttpError, localDateOf, userTimezone } from '../training/service';
import { addDays, dailyWeights, sevenDayAverage, weightOnOrBefore, type WeightEntry } from './compute';
import type { Profile, Summary, Trends, Weight, WeightInput } from './schemas';

// Body metrics: weight and height (Docs/features/body-metrics.md; activity kcal removed 2026-12-16).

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

// ---- Summary and trends ---------------------------------------------------------------------
/** Daily weight values up to `to` (entries before the range feed the 7-day window). */
async function loadDaily(env: Env, userId: string, to: string): Promise<Map<string, number>> {
  const { results } = await env.DB.prepare(
    'SELECT id, local_date, recorded_at, weight_g FROM body_weights WHERE user_id = ? AND deleted_at IS NULL AND local_date <= ?',
  )
    .bind(userId, to)
    .all<{ id: string; local_date: string; recorded_at: number; weight_g: number }>();
  return dailyWeights(results.map((r): WeightEntry => ({ id: r.id, localDate: r.local_date, recordedAt: r.recorded_at, weightG: r.weight_g })));
}

export async function summary(env: Env, userId: string, date: string | undefined, now: number): Promise<Summary> {
  const day = date ?? (await today(env, userId, now));
  checkPastDate(day, await today(env, userId, now));
  const daily = await loadDaily(env, userId, day);
  const latest = weightOnOrBefore(daily, day);
  const avg = sevenDayAverage(daily, day);
  return {
    date: day,
    weight: { latestKg: latest ? toKg(latest.weightG) : null, latestDate: latest?.date ?? null, avg7Kg: avg ? toKg(avg.avgG) : null, avg7Days: avg?.days ?? null },
  };
}

export async function trends(env: Env, userId: string, days: 7 | 30 | 90, now: number): Promise<Trends> {
  const to = await today(env, userId, now);
  const from = addDays(to, -(days - 1));
  const daily = await loadDaily(env, userId, to);
  const weight: Trends['weight'] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const v = daily.get(d);
    const avg = sevenDayAverage(daily, d);
    weight.push({ date: d, kg: v === undefined ? null : toKg(v), avg7Kg: avg ? toKg(avg.avgG) : null, avg7Days: avg?.days ?? null });
  }
  return { from, to, weight };
}
