import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import { isDev, type AppEnv } from './env';
import { apiError, apiHeaders, httpsOnly, originGuard, requireSession } from './middleware';
import { analyticsRoutes } from './routes/analytics';
import { authRoutes } from './routes/auth';
import { backupRoutes } from './routes/backup';
import { bodyRoutes } from './routes/body';
import { cardioRoutes } from './routes/cardio';
import { mediaRoutes } from './routes/media';
import { trainingRoutes } from './routes/training';

const api = new OpenAPIHono<AppEnv>();

// Health is anonymous and never returns private data.
const healthRoute = createRoute({
  method: 'get',
  path: '/health',
  summary: 'Liveness + database check',
  responses: {
    200: { content: { 'application/json': { schema: z.object({ status: z.literal('ok'), db: z.literal('ok') }) } }, description: 'Healthy' },
    503: { content: { 'application/json': { schema: z.object({ status: z.literal('error'), db: z.literal('error') }) } }, description: 'Database unavailable' },
  },
});
api.openapi(healthRoute, async (c) => {
  try {
    await c.env.DB.prepare('SELECT 1').first();
    return c.json({ status: 'ok' as const, db: 'ok' as const }, 200);
  } catch {
    return c.json({ status: 'error' as const, db: 'error' as const }, 503);
  }
});

api.route('/', authRoutes);
api.route('/', trainingRoutes);
api.route('/', cardioRoutes);
api.route('/', analyticsRoutes);
api.route('/', backupRoutes);
api.route('/', mediaRoutes);
api.route('/', bodyRoutes);

// OpenAPI contract: open in development, login required otherwise.
api.use('/openapi.json', async (c, next) => (isDev(c.env) ? next() : requireSession(c, next)));
api.doc31('/openapi.json', { openapi: '3.1.0', info: { title: 'Gym-Trace-App API', version: '1' } });

const app = new OpenAPIHono<AppEnv>();
app.use('/api/*', apiHeaders);
app.use('/api/*', httpsOnly);
app.use('/api/*', originGuard);
app.route('/api/v1', api);
app.notFound((c) => c.json(apiError('not_found', '接口不存在'), 404));
app.onError((e, c) => {
  // Framework rejections (e.g. a malformed JSON body) keep their 4xx status.
  if (e instanceof HTTPException && e.status < 500) return c.json(apiError('invalid_request', '请求格式错误'), e.status);
  // Log only the error kind/message: never request bodies, cookies or credentials.
  console.error('unhandled', e instanceof Error ? e.name + ': ' + e.message : 'unknown');
  return c.json(apiError('internal', '服务器错误，请稍后重试'), 500);
});

export default app;
