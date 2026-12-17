import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as baseEnv } from 'cloudflare:workers';
import app from '../src/index';
import type { Env } from '../src/env';

export const ORIGIN = 'http://localhost';
export const env = baseEnv;

export type Opts = { method?: string; body?: unknown; cookie?: string; csrf?: string; origin?: string | null; epoch?: number; raw?: string };

export async function call(path: string, o: Opts = {}) {
  const method = o.method ?? 'GET';
  const headers = new Headers();
  if (o.body !== undefined || o.raw !== undefined) headers.set('Content-Type', 'application/json');
  if (o.cookie) headers.set('Cookie', o.cookie);
  if (o.csrf) headers.set('X-CSRF-Token', o.csrf);
  if (o.epoch !== undefined) headers.set('X-Data-Epoch', String(o.epoch));
  const origin = o.origin === undefined ? (method === 'GET' ? null : ORIGIN) : o.origin;
  if (origin) headers.set('Origin', origin);
  headers.set('CF-Connecting-IP', '203.0.113.9');
  const req = new Request(ORIGIN + path, { method, headers, body: o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)) });
  const ctx = createExecutionContext();
  const res = await app.fetch(req, baseEnv as Env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

/** Logged-in client bound to one session cookie + CSRF token. */
export async function client() {
  const res = await call('/api/v1/auth/login', { method: 'POST', body: { username: baseEnv.APP_USERNAME, password: baseEnv.APP_PASSWORD } });
  if (res.status !== 200) throw new Error('login failed ' + res.status);
  const cookie = res.headers.getSetCookie().find((c) => c.includes('gt_session='))!.split(';')[0];
  const { csrfToken, dataEpoch } = (await res.json()) as { csrfToken: string; dataEpoch: number };
  // S04: business writes carry the restore epoch; tests can change it (setEpoch) to act as a stale client.
  let epoch = dataEpoch;
  const req = async <T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const r = await call('/api/v1' + path, { method, body, cookie, csrf: csrfToken, epoch });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as T };
  };
  return {
    cookie,
    csrfToken,
    get epoch() {
      return epoch;
    },
    setEpoch: (e: number) => {
      epoch = e;
    },
    get: <T = any>(p: string) => req<T>('GET', p),
    post: <T = any>(p: string, b?: unknown) => req<T>('POST', p, b ?? {}),
    put: <T = any>(p: string, b: unknown) => req<T>('PUT', p, b),
    patch: <T = any>(p: string, b: unknown) => req<T>('PATCH', p, b),
    del: <T = any>(p: string) => req<T>('DELETE', p),
  };
}

/** Storage is shared by tests in a file: wipe training data (keeps users and the built-in catalogue). */
export async function resetTraining() {
  await baseEnv.DB.batch([
    ...['body_weights', 'video_exercise_links', 'saved_videos', 'creators', 'exercise_media', 'cardio_offers', 'cardio_sessions', 'user_settings', 'workout_sets', 'workout_exercises', 'workout_sessions', 'plan_day_exercises', 'plan_days', 'plans', 'equipment_profiles', 'exercise_favorites', 'exercise_hidden', 'exercise_names'].map((t) =>
      baseEnv.DB.prepare(`DELETE FROM ${t}`),
    ),
    // S05: custom exercises are per user; built-ins (user_id NULL) stay.
    baseEnv.DB.prepare('DELETE FROM exercises WHERE user_id IS NOT NULL'),
  ]);
}
