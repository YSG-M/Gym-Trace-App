import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as baseEnv } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import app from '../src/index';
import type { Env } from '../src/env';
import { sha256Hex } from '../src/lib/crypto';

const ORIGIN = 'http://localhost';
const USER = baseEnv.APP_USERNAME;
const PASS = baseEnv.APP_PASSWORD!;

type Opts = {
  method?: string;
  body?: unknown;
  cookie?: string;
  csrf?: string;
  origin?: string | null;
  ip?: string;
  env?: Partial<Env>;
};

async function call(path: string, o: Opts = {}) {
  const method = o.method ?? 'GET';
  const headers = new Headers();
  if (o.body !== undefined) headers.set('Content-Type', 'application/json');
  if (o.cookie) headers.set('Cookie', o.cookie);
  if (o.csrf) headers.set('X-CSRF-Token', o.csrf);
  const origin = o.origin === undefined ? (method === 'GET' ? null : ORIGIN) : o.origin;
  if (origin) headers.set('Origin', origin);
  headers.set('CF-Connecting-IP', o.ip ?? '203.0.113.1');
  const req = new Request(ORIGIN + path, {
    method,
    headers,
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const ctx = createExecutionContext();
  const res = await app.fetch(req, { ...baseEnv, ...o.env } as Env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

function sessionCookie(res: Response): { pair: string; raw: string } {
  const raw = res.headers.getSetCookie().find((c) => c.includes('gt_session='));
  if (!raw) throw new Error('no session cookie');
  return { pair: raw.split(';')[0], raw };
}

async function login(o: Opts = {}) {
  const res = await call('/api/v1/auth/login', { method: 'POST', body: { username: USER, password: PASS }, ...o });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { csrfToken: string; username: string };
  return { res, body, cookie: sessionCookie(res) };
}

describe('health', () => {
  it('is anonymous, checks the db and leaks nothing private', async () => {
    const res = await call('/api/v1/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', db: 'ok' });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });
});

describe('login', () => {
  it('accepts the right password and sets an HttpOnly session cookie the body never contains', async () => {
    const { res, body, cookie } = await login();
    expect(body.username).toBe(USER);
    expect(body.csrfToken).toMatch(/^[0-9a-f]{64}$/);
    expect(cookie.raw).toMatch(/HttpOnly/i);
    expect(cookie.raw).toMatch(/SameSite=Lax/i);
    expect(cookie.raw).toMatch(/Path=\//);
    const token = cookie.pair.split('=')[1];
    expect(token.length).toBeGreaterThanOrEqual(43);
    expect(JSON.stringify(body)).not.toContain(token);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    // Only the hash is stored.
    const rows = await baseEnv.DB.prepare('SELECT token_hash FROM auth_sessions').all<{ token_hash: string }>();
    expect(rows.results.some((r) => r.token_hash === token)).toBe(false);
  });

  it('rejects a wrong password and a wrong username with the same message', async () => {
    const a = await call('/api/v1/auth/login', { method: 'POST', body: { username: USER, password: 'nope' } });
    const b = await call('/api/v1/auth/login', { method: 'POST', body: { username: 'someone', password: PASS } });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    const ja = await a.json();
    expect(ja).toEqual(await b.json());
    expect(ja).toEqual({ error: 'invalid_credentials', message: '账号或密码错误' });
    expect(a.headers.getSetCookie().length).toBe(0);
  });

  it('answers 503 when the password secret is missing or the session secret is too short', async () => {
    for (const env of [{ APP_PASSWORD: '' }, { APP_PASSWORD: undefined }, { SESSION_SECRET: 'short' }]) {
      const res = await call('/api/v1/auth/login', { method: 'POST', body: { username: USER, password: PASS }, env });
      expect(res.status).toBe(503);
    }
  });

  it('rejects malformed bodies with 400', async () => {
    const res = await call('/api/v1/auth/login', { method: 'POST', body: { username: '', password: 1 } });
    expect(res.status).toBe(400);
  });

  it('requires a same-origin Origin header', async () => {
    const none = await call('/api/v1/auth/login', { method: 'POST', body: { username: USER, password: PASS }, origin: null });
    const evil = await call('/api/v1/auth/login', { method: 'POST', body: { username: USER, password: PASS }, origin: 'https://evil.example' });
    expect(none.status).toBe(403);
    expect(evil.status).toBe(403);
  });

  it('uses a Secure __Host- cookie in production', async () => {
    const { cookie } = await login({ env: { APP_ENV: 'production' } });
    expect(cookie.pair.startsWith('__Host-gt_session=')).toBe(true);
    expect(cookie.raw).toMatch(/Secure/);
    // Any APP_ENV other than "development" counts as production.
    const other = await login({ env: { APP_ENV: 'staging' } });
    expect(other.cookie.raw).toMatch(/Secure/);
  });

  it('creates the single user idempotently and keeps it across logins', async () => {
    await login();
    const first = await baseEnv.DB.prepare('SELECT id FROM users').all<{ id: string }>();
    await login();
    const second = await baseEnv.DB.prepare('SELECT id FROM users').all<{ id: string }>();
    expect(first.results.length).toBe(1);
    expect(second.results).toEqual(first.results);
    const settings = await baseEnv.DB.prepare('SELECT timezone, weight_unit, distance_unit FROM user_settings').all();
    expect(settings.results).toEqual([{ timezone: 'Asia/Singapore', weight_unit: 'kg', distance_unit: 'km' }]);
  });
});

describe('session', () => {
  it('returns 401 anonymously and for unknown cookies', async () => {
    expect((await call('/api/v1/auth/session')).status).toBe(401);
    expect((await call('/api/v1/auth/session', { cookie: 'gt_session=forged' })).status).toBe(401);
  });

  it('returns the user and the same CSRF token as login', async () => {
    const { body, cookie } = await login();
    const res = await call('/api/v1/auth/session', { cookie: cookie.pair });
    expect(res.status).toBe(200);
    const s = (await res.json()) as { username: string; csrfToken: string };
    expect(s.username).toBe(USER);
    expect(s.csrfToken).toBe(body.csrfToken);
  });

  it('expires', async () => {
    const { cookie } = await login();
    await baseEnv.DB.prepare('UPDATE auth_sessions SET expires_at = ?').bind(Date.now() - 1).run();
    const res = await call('/api/v1/auth/session', { cookie: cookie.pair });
    expect(res.status).toBe(401);
    // The stale cookie is cleared.
    expect(res.headers.getSetCookie().some((c) => /gt_session=;/.test(c) && /Max-Age=0/.test(c))).toBe(true);
  });

  it('is invalidated when the password secret changes', async () => {
    const { cookie } = await login();
    const res = await call('/api/v1/auth/session', { cookie: cookie.pair, env: { APP_PASSWORD: 'a-new-password' } });
    expect(res.status).toBe(401);
    // Still valid with the original secret.
    expect((await call('/api/v1/auth/session', { cookie: cookie.pair })).status).toBe(200);
  });

  it('gives each session its own CSRF token', async () => {
    const a = await login();
    const b = await login();
    expect(a.body.csrfToken).not.toBe(b.body.csrfToken);
    // A's token does not work for B.
    const res = await call('/api/v1/auth/logout', { method: 'POST', cookie: b.cookie.pair, csrf: a.body.csrfToken });
    expect(res.status).toBe(403);
  });
});

describe('logout', () => {
  it('needs a session (401), the CSRF token and Origin (403), then revokes', async () => {
    const { body, cookie } = await login();
    expect((await call('/api/v1/auth/logout', { method: 'POST' })).status).toBe(401);
    expect((await call('/api/v1/auth/logout', { method: 'POST', cookie: cookie.pair })).status).toBe(403);
    expect((await call('/api/v1/auth/logout', { method: 'POST', cookie: cookie.pair, csrf: 'f'.repeat(64) })).status).toBe(403);
    expect(
      (await call('/api/v1/auth/logout', { method: 'POST', cookie: cookie.pair, csrf: body.csrfToken, origin: 'https://evil.example' })).status,
    ).toBe(403);
    const ok = await call('/api/v1/auth/logout', { method: 'POST', cookie: cookie.pair, csrf: body.csrfToken });
    expect(ok.status).toBe(204);
    expect((await call('/api/v1/auth/session', { cookie: cookie.pair })).status).toBe(401);
    const hash = await sha256Hex(cookie.pair.split('=')[1]);
    const row = await baseEnv.DB.prepare('SELECT revoked_at FROM auth_sessions WHERE token_hash = ?')
      .bind(hash)
      .first<{ revoked_at: number | null }>();
    expect(row?.revoked_at).not.toBeNull();
  });
});

describe('rate limit', () => {
  const bad = (ip: string, username = USER) =>
    call('/api/v1/auth/login', { method: 'POST', body: { username, password: 'wrong' }, ip });

  it('blocks an IP+username after 5 failures, even with the right password', async () => {
    for (let i = 0; i < 5; i++) expect((await bad('198.51.100.7')).status).toBe(401);
    const blocked = await call('/api/v1/auth/login', { method: 'POST', body: { username: USER, password: PASS }, ip: '198.51.100.7' });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
    // Another IP is not affected.
    await login({ ip: '198.51.100.8' });
  });

  it('blocks an IP after 20 failures across usernames', async () => {
    for (let i = 0; i < 20; i++) expect((await bad('198.51.100.9', `user${i}`)).status).toBe(401);
    expect((await bad('198.51.100.9', 'fresh-name')).status).toBe(429);
  });

  it('frees the window once old failures expire, and a success clears the subject', async () => {
    for (let i = 0; i < 4; i++) await bad('198.51.100.10');
    await login({ ip: '198.51.100.10' });
    expect((await bad('198.51.100.10')).status).toBe(401); // counter was cleared
    for (let i = 0; i < 4; i++) await bad('198.51.100.10');
    expect((await bad('198.51.100.10')).status).toBe(429);
    await baseEnv.DB.prepare('UPDATE login_failures SET attempted_at = attempted_at - ?').bind(16 * 60 * 1000).run();
    await login({ ip: '198.51.100.10' });
  });
});

describe('api surface', () => {
  it('serves OpenAPI in development but requires login in production', async () => {
    const dev = await call('/api/v1/openapi.json');
    expect(dev.status).toBe(200);
    const doc = (await dev.json()) as { paths: Record<string, unknown> };
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(['/health', '/auth/login', '/auth/session', '/auth/logout']));
    expect((await call('/api/v1/openapi.json', { env: { APP_ENV: 'production' } })).status).toBe(401);
    const { cookie } = await login({ env: { APP_ENV: 'production' } });
    expect((await call('/api/v1/openapi.json', { env: { APP_ENV: 'production' }, cookie: cookie.pair })).status).toBe(200);
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const res = await call('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});
