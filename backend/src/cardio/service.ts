import type { Env } from '../env';
import { checkPastDate, HttpError, localDateOf, userTimezone } from '../training/service';
import type { Cardio, CardioType, SaveCardioInput, StartCardioInput, Timer } from './schemas';

// Cardio is independent of strength: its own table, draft, revision and finish. A cardio session may link to
// one completed strength session of the same user; deleting that strength session keeps the cardio (unlinked).
// Write path follows the strength rules: atomic db.batch(), revision bump + write_token guard.

export const DEFAULT_TARGET_SEC = 1800;
export const OFFER_TYPE: CardioType = 'treadmill_run';
const EQUIPMENT_FOR: Record<CardioType, string | null> = { treadmill_run: 'treadmill', treadmill_walk: 'treadmill', cycle: 'bike', outdoor_walk: null };
const bool = (v: unknown) => v === 1 || v === true;

// ---- Pure calculations (unit-tested) -----------------------------------------------
/** Active seconds from absolute timestamps: (end or pause or now) − start − finished pauses. Never counts ticks. */
export function timerSeconds(t: Timer, now: number): number {
  if (t.startedAt === null) return 0;
  const end = t.endedAt ?? t.pausedAt ?? now;
  return Math.max(0, Math.floor((end - t.startedAt - t.pausedMs) / 1000));
}

/** speed = km ÷ h; pace = s ÷ km (not for cycling). Unknown distance or time → null; 0 km → speed 0, no pace. */
export function cardioMetrics(type: CardioType, activeSeconds: number, distanceM: number | null) {
  if (distanceM === null || activeSeconds <= 0) return { speedKmh: null, paceSecPerKm: null };
  const km = distanceM / 1000;
  const speedKmh = Math.round((km / (activeSeconds / 3600)) * 100) / 100;
  const paceSecPerKm = distanceM > 0 && type !== 'cycle' ? Math.round(activeSeconds / km) : null;
  return { speedKmh, paceSecPerKm };
}

function checkTimer(t: Timer, now: number) {
  const bad = (m: string) => {
    throw new HttpError(422, 'invalid_timer', m);
  };
  const future = now + 10 * 60_000;
  if (t.startedAt === null) {
    if (t.pausedAt !== null || t.endedAt !== null || t.pausedMs !== 0) bad('计时未开始时不能有暂停或结束时间');
    return;
  }
  if (t.startedAt > future || (t.pausedAt ?? 0) > future || (t.endedAt ?? 0) > future) bad('计时时间不能晚于现在');
  if (t.pausedAt !== null && t.endedAt !== null) bad('计时不能同时处于暂停和结束状态');
  const end = t.endedAt ?? t.pausedAt;
  if (end !== null && end < t.startedAt) bad('结束时间不能早于开始时间');
  if (end !== null && t.pausedMs > end - t.startedAt) bad('暂停时长不能超过总时长');
}

function checkFields(i: Pick<SaveCardioInput, 'type' | 'inclinePercent' | 'resistance'>) {
  const treadmill = i.type === 'treadmill_run' || i.type === 'treadmill_walk';
  if (!treadmill && i.inclinePercent !== null) throw new HttpError(422, 'invalid_field', '只有跑步机记录坡度');
  if (i.type !== 'cycle' && i.resistance !== null) throw new HttpError(422, 'invalid_field', '只有固定自行车记录阻力档位');
}

// ---- Rows -------------------------------------------------------------------------------
type Row = {
  id: string;
  user_id: string;
  strength_session_id: string | null;
  type: CardioType;
  equipment_name: string | null;
  machine_no: string | null;
  is_backfill: number;
  local_date: string;
  timezone: string;
  started_at: number | null;
  paused_at: number | null;
  paused_ms: number;
  ended_at: number | null;
  target_seconds: number | null;
  active_seconds: number;
  distance_m: number | null;
  incline_percent: number | null;
  resistance: number | null;
  avg_hr: number | null;
  device_kcal: number | null;
  effort: number | null;
  notes: string | null;
  status: 'draft' | 'completed' | 'discarded';
  revision: number;
  deleted_at: number | null;
  created_at: number;
};

const getRow = (env: Env, userId: string, id: string) => env.DB.prepare('SELECT * FROM cardio_sessions WHERE id = ? AND user_id = ?').bind(id, userId).first<Row>();
const live = (r: Row | null): r is Row => !!r && r.deleted_at === null && r.status !== 'discarded';

export async function getCardio(env: Env, userId: string, id: string): Promise<Cardio> {
  const r = await getRow(env, userId, id);
  if (!live(r)) throw new HttpError(404, 'not_found', '有氧记录不存在或已删除');
  const strength = r.strength_session_id
    ? await env.DB.prepare("SELECT id, day_name, local_date FROM workout_sessions WHERE id = ? AND user_id = ? AND status = 'completed' AND deleted_at IS NULL")
        .bind(r.strength_session_id, userId)
        .first<{ id: string; day_name: string | null; local_date: string }>()
    : null;
  return {
    id: r.id,
    status: r.status,
    revision: r.revision,
    strengthSessionId: r.strength_session_id,
    strength: strength ? { id: strength.id, dayName: strength.day_name, localDate: strength.local_date } : null,
    type: r.type,
    equipmentName: r.equipment_name,
    machineNo: r.machine_no,
    isBackfill: bool(r.is_backfill),
    localDate: r.local_date,
    timezone: r.timezone,
    createdAt: r.created_at,
    timer: { startedAt: r.started_at, pausedAt: r.paused_at, pausedMs: r.paused_ms, endedAt: r.ended_at },
    targetSeconds: r.target_seconds,
    activeSeconds: r.active_seconds,
    distanceKm: r.distance_m === null ? null : r.distance_m / 1000,
    inclinePercent: r.incline_percent,
    resistance: r.resistance,
    avgHr: r.avg_hr,
    deviceKcal: r.device_kcal,
    effort: r.effort,
    notes: r.notes,
    ...cardioMetrics(r.type, r.active_seconds, r.distance_m),
  };
}

// ---- Settings -----------------------------------------------------------------------------
export async function targetSetting(env: Env, userId: string): Promise<number> {
  const r = await env.DB.prepare('SELECT cardio_target_sec AS t FROM user_settings WHERE user_id = ?').bind(userId).first<{ t: number }>();
  return r?.t ?? DEFAULT_TARGET_SEC;
}

export async function setTargetSetting(env: Env, userId: string, minutes: number, now: number) {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO user_settings (user_id, timezone, cardio_target_sec, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET cardio_target_sec = excluded.cardio_target_sec, updated_at = excluded.updated_at`,
    ).bind(userId, env.APP_TIMEZONE || 'Asia/Singapore', minutes * 60, now),
    // S05: the setting is the default for the push/pull days of the default PPL plan (days with cardio switched
    // off stay off). Other plans set cardio per day. Workouts already started keep their snapshot.
    env.DB.prepare(
      `UPDATE plan_days SET cardio_target_sec = ? WHERE user_id = ? AND day_key IN ('push', 'pull') AND cardio_target_sec IS NOT NULL
         AND plan_id IN (SELECT id FROM plans WHERE user_id = ? AND template_code = 'ppl_default')`,
    ).bind(minutes * 60, userId, userId),
  ]);
}

// ---- Offers -------------------------------------------------------------------------------
/** INSERT OR IGNORE of the suggestion for a push/pull strength session (unique per session). `cond` adds the guard. */
export function offerInsert(env: Env, userId: string, strengthId: string, now: number, cond: string, condArgs: unknown[]) {
  return env.DB.prepare(
    // S05: the rule is the plan-day snapshot taken when the workout started (cardio_target_sec NULL = no suggestion).
    `INSERT OR IGNORE INTO cardio_offers (id, user_id, strength_session_id, status, target_seconds, cardio_type, created_at, updated_at)
     SELECT ?, ?, id, 'pending', cardio_target_sec, COALESCE(cardio_type, '${OFFER_TYPE}'), ?, ?
     FROM workout_sessions WHERE id = ? AND user_id = ? AND cardio_target_sec IS NOT NULL AND ${cond}`,
  ).bind(crypto.randomUUID(), userId, now, now, strengthId, userId, ...condArgs);
}

/** Offer status follows the data: done while a completed, non-deleted linked cardio exists. Skipped stays skipped. */
const recomputeOffer = (env: Env, userId: string, strengthId: string, now: number) =>
  env.DB.prepare(
    `UPDATE cardio_offers SET updated_at = ?, status = CASE WHEN EXISTS (
       SELECT 1 FROM cardio_sessions c WHERE c.strength_session_id = ?2 AND c.user_id = ?3 AND c.status = 'completed' AND c.deleted_at IS NULL
     ) THEN 'done' WHEN status = 'skipped' THEN 'skipped' ELSE 'pending' END
     WHERE strength_session_id = ?2 AND user_id = ?3`,
  ).bind(now, strengthId, userId);

type OfferRow = { id: string; strength_session_id: string; status: 'pending' | 'skipped' | 'done'; target_seconds: number; cardio_type: CardioType; local_date: string; day_name: string | null };
const OFFER_SELECT = `SELECT o.id, o.strength_session_id, o.status, o.target_seconds, o.cardio_type, s.local_date, s.day_name
  FROM cardio_offers o JOIN workout_sessions s ON s.id = o.strength_session_id
  WHERE o.user_id = ? AND s.status = 'completed' AND s.deleted_at IS NULL`;
const offerOut = (o: OfferRow) => ({
  id: o.id,
  strengthSessionId: o.strength_session_id,
  status: o.status,
  targetSeconds: o.target_seconds,
  cardioType: o.cardio_type,
  strengthLocalDate: o.local_date,
  strengthDayName: o.day_name,
});

async function completedStrength(env: Env, userId: string, id: string) {
  return env.DB.prepare("SELECT id, day_key, local_date FROM workout_sessions WHERE id = ? AND user_id = ? AND status = 'completed' AND deleted_at IS NULL")
    .bind(id, userId)
    .first<{ id: string; day_key: string | null; local_date: string }>();
}

/** Offer + linked cardio for one completed strength session. Creates a missing push/pull offer idempotently. */
export async function strengthCardio(env: Env, userId: string, strengthId: string, now: number) {
  const s = await completedStrength(env, userId, strengthId);
  if (!s) throw new HttpError(404, 'not_found', '力量训练不存在或未完成');
  await offerInsert(env, userId, strengthId, now, "status = 'completed' AND deleted_at IS NULL", []).run();
  const [offer, sessions] = await Promise.all([
    env.DB.prepare(`${OFFER_SELECT} AND o.strength_session_id = ?`).bind(userId, strengthId).first<OfferRow>(),
    listCardioWhere(env, userId, 'c.strength_session_id = ?', [strengthId]),
  ]);
  return { offer: offer ? offerOut(offer) : null, sessions };
}

export async function setOfferStatus(env: Env, userId: string, strengthId: string, action: 'skip' | 'restore', now: number) {
  const s = await completedStrength(env, userId, strengthId);
  if (!s) throw new HttpError(404, 'not_found', '力量训练不存在或未完成');
  const o = await env.DB.prepare('SELECT status FROM cardio_offers WHERE strength_session_id = ? AND user_id = ?').bind(strengthId, userId).first<{ status: string }>();
  if (!o) throw new HttpError(404, 'no_offer', '这次训练没有有氧建议');
  if (action === 'skip') {
    if (o.status === 'done') throw new HttpError(409, 'offer_done', '已经记录了有氧，无需跳过');
    // Only the suggestion changes: no cardio row is created, the strength session and plan are untouched.
    await env.DB.prepare("UPDATE cardio_offers SET status = 'skipped', updated_at = ? WHERE strength_session_id = ? AND user_id = ? AND status = 'pending'")
      .bind(now, strengthId, userId)
      .run();
  } else {
    await env.DB.prepare("UPDATE cardio_offers SET status = 'pending', updated_at = ? WHERE strength_session_id = ? AND user_id = ? AND status = 'skipped'")
      .bind(now, strengthId, userId)
      .run();
    await recomputeOffer(env, userId, strengthId, now).run();
  }
  return strengthCardio(env, userId, strengthId, now);
}

export async function home(env: Env, userId: string, now: number) {
  const tz = await userTimezone(env, userId);
  const today = localDateOf(now, tz);
  const [d, offer, targetSeconds] = await Promise.all([
    env.DB.prepare("SELECT id FROM cardio_sessions WHERE user_id = ? AND status = 'draft' AND deleted_at IS NULL").bind(userId).first<{ id: string }>(),
    env.DB.prepare(`${OFFER_SELECT} AND o.status = 'pending' AND s.local_date = ? ORDER BY s.started_at DESC LIMIT 1`).bind(userId, today).first<OfferRow>(),
    targetSetting(env, userId),
  ]);
  return { draft: d ? await getCardio(env, userId, d.id) : null, pendingOffer: offer ? offerOut(offer) : null, targetSeconds };
}

// ---- Sessions -----------------------------------------------------------------------------
async function equipmentFor(env: Env, userId: string, type: CardioType) {
  const code = EQUIPMENT_FOR[type];
  if (!code) return null;
  return env.DB.prepare('SELECT id, name FROM equipment_profiles WHERE user_id = ? AND code = ?').bind(userId, code).first<{ id: string; name: string }>();
}

const draftOf = (env: Env, userId: string) =>
  env.DB.prepare("SELECT id FROM cardio_sessions WHERE user_id = ? AND status = 'draft' AND deleted_at IS NULL").bind(userId).first<{ id: string }>();

export async function startCardio(env: Env, userId: string, input: StartCardioInput, now: number): Promise<{ cardio: Cardio; created: boolean }> {
  const existing = await env.DB.prepare('SELECT user_id FROM cardio_sessions WHERE id = ?').bind(input.id).first<{ user_id: string }>();
  if (existing) {
    if (existing.user_id !== userId) throw new HttpError(409, 'id_conflict', 'ID 冲突，请重试');
    return { cardio: await getCardio(env, userId, input.id), created: false }; // idempotent repeat
  }
  const draft = await draftOf(env, userId);
  if (draft) throw new HttpError(409, 'cardio_draft_exists', '已有未完成的有氧，请先继续或放弃', { draftId: draft.id });
  if (!input.backfill) {
    const strengthDraft = await env.DB.prepare("SELECT id FROM workout_sessions WHERE user_id = ? AND status = 'draft' AND deleted_at IS NULL")
      .bind(userId)
      .first<{ id: string }>();
    if (strengthDraft) throw new HttpError(409, 'strength_draft_exists', '有未完成的力量训练，请先完成或放弃后再开始有氧', { draftId: strengthDraft.id });
  }
  let offerTarget: number | null = null;
  if (input.strengthSessionId) {
    const s = await completedStrength(env, userId, input.strengthSessionId);
    if (!s) throw new HttpError(422, 'invalid_link', '只能关联本账号已完成的力量训练');
    const o = await env.DB.prepare('SELECT target_seconds FROM cardio_offers WHERE strength_session_id = ? AND user_id = ?')
      .bind(input.strengthSessionId, userId)
      .first<{ target_seconds: number }>();
    offerTarget = o?.target_seconds ?? null;
  }
  const tz = await userTimezone(env, userId);
  const today = localDateOf(now, tz);
  let localDate = today; // the actual local start date; never inherited from the strength session
  if (input.backfill) {
    if (!input.localDate) throw new HttpError(400, 'invalid_request', '补录需要日期');
    checkPastDate(input.localDate, today);
    localDate = input.localDate;
  } else if (input.localDate && input.localDate !== today) {
    throw new HttpError(422, 'use_backfill', '非今天的有氧请使用补录');
  }
  const target = input.targetSeconds !== undefined ? input.targetSeconds : (offerTarget ?? (await targetSetting(env, userId)));
  const eq = await equipmentFor(env, userId, input.type);
  try {
    await env.DB.prepare(
      `INSERT INTO cardio_sessions (id, user_id, strength_session_id, type, equipment_profile_id, equipment_name, is_backfill, local_date, timezone, target_seconds, status, revision, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', 1, ?, ?)`,
    )
      .bind(input.id, userId, input.strengthSessionId, input.type, eq?.id ?? null, eq?.name ?? null, input.backfill ? 1 : 0, localDate, tz, target, now, now)
      .run();
  } catch (e) {
    const other = await draftOf(env, userId);
    if (other && other.id !== input.id) throw new HttpError(409, 'cardio_draft_exists', '已有未完成的有氧，请先继续或放弃', { draftId: other.id });
    if (other?.id === input.id) return { cardio: await getCardio(env, userId, input.id), created: false };
    throw e;
  }
  return { cardio: await getCardio(env, userId, input.id), created: true };
}

async function conflict(env: Env, userId: string, id: string): Promise<never> {
  const server = await getCardio(env, userId, id).catch(() => null);
  throw new HttpError(409, 'revision_conflict', '有氧记录已在其他设备或页面被修改', { server });
}

/** Full replacement of a draft (sync) or of a completed session (explicit history edit). Optimistic lock on revision. */
export async function saveCardio(env: Env, userId: string, id: string, input: SaveCardioInput, now: number): Promise<Cardio> {
  const r = await getRow(env, userId, id);
  if (!live(r)) throw new HttpError(404, 'not_found', '有氧记录不存在或已删除');
  if (r.revision !== input.baseRevision) await conflict(env, userId, id);
  checkPastDate(input.localDate, localDateOf(now, r.timezone));
  checkTimer(input.timer, now);
  checkFields(input);
  const active = input.activeSeconds ?? timerSeconds(input.timer, now);
  if (r.status === 'completed') {
    if (active <= 0) throw new HttpError(422, 'no_active_time', '实际运动时长必须大于 0');
    if (input.timer.startedAt !== null && input.timer.endedAt === null) throw new HttpError(422, 'timer_running', '已完成的记录不能处于计时中');
  }
  const eq = input.type === r.type ? undefined : await equipmentFor(env, userId, input.type);
  const res = await env.DB.prepare(
    `UPDATE cardio_sessions SET revision = revision + 1, write_token = ?, type = ?, local_date = ?, target_seconds = ?, active_seconds = ?,
       distance_m = ?, incline_percent = ?, resistance = ?, avg_hr = ?, device_kcal = ?, effort = ?, machine_no = ?, notes = ?,
       started_at = ?, paused_at = ?, paused_ms = ?, ended_at = ?, updated_at = ?
       ${eq !== undefined ? ', equipment_profile_id = ?, equipment_name = ?' : ''}
     WHERE id = ? AND user_id = ? AND revision = ? AND status = ? AND deleted_at IS NULL`,
  )
    .bind(
      crypto.randomUUID(),
      input.type,
      input.localDate,
      input.targetSeconds,
      active,
      input.distanceKm === null ? null : Math.round(input.distanceKm * 1000),
      input.inclinePercent,
      input.resistance,
      input.avgHr,
      input.deviceKcal,
      input.effort,
      input.machineNo || null,
      input.notes,
      input.timer.startedAt,
      input.timer.pausedAt,
      input.timer.pausedMs,
      input.timer.endedAt,
      now,
      ...(eq !== undefined ? [eq?.id ?? null, eq?.name ?? null] : []),
      id,
      userId,
      input.baseRevision,
      r.status,
    )
    .run();
  if (!res.meta.changes) await conflict(env, userId, id);
  return getCardio(env, userId, id);
}

export async function finishCardio(env: Env, userId: string, id: string, input: { requestId: string; baseRevision: number }, now: number) {
  const r = await getRow(env, userId, id);
  if (!live(r)) throw new HttpError(404, 'not_found', '有氧记录不存在或已删除');
  // Repeated finish (retry, double tap, second device) is a no-op.
  if (r.status === 'completed') return { cardio: await getCardio(env, userId, id), alreadyFinished: true };
  if (r.revision !== input.baseRevision) await conflict(env, userId, id);
  if (r.started_at !== null && r.ended_at === null) throw new HttpError(422, 'timer_running', '请先结束计时');
  if (r.active_seconds <= 0) throw new HttpError(422, 'no_active_time', '实际运动时长必须大于 0 才能完成');
  const token = crypto.randomUUID();
  const stmts = [
    env.DB.prepare(
      `UPDATE cardio_sessions SET status = 'completed', finish_request_id = ?, revision = revision + 1, write_token = ?, updated_at = ?
       WHERE id = ? AND user_id = ? AND status = 'draft' AND revision = ? AND deleted_at IS NULL`,
    ).bind(input.requestId, token, now, id, userId, input.baseRevision),
  ];
  if (r.strength_session_id) {
    stmts.push(
      env.DB.prepare(
        `UPDATE cardio_offers SET status = 'done', updated_at = ? WHERE strength_session_id = ? AND user_id = ?
         AND EXISTS (SELECT 1 FROM cardio_sessions WHERE id = ? AND write_token = ?)`,
      ).bind(now, r.strength_session_id, userId, id, token),
    );
  }
  const res = await env.DB.batch(stmts);
  if (!res[0].meta.changes) {
    const again = await getRow(env, userId, id);
    if (again?.status === 'completed') return { cardio: await getCardio(env, userId, id), alreadyFinished: true };
    await conflict(env, userId, id);
  }
  return { cardio: await getCardio(env, userId, id), alreadyFinished: false };
}

export async function discardCardio(env: Env, userId: string, id: string, now: number) {
  const r = await env.DB.prepare("UPDATE cardio_sessions SET status = 'discarded', revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'draft'")
    .bind(now, id, userId)
    .run();
  if (r.meta.changes) return;
  const s = await getRow(env, userId, id);
  if (!s) throw new HttpError(404, 'not_found', '有氧记录不存在');
  if (s.status !== 'discarded') throw new HttpError(409, 'not_draft', '只能放弃未完成的有氧');
}

/** Soft delete. Never touches the strength session; the linked offer goes back to pending if nothing else is done. */
export async function deleteCardio(env: Env, userId: string, id: string, now: number) {
  const s = await getRow(env, userId, id);
  if (!s || s.status === 'discarded') throw new HttpError(404, 'not_found', '有氧记录不存在');
  if (s.status === 'draft') throw new HttpError(409, 'not_completed', '未完成的有氧请使用「放弃」');
  if (s.deleted_at !== null) return; // idempotent
  const stmts = [env.DB.prepare('UPDATE cardio_sessions SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL').bind(now, now, id, userId)];
  if (s.strength_session_id) stmts.push(recomputeOffer(env, userId, s.strength_session_id, now));
  await env.DB.batch(stmts);
}

type SummaryRow = { id: string; type: CardioType; local_date: string; started_at: number | null; created_at: number; is_backfill: number; strength_session_id: string | null; active_seconds: number; distance_m: number | null };

async function listCardioWhere(env: Env, userId: string, where: string, args: unknown[]) {
  const r = await env.DB.prepare(
    `SELECT c.id, c.type, c.local_date, c.started_at, c.created_at, c.is_backfill, c.strength_session_id, c.active_seconds, c.distance_m
     FROM cardio_sessions c WHERE c.user_id = ? AND c.status = 'completed' AND c.deleted_at IS NULL AND ${where}
     ORDER BY c.local_date DESC, COALESCE(c.started_at, c.created_at) DESC, c.id DESC LIMIT 400`,
  )
    .bind(userId, ...args)
    .all<SummaryRow>();
  return r.results.map((x) => ({
    id: x.id,
    type: x.type,
    localDate: x.local_date,
    startedAt: x.started_at,
    createdAt: x.created_at,
    isBackfill: bool(x.is_backfill),
    strengthSessionId: x.strength_session_id,
    activeSeconds: x.active_seconds,
    distanceKm: x.distance_m === null ? null : x.distance_m / 1000,
    ...cardioMetrics(x.type, x.active_seconds, x.distance_m),
  }));
}

export const listCardio = (env: Env, userId: string, from: string, to: string) => listCardioWhere(env, userId, 'c.local_date BETWEEN ? AND ?', [from, to]);
