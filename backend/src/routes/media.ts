import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { AppEnv } from '../env';
import { apiError, requireCsrf, requireSession } from '../middleware';
import * as svc from '../media/service';
import {
  AddMediaSchema,
  AddVideoSchema,
  CreatorPatchSchema,
  CreatorSchema,
  ExerciseMediaSchema,
  MediaPatchSchema,
  MediaSchema,
  SavedVideoSchema,
  VideoPatchSchema,
  VideoPlanSchema,
} from '../media/schemas';
import { ensureTraining, HttpError } from '../training/service';
import { ErrorSchema } from '../training/schemas';

const err = (description: string) => ({ content: { 'application/json': { schema: ErrorSchema } }, description });
const json = <T extends z.ZodType>(schema: T, description: string) => ({ content: { 'application/json': { schema } }, description });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { 'application/json': { schema } }, required: true } });
const common = { 400: err('Invalid request'), 401: err('No valid session'), 403: err('Bad Origin or CSRF token'), 404: err('Not found'), 422: err('Rejected') };
const idParam = z.object({ id: z.uuid() });


export const mediaRoutes = new OpenAPIHono<AppEnv>({
  defaultHook: (result, c) => {
    if (!result.success) return c.json(apiError('invalid_request', '请求格式错误'), 400);
  },
});
mediaRoutes.onError((e, c) => {
  if (e instanceof HttpError) return c.json({ ...apiError(e.code, e.message), ...e.extra }, e.status);
  throw e;
});

const ensure = async (c: { env: AppEnv['Bindings']; get: (k: 'session') => { userId: string } }) => {
  const userId = c.get('session').userId;
  const now = Date.now();
  await ensureTraining(c.env, userId, now);
  await svc.ensureMedia(c.env, userId, now);
  return userId;
};

// ---- Exercise teaching media ----------------------------------------------------------------------
mediaRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/exercises/{id}/media',
    summary: 'Teaching media of an exercise (pending when none is usable)',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam, query: z.object({ archived: z.enum(['0', '1']).optional() }) },
    responses: { 200: json(ExerciseMediaSchema, 'Media'), ...common },
  }),
  async (c) => c.json(await svc.listExerciseMedia(c.env, await ensure(c), c.req.valid('param').id, c.req.valid('query').archived === '1'), 200),
);
mediaRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/exercises/{id}/media',
    summary: 'Add a teaching link (stored as provided_unverified; embeds only for allowlisted providers)',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam, ...body(AddMediaSchema) },
    responses: { 200: json(ExerciseMediaSchema, 'Media'), ...common },
  }),
  async (c) => {
    const userId = await ensure(c);
    const id = c.req.valid('param').id;
    await svc.addMedia(c.env, userId, id, c.req.valid('json'), Date.now());
    return c.json(await svc.listExerciseMedia(c.env, userId, id), 200);
  },
);
mediaRoutes.openapi(
  createRoute({ method: 'patch', path: '/media/{id}', summary: 'Edit / mark page checked / hide a teaching item', middleware: [requireSession, requireCsrf] as const, request: { params: idParam, ...body(MediaPatchSchema) }, responses: { 200: json(MediaSchema, 'Media'), ...common } }),
  async (c) => c.json(await svc.patchMedia(c.env, await ensure(c), c.req.valid('param').id, c.req.valid('json'), Date.now()), 200),
);
// Binary file: plain route (not in the JSON OpenAPI contract). Session required; GET needs no CSRF token.
mediaRoutes.get('/media/:id/file', requireSession, async (c) => {
  const id = c.req.param('id');
  if (!z.uuid().safeParse(id).success) return c.json(apiError('not_found', '素材不存在'), 404);
  return svc.serveAsset(c.env, c.get('session').userId, id, c.req.header('Range'));
});

// ---- Creators + saved videos ------------------------------------------------------------------------
mediaRoutes.openapi(
  createRoute({ method: 'get', path: '/creators', summary: 'Followed creators (two presets of equal standing)', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(z.array(CreatorSchema), 'Creators'), ...common } }),
  async (c) => c.json(await svc.listCreators(c.env, await ensure(c)), 200),
);
mediaRoutes.openapi(
  createRoute({ method: 'patch', path: '/creators/{id}', summary: 'Edit a creator (name, link, note)', middleware: [requireSession, requireCsrf] as const, request: { params: idParam, ...body(CreatorPatchSchema) }, responses: { 200: json(CreatorSchema, 'Creator'), ...common } }),
  async (c) => c.json(await svc.patchCreator(c.env, await ensure(c), c.req.valid('param').id, c.req.valid('json'), Date.now()), 200),
);
mediaRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/saved-videos',
    summary: 'Saved video links (newest first)',
    middleware: [requireSession, requireCsrf] as const,
    request: { query: z.object({ creatorId: z.uuid().optional() }) },
    responses: { 200: json(z.array(SavedVideoSchema), 'Videos'), ...common },
  }),
  async (c) => c.json(await svc.listVideos(c.env, await ensure(c), c.req.valid('query').creatorId), 200),
);
mediaRoutes.openapi(
  createRoute({ method: 'post', path: '/saved-videos', summary: 'Save a video link (idempotent by id)', middleware: [requireSession, requireCsrf] as const, request: body(AddVideoSchema), responses: { 200: json(SavedVideoSchema, 'Video'), ...common } }),
  async (c) => {
    const userId = await ensure(c);
    const x = c.req.valid('json');
    await svc.addVideo(c.env, userId, x, Date.now());
    return c.json(await svc.getVideo(c.env, userId, x.id), 200);
  },
);
mediaRoutes.openapi(
  createRoute({ method: 'patch', path: '/saved-videos/{id}', summary: 'Edit a saved video (tags, note, creator, linked exercises)', middleware: [requireSession, requireCsrf] as const, request: { params: idParam, ...body(VideoPatchSchema) }, responses: { 200: json(SavedVideoSchema, 'Video'), ...common } }),
  async (c) => c.json(await svc.patchVideo(c.env, await ensure(c), c.req.valid('param').id, c.req.valid('json'), Date.now()), 200),
);
mediaRoutes.openapi(
  createRoute({ method: 'delete', path: '/saved-videos/{id}', summary: 'Delete a saved video link', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 200: json(z.object({ ok: z.literal(true) }), 'Deleted'), ...common } }),
  async (c) => {
    await svc.deleteVideo(c.env, await ensure(c), c.req.valid('param').id);
    return c.json({ ok: true as const }, 200);
  },
);
mediaRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/saved-videos/{id}/plan',
    summary: 'Copy confirmed exercises into a new editable (inactive) plan',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam, ...body(VideoPlanSchema) },
    responses: { 200: json(z.object({ planId: z.uuid() }), 'Plan created'), ...common },
  }),
  async (c) => c.json({ planId: await svc.videoToPlan(c.env, await ensure(c), c.req.valid('param').id, c.req.valid('json'), Date.now()) }, 200),
);
