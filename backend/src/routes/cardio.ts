import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { AppEnv } from '../env';
import { apiError, requireCsrf, requireSession } from '../middleware';
import {
  CardioHomeSchema,
  CardioSchema,
  CardioSettingsSchema,
  CardioSummarySchema,
  FinishCardioSchema,
  SaveCardioSchema,
  StartCardioSchema,
  StrengthCardioSchema,
} from '../cardio/schemas';
import * as svc from '../cardio/service';
import { ErrorSchema } from '../training/schemas';
import { ensureTraining, HttpError } from '../training/service';

const err = (description: string) => ({ content: { 'application/json': { schema: ErrorSchema } }, description });
const json = <T extends z.ZodType>(schema: T, description: string) => ({ content: { 'application/json': { schema } }, description });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { 'application/json': { schema } }, required: true } });
const common = { 400: err('Invalid request'), 401: err('No valid session'), 403: err('Bad Origin or CSRF token'), 404: err('Not found') };
const idParam = z.object({ id: z.uuid() });
const dateQ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const cardioRoutes = new OpenAPIHono<AppEnv>({
  defaultHook: (result, c) => {
    if (!result.success) return c.json(apiError('invalid_request', '请求格式错误'), 400);
  },
});
cardioRoutes.onError((e, c) => {
  if (e instanceof HttpError) return c.json({ ...apiError(e.code, e.message), ...e.extra }, e.status);
  throw e;
});
// Equipment rows (treadmill / bike) come from the S01 seed, so make sure it ran.
const ensure = async (c: { env: AppEnv['Bindings']; get: (k: 'session') => { userId: string } }) => {
  const userId = c.get('session').userId;
  await ensureTraining(c.env, userId, Date.now());
  return userId;
};

// ---- Settings --------------------------------------------------------------------------
cardioRoutes.openapi(
  createRoute({ method: 'get', path: '/settings/cardio', summary: 'Default cardio target (minutes)', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(CardioSettingsSchema, 'Settings'), ...common } }),
  async (c) => c.json({ targetMinutes: Math.round((await svc.targetSetting(c.env, await ensure(c))) / 60) }, 200),
);
cardioRoutes.openapi(
  createRoute({ method: 'put', path: '/settings/cardio', summary: 'Change the default cardio target (affects new suggestions only)', middleware: [requireSession, requireCsrf] as const, request: body(CardioSettingsSchema), responses: { 200: json(CardioSettingsSchema, 'Saved'), ...common } }),
  async (c) => {
    const userId = await ensure(c);
    const { targetMinutes } = c.req.valid('json');
    await svc.setTargetSetting(c.env, userId, targetMinutes, Date.now());
    return c.json({ targetMinutes }, 200);
  },
);

// ---- Strength link: suggestion + linked cardio ---------------------------------------------
cardioRoutes.openapi(
  createRoute({ method: 'get', path: '/workouts/{id}/cardio', summary: 'Cardio suggestion (push/pull only) and linked cardio of a completed strength workout', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 200: json(StrengthCardioSchema, 'Offer + linked cardio'), ...common } }),
  async (c) => c.json(await svc.strengthCardio(c.env, await ensure(c), c.req.valid('param').id, Date.now()), 200),
);
for (const action of ['skip', 'restore'] as const) {
  cardioRoutes.openapi(
    createRoute({
      method: 'post',
      path: `/workouts/{id}/cardio-offer/${action}`,
      summary: action === 'skip' ? 'Skip the suggestion (no cardio row is created)' : 'Restore a skipped suggestion',
      middleware: [requireSession, requireCsrf] as const,
      request: { params: idParam },
      responses: { 200: json(StrengthCardioSchema, 'Updated'), 409: err('Already done'), ...common },
    }),
    async (c) => c.json(await svc.setOfferStatus(c.env, await ensure(c), c.req.valid('param').id, action, Date.now()), 200),
  );
}

// ---- Cardio sessions ------------------------------------------------------------------------
cardioRoutes.openapi(
  createRoute({ method: 'get', path: '/cardio/active', summary: 'Active cardio draft, today’s pending suggestion and the default target', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(CardioHomeSchema, 'Home state'), ...common } }),
  async (c) => c.json(await svc.home(c.env, await ensure(c), Date.now()), 200),
);
cardioRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/cardio',
    summary: 'Completed cardio between two local dates (newest first)',
    middleware: [requireSession, requireCsrf] as const,
    request: { query: z.object({ from: dateQ, to: dateQ }) },
    responses: { 200: json(z.array(CardioSummarySchema), 'Cardio'), ...common },
  }),
  async (c) => {
    const q = c.req.valid('query');
    return c.json(await svc.listCardio(c.env, await ensure(c), q.from, q.to), 200);
  },
);
cardioRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/cardio',
    summary: 'Start (or idempotently re-start) a cardio draft: linked to a strength workout, standalone, or backfill. Does not start the timer.',
    middleware: [requireSession, requireCsrf] as const,
    request: body(StartCardioSchema),
    responses: {
      200: json(CardioSchema, 'Already existed (same id)'),
      201: json(CardioSchema, 'Started'),
      409: err('Another cardio draft (cardio_draft_exists) or a strength draft (strength_draft_exists) exists'),
      422: err('Invalid date or link'),
      ...common,
    },
  }),
  async (c) => {
    const r = await svc.startCardio(c.env, await ensure(c), c.req.valid('json'), Date.now());
    return r.created ? c.json(r.cardio, 201) : c.json(r.cardio, 200);
  },
);
cardioRoutes.openapi(
  createRoute({ method: 'get', path: '/cardio/{id}', summary: 'Cardio detail (speed and pace computed by the server)', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 200: json(CardioSchema, 'Cardio'), ...common } }),
  async (c) => c.json(await svc.getCardio(c.env, await ensure(c), c.req.valid('param').id), 200),
);
cardioRoutes.openapi(
  createRoute({
    method: 'put',
    path: '/cardio/{id}',
    summary: 'Replace a draft (sync, incl. timer state) or explicitly edit a completed cardio. Optimistic lock on baseRevision.',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam, ...body(SaveCardioSchema) },
    responses: { 200: json(CardioSchema, 'Saved'), 409: err('Revision conflict (server version included)'), 422: err('Invalid values'), ...common },
  }),
  async (c) => c.json(await svc.saveCardio(c.env, await ensure(c), c.req.valid('param').id, c.req.valid('json'), Date.now()), 200),
);
cardioRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/cardio/{id}/finish',
    summary: 'Finish a cardio draft (needs active time > 0 and a stopped timer); marks the linked suggestion done',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam, ...body(FinishCardioSchema) },
    responses: { 200: json(z.object({ cardio: CardioSchema, alreadyFinished: z.boolean() }), 'Finished (or already finished)'), 409: err('Revision conflict'), 422: err('No active time / timer running'), ...common },
  }),
  async (c) => c.json(await svc.finishCardio(c.env, await ensure(c), c.req.valid('param').id, c.req.valid('json'), Date.now()), 200),
);
cardioRoutes.openapi(
  createRoute({ method: 'post', path: '/cardio/{id}/discard', summary: 'Discard a cardio draft', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 204: { description: 'Discarded' }, 409: err('Not a draft'), ...common } }),
  async (c) => {
    await svc.discardCardio(c.env, await ensure(c), c.req.valid('param').id, Date.now());
    return c.body(null, 204);
  },
);
cardioRoutes.openapi(
  createRoute({ method: 'delete', path: '/cardio/{id}', summary: 'Soft-delete a completed cardio (strength is never affected)', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 204: { description: 'Deleted' }, 409: err('Is a draft'), ...common } }),
  async (c) => {
    await svc.deleteCardio(c.env, await ensure(c), c.req.valid('param').id, Date.now());
    return c.body(null, 204);
  },
);
