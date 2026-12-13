// Types of /api/v1/analytics responses. Every number is computed by the server; the UI only formats.
import { todayLocal } from './date';

export type Kind = 'load' | 'level' | 'bodyweight' | 'assisted' | 'duration';
export type Unit = 'kg' | 'level' | 'assist_kg' | 'reps' | 'sec';
export type LoadConfig = 'pair' | 'single' | 'unilateral';

export type Series = {
  key: string;
  exerciseId: string;
  name: string;
  equipment: string | null;
  weightMode: string;
  scale: string;
  kind: Kind;
  unit: Unit;
  loadConfig: LoadConfig;
  e1rm: boolean;
  sessions: number;
  lastDate: string;
  reps: number[];
};

export type Change = { baseline: number; latest: number; abs: number; pct: number | null; points: number } | null;
export type Pr = { value: number; reps: number | null; sessionId: string; localDate: string; baseline: boolean };

export type StrengthPoint = {
  sessionId: string;
  localDate: string;
  startedAt: number;
  equipment: string | null;
  top: { value: number; reps: number } | null;
  atReps: number | null;
  volumeKg: number | null;
  e1rmKg: number | null;
  sets: number;
  incompleteSets: number;
  reps: number;
  detail: { value: number | null; reps: number; mult: number }[];
};

export type StrengthSeries = {
  key: string;
  name: string;
  kind: Kind;
  unit: Unit;
  loadConfig: LoadConfig;
  side: 'none' | 'left' | 'right';
  e1rmEligible: boolean;
  points: StrengthPoint[];
  change: { top: Change; atReps: Change; volumeKg: Change; e1rmKg: Change };
  prs: {
    maxValue: Pr | null;
    e1rmKg: Pr | null;
    repsAtValue: Pr[];
    valueAtReps: Pr[];
    events: { kind: 'max_value' | 'reps_at_value' | 'value_at_reps' | 'e1rm'; sessionId: string; localDate: string; value: number; reps: number | null; previous: number | null }[];
  };
};

export type PeriodStats = {
  key: string;
  strengthSessions: number;
  cardioSessions: number;
  trainingDays: number;
  strengthSets: number;
  incompleteSets: number;
  strengthDurationSec: number;
  sessionsWithoutDuration: number;
  cardioActiveSec: number;
  roughVolumeKg: number;
};
export type Totals = Omit<PeriodStats, 'key'> & { machineInVolume: boolean };
export type Overview = {
  period: 'week' | 'month';
  range: { from: string; to: string };
  periods: PeriodStats[];
  totals: Totals;
  muscles: { primary: { name: string; sets: number }[]; secondary: { name: string; sets: number }[] };
  planDays: { name: string; count: number }[];
};

export type CardioTotals = { sessions: number; activeSec: number; distanceM: number; distanceKnown: number; validDistance: number; avgSpeedKmh: number | null; avgPaceSecPerKm: number | null };
export type CardioGroup = {
  type: string;
  equipment: string | null;
  totals: CardioTotals;
  periods: (CardioTotals & { key: string })[];
  sessions: {
    id: string;
    localDate: string;
    startedAt: number | null;
    activeSeconds: number;
    targetSeconds: number | null;
    distanceKm: number | null;
    speedKmh: number | null;
    paceSecPerKm: number | null;
    inclinePercent: number | null;
    resistance: number | null;
    avgHr: number | null;
    linkedStrength: boolean;
  }[];
};
export type CardioAnalytics = { period: 'week' | 'month'; range: { from: string; to: string }; thisWeek: CardioTotals & { weekStart: string }; totals: CardioTotals; groups: CardioGroup[] };

export type HomeAnalytics = {
  weekStart: string;
  week: Totals;
  focus: { key: string; name: string | null; unit: Unit | null; kind: Kind | null; loadConfig: LoadConfig | null; side: string | null; points: { localDate: string; sessionId: string; value: number | null; reps: number | null }[] } | null;
};

// ---- Ranges ---------------------------------------------------------------------------------------
export const RANGES = [
  { value: '30', label: '30 天' },
  { value: '90', label: '90 天' },
  { value: '180', label: '180 天' },
  { value: '365', label: '1 年' },
  { value: 'all', label: '全部' },
] as const;
export type RangeValue = (typeof RANGES)[number]['value'];

/** Local-date range for "last N days" (inclusive of today); 'all' = no lower bound. */
export function rangeDates(r: RangeValue): { from?: string; to: string } {
  const to = todayLocal();
  if (r === 'all') return { to };
  const [y, m, d] = to.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 1, d) - (Number(r) - 1) * 86400000).toISOString().slice(0, 10);
  return { from, to };
}
export const query = (o: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(o).filter((e): e is [string, string | number] => e[1] !== undefined).map(([k, v]) => [k, String(v)])).toString();

// ---- Formatting -------------------------------------------------------------------------------------
const fmtNum = (v: number, digits = 1) => (Number.isInteger(v) ? String(v) : v.toFixed(digits).replace(/\.?0+$/, ''));
export function fmtValue(v: number | null, unit: Unit | null): string {
  if (v === null || unit === null) return '—';
  if (unit === 'kg') return `${fmtNum(v)} kg`;
  if (unit === 'assist_kg') return `辅助 ${fmtNum(v)} kg`;
  if (unit === 'level') return `${v} 档`;
  if (unit === 'sec') return `${v} 秒`;
  return `${v} 次`;
}
export const unitLabel = (u: Unit) => (u === 'kg' ? 'kg' : u === 'level' ? '档' : u === 'assist_kg' ? '辅助 kg' : u === 'sec' ? '秒' : '次');
/** Units whose top value is itself the count (no "× reps" suffix). */
export const countUnit = (u: Unit) => u === 'reps' || u === 'sec';
export const configLabel = (s: Pick<Series, 'loadConfig' | 'weightMode'>) =>
  s.loadConfig === 'unilateral' ? '单侧（左右分开）' : s.weightMode === 'dumbbell_each' ? (s.loadConfig === 'pair' ? '双哑铃（每只重量）' : '单只哑铃') : null;
export const seriesLabel = (s: Series) => [s.name, s.equipment, configLabel(s), s.kind === 'level' ? '档位' : null].filter(Boolean).join(' · ');

export function fmtChange(c: Change, unit: Unit | 'kg'): string {
  if (!c) return '—';
  const sign = c.abs > 0 ? '+' : c.abs < 0 ? '−' : '±';
  const abs = Math.abs(Math.round(c.abs * 10) / 10);
  const u = unit === 'kg' || unit === 'assist_kg' ? ' kg' : unit === 'level' ? ' 档' : unit === 'sec' ? ' 秒' : ' 次';
  const pct = c.pct === null ? 'N/A' : `${c.pct > 0 ? '+' : ''}${c.pct}%`;
  return `${sign}${fmtNum(abs)}${u}（${pct}）`;
}
export function fmtMinutes(sec: number): string {
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分` : `${m} 分钟`;
}
export const fmtKm = (m: number) => `${fmtNum(m / 1000, 2)} km`;
export const fmtPace = (s: number | null) => (s === null ? '—' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} /km`);
export const shortDate = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
/** Chart x position: the local date at UTC midnight; same-day sessions get a small offset so both stay visible. */
export const dayMs = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
export const fmtAxisDate = (ms: number) => {
  const dt = new Date(ms);
  return `${dt.getUTCMonth() + 1}/${dt.getUTCDate()}`;
};
