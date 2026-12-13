// Types mirror backend/src/cardio/schemas.ts (the OpenAPI contract at /api/v1/openapi.json).
export type CardioType = 'treadmill_run' | 'treadmill_walk' | 'cycle' | 'outdoor_walk';
export type CardioTimer = { startedAt: number | null; pausedAt: number | null; pausedMs: number; endedAt: number | null };

export type Cardio = {
  id: string;
  status: 'draft' | 'completed' | 'discarded';
  revision: number;
  strengthSessionId: string | null;
  strength: { id: string; dayName: string | null; localDate: string } | null;
  equipmentName: string | null;
  isBackfill: boolean;
  timezone: string;
  createdAt: number;
  type: CardioType;
  localDate: string;
  targetSeconds: number | null;
  activeSeconds: number;
  distanceKm: number | null;
  inclinePercent: number | null;
  resistance: number | null;
  avgHr: number | null;
  deviceKcal: number | null;
  effort: number | null;
  machineNo: string | null;
  notes: string | null;
  timer: CardioTimer;
  speedKmh: number | null;
  paceSecPerKm: number | null;
};
export type CardioSummary = {
  id: string;
  type: CardioType;
  localDate: string;
  startedAt: number | null;
  createdAt: number;
  isBackfill: boolean;
  strengthSessionId: string | null;
  activeSeconds: number;
  distanceKm: number | null;
  speedKmh: number | null;
  paceSecPerKm: number | null;
};
export type CardioOffer = {
  id: string;
  strengthSessionId: string;
  status: 'pending' | 'skipped' | 'done';
  targetSeconds: number;
  cardioType: CardioType;
  strengthLocalDate: string;
  strengthDayName: string | null;
};
export type CardioHome = { draft: Cardio | null; pendingOffer: CardioOffer | null; targetSeconds: number };
export type StrengthCardio = { offer: CardioOffer | null; sessions: CardioSummary[] };

export const CARDIO_TYPES: { value: CardioType; label: string }[] = [
  { value: 'treadmill_run', label: '跑步机慢跑' },
  { value: 'treadmill_walk', label: '跑步机坡度快走' },
  { value: 'cycle', label: '固定自行车' },
  { value: 'outdoor_walk', label: '散步 / 户外步行' },
];
export const typeLabel = (t: CardioType) => CARDIO_TYPES.find((x) => x.value === t)?.label ?? t;
export const isTreadmill = (t: CardioType) => t === 'treadmill_run' || t === 'treadmill_walk';

/** Active time from absolute timestamps minus pauses (never counts ticks, so background tabs stay right). */
export function activeMs(t: CardioTimer, now: number): number {
  if (t.startedAt === null) return 0;
  return Math.max(0, (t.endedAt ?? t.pausedAt ?? now) - t.startedAt - t.pausedMs);
}
export type TimerState = 'idle' | 'running' | 'paused' | 'stopped';
export function timerState(t: CardioTimer): TimerState {
  if (t.startedAt === null) return 'idle';
  if (t.endedAt !== null) return 'stopped';
  return t.pausedAt !== null ? 'paused' : 'running';
}
export const timerStart = (now: number): CardioTimer => ({ startedAt: now, pausedAt: null, pausedMs: 0, endedAt: null });
export const timerPause = (t: CardioTimer, now: number): CardioTimer => ({ ...t, pausedAt: now });
export const timerResume = (t: CardioTimer, now: number): CardioTimer =>
  t.pausedAt !== null ? { ...t, pausedMs: t.pausedMs + Math.max(0, now - t.pausedAt), pausedAt: null } : t.endedAt !== null ? { ...t, pausedMs: t.pausedMs + Math.max(0, now - t.endedAt), endedAt: null } : t;
export const timerStop = (t: CardioTimer, now: number): CardioTimer => (t.pausedAt !== null ? { ...t, endedAt: t.pausedAt, pausedAt: null } : { ...t, endedAt: now });

/** 1800 → "30:00", 3725 → "1:02:05". */
export function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
/** 450 → "7:30 /km". */
export const fmtPace = (sec: number | null) => (sec === null ? null : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} /km`);
export const fmtSpeed = (v: number | null) => (v === null ? null : `${v.toFixed(1)} km/h`);
export const fmtKm = (v: number | null) => (v === null ? null : `${Math.round(v * 1000) / 1000} km`);

/** Body for PUT /cardio/:id (full replacement). activeSeconds is always sent explicitly from the client. */
export function toCardioBody(c: Cardio, baseRevision: number) {
  return {
    baseRevision,
    type: c.type,
    localDate: c.localDate,
    targetSeconds: c.targetSeconds,
    activeSeconds: c.activeSeconds,
    distanceKm: c.distanceKm,
    inclinePercent: isTreadmill(c.type) ? c.inclinePercent : null,
    resistance: c.type === 'cycle' ? c.resistance : null,
    avgHr: c.avgHr,
    deviceKcal: c.deviceKcal,
    effort: c.effort,
    machineNo: c.machineNo,
    notes: c.notes,
    timer: c.timer,
  };
}

export const SAFETY_NOTE = '以能交谈的中等强度为主。若不适或恢复不足，降低强度或停止；出现胸痛、明显头晕等应立即停止，并视情况就医。';
