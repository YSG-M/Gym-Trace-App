import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { AppEnv } from '../env';
import { apiError, requireCsrf, requireSession } from '../middleware';
import { CardioAnalyticsSchema, FocusSchema, HomeAnalyticsSchema, OverviewSchema, PeriodQuery, SeriesSchema, StrengthQuery, StrengthSeriesSchema } from '../analytics/schemas';
import * as svc from '../analytics/service';
import { ErrorSchema } from '../training/schemas';
import { HttpError, isRealDate } from '../training/service';

const err = (description: string) => ({ content: { 'application/json': { schema: ErrorSchema } }, description });
const json = <T extends z.ZodType>(schema: T, description: string) => ({ content: { 'application/json': { schema } }, description });
const common = { 400: err('Invalid request'), 401: err('No valid session'), 403: err('Bad Origin or CSRF token') };


export const analyticsRoutes = new OpenAPIHono<AppEnv>({
  defaultHook: (result, c) => {
    if (!result.success) return c.json(apiError('invalid_request', '请求格式错误'), 400);
  },
});
analyticsRoutes.onError((e, c) => {
  if (e instanceof HttpError) return c.json({ ...apiError(e.code, e.message), ...e.extra }, e.status);
  throw e;
});
const range = <T extends { from?: string; to?: string }>(q: T): T => {
  if ((q.from && !isRealDate(q.from)) || (q.to && !isRealDate(q.to)) || (q.from && q.to && q.from > q.to)) throw new HttpError(400, 'invalid_range', '日期范围无效');
  return q;
};

analyticsRoutes.openapi(
  createRoute({ method: 'get', path: '/analytics/strength/series', summary: 'Every strength curve with history (exercise + comparison key + load configuration)', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(z.array(SeriesSchema), 'Series'), ...common } }),
  async (c) => c.json(await svc.listSeries(c.env, c.get('session').userId), 200),
);
analyticsRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/analytics/strength',
    summary: 'One strength curve: per-session points in range, change vs. range baseline, and PRs over all history',
    middleware: [requireSession, requireCsrf] as const,
    request: { query: StrengthQuery },
    responses: { 200: json(StrengthSeriesSchema, 'Series'), 404: err('No records for this series'), ...common },
  }),
  async (c) => c.json(await svc.strengthSeries(c.env, c.get('session').userId, range(c.req.valid('query'))), 200),
);
analyticsRoutes.openapi(
  createRoute({ method: 'get', path: '/analytics/overview', summary: 'Weekly (Monday first) or monthly strength + cardio summary, muscle sets, plan-day completions', middleware: [requireSession, requireCsrf] as const, request: { query: PeriodQuery }, responses: { 200: json(OverviewSchema, 'Overview'), ...common } }),
  async (c) => c.json(await svc.overview(c.env, c.get('session').userId, range(c.req.valid('query')), Date.now()), 200),
);
analyticsRoutes.openapi(
  createRoute({ method: 'get', path: '/analytics/cardio', summary: 'Cardio by type and equipment: totals, per-period minutes/distance, session trend points', middleware: [requireSession, requireCsrf] as const, request: { query: PeriodQuery }, responses: { 200: json(CardioAnalyticsSchema, 'Cardio'), ...common } }),
  async (c) => c.json(await svc.cardioAnalytics(c.env, c.get('session').userId, range(c.req.valid('query')), Date.now()), 200),
);
analyticsRoutes.openapi(
  createRoute({ method: 'get', path: '/analytics/home', summary: 'This week’s short summary and the chosen focus curve (last 90 days)', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(HomeAnalyticsSchema, 'Home'), ...common } }),
  async (c) => c.json(await svc.home(c.env, c.get('session').userId, Date.now()), 200),
);
analyticsRoutes.openapi(
  createRoute({ method: 'put', path: '/settings/focus', summary: 'Choose (or clear) the home focus curve', middleware: [requireSession, requireCsrf] as const, request: { body: { content: { 'application/json': { schema: FocusSchema } }, required: true } }, responses: { 200: json(FocusSchema, 'Saved'), ...common } }),
  async (c) => {
    const { key } = c.req.valid('json');
    await svc.setFocus(c.env, c.get('session').userId, key, Date.now());
    return c.json({ key }, 200);
  },
);
