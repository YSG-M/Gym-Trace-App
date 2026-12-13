// S03 analytics: loads valid records and runs the single metric implementation in ./compute.
// Nothing here is cached or persisted as fact (PRs included): every read recomputes from history.
import type { Env } from '../env';
import { cardioMetrics } from '../cardio/service';
import { HttpError, localDateOf, userTimezone } from '../training/service';
import {
  addDays,
  bestAtReps,
  bestE1rmG,
  bySession,
  cardioTotals,
  change,
  computePrs,
  E1RM_CODES,
  kindOf,
  loadConfigOf,
  periodOf,
  periodRange,
  seriesKey,
  setCounts,
  topSet,
  volumeG,
  weekStart,
  type Kind,
  type LoadConfig,
  valueOf,
  type SetRec,
  type Side,
  type WeightMode,
} from './compute';

const VALID = `s.user_id = ?1 AND s.status = 'completed' AND s.deleted_at IS NULL AND we.skipped = 0 AND ws.set_type = 'working' AND ws.status = 'completed'`;
const ORDER = 'ORDER BY s.local_date, s.started_at, s.id, we.position, ws.set_index, ws.side, ws.id';

type Row = {
  sid: string;
  local_date: string;
  started_at: number;
  ended_at: number | null;
  is_backfill: number;
  day_name: string | null;
  plan_day_id: string | null;
  we_id: string;
  exercise_id: string;
  code: string | null;
  name: string;
  weight_mode: WeightMode;
  scale: string;
  comparison_key: string;
  equipment_snapshot: string;
  primary_muscles: string;
  secondary_muscles: string | null;
  group_id: string;
  side: Side;
  weight_g: number | null;
  level: number | null;
  assist_g: number | null;
  reps: number | null;
  load_multiplier: number;
  measure: string;
  duration_sec: number | null;
};

const SELECT = `SELECT s.id AS sid, s.local_date, s.started_at, s.ended_at, s.is_backfill, s.day_name, s.plan_day_id,
  we.id AS we_id, we.exercise_id, e.code, we.name, we.weight_mode, we.scale, we.comparison_key, we.equipment_snapshot,
  we.primary_muscles, e.secondary_muscles, ws.group_id, ws.side, ws.weight_g, ws.level, ws.assist_g, ws.reps, ws.load_multiplier,
  we.measure, ws.duration_sec
  FROM workout_sets ws
  JOIN workout_exercises we ON we.id = ws.workout_exercise_id
  JOIN workout_sessions s ON s.id = ws.session_id
  LEFT JOIN exercises e ON e.id = we.exercise_id`;

const parseArr = (s: string | null): string[] => {
  try {
    const v = JSON.parse(s ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const equipName = (snap: string): string | null => {
  try {
    const v = JSON.parse(snap) as { name?: string; machineNo?: string | null; handle?: string | null } | null;
    if (!v?.name) return null;
    return [v.name, v.machineNo ? `#${v.machineNo}` : null, v.handle].filter(Boolean).join(' · ');
  } catch {
    return null;
  }
};
const toSet = (r: Row): SetRec => ({
  sessionId: r.sid,
  localDate: r.local_date,
  startedAt: r.started_at,
  groupId: r.group_id,
  side: r.side,
  weightG: r.weight_g,
  level: r.level,
  assistG: r.assist_g,
  reps: r.reps ?? 0,
  mult: r.load_multiplier,
  durationSec: r.duration_sec,
});
/** Output scaling: grams → kg with 0.1 kg precision only at the very end. */
const out = (kind: Kind, v: number | null) => (v === null ? null : kind === 'load' || kind === 'assisted' ? Math.round(v / 100) / 10 : v);
const kgOut = (g: number | null) => (g === null ? null : Math.round(g / 100) / 10);
const unitOf = (kind: Kind): 'kg' | 'level' | 'assist_kg' | 'reps' | 'sec' =>
  kind === 'load' ? 'kg' : kind === 'level' ? 'level' : kind === 'assisted' ? 'assist_kg' : kind === 'duration' ? 'sec' : 'reps';

async function today(env: Env, userId: string, now: number) {
  return localDateOf(now, await userTimezone(env, userId));
}

// ---- Strength series list ---------------------------------------------------------------------
export async function listSeries(env: Env, userId: string) {
  const r = await env.DB.prepare(`${SELECT} WHERE ${VALID} ${ORDER}`).bind(userId).all<Row>();
  const map = new Map<string, { key: string; exerciseId: string; name: string; equipment: string | null; weightMode: WeightMode; scale: string; kind: Kind; loadConfig: LoadConfig; e1rm: boolean; sessions: Set<string>; lastDate: string; reps: Set<number> }>();
  for (const x of r.results) {
    const cfg = loadConfigOf({ side: x.side, mult: x.load_multiplier });
    const key = seriesKey(x.comparison_key, cfg);
    const kind = kindOf(x.weight_mode, x.scale, x.measure);
    let s = map.get(key);
    if (!s) {
      s = { key, exerciseId: x.exercise_id, name: x.name, equipment: equipName(x.equipment_snapshot), weightMode: x.weight_mode, scale: x.scale, kind, loadConfig: cfg, e1rm: kind === 'load' && E1RM_CODES.has(x.code ?? ''), sessions: new Set(), lastDate: x.local_date, reps: new Set() };
      map.set(key, s);
    }
    s.sessions.add(x.sid);
    s.lastDate = x.local_date;
    s.name = x.name; // latest snapshot name
    if (x.reps) s.reps.add(x.reps);
  }
  return [...map.values()]
    .map((s) => ({ ...s, unit: unitOf(s.kind), sessions: s.sessions.size, reps: [...s.reps].sort((a, b) => a - b) }))
    .sort((a, b) => (a.lastDate === b.lastDate ? a.name.localeCompare(b.name) : a.lastDate < b.lastDate ? 1 : -1));
}

// ---- One strength series ------------------------------------------------------------------------
export async function strengthSeries(env: Env, userId: string, q: { key: string; side?: 'left' | 'right'; from?: string; to?: string; reps?: number }) {
  const hash = q.key.lastIndexOf('#');
  const cmp = hash > 0 ? q.key.slice(0, hash) : '';
  const cfg = q.key.slice(hash + 1) as LoadConfig;
  if (!cmp || !['pair', 'single', 'unilateral'].includes(cfg)) throw new HttpError(400, 'invalid_series', '曲线参数无效');
  // Full history of this comparison key (PRs need it all); the range only filters the points.
  const r = await env.DB.prepare(`${SELECT} WHERE ${VALID} AND we.user_id = ?1 AND we.comparison_key = ?2 ${ORDER}`).bind(userId, cmp).all<Row>();
  const rows = r.results.filter((x) => loadConfigOf({ side: x.side, mult: x.load_multiplier }) === cfg);
  if (rows.length === 0) throw new HttpError(404, 'not_found', '没有这条曲线的记录');
  const first = rows[rows.length - 1];
  const kind = kindOf(first.weight_mode, first.scale, first.measure);
  const eligible = kind === 'load' && E1RM_CODES.has(first.code ?? '');
  const unilateral = cfg === 'unilateral';
  const side: Side = unilateral ? (q.side ?? 'left') : 'none';

  const all = rows.map(toSet);
  const sessionsAll = bySession(all);
  const equipBySession = new Map(rows.map((x) => [x.sid, equipName(x.equipment_snapshot)]));
  // Per-side metrics use only that side; volume and set counts use the whole series in the session.
  const sideSessions = bySession(all.filter((s) => s.side === side));
  const prs = computePrs(kind, eligible, sideSessions);

  const inRange = (d: string) => (!q.from || d >= q.from) && (!q.to || d <= q.to);
  const points = sessionsAll
    .filter((s) => inRange(s.localDate))
    .map((ses) => {
      const sideSets = ses.sets.filter((s) => s.side === side);
      const top = topSet(kind, sideSets);
      const counts = setCounts(ses.sets);
      return {
        sessionId: ses.sessionId,
        localDate: ses.localDate,
        startedAt: ses.startedAt,
        equipment: equipBySession.get(ses.sessionId) ?? null,
        top: top ? { value: out(kind, top.value)!, reps: top.reps } : null,
        atReps: q.reps ? out(kind, bestAtReps(kind, sideSets, q.reps)) : null,
        volumeKg: kgOut(volumeG(kind, ses.sets)),
        e1rmKg: kgOut(bestE1rmG(kind, eligible, sideSets)),
        sets: counts.sets,
        incompleteSets: counts.incomplete,
        reps: ses.sets.reduce((a, s) => a + s.reps, 0),
        detail: sideSets.map((s) => ({ value: kind === 'bodyweight' ? null : out(kind, valueOf(kind, s)), reps: s.reps, mult: s.mult })),
      };
    });
  const pr = (p: { value: number; reps: number | null; sessionId: string; localDate: string; baseline: boolean } | null, conv: (v: number) => number | null) =>
    p ? { ...p, value: conv(p.value)! } : null;
  const valueConv = (v: number) => out(kind, v);
  return {
    key: q.key,
    exerciseId: first.exercise_id,
    name: first.name,
    weightMode: first.weight_mode,
    scale: first.scale,
    kind,
    unit: unitOf(kind),
    loadConfig: cfg,
    side,
    e1rmEligible: eligible,
    range: { from: q.from ?? null, to: q.to ?? null },
    points,
    change: {
      top: change(points.map((p) => p.top?.value ?? null)),
      atReps: q.reps ? change(points.map((p) => p.atReps)) : null,
      volumeKg: kind === 'load' ? change(points.map((p) => p.volumeKg)) : null,
      e1rmKg: eligible ? change(points.map((p) => p.e1rmKg)) : null,
    },
    prs: {
      maxValue: pr(prs.maxValue, valueConv),
      e1rmKg: pr(prs.e1rm, kgOut),
      repsAtValue: prs.repsAtValue.map((p) => ({ ...p, value: valueConv(p.value)! })),
      valueAtReps: prs.valueAtReps.map((p) => ({ ...p, value: valueConv(p.value)! })),
      events: prs.events
        .filter((e) => !e.baseline)
        .reverse()
        .slice(0, 50)
        .map((e) => {
          // reps_at_value: value is the load, previous is the old best rep count. Otherwise both are loads.
          const conv = e.kind === 'e1rm' ? kgOut : valueConv;
          const prev = e.previous === null ? null : e.kind === 'reps_at_value' ? e.previous : conv(e.previous);
          return { kind: e.kind, sessionId: e.sessionId, localDate: e.localDate, value: conv(e.value)!, reps: e.reps, previous: prev };
        }),
    },
  };
}

// ---- Weekly / monthly overview ------------------------------------------------------------------
type CardioRow = {
  id: string;
  type: 'treadmill_run' | 'treadmill_walk' | 'cycle' | 'outdoor_walk';
  equipment_name: string | null;
  machine_no: string | null;
  local_date: string;
  started_at: number | null;
  created_at: number;
  active_seconds: number;
  distance_m: number | null;
  target_seconds: number | null;
  incline_percent: number | null;
  resistance: number | null;
  avg_hr: number | null;
  strength_session_id: string | null;
};
async function cardioRows(env: Env, userId: string, from: string | undefined, to: string) {
  const r = await env.DB.prepare(
    `SELECT id, type, equipment_name, machine_no, local_date, started_at, created_at, active_seconds, distance_m, target_seconds,
            incline_percent, resistance, avg_hr, strength_session_id
     FROM cardio_sessions WHERE user_id = ? AND status = 'completed' AND deleted_at IS NULL AND local_date >= ? AND local_date <= ?
     ORDER BY local_date, COALESCE(started_at, created_at), id`,
  )
    .bind(userId, from ?? '0000-00-00', to)
    .all<CardioRow>();
  return r.results;
}
type SessionRow = { id: string; local_date: string; started_at: number; ended_at: number | null; is_backfill: number; day_name: string | null; plan_day_id: string | null };
async function strengthSessions(env: Env, userId: string, from: string | undefined, to: string) {
  const r = await env.DB.prepare(
    `SELECT id, local_date, started_at, ended_at, is_backfill, day_name, plan_day_id FROM workout_sessions
     WHERE user_id = ? AND status = 'completed' AND deleted_at IS NULL AND local_date >= ? AND local_date <= ?
     ORDER BY local_date, started_at, id`,
  )
    .bind(userId, from ?? '0000-00-00', to)
    .all<SessionRow>();
  return r.results;
}

function emptyPeriod(key: string) {
  return {
    key,
    strengthSessions: 0,
    cardioSessions: 0,
    trainingDays: 0,
    strengthSets: 0,
    incompleteSets: 0,
    strengthDurationSec: 0,
    sessionsWithoutDuration: 0,
    cardioActiveSec: 0,
    roughVolumeKg: 0,
    _days: new Set<string>(),
    _volumeG: 0,
  };
}

export async function overview(env: Env, userId: string, q: { from?: string; to?: string; period: 'week' | 'month' }, now: number) {
  const to = q.to ?? (await today(env, userId, now));
  const [sessions, setsR, cardio] = await Promise.all([
    strengthSessions(env, userId, q.from, to),
    env.DB.prepare(`${SELECT} WHERE ${VALID} AND s.local_date >= ?2 AND s.local_date <= ?3 ${ORDER}`).bind(userId, q.from ?? '0000-00-00', to).all<Row>(),
    cardioRows(env, userId, q.from, to),
  ]);
  const firstDate = [sessions[0]?.local_date, cardio[0]?.local_date].filter(Boolean).sort()[0];
  const from = q.from ?? firstDate ?? to;
  const periods = new Map(periodRange(from, to, q.period).map((k) => [k, emptyPeriod(k)]));
  const P = (d: string) => {
    const k = periodOf(d, q.period);
    let p = periods.get(k);
    if (!p) periods.set(k, (p = emptyPeriod(k)));
    return p;
  };

  const planDays = new Map<string, number>();
  for (const s of sessions) {
    const p = P(s.local_date);
    p.strengthSessions++;
    p._days.add(s.local_date);
    // Backfilled workouts have no real duration.
    if (!s.is_backfill && s.ended_at !== null && s.ended_at > s.started_at) p.strengthDurationSec += Math.round((s.ended_at - s.started_at) / 1000);
    else p.sessionsWithoutDuration++;
    if (s.plan_day_id && s.day_name) planDays.set(s.day_name, (planDays.get(s.day_name) ?? 0) + 1);
  }
  for (const c of cardio) {
    const p = P(c.local_date);
    p.cardioSessions++;
    p.cardioActiveSec += c.active_seconds;
    p._days.add(c.local_date);
  }

  // Sets / volume / muscles per workout-exercise row.
  const byWe = new Map<string, Row[]>();
  for (const x of setsR.results) {
    const a = byWe.get(x.we_id) ?? [];
    a.push(x);
    byWe.set(x.we_id, a);
  }
  const primary = new Map<string, number>();
  const secondary = new Map<string, number>();
  let machineInVolume = false;
  for (const rows of byWe.values()) {
    const x = rows[0];
    const kind = kindOf(x.weight_mode, x.scale, x.measure);
    const sets = rows.map(toSet);
    const counts = setCounts(sets);
    const p = P(x.local_date);
    p.strengthSets += counts.sets;
    p.incompleteSets += counts.incomplete;
    const v = volumeG(kind, sets);
    if (v !== null) {
      p._volumeG += v;
      if (x.weight_mode === 'machine_display' && v > 0) machineInVolume = true;
    }
    for (const m of parseArr(x.primary_muscles)) primary.set(m, (primary.get(m) ?? 0) + counts.sets);
    for (const m of parseArr(x.secondary_muscles)) secondary.set(m, (secondary.get(m) ?? 0) + counts.sets);
  }

  const list = [...periods.values()]
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map(({ _days, _volumeG, ...p }) => ({ ...p, trainingDays: _days.size, roughVolumeKg: Math.round(_volumeG / 1000) }));
  const sum = (k: keyof (typeof list)[number]) => list.reduce((a, p) => a + (p[k] as number), 0);
  const allDays = new Set([...sessions.map((s) => s.local_date), ...cardio.map((c) => c.local_date)]);
  const sortMap = (m: Map<string, number>) => [...m.entries()].map(([name, sets]) => ({ name, sets })).sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name));
  return {
    period: q.period,
    range: { from, to },
    periods: list,
    totals: {
      strengthSessions: sum('strengthSessions'),
      cardioSessions: sum('cardioSessions'),
      trainingDays: allDays.size,
      strengthSets: sum('strengthSets'),
      incompleteSets: sum('incompleteSets'),
      strengthDurationSec: sum('strengthDurationSec'),
      sessionsWithoutDuration: sum('sessionsWithoutDuration'),
      cardioActiveSec: sum('cardioActiveSec'),
      roughVolumeKg: sum('roughVolumeKg'),
      machineInVolume,
    },
    muscles: { primary: sortMap(primary), secondary: sortMap(secondary) },
    planDays: [...planDays.entries()].map(([name, count]) => ({ name, count })),
  };
}

// ---- Cardio --------------------------------------------------------------------------------------
export async function cardioAnalytics(env: Env, userId: string, q: { from?: string; to?: string; period: 'week' | 'month' }, now: number) {
  const t = await today(env, userId, now);
  const to = q.to ?? t;
  const rows = await cardioRows(env, userId, q.from, to);
  const groups = new Map<string, { type: CardioRow['type']; equipment: string | null; rows: CardioRow[] }>();
  for (const r of rows) {
    const equipment = r.equipment_name ? [r.equipment_name, r.machine_no ? `#${r.machine_no}` : null].filter(Boolean).join(' ') : null;
    const k = `${r.type}|${equipment ?? ''}`;
    const g = groups.get(k) ?? { type: r.type, equipment, rows: [] };
    g.rows.push(r);
    groups.set(k, g);
  }
  const rec = (r: CardioRow) => ({ activeSeconds: r.active_seconds, distanceM: r.distance_m });
  const from = q.from ?? rows[0]?.local_date ?? to;
  const week = weekStart(t);
  const thisWeek = (await cardioRows(env, userId, week, addDays(week, 6))).map(rec);
  return {
    period: q.period,
    range: { from, to },
    thisWeek: { weekStart: week, ...cardioTotals(thisWeek) },
    totals: cardioTotals(rows.map(rec)),
    groups: [...groups.values()].map((g) => {
      const byPeriod = new Map<string, CardioRow[]>();
      for (const r of g.rows) {
        const k = periodOf(r.local_date, q.period);
        byPeriod.set(k, [...(byPeriod.get(k) ?? []), r]);
      }
      return {
        type: g.type,
        equipment: g.equipment,
        totals: cardioTotals(g.rows.map(rec)),
        periods: periodRange(from, to, q.period).map((k) => ({ key: k, ...cardioTotals((byPeriod.get(k) ?? []).map(rec)) })),
        sessions: g.rows.map((r) => ({
          id: r.id,
          localDate: r.local_date,
          startedAt: r.started_at,
          activeSeconds: r.active_seconds,
          targetSeconds: r.target_seconds,
          distanceKm: r.distance_m === null ? null : r.distance_m / 1000,
          ...cardioMetrics(r.type, r.active_seconds, r.distance_m === 0 ? null : r.distance_m),
          inclinePercent: r.incline_percent,
          resistance: r.resistance,
          avgHr: r.avg_hr,
          linkedStrength: r.strength_session_id !== null,
        })),
      };
    }),
  };
}

// ---- Home ------------------------------------------------------------------------------------------
export async function focusSetting(env: Env, userId: string): Promise<string | null> {
  const r = await env.DB.prepare('SELECT focus_series AS f FROM user_settings WHERE user_id = ?').bind(userId).first<{ f: string | null }>();
  return r?.f ?? null;
}
export async function setFocus(env: Env, userId: string, key: string | null, now: number) {
  await env.DB.prepare(
    `INSERT INTO user_settings (user_id, timezone, focus_series, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET focus_series = excluded.focus_series, updated_at = excluded.updated_at`,
  )
    .bind(userId, env.APP_TIMEZONE || 'Asia/Singapore', key, now)
    .run();
}

export async function home(env: Env, userId: string, now: number) {
  const t = await today(env, userId, now);
  const week = weekStart(t);
  const [ov, focusKey] = await Promise.all([overview(env, userId, { from: week, to: addDays(week, 6), period: 'week' }, now), focusSetting(env, userId)]);
  let focus = null;
  if (focusKey) {
    try {
      const s = await strengthSeries(env, userId, { key: focusKey, from: addDays(t, -89), to: t });
      focus = { key: s.key, name: s.name, unit: s.unit, kind: s.kind, loadConfig: s.loadConfig, side: s.side, points: s.points.map((p) => ({ localDate: p.localDate, sessionId: p.sessionId, value: p.top?.value ?? null, reps: p.top?.reps ?? null })) };
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 404)) throw e;
      focus = { key: focusKey, name: null, unit: null, kind: null, loadConfig: null, side: null, points: [] };
    }
  }
  return { weekStart: week, week: ov.totals, focus };
}
