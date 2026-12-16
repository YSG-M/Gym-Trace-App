import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { AppEnv } from '../env';
import { apiError, requireCsrf, requireSession } from '../middleware';
import {
  AddDaySchema,
  AddPlanExerciseSchema,
  ConfirmSchema,
  CreatePlanSchema,
  EquipmentPatchSchema,
  EquipmentSchema,
  ErrorSchema,
  ExerciseInputSchema,
  ExercisePatchSchema,
  ExerciseRecordSchema,
  ExerciseSchema,
  FavoriteSchema,
  FinishWorkoutSchema,
  NextDaySchema,
  OrderSchema,
  PlanDayPatchSchema,
  PlanExercisePatchSchema,
  PlanPatchSchema,
  PlanSchema,
  PlanSummarySchema,
  ProgressionSettingSchema,
  SaveWorkoutSchema,
  StartWorkoutSchema,
  TemplateSchema,
  WorkoutSchema,
  WorkoutSummarySchema,
} from '../training/schemas';
import * as plans from '../training/plans';
import * as svc from '../training/service';
import { getProgressionSetting, setProgressionSetting } from '../training/suggestions';
import { HttpError } from '../training/service';

const err = (description: string) => ({ content: { 'application/json': { schema: ErrorSchema } }, description });
const json = <T extends z.ZodType>(schema: T, description: string) => ({ content: { 'application/json': { schema } }, description });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { 'application/json': { schema } }, required: true } });
const common = { 400: err('Invalid request'), 401: err('No valid session'), 403: err('Bad Origin or CSRF token'), 404: err('Not found') };
const idParam = z.object({ id: z.uuid() });
const planDayParams = z.object({ planId: z.uuid(), dayId: z.uuid() });

export const trainingRoutes = new OpenAPIHono<AppEnv>({
  defaultHook: (result, c) => {
    if (!result.success) return c.json(apiError('invalid_request', '请求格式错误'), 400);
  },
});
trainingRoutes.onError((e, c) => {
  if (e instanceof HttpError) return c.json({ ...apiError(e.code, e.message), ...e.extra }, e.status);
  throw e;
});
// Every training route needs a session. Seeds built-ins + the default plan once per user (one indexed check per request).
const ensure = async (c: { env: AppEnv['Bindings']; get: (k: 'session') => { userId: string } }) => {
  const userId = c.get('session').userId;
  await svc.ensureTraining(c.env, userId, Date.now());
  return userId;
};

// ---- S07 progression setting --------------------------------------------------------------
trainingRoutes.openapi(
  createRoute({ method: 'get', path: '/settings/progression', summary: 'Whether load suggestions and the effort check are shown', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(ProgressionSettingSchema, 'Setting'), ...common } }),
  async (c) => c.json(await getProgressionSetting(c.env, c.get('session').userId), 200),
);
trainingRoutes.openapi(
  createRoute({ method: 'put', path: '/settings/progression', summary: 'Show or hide load suggestions and the effort check', middleware: [requireSession, requireCsrf] as const, request: body(ProgressionSettingSchema), responses: { 200: json(ProgressionSettingSchema, 'Saved'), ...common } }),
  async (c) => c.json(await setProgressionSetting(c.env, c.get('session').userId, c.req.valid('json').enabled, Date.now()), 200),
);

// ---- Equipment / exercises ----------------------------------------------------------
trainingRoutes.openapi(
  createRoute({ method: 'get', path: '/equipment', summary: 'Equipment and capabilities', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(z.array(EquipmentSchema), 'Equipment'), ...common } }),
  async (c) => c.json(await svc.listEquipment(c.env, await ensure(c)), 200),
);
trainingRoutes.openapi(
  createRoute({
    method: 'patch',
    path: '/equipment/{id}',
    summary: 'Confirm a capability or change settings (scale kg/level, machine no., seat, handle)',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam, ...body(EquipmentPatchSchema) },
    responses: { 200: json(EquipmentSchema, 'Updated'), 422: err('Invalid scale'), ...common },
  }),
  async (c) => c.json(await svc.patchEquipment(c.env, await ensure(c), c.req.valid('param').id, c.req.valid('json'), Date.now()), 200),
);
trainingRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/exercises',
    summary: 'Exercise library with availability, favourites and coaching notes (archived custom ones with ?archived=1)',
    middleware: [requireSession, requireCsrf] as const,
    request: { query: z.object({ archived: z.enum(['0', '1']).optional() }) },
    responses: { 200: json(z.array(ExerciseSchema), 'Exercises'), ...common },
  }),
  async (c) => c.json(await svc.listExercises(c.env, await ensure(c), c.req.valid('query').archived === '1'), 200),
);
trainingRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/exercises',
    summary: 'Create a custom exercise (only confirmed equipment)',
    middleware: [requireSession, requireCsrf] as const,
    request: body(ExerciseInputSchema),
    responses: { 201: json(ExerciseSchema, 'Created'), 409: err('Duplicate name'), 422: err('Invalid / equipment not confirmed'), ...common },
  }),
  async (c) => {
    const userId = await ensure(c);
    const id = await plans.createExercise(c.env, userId, c.req.valid('json'), Date.now());
    return c.json(await plans.getExercise(c.env, userId, id), 201);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'get', path: '/exercises/{id}', summary: 'One exercise (also archived)', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 200: json(ExerciseSchema, 'Exercise'), ...common } }),
  async (c) => c.json(await plans.getExercise(c.env, await ensure(c), c.req.valid('param').id), 200),
);
trainingRoutes.openapi(
  createRoute({
    method: 'patch',
    path: '/exercises/{id}',
    summary: 'Edit or archive/unarchive a custom exercise (history keeps its snapshot; nothing is deleted)',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam, ...body(ExercisePatchSchema) },
    responses: { 200: json(ExerciseSchema, 'Updated'), 409: err('Duplicate name'), 422: err('Built-in or invalid'), ...common },
  }),
  async (c) => {
    const userId = await ensure(c);
    const id = c.req.valid('param').id;
    await plans.patchExercise(c.env, userId, id, c.req.valid('json'), Date.now());
    return c.json(await plans.getExercise(c.env, userId, id), 200);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'put', path: '/exercises/{id}/favorite', summary: 'Star / unstar an exercise', middleware: [requireSession, requireCsrf] as const, request: { params: idParam, ...body(FavoriteSchema) }, responses: { 200: json(ExerciseSchema, 'Exercise'), ...common } }),
  async (c) => {
    const userId = await ensure(c);
    const id = c.req.valid('param').id;
    await plans.setFavorite(c.env, userId, id, c.req.valid('json').favorite, Date.now());
    return c.json(await plans.getExercise(c.env, userId, id), 200);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'get', path: '/exercises/{id}/record', summary: 'Personal records of an exercise per comparison series', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 200: json(ExerciseRecordSchema, 'Records'), ...common } }),
  async (c) => c.json(await plans.exerciseRecord(c.env, await ensure(c), c.req.valid('param').id), 200),
);

// ---- Plans ----------------------------------------------------------------------------
const planOut = async (c: { env: AppEnv['Bindings'] }, userId: string, planId: string) => svc.getPlan(c.env, userId, planId);

trainingRoutes.openapi(
  createRoute({ method: 'get', path: '/plans/current', summary: 'Active plan with days, exercises and next due day', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(PlanSchema, 'Plan'), ...common } }),
  async (c) => c.json(await svc.getPlan(c.env, await ensure(c)), 200),
);
trainingRoutes.openapi(
  createRoute({ method: 'get', path: '/plan-templates', summary: 'Plan templates with days, sets, time estimate and equipment match', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(z.array(TemplateSchema), 'Templates'), ...common } }),
  async (c) => c.json(await plans.listTemplates(c.env, await ensure(c)), 200),
);
trainingRoutes.openapi(
  createRoute({ method: 'get', path: '/plans', summary: 'All plans (current first, archived last)', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(z.array(PlanSummarySchema), 'Plans'), ...common } }),
  async (c) => c.json(await plans.listPlans(c.env, await ensure(c)), 200),
);
trainingRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/plans',
    summary: 'Create a plan: copy a template, copy a plan, or an empty custom plan. Never changes the current plan.',
    middleware: [requireSession, requireCsrf] as const,
    request: body(CreatePlanSchema),
    responses: { 201: json(PlanSchema, 'Created (or already existed with this id)'), 422: err('Too many plans'), ...common },
  }),
  async (c) => {
    const userId = await ensure(c);
    const id = await plans.createPlan(c.env, userId, c.req.valid('json'), Date.now());
    return c.json(await planOut(c, userId, id), 201);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'get', path: '/plans/{id}', summary: 'One plan (any state)', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 200: json(PlanSchema, 'Plan'), ...common } }),
  async (c) => {
    const userId = await ensure(c);
    return c.json(await planOut(c, userId, c.req.valid('param').id), 200);
  },
);
trainingRoutes.openapi(
  createRoute({
    method: 'patch',
    path: '/plans/{id}',
    summary: 'Rename and/or archive a plan (the current plan cannot be archived; history keeps its snapshot)',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam, ...body(PlanPatchSchema) },
    responses: { 200: json(PlanSchema, 'Plan'), 422: err('Current plan / archived'), ...common },
  }),
  async (c) => {
    const userId = await ensure(c);
    const id = c.req.valid('param').id;
    const p = c.req.valid('json');
    const now = Date.now();
    if (p.name !== undefined) {
      await plans.assertEditable(c.env, userId, id);
      await svc.renamePlan(c.env, userId, id, p.name, now);
    }
    if (p.archived !== undefined) await plans.setArchived(c.env, userId, id, p.archived, now);
    return c.json(await planOut(c, userId, id), 200);
  },
);
trainingRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/plans/{id}/activate',
    summary: 'Make this the current plan. The previous plan keeps its pointer; nothing is advanced.',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam },
    responses: { 200: json(PlanSchema, 'Now current'), 422: err('Archived or no training day'), ...common },
  }),
  async (c) => {
    const userId = await ensure(c);
    const id = c.req.valid('param').id;
    await plans.activatePlan(c.env, userId, id, Date.now());
    return c.json(await planOut(c, userId, id), 200);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'post', path: '/plans/{id}/days', summary: 'Append a training or rest day', middleware: [requireSession, requireCsrf] as const, request: { params: idParam, ...body(AddDaySchema) }, responses: { 200: json(PlanSchema, 'Plan'), 422: err('Too many days / archived'), ...common } }),
  async (c) => {
    const userId = await ensure(c);
    const id = c.req.valid('param').id;
    await plans.addDay(c.env, userId, id, c.req.valid('json'), Date.now());
    return c.json(await planOut(c, userId, id), 200);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'put', path: '/plans/{id}/day-order', summary: 'Reorder the days (the next-day pointer stays on the same day)', middleware: [requireSession, requireCsrf] as const, request: { params: idParam, ...body(OrderSchema) }, responses: { 200: json(PlanSchema, 'Plan'), 422: err('Ids do not match'), ...common } }),
  async (c) => {
    const userId = await ensure(c);
    const id = c.req.valid('param').id;
    await plans.reorderDays(c.env, userId, id, c.req.valid('json').ids, Date.now());
    return c.json(await planOut(c, userId, id), 200);
  },
);
trainingRoutes.openapi(
  createRoute({
    method: 'patch',
    path: '/plans/{planId}/days/{dayId}',
    summary: 'Rename a plan day and/or set its post-strength cardio (null = none)',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: planDayParams, ...body(PlanDayPatchSchema) },
    responses: { 200: json(PlanSchema, 'Plan'), 422: err('Rest day / archived'), ...common },
  }),
  async (c) => {
    const userId = await ensure(c);
    const p = c.req.valid('param');
    await plans.assertEditable(c.env, userId, p.planId);
    await svc.patchDay(c.env, userId, p.planId, p.dayId, c.req.valid('json'), Date.now());
    return c.json(await planOut(c, userId, p.planId), 200);
  },
);
trainingRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/plans/{planId}/days/{dayId}',
    summary: 'Remove a day that no workout refers to',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: planDayParams },
    responses: { 200: json(PlanSchema, 'Plan'), 409: err('Used by history'), 422: err('Last day / archived'), ...common },
  }),
  async (c) => {
    const userId = await ensure(c);
    const p = c.req.valid('param');
    await plans.removeDay(c.env, userId, p.planId, p.dayId, Date.now());
    return c.json(await planOut(c, userId, p.planId), 200);
  },
);
trainingRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/plans/{planId}/days/{dayId}/exercises',
    summary: 'Add any available exercise with its sets/reps (seconds when timed)/rest',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: planDayParams, ...body(AddPlanExerciseSchema) },
    responses: { 200: json(PlanSchema, 'Plan'), 422: err('Equipment not confirmed / invalid'), ...common },
  }),
  async (c) => {
    const userId = await ensure(c);
    const p = c.req.valid('param');
    await plans.addPlanExercise(c.env, userId, p.planId, p.dayId, c.req.valid('json'), Date.now());
    return c.json(await planOut(c, userId, p.planId), 200);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'put', path: '/plans/{planId}/days/{dayId}/order', summary: 'Reorder a day’s exercises', middleware: [requireSession, requireCsrf] as const, request: { params: planDayParams, ...body(OrderSchema) }, responses: { 200: json(PlanSchema, 'Plan'), 422: err('Ids do not match'), ...common } }),
  async (c) => {
    const userId = await ensure(c);
    const p = c.req.valid('param');
    await plans.assertEditable(c.env, userId, p.planId);
    await svc.reorderDay(c.env, userId, p.planId, p.dayId, c.req.valid('json').ids, Date.now());
    return c.json(await planOut(c, userId, p.planId), 200);
  },
);
trainingRoutes.openapi(
  createRoute({
    method: 'patch',
    path: '/plan-exercises/{id}',
    summary: 'Edit template sets/reps/rest, enable, or replace with an allowed exercise',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam, ...body(PlanExercisePatchSchema) },
    responses: { 200: json(PlanSchema, 'Plan'), 422: err('Not allowed / equipment not confirmed'), ...common },
  }),
  async (c) => {
    const userId = await ensure(c);
    const planId = await svc.patchPlanExercise(c.env, userId, c.req.valid('param').id, c.req.valid('json'), Date.now());
    return c.json(await planOut(c, userId, planId), 200);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'delete', path: '/plan-exercises/{id}', summary: 'Remove an exercise from a plan day (history is not affected)', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 200: json(PlanSchema, 'Plan'), ...common } }),
  async (c) => {
    const userId = await ensure(c);
    const planId = await plans.removePlanExercise(c.env, userId, c.req.valid('param').id, Date.now());
    return c.json(await planOut(c, userId, planId), 200);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'post', path: '/plans/{id}/light', summary: 'Switch to the light version (2–3 sets per exercise); requires confirm=true', middleware: [requireSession, requireCsrf] as const, request: { params: idParam, ...body(ConfirmSchema) }, responses: { 200: json(PlanSchema, 'Plan'), ...common } }),
  async (c) => {
    const userId = await ensure(c);
    const id = c.req.valid('param').id;
    await plans.assertEditable(c.env, userId, id);
    await svc.applyLightVersion(c.env, userId, id, Date.now());
    return c.json(await planOut(c, userId, id), 200);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'put', path: '/plans/{id}/next-day', summary: 'Explicitly set the next due day (reset, skip rest)', middleware: [requireSession, requireCsrf] as const, request: { params: idParam, ...body(NextDaySchema) }, responses: { 200: json(PlanSchema, 'Plan'), 422: err('No such day'), ...common } }),
  async (c) => {
    const userId = await ensure(c);
    const id = c.req.valid('param').id;
    await svc.setNextDay(c.env, userId, id, c.req.valid('json').position, Date.now());
    return c.json(await planOut(c, userId, id), 200);
  },
);

// ---- Workouts -------------------------------------------------------------------------
trainingRoutes.openapi(
  createRoute({ method: 'get', path: '/workouts/active', summary: 'The single active strength draft, if any', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(z.object({ draft: WorkoutSchema.nullable() }), 'Draft or null'), ...common } }),
  async (c) => c.json({ draft: await svc.activeDraft(c.env, await ensure(c)) }, 200),
);
trainingRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/workouts',
    summary: 'Completed workouts between two local dates (newest first)',
    middleware: [requireSession, requireCsrf] as const,
    request: { query: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }) },
    responses: { 200: json(z.array(WorkoutSummarySchema), 'Workouts'), ...common },
  }),
  async (c) => {
    const q = c.req.valid('query');
    return c.json(await svc.listWorkouts(c.env, await ensure(c), q.from, q.to), 200);
  },
);
trainingRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/workouts',
    summary: 'Start (or idempotently re-start) a strength workout from a plan day, a free workout, or a backfill',
    middleware: [requireSession, requireCsrf] as const,
    request: body(StartWorkoutSchema),
    responses: { 200: json(WorkoutSchema, 'Already existed (same id)'), 201: json(WorkoutSchema, 'Started'), 409: err('Another draft exists (draftId)'), 422: err('Invalid date or rest day'), ...common },
  }),
  async (c) => {
    const r = await svc.startWorkout(c.env, await ensure(c), c.req.valid('json'), Date.now());
    return r.created ? c.json(r.workout, 201) : c.json(r.workout, 200);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'get', path: '/workouts/{id}', summary: 'Workout detail (drafts include last performance per comparison key)', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 200: json(WorkoutSchema, 'Workout'), ...common } }),
  async (c) => c.json(await svc.getWorkout(c.env, await ensure(c), c.req.valid('param').id), 200),
);
trainingRoutes.openapi(
  createRoute({
    method: 'put',
    path: '/workouts/{id}',
    summary: 'Replace a draft (sync) or explicitly edit a completed workout. Optimistic lock on baseRevision.',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam, ...body(SaveWorkoutSchema) },
    responses: { 200: json(WorkoutSchema, 'Saved'), 409: err('Revision conflict (server version included)'), 422: err('Invalid sets'), ...common },
  }),
  async (c) => c.json(await svc.saveWorkout(c.env, await ensure(c), c.req.valid('param').id, c.req.valid('json'), Date.now()), 200),
);
trainingRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/workouts/{id}/finish',
    summary: 'Finish a draft; advances the (still current) plan at most once, in the same batch',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: idParam, ...body(FinishWorkoutSchema) },
    responses: {
      200: json(z.object({ workout: WorkoutSchema, alreadyFinished: z.boolean(), partial: z.boolean() }), 'Finished (or already finished)'),
      409: err('Revision conflict'),
      422: err('No completed set'),
      ...common,
    },
  }),
  async (c) => c.json(await svc.finishWorkout(c.env, await ensure(c), c.req.valid('param').id, c.req.valid('json'), Date.now()), 200),
);
trainingRoutes.openapi(
  createRoute({ method: 'post', path: '/workouts/{id}/discard', summary: 'Discard a draft', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 204: { description: 'Discarded' }, 409: err('Not a draft'), ...common } }),
  async (c) => {
    await svc.discardWorkout(c.env, await ensure(c), c.req.valid('param').id, Date.now());
    return c.body(null, 204);
  },
);
trainingRoutes.openapi(
  createRoute({ method: 'delete', path: '/workouts/{id}', summary: 'Soft-delete a completed workout', middleware: [requireSession, requireCsrf] as const, request: { params: idParam }, responses: { 204: { description: 'Deleted' }, 409: err('Is a draft'), ...common } }),
  async (c) => {
    await svc.deleteWorkout(c.env, await ensure(c), c.req.valid('param').id, Date.now());
    return c.body(null, 204);
  },
);
