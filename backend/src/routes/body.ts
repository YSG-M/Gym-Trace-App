import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { AppEnv } from '../env';
import { apiError, requireCsrf, requireSession } from '../middleware';
import { CreateWeightSchema, OverrideSchema, ProfileSchema, SummarySchema, TrendsSchema, WeightInputSchema, WeightSchema } from '../body/schemas';
import * as svc from '../body/service';
import { addDays } from '../body/compute';
import { ErrorSchema } from '../training/schemas';
import { HttpError, isRealDate } from '../training/service';

const err = (description: string) => ({ content: { 'application/json': { schema: ErrorSchema } }, description });
const json = <T extends z.ZodType>(schema: T, description: string) => ({ content: { 'application/json': { schema } }, description });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { 'application/json': { schema } }, required: true } });
const common = { 400: err('Invalid request'), 401: err('No valid session'), 403: err('Bad Origin or CSRF token'), 404: err('Not found'), 422: err('Rejected value') };
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const idParam = z.object({ id: z.uuid() });
const dateParam = z.object({ date: dateStr });
const MAX_LIST_DAYS = 400;

export const bodyRoutes = new OpenAPIHono<AppEnv>({
  defaultHook: (result, c) => {
    if (!result.success) return c.json(apiError('invalid_request', '请求格式错误'), 400);
  },
});
bodyRoutes.onError((e, c) => {
  if (e instanceof HttpError) return c.json({ ...apiError(e.code, e.message), ...e.extra }, e.status);
  throw e;
});
const uid = (c: { get: (k: 'session') => { userId: string } }) => c.get('session').userId;

// ---- Profile ----------------------------------------------------------------------------------
bodyRoutes.openapi(
  createRoute({ method: 'get', path: '/settings/profile', summary: 'Height and the body-metrics display switch', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(ProfileSchema, 'Profile'), ...common } }),
  async (c) => c.json(await svc.getProfile(c.env, uid(c)), 200),
);
bodyRoutes.openapi(
  createRoute({ method: 'put', path: '/settings/profile', summary: 'Save height and the display switch', middleware: [requireSession, requireCsrf] as const, request: body(ProfileSchema), responses: { 200: json(ProfileSchema, 'Saved'), ...common } }),
  async (c) => c.json(await svc.setProfile(c.env, uid(c), c.req.valid('json'), Date.now()), 200),
);

// ---- Weights ------------------------------------------------------------------------------------
bodyRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/body/weights',
    summary: 'Weight entries in a date range (default: last 90 days), newest first',
    middleware: [requireSession, requireCsrf] as const,
    request: { query: z.object({ from: dateStr.optional(), to: dateStr.optional() }) },
    responses: { 200: json(z.array(WeightSchema), 'Entries'), ...common },
  }),
  async (c) => {
    const q = c.req.valid('query');
    const to = q.to ?? (await svc.today(c.env, uid(c), Date.now()));
    const from = q.from ?? addDays(to, -89);
    if (!isRealDate(from) || !isRealDate(to) || from > to || addDays(from, MAX_LIST_DAYS) < to) throw new HttpError(400, 'invalid_range', '日期范围无效');
    return c.json(await svc.listWeights(c.env, uid(c), from, to), 200);
  },
);
bodyRoutes.openapi(
  createRoute({ method: 'post', path: '/body/weights', summary: 'Record a weight (idempotent on id)', middleware: [requireSession, requireCsrf] as const, request: body(CreateWeightSchema), responses: { 201: json(WeightSchema, 'Created'), 200: json(WeightSchema, 'Already recorded'), 409: err('Id used elsewhere'), ...common } }),
  async (c) => {
    const { id, ...input } = c.req.valid('json');
    const r = await svc.createWeight(c.env, uid(c), id, input, Date.now());
    return r.created ? c.json(r.weight, 201) : c.json(r.weight, 200);
  },
);
bodyRoutes.openapi(
  createRoute({ method: 'put', path: '/body/weights/{id}', summary: 'Edit a weight entry', middleware: [requireSession, requireCsrf] as const, request: { params: idParam, ...body(WeightInputSchema) }, responses: { 200: json(WeightSchema, 'Saved'), ...common } }),
  async (c) => c.json(await svc.updateWeight(c.env, uid(c), c.req.valid('param').id, c.req.valid('json'), Date.now()), 200),
);
bodyRoutes.openapi(
  createRoute({ method: 'delete', path: '/body/weights/{id}', summary: 'Delete a weight entry', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 204: { description: 'Deleted' }, ...common } }),
  async (c) => {
    await svc.deleteWeight(c.env, uid(c), c.req.valid('param').id, Date.now());
    return c.body(null, 204);
  },
);

// ---- Activity ------------------------------------------------------------------------------------
bodyRoutes.openapi(
  createRoute({ method: 'put', path: '/body/activity/{date}', summary: 'Override the day’s activity kcal', middleware: [requireSession, requireCsrf] as const, request: { params: dateParam, ...body(OverrideSchema) }, responses: { 200: json(SummarySchema, 'Summary of that day'), ...common } }),
  async (c) => {
    const { date } = c.req.valid('param');
    await svc.setOverride(c.env, uid(c), date, c.req.valid('json').kcal, Date.now());
    return c.json(await svc.summary(c.env, uid(c), date, Date.now()), 200);
  },
);
bodyRoutes.openapi(
  createRoute({ method: 'delete', path: '/body/activity/{date}', summary: 'Back to the estimate for that day', middleware: [requireSession, requireCsrf] as const, request: { params: dateParam }, responses: { 200: json(SummarySchema, 'Summary of that day'), ...common } }),
  async (c) => {
    const { date } = c.req.valid('param');
    await svc.clearOverride(c.env, uid(c), date, Date.now());
    return c.json(await svc.summary(c.env, uid(c), date, Date.now()), 200);
  },
);

// ---- Read models ------------------------------------------------------------------------------------
bodyRoutes.openapi(
  createRoute({ method: 'get', path: '/body/summary', summary: 'Weight + activity kcal of one day (default today)', middleware: [requireSession, requireCsrf] as const, request: { query: z.object({ date: dateStr.optional() }) }, responses: { 200: json(SummarySchema, 'Summary'), ...common } }),
  async (c) => c.json(await svc.summary(c.env, uid(c), c.req.valid('query').date, Date.now()), 200),
);
bodyRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/body/trends',
    summary: 'Daily weight, 7-day average and activity kcal for the last 7/30/90 days',
    middleware: [requireSession, requireCsrf] as const,
    request: { query: z.object({ days: z.enum(['7', '30', '90']).default('30') }) },
    responses: { 200: json(TrendsSchema, 'Trends'), ...common },
  }),
  async (c) => c.json(await svc.trends(c.env, uid(c), Number(c.req.valid('query').days) as 7 | 30 | 90, Date.now()), 200),
);
