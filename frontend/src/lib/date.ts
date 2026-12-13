export const APP_TIMEZONE = 'Asia/Singapore';

export function formatLongDate(d: Date): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(d);
}

export function formatDateTime(d: Date): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

/** Today as YYYY-MM-DD in the app timezone. */
export function todayLocal(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function formatTime(ms: number): string {
  return new Intl.DateTimeFormat('zh-CN', { timeZone: APP_TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
}

/** "2026-12-13" → "12月13日 周日" (date-only, no timezone shift). */
export function formatLocalDate(d: string): string {
  const [y, m, day] = d.split('-').map(Number);
  const wd = '日一二三四五六'[new Date(Date.UTC(y, m - 1, day)).getUTCDay()];
  return `${m}月${day}日 周${wd}`;
}
