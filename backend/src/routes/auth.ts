import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { AppEnv } from '../env';
import {
  checkCredentials,
  clearFailures,
  clearSessionCookie,
  createSession,
  csrfTokenFor,
  ensureUser,
  rateLimitWait,
  recordFailure,
  revokeSession,
  secretsReady,
  SESSION_TTL_MS,
  writeSessionCookie,
} from '../auth/service';
import { apiError, requireCsrf, requireSession } from '../middleware';
import { getDataState } from '../backup/service';

const ErrorSchema = z.object({ error: z.string(), message: z.string() }).openapi('Error');
const SessionSchema = z
  .object({
    authenticated: z.literal(true),
    username: z.string(),
    csrfToken: z.string().openapi({ description: 'Send as X-CSRF-Token on state-changing requests' }),
    expiresAt: z.string().openapi({ description: 'UTC ISO-8601' }),
    dataEpoch: z.number().int().openapi({ description: 'Restore generation: send as X-Data-Epoch on business writes' }),
  })
  .openapi('Session');
const LoginBody = z
  .object({
    username: z.string().trim().min(1).max(100),
    password: z.string().min(1).max(256),
  })
  .openapi('LoginRequest');

const err = (description: string) => ({ content: { 'application/json': { schema: ErrorSchema } }, description });

const loginRoute = createRoute({
  method: 'post',
  path: '/auth/login',
  summary: 'Log in (sets the HttpOnly session cookie)',
  request: { body: { content: { 'application/json': { schema: LoginBody } }, required: true } },
  responses: {
    200: { content: { 'application/json': { schema: SessionSchema } }, description: 'Logged in' },
    400: err('Invalid body'),
    401: err('Wrong username or password'),
    403: err('Bad Origin'),
    429: err('Too many failed attempts'),
    503: err('Password secret not configured'),
  },
});

const sessionRoute = createRoute({
  method: 'get',
  path: '/auth/session',
  summary: 'Current session and its CSRF token',
  middleware: [requireSession] as const,
  responses: {
    200: { content: { 'application/json': { schema: SessionSchema } }, description: 'Logged in' },
    401: err('No valid session'),
  },
});

const logoutRoute = createRoute({
  method: 'post',
  path: '/auth/logout',
  summary: 'Revoke the current session',
  middleware: [requireSession, requireCsrf] as const,
  responses: {
    204: { description: 'Logged out' },
    401: err('No valid session'),
    403: err('Bad Origin or CSRF token'),
  },
});

export const authRoutes = new OpenAPIHono<AppEnv>({
  defaultHook: (result, c) => {
    if (!result.success) return c.json(apiError('invalid_request', '请求格式错误'), 400);
  },
});

authRoutes.openapi(loginRoute, async (c) => {
  const env = c.env;
  if (!secretsReady(env)) {
    return c.json(apiError('auth_unavailable', '登录暂不可用：服务器未配置密码'), 503);
  }
  const { username, password } = c.req.valid('json');
  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  const now = Date.now();
  const wait = await rateLimitWait(env, ip, username, now);
  if (wait > 0) {
    c.header('Retry-After', String(wait));
    return c.json(apiError('rate_limited', `尝试次数过多，请 ${Math.ceil(wait / 60)} 分钟后再试`), 429);
  }
  if (!(await checkCredentials(env, username, password))) {
    await recordFailure(env, ip, username, now);
    return c.json(apiError('invalid_credentials', '账号或密码错误'), 401);
  }
  await clearFailures(env, ip, username);
  const userId = await ensureUser(env, now);
  const s = await createSession(env, userId, now);
  writeSessionCookie(c, s.token, Math.floor(SESSION_TTL_MS / 1000));
  return c.json(
    { authenticated: true as const, username: env.APP_USERNAME, csrfToken: s.csrfToken, expiresAt: new Date(s.expiresAt).toISOString(), dataEpoch: (await getDataState(env, userId)).epoch },
    200,
  );
});

authRoutes.openapi(sessionRoute, async (c) => {
  const s = c.get('session');
  const env = c.env;
  if (!secretsReady(env)) return c.json(apiError('unauthenticated', '登录已失效，请重新登录'), 401);
  return c.json(
    { authenticated: true as const, username: s.username, csrfToken: await csrfTokenFor(env, s.tokenHash), expiresAt: new Date(s.expiresAt).toISOString(), dataEpoch: (await getDataState(env, s.userId)).epoch },
    200,
  );
});

authRoutes.openapi(logoutRoute, async (c) => {
  await revokeSession(c.env, c.get('session').id, Date.now());
  clearSessionCookie(c);
  return c.body(null, 204);
});
