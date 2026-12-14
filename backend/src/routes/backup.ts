import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { AppEnv } from '../env';
import { apiError, requireCsrf, requireSession } from '../middleware';
import * as svc from '../backup/service';
import { MAX_BACKUP_BYTES } from '../backup/spec';
import { ErrorSchema } from '../training/schemas';
import { HttpError } from '../training/service';
import { weightCsv } from '../body/csv';

const err = (description: string) => ({ content: { 'application/json': { schema: ErrorSchema } }, description });
const json = <T extends z.ZodType>(schema: T, description: string) => ({ content: { 'application/json': { schema } }, description });
const file = (type: string, description: string) => ({ content: { [type]: { schema: z.string() } }, description });
const common = { 400: err('Invalid request'), 401: err('No valid session'), 403: err('Bad Origin or CSRF token') };


const Counts = z.record(z.string(), z.number().int());
const PreviewSchema = z
  .object({
    schemaVersion: z.number().int(),
    exportedAt: z.string().nullable(),
    incoming: Counts,
    current: Counts,
    blockers: z.array(z.string()).openapi({ description: 'Must be resolved before importing (e.g. live drafts)' }),
    epoch: z.number().int(),
  })
  .openapi('ImportPreview');
const RestoreResult = z.object({ epoch: z.number().int(), counts: Counts, restorePointId: z.string() }).openapi('ImportResult');
const RestorePoint = z.object({ id: z.string(), sizeBytes: z.number().int(), createdAt: z.string(), expiresAt: z.string() }).openapi('RestorePoint');
const RangeQuery = z.object({ from: z.string().optional(), to: z.string().optional() });
const ImportBody = z.object({ confirm: z.literal(true).optional(), backup: z.unknown() }).openapi('ImportRequest');

export const backupRoutes = new OpenAPIHono<AppEnv>({
  defaultHook: (result, c) => {
    if (!result.success) return c.json(apiError('invalid_request', '请求格式错误'), 400);
  },
});
backupRoutes.onError((e, c) => {
  if (e instanceof HttpError) return c.json({ ...apiError(e.code, e.message), ...e.extra }, e.status);
  throw e;
});

const today = () => new Date().toISOString().slice(0, 10);
const download = (c: Context<AppEnv>, body: string, type: string, name: string) =>
  c.body(body, 200, { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"` });

/** Reads the raw JSON body with a size cap (the backup is validated by the backup service, not by zod). */
async function readImportBody(c: Context<AppEnv>): Promise<{ confirm?: unknown; backup?: unknown }> {
  const declared = Number(c.req.header('Content-Length') ?? '0');
  if (declared > MAX_BACKUP_BYTES + 1024) throw new HttpError(422, 'too_large', `备份文件过大（上限 ${MAX_BACKUP_BYTES / 1024 / 1024} MB）`);
  const text = await c.req.text();
  if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES + 1024) throw new HttpError(422, 'too_large', `备份文件过大（上限 ${MAX_BACKUP_BYTES / 1024 / 1024} MB）`);
  try {
    const body = JSON.parse(text) as unknown;
    if (typeof body !== 'object' || body === null) throw new Error('not an object');
    return body as { confirm?: unknown; backup?: unknown };
  } catch {
    throw new HttpError(400, 'invalid_json', '文件不是有效的 JSON');
  }
}

backupRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/backup/export',
    summary: 'Full portable JSON backup of this account’s business data (no credentials, sessions or logs)',
    middleware: [requireSession, requireCsrf] as const,
    responses: { 200: file('application/json', 'Backup file (attachment)'), ...common },
  }),
  async (c) => {
    const b = await svc.exportBackup(c.env, c.get('session').userId, Date.now());
    return download(c, JSON.stringify(b), 'application/json; charset=utf-8', `replog-backup-${today()}.json`) as never;
  },
);

backupRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/backup/import/preview',
    summary: 'Check a backup ({ backup }) without changing anything: version, counts, current data, blockers',
    middleware: [requireSession, requireCsrf] as const,
    request: { body: { content: { 'application/json': { schema: ImportBody } }, required: false } },
    responses: { 200: json(PreviewSchema, 'Preview'), 409: err('Stale epoch or restore in progress'), 422: err('Invalid, unsupported or too large backup'), ...common },
  }),
  async (c) => {
    const body = await readImportBody(c);
    return c.json(await svc.previewImport(c.env, c.get('session').userId, body.backup, Date.now()), 200);
  },
);

backupRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/backup/import',
    summary: 'Replace ALL business data with the backup ({ confirm: true, backup }). Atomic; saves a restore point first; bumps the data epoch',
    middleware: [requireSession, requireCsrf] as const,
    request: { body: { content: { 'application/json': { schema: ImportBody } }, required: false } },
    responses: {
      200: json(RestoreResult, 'Restored'),
      409: err('Live drafts, stale epoch or restore in progress'),
      422: err('Invalid backup or restore failed (rolled back)'),
      ...common,
    },
  }),
  async (c) => {
    const body = await readImportBody(c);
    if (body.confirm !== true) throw new HttpError(400, 'confirm_required', '需要确认整库替换');
    const epoch = Number(c.req.header('X-Data-Epoch'));
    const res = await svc.restoreBackup(c.env, c.get('session').userId, body.backup, epoch, Date.now(), { graceMs: 300 });
    return c.json(res, 200);
  },
);

backupRoutes.openapi(
  createRoute({ method: 'get', path: '/backup/restore-points', summary: 'Restore points saved automatically before each import (kept 7 days, newest 3)', middleware: [requireSession, requireCsrf] as const, responses: { 200: json(z.array(RestorePoint), 'Restore points'), ...common } }),
  async (c) => c.json(await svc.listRestorePoints(c.env, c.get('session').userId, Date.now()), 200),
);

backupRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/backup/restore-points/{id}',
    summary: 'Download one restore point as a backup file',
    middleware: [requireSession, requireCsrf] as const,
    request: { params: z.object({ id: z.uuid() }) },
    responses: { 200: file('application/json', 'Backup file (attachment)'), 404: err('Not found or expired'), ...common },
  }),
  async (c) => {
    const p = await svc.readRestorePoint(c.env, c.get('session').userId, c.req.valid('param').id, Date.now());
    if (!p) return c.json(apiError('not_found', '恢复点不存在或已过期'), 404);
    return download(c, p.json, 'application/json; charset=utf-8', `replog-restore-point-${new Date(p.createdAt).toISOString().slice(0, 10)}.json`) as never;
  },
);

backupRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/export/strength.csv',
    summary: 'Completed strength sets as CSV (UTF-8 BOM, formula-safe), optional local-date range',
    middleware: [requireSession, requireCsrf] as const,
    request: { query: RangeQuery },
    responses: { 200: file('text/csv', 'CSV (attachment)'), ...common },
  }),
  async (c) => {
    const { from, to } = c.req.valid('query');
    const csv = await svc.strengthCsv(c.env, c.get('session').userId, from, to);
    return download(c, csv, 'text/csv; charset=utf-8', `replog-strength-${from ?? 'all'}_${to ?? today()}.csv`) as never;
  },
);

backupRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/export/cardio.csv',
    summary: 'Completed cardio sessions as CSV (UTF-8 BOM, formula-safe), optional local-date range',
    middleware: [requireSession, requireCsrf] as const,
    request: { query: RangeQuery },
    responses: { 200: file('text/csv', 'CSV (attachment)'), ...common },
  }),
  async (c) => {
    const { from, to } = c.req.valid('query');
    const csv = await svc.cardioCsv(c.env, c.get('session').userId, from, to);
    return download(c, csv, 'text/csv; charset=utf-8', `replog-cardio-${from ?? 'all'}_${to ?? today()}.csv`) as never;
  },
);

backupRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/export/weights.csv',
    summary: 'Weight log as CSV (UTF-8 BOM, formula-safe), optional local-date range',
    middleware: [requireSession, requireCsrf] as const,
    request: { query: RangeQuery },
    responses: { 200: file('text/csv', 'CSV (attachment)'), ...common },
  }),
  async (c) => {
    const { from, to } = c.req.valid('query');
    const csv = await weightCsv(c.env, c.get('session').userId, from, to);
    return download(c, csv, 'text/csv; charset=utf-8', `replog-weights-${from ?? 'all'}_${to ?? today()}.csv`) as never;
  },
);
