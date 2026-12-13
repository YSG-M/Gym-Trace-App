import { and, eq, gt, lt, or } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import * as schema from '../db/schema';
import { authSessions, dataState, loginFailures, userSettings, users } from '../db/schema';
import { isDev, type AppEnv, type Env, type SessionInfo } from '../env';
import { hmacHex, randomToken, sha256Hex, timingSafeEqualHex } from '../lib/crypto';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const RATE_WINDOW_MS = 15 * 60 * 1000;
export const RATE_LIMIT_PER_SUBJECT = 5; // failures per (IP, username) per window
export const RATE_LIMIT_PER_IP = 20; // failures per IP per window
const FAILURE_RETENTION_MS = 24 * 60 * 60 * 1000;

export const db = (env: Env) => drizzle(env.DB, { schema });

/** Login is possible only with a non-empty password secret and a ≥32-char session secret. */
export function secretsReady(env: Env): env is Env & { APP_PASSWORD: string; SESSION_SECRET: string } {
  return !!env.APP_PASSWORD && !!env.SESSION_SECRET && env.SESSION_SECRET.length >= 32;
}

export const cookieName = (env: Env) => (isDev(env) ? 'gt_session' : '__Host-gt_session');

export function writeSessionCookie(c: Context<AppEnv>, token: string, maxAgeSec: number) {
  setCookie(c, cookieName(c.env), token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    // Production always Secure (and __Host- prefix). Only loopback development may use plain HTTP.
    secure: !isDev(c.env),
    maxAge: maxAgeSec,
  });
}

export const clearSessionCookie = (c: Context<AppEnv>) => writeSessionCookie(c, '', 0);

const credentialFp = (env: Env & { APP_PASSWORD: string; SESSION_SECRET: string }) =>
  hmacHex(env.SESSION_SECRET, `cred:v1:${env.APP_USERNAME}:${env.APP_PASSWORD}`);

export const csrfTokenFor = (env: Env & { SESSION_SECRET: string }, tokenHash: string) =>
  hmacHex(env.SESSION_SECRET, `csrf:v1:${tokenHash}`);

/** Constant-time check of both username and password via HMAC digests. */
export async function checkCredentials(
  env: Env & { APP_PASSWORD: string; SESSION_SECRET: string },
  username: string,
  password: string,
): Promise<boolean> {
  const k = env.SESSION_SECRET;
  const [u1, u2, p1, p2] = await Promise.all([
    hmacHex(k, `u:${username}`),
    hmacHex(k, `u:${env.APP_USERNAME}`),
    hmacHex(k, `p:${password}`),
    hmacHex(k, `p:${env.APP_PASSWORD}`),
  ]);
  const userOk = timingSafeEqualHex(u1, u2);
  const passOk = timingSafeEqualHex(p1, p2);
  return userOk && passOk;
}

async function rateKeys(env: Env & { SESSION_SECRET: string }, ip: string, username: string) {
  const [ipKey, subjectKey] = await Promise.all([
    hmacHex(env.SESSION_SECRET, `rl-ip:${ip}`),
    hmacHex(env.SESSION_SECRET, `rl-sub:${ip}:${username.toLowerCase()}`),
  ]);
  return { ipKey, subjectKey };
}

/** Returns seconds to wait when the sliding window is exceeded, else 0. */
export async function rateLimitWait(
  env: Env & { SESSION_SECRET: string },
  ip: string,
  username: string,
  now: number,
): Promise<number> {
  const { ipKey, subjectKey } = await rateKeys(env, ip, username);
  const since = now - RATE_WINDOW_MS;
  const rows = await db(env)
    .select({ ipKey: loginFailures.ipKey, subjectKey: loginFailures.subjectKey, at: loginFailures.attemptedAt })
    .from(loginFailures)
    .where(and(gt(loginFailures.attemptedAt, since), or(eq(loginFailures.ipKey, ipKey), eq(loginFailures.subjectKey, subjectKey))))
    .all();
  const subj = rows.filter((r) => r.subjectKey === subjectKey).map((r) => r.at).sort((a, b) => a - b);
  const ipRows = rows.filter((r) => r.ipKey === ipKey).map((r) => r.at).sort((a, b) => a - b);
  let waitUntil = 0;
  // Blocked until enough of the oldest failures leave the window.
  if (subj.length >= RATE_LIMIT_PER_SUBJECT) waitUntil = Math.max(waitUntil, subj[subj.length - RATE_LIMIT_PER_SUBJECT] + RATE_WINDOW_MS);
  if (ipRows.length >= RATE_LIMIT_PER_IP) waitUntil = Math.max(waitUntil, ipRows[ipRows.length - RATE_LIMIT_PER_IP] + RATE_WINDOW_MS);
  return waitUntil > now ? Math.ceil((waitUntil - now) / 1000) : 0;
}

export async function recordFailure(env: Env & { SESSION_SECRET: string }, ip: string, username: string, now: number) {
  const { ipKey, subjectKey } = await rateKeys(env, ip, username);
  const d = db(env);
  await d.batch([
    d.insert(loginFailures).values({ ipKey, subjectKey, attemptedAt: now }),
    d.delete(loginFailures).where(lt(loginFailures.attemptedAt, now - FAILURE_RETENTION_MS)),
  ]);
}

export async function clearFailures(env: Env & { SESSION_SECRET: string }, ip: string, username: string) {
  const { subjectKey } = await rateKeys(env, ip, username);
  await db(env).delete(loginFailures).where(eq(loginFailures.subjectKey, subjectKey));
}

/** Idempotently creates the single user row and its settings; never resets existing data. */
export async function ensureUser(env: Env, now: number): Promise<string> {
  const d = db(env);
  await d
    .insert(users)
    .values({ id: crypto.randomUUID(), username: env.APP_USERNAME, createdAt: now })
    .onConflictDoNothing({ target: users.username });
  const user = await d.select({ id: users.id }).from(users).where(eq(users.username, env.APP_USERNAME)).get();
  if (!user) throw new Error('user row missing after insert');
  await d
    .insert(userSettings)
    .values({ userId: user.id, timezone: env.APP_TIMEZONE || 'Asia/Singapore', updatedAt: now })
    .onConflictDoNothing({ target: userSettings.userId });
  // S04: restore epoch row (writes must send this epoch).
  await d.insert(dataState).values({ userId: user.id, epoch: 1, updatedAt: now }).onConflictDoNothing({ target: dataState.userId });
  return user.id;
}

export async function createSession(env: Env & { APP_PASSWORD: string; SESSION_SECRET: string }, userId: string, now: number) {
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  const expiresAt = now + SESSION_TTL_MS;
  await db(env)
    .insert(authSessions)
    .values({
      id: crypto.randomUUID(),
      userId,
      tokenHash,
      credentialFp: await credentialFp(env),
      createdAt: now,
      expiresAt,
    });
  return { token, tokenHash, expiresAt, csrfToken: await csrfTokenFor(env, tokenHash) };
}

/** Resolves the session cookie to a live session, or null (missing, unknown, expired, revoked, stale credentials). */
export async function loadSession(c: Context<AppEnv>, now: number): Promise<SessionInfo | null> {
  const env = c.env;
  if (!secretsReady(env)) return null;
  const token = getCookie(c, cookieName(env));
  if (!token || token.length > 128) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db(env)
    .select({
      id: authSessions.id,
      userId: authSessions.userId,
      credentialFp: authSessions.credentialFp,
      expiresAt: authSessions.expiresAt,
      revokedAt: authSessions.revokedAt,
      username: users.username,
    })
    .from(authSessions)
    .innerJoin(users, eq(users.id, authSessions.userId))
    .where(eq(authSessions.tokenHash, tokenHash))
    .get();
  if (!row || row.revokedAt !== null || row.expiresAt <= now) return null;
  if (row.username !== env.APP_USERNAME) return null;
  if (!timingSafeEqualHex(row.credentialFp, await credentialFp(env))) return null;
  return { id: row.id, userId: row.userId, username: row.username, tokenHash, expiresAt: row.expiresAt };
}

export async function revokeSession(env: Env, sessionId: string, now: number) {
  await db(env).update(authSessions).set({ revokedAt: now }).where(eq(authSessions.id, sessionId));
}
