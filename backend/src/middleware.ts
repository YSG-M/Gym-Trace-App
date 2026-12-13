import { createMiddleware } from 'hono/factory';
import { isDev, type AppEnv } from './env';
import { clearSessionCookie, csrfTokenFor, loadSession, secretsReady } from './auth/service';
import { timingSafeEqualHex } from './lib/crypto';
import { getDataState } from './backup/service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const apiError = (error: string, message: string) => ({ error, message });

/** Private API responses are never cached and carry basic security headers. */
export const apiHeaders = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
  c.header('X-Frame-Options', 'DENY');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  c.header('Strict-Transport-Security', 'max-age=31536000');
  c.header('Cross-Origin-Resource-Policy', 'same-origin');
});

/** Production API is HTTPS only (workers.dev also answers on port 80). GETs are redirected, writes refused.
 *  Loopback HTTP stays allowed (local production-mode runs and tests). */
export const httpsOnly = createMiddleware<AppEnv>(async (c, next) => {
  const url = new URL(c.req.url);
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (!isDev(c.env) && url.protocol === 'http:' && !loopback) {
    if (SAFE_METHODS.has(c.req.method)) {
      url.protocol = 'https:';
      return c.redirect(url.toString(), 308);
    }
    return c.json(apiError('https_required', '请使用 HTTPS 访问'), 403);
  }
  await next();
});

/** State-changing requests must come from this origin. */
export const originGuard = createMiddleware<AppEnv>(async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method)) {
    const origin = c.req.header('Origin');
    if (!origin || origin !== new URL(c.req.url).origin) {
      return c.json(apiError('bad_origin', '请求来源不被允许'), 403);
    }
  }
  await next();
});

/** 401 unless a live session cookie is present. */
export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  const session = await loadSession(c, Date.now());
  if (!session) {
    clearSessionCookie(c);
    return c.json(apiError('unauthenticated', '登录已失效，请重新登录'), 401);
  }
  c.set('session', session);
  await next();
});

/** 403 for state-changing requests without the session-bound CSRF token. Use after requireSession. */
export const requireCsrf = createMiddleware<AppEnv>(async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method)) {
    const sent = c.req.header('X-CSRF-Token') ?? '';
    const env = c.env;
    const ok = secretsReady(env) && timingSafeEqualHex(sent, await csrfTokenFor(env, c.get('session').tokenHash));
    if (!ok) return c.json(apiError('bad_csrf', 'CSRF 校验失败，请刷新页面后重试'), 403);
    // S04: business writes must carry the current restore epoch, and nothing may write while a restore runs.
    // Logout is exempt (ending a session never touches business data).
    if (!new URL(c.req.url).pathname.startsWith('/api/v1/auth/')) {
      const st = await getDataState(c.env, c.get('session').userId);
      if (st.lockUntil !== null && st.lockUntil > Date.now()) {
        return c.json({ ...apiError('restore_in_progress', '正在恢复备份，请稍后重试'), epoch: st.epoch }, 409);
      }
      if (c.req.header('X-Data-Epoch') !== String(st.epoch)) {
        return c.json({ ...apiError('stale_epoch', '数据已被恢复（可能在另一台设备），请刷新页面后再操作'), epoch: st.epoch }, 409);
      }
    }
  }
  await next();
});
