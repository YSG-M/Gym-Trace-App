import type { Env } from '../env';
import { ensureTraining, HttpError, isRealDate } from '../training/service';
import { assetExt, cleanHttpUrl, isDerivedEmbed } from '../media/urls';
import { defaultIncrement, type EquipmentSeed } from '../training/catalog';
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  MIN_SUPPORTED_VERSION,
  SETTINGS_COLS,
  TABLES,
  type BackupFile,
  type Col,
  type Row,
} from './spec';

// Backup / restore (S04).
// - Export: one D1 batch of SELECTs (consistent snapshot), rows without user_id, ordered by id.
// - Restore = replace all business data of the one account, never the account or credentials:
//   preflight (pure checks + built-in catalogue) → restore point → lock + epoch bump → ONE atomic D1 batch
//   (deletes children→parents, inserts parents→children via json_each, unlock). Any failure rolls back the batch.
// - data_state.epoch: writes carrying an older epoch (X-Data-Epoch) get 409, so a stale tab/device cannot
//   overwrite restored data. lock_until blocks all business writes while the restore runs.

const LOCK_MS = 60_000;
const RESTORE_POINT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RESTORE_POINTS_KEPT = 3;
// D1 caps a single string value at 2 MB: chunk by characters (≤ 4 UTF-8 bytes each).
const CHUNK_CHARS = 300_000;
const J = (f: string) => `json_extract(value, '$.${f}')`;
const MAX_ISSUES = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---- Data epoch ---------------------------------------------------------------------------
export type DataState = { epoch: number; lockUntil: number | null };

export async function ensureDataState(env: Env, userId: string, now: number) {
  await env.DB.prepare('INSERT OR IGNORE INTO data_state (user_id, epoch, updated_at) VALUES (?, 1, ?)').bind(userId, now).run();
}

export async function getDataState(env: Env, userId: string): Promise<DataState> {
  const r = await env.DB.prepare('SELECT epoch, lock_until FROM data_state WHERE user_id = ?').bind(userId).first<{ epoch: number; lock_until: number | null }>();
  return { epoch: r?.epoch ?? 1, lockUntil: r?.lock_until ?? null };
}

// ---- Export -------------------------------------------------------------------------------
const colList = (cols: Col[]) => cols.map((c) => c.name).join(', ');

export async function exportBackup(env: Env, userId: string, now: number): Promise<BackupFile> {
  const db = env.DB;
  const stmts = [
    db.prepare(`SELECT ${colList(SETTINGS_COLS)} FROM user_settings WHERE user_id = ?`).bind(userId),
    ...TABLES.map((t) => db.prepare(`SELECT ${colList(t.cols)} FROM ${t.table} WHERE user_id = ? ORDER BY id`).bind(userId)),
  ];
  const res = await db.batch<Row>(stmts);
  const data: BackupFile['data'] = { settings: res[0].results[0] ?? null };
  const counts: Record<string, number> = {};
  TABLES.forEach((t, i) => {
    data[t.table] = res[i + 1].results;
    counts[t.table] = res[i + 1].results.length;
  });
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date(now).toISOString(),
    app: 'gym-trace-app',
    counts,
    data,
  };
}

// ---- Upgrade + validation -------------------------------------------------------------------
export type Issue = string;

class Issues {
  list: Issue[] = [];
  add(msg: string) {
    if (this.list.length < MAX_ISSUES) this.list.push(msg);
  }
  get any() {
    return this.list.length > 0;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Brings a supported older backup to the current format. Unknown newer versions are rejected. */
export function upgradeBackup(raw: unknown): { file: BackupFile } | { error: string; code: string } {
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) return { code: 'not_a_backup', error: '不是本应用的备份文件' };
  const v = raw.schemaVersion;
  if (typeof v !== 'number' || !Number.isInteger(v)) return { code: 'bad_version', error: '备份文件缺少有效的 schemaVersion' };
  if (v > BACKUP_SCHEMA_VERSION) return { code: 'unsupported_version', error: `备份来自更新版本（v${v}），当前程序只支持到 v${BACKUP_SCHEMA_VERSION}，请先更新程序` };
  if (v < MIN_SUPPORTED_VERSION) return { code: 'unsupported_version', error: `备份版本 v${v} 过旧，不再支持` };
  if (!isObj(raw.data)) return { code: 'invalid_backup', error: '备份文件缺少 data' };
  // One step per version. The input object is never mutated (the caller may keep it).
  let data: Record<string, unknown> = raw.data;
  let version = v;
  if (version === 1) {
    data = upgradeV1toV2(data);
    version = 2;
  }
  if (version === 2) {
    // v2 → v3 (S06): no media or creators yet (the two preset creators are re-seeded on first use).
    data = { ...data, exercise_media: [], creators: [], saved_videos: [], video_exercise_links: [] };
    version = 3;
  }
  if (version === 3) {
    // v3 → v4 (body metrics): no weights or overrides; settings get the defaults migration 0007 gives existing rows.
    const settings = isObj(data.settings) ? { height_cm: null, show_body_metrics: 1, ...data.settings } : data.settings;
    data = { ...data, settings, body_weights: [], daily_activity_overrides: [] };
    version = 4;
  }
  if (version === 4) {
    data = upgradeV4toV5(data);
    version = 5;
  }
  if (version === 5) {
    // v5 → v6: built-ins could not be archived before, so none are hidden.
    data = { ...data, exercise_hidden: [] };
    version = 6;
  }
  if (version === 6) {
    // v6 → v7: built-ins could not be renamed before.
    data = { ...data, exercise_names: [] };
    version = 7;
  }
  return { file: { ...(raw as unknown as BackupFile), schemaVersion: BACKUP_SCHEMA_VERSION, data: data as BackupFile['data'] } };
}

/**
 * v4 → v5 (S07, kcal removal): activity overrides are discarded (the feature is gone); new columns get
 * the values migration 0008 gives existing rows.
 */
function upgradeV4toV5(data: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...data };
  delete rest.daily_activity_overrides;
  const map = (t: string, fn: (r: Record<string, unknown>) => Record<string, unknown>) =>
    Array.isArray(rest[t]) ? (rest[t] as unknown[]).map((r) => (isObj(r) ? fn(r) : r)) : rest[t];
  const settings = isObj(rest.settings) ? { show_progression: 1, ...rest.settings } : rest.settings;
  return {
    ...rest,
    settings,
    equipment_profiles: map('equipment_profiles', (r) => {
      const inc = defaultIncrement(r.kind as EquipmentSeed['kind']);
      return { increment_g: inc.incrementG, increment_level: inc.incrementLevel, ...r };
    }),
    workout_exercises: map('workout_exercises', (r) => ({ effort: null, ...r })),
  };
}

/** v1 → v2 (S05): new columns get the values migration 0005 gives existing rows. Malformed parts are left for validation. */
function upgradeV1toV2(data: Record<string, unknown>): Record<string, unknown> {
  const settings = isObj(data.settings) ? data.settings : null;
  const cardio = typeof settings?.cardio_target_sec === 'number' ? settings.cardio_target_sec : 1800;
  const map = (t: string, fn: (r: Record<string, unknown>) => Record<string, unknown>) =>
    Array.isArray(data[t]) ? (data[t] as unknown[]).map((r) => (isObj(r) ? fn(r) : r)) : data[t];
  const pushPull = (r: Record<string, unknown>) => r.day_key === 'push' || r.day_key === 'pull';
  return {
    ...data,
    exercises: map('exercises', (r) => ({
      measure: 'reps',
      name_en: null,
      cues: '[]',
      mistakes: '[]',
      substitutes: '[]',
      rec_sets: null,
      rec_min: null,
      rec_max: null,
      rec_rest_sec: null,
      created_at: null,
      ...r,
    })),
    exercise_favorites: data.exercise_favorites ?? [],
    plan_days: map('plan_days', (r) => ({ cardio_target_sec: pushPull(r) ? cardio : null, cardio_type: pushPull(r) ? 'treadmill_run' : null, ...r })),
    workout_sessions: map('workout_sessions', (r) => ({ cardio_target_sec: pushPull(r) ? cardio : null, cardio_type: pushPull(r) ? 'treadmill_run' : null, ...r })),
    workout_exercises: map('workout_exercises', (r) => ({ measure: 'reps', ...r })),
    workout_sets: map('workout_sets', (r) => ({ duration_sec: null, ...r })),
  };
}

function checkValue(col: Col, v: unknown, where: string, issues: Issues): void {
  if (v === null || v === undefined) {
    if (!col.nullable) issues.add(`${where}：${col.name} 不能为空`);
    return;
  }
  const bad = (why: string) => issues.add(`${where}：${col.name} ${why}`);
  switch (col.kind) {
    case 'id':
      if (typeof v !== 'string' || !UUID_RE.test(v)) bad('不是有效的 UUID');
      return;
    case 'date':
      if (typeof v !== 'string' || !isRealDate(v)) bad('不是有效日期');
      return;
    case 'text':
    case 'json':
      if (typeof v !== 'string') return bad('应为文本');
      if (v.length > 20_000) return bad('过长');
      if (col.values && !col.values.includes(v)) return bad('取值无效');
      if (col.kind === 'json') {
        try {
          JSON.parse(v);
        } catch {
          bad('不是有效 JSON');
        }
      }
      return;
    case 'bool':
      if (v !== 0 && v !== 1) bad('应为 0 或 1');
      return;
    case 'int':
    case 'real': {
      if (typeof v !== 'number' || !Number.isFinite(v)) return bad('应为数字');
      if (col.kind === 'int' && !Number.isSafeInteger(v)) return bad('应为整数');
      if (col.values && !col.values.includes(v)) return bad('取值无效');
      if (col.min !== undefined && v < col.min) return bad(`不能小于 ${col.min}`);
      if (col.max !== undefined && v > col.max) return bad(`不能大于 ${col.max}`);
    }
  }
}

function checkRow(cols: Col[], row: unknown, where: string, issues: Issues): row is Row {
  if (!isObj(row)) {
    issues.add(`${where}：不是对象`);
    return false;
  }
  const known = new Set(cols.map((c) => c.name));
  for (const k of Object.keys(row)) if (!known.has(k)) issues.add(`${where}：未知字段 ${k}`);
  for (const c of cols) checkValue(c, row[c.name], where, issues);
  return true;
}

export type Builtins = { ids: Set<string>; codes: Set<string> };

/** Pure preflight: structure, values, unique keys, references, snapshots, plan pointers, draft limits. */
export function validateBackup(file: BackupFile, builtins: Builtins): { issues: Issue[]; data: Record<string, Row[]>; settings: Row | null } {
  const issues = new Issues();
  const data: Record<string, Row[]> = {};
  const known = new Set(['settings', ...TABLES.map((t) => t.table)]);
  for (const k of Object.keys(file.data)) if (!known.has(k)) issues.add(`未知数据表 ${k}`);

  let settings: Row | null = null;
  const s = file.data.settings;
  if (s !== null && s !== undefined) {
    if (checkRow(SETTINGS_COLS, s, '设置', issues)) settings = s as Row;
  }

  for (const t of TABLES) {
    const rows = file.data[t.table];
    if (!Array.isArray(rows)) {
      issues.add(`缺少数据表 ${t.table}`);
      data[t.table] = [];
      continue;
    }
    const ok: Row[] = [];
    const ids = new Set<string>();
    rows.forEach((r, i) => {
      if (!checkRow(t.cols, r, `${t.table}[${i}]`, issues)) return;
      const row = r as Row;
      if (typeof row.id === 'string') {
        if (ids.has(row.id)) issues.add(`${t.table}：重复的 id ${row.id}`);
        ids.add(row.id);
      }
      ok.push(row);
    });
    data[t.table] = ok;
  }
  if (issues.any) return { issues: issues.list, data, settings };

  const idsOf = (t: string) => new Set(data[t].map((r) => r.id as string));
  const uniq = (t: string, key: (r: Row) => string, label: string) => {
    const seen = new Set<string>();
    for (const r of data[t]) {
      const k = key(r);
      if (seen.has(k)) issues.add(`${t}：${label}重复（${k}）`);
      seen.add(k);
    }
  };
  const ref = (t: string, col: string, target: Set<string>, label: string) => {
    for (const r of data[t]) {
      const v = r[col];
      if (v !== null && !target.has(v as string)) issues.add(`${t} ${r.id}：${col} 指向不存在的${label}`);
    }
  };

  // Unique keys (mirror the database unique indexes).
  uniq('equipment_profiles', (r) => r.code as string, '器械代码');
  uniq('exercises', (r) => r.code as string, '动作代码');
  uniq('plans', (r) => r.template_code as string, '计划模板');
  uniq('plan_days', (r) => `${r.plan_id}#${r.position}`, '计划日位置');
  uniq('cardio_offers', (r) => r.strength_session_id as string, '有氧建议');
  uniq('exercise_favorites', (r) => r.exercise_id as string, '收藏');
  uniq('exercise_hidden', (r) => r.exercise_id as string, '已归档内置动作');
  uniq('exercise_names', (r) => r.exercise_id as string, '内置动作改名');
  for (const r of data.exercise_names) {
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    if (!name || name.length > 30) issues.add(`exercise_names ${r.id}：名称须为 1–30 个字`);
  }
  for (const r of data.exercises) {
    if (builtins.ids.has(r.id as string)) issues.add(`exercises：自定义动作 id 与内置动作冲突（${r.id}）`);
    if (builtins.codes.has(r.code as string)) issues.add(`exercises：自定义动作代码与内置动作冲突（${r.code}）`);
  }

  // References.
  const exerciseIds = new Set([...builtins.ids, ...idsOf('exercises')]);
  const plans = idsOf('plans');
  const days = idsOf('plan_days');
  const sessions = idsOf('workout_sessions');
  const equipment = idsOf('equipment_profiles');
  ref('plan_days', 'plan_id', plans, '计划');
  ref('plan_day_exercises', 'plan_day_id', days, '计划日');
  ref('plan_day_exercises', 'exercise_id', exerciseIds, '动作');
  ref('exercise_favorites', 'exercise_id', exerciseIds, '动作');
  ref('exercise_hidden', 'exercise_id', builtins.ids, '内置动作'); // custom exercises use their own archived_at
  ref('exercise_names', 'exercise_id', builtins.ids, '内置动作'); // custom exercises are renamed in their own row
  ref('plans', 'last_advanced_session_id', sessions, '训练');
  ref('workout_sessions', 'plan_id', plans, '计划');
  ref('workout_sessions', 'plan_day_id', days, '计划日');
  ref('workout_exercises', 'session_id', sessions, '训练');
  ref('workout_exercises', 'exercise_id', exerciseIds, '动作');
  ref('workout_sets', 'session_id', sessions, '训练');
  ref('cardio_sessions', 'strength_session_id', sessions, '力量训练');
  ref('cardio_sessions', 'equipment_profile_id', equipment, '器械');
  ref('cardio_offers', 'strength_session_id', sessions, '力量训练');
  const weSession = new Map(data.workout_exercises.map((r) => [r.id as string, r.session_id as string]));
  for (const r of data.workout_sets) {
    const sid = weSession.get(r.workout_exercise_id as string);
    if (sid === undefined) issues.add(`workout_sets ${r.id}：workout_exercise_id 指向不存在的训练动作`);
    else if (sid !== r.session_id) issues.add(`workout_sets ${r.id}：session_id 与所属动作的训练不一致`);
  }

  // Plan pointers stay inside the plan.
  const dayCount = new Map<string, number>();
  for (const d of data.plan_days) dayCount.set(d.plan_id as string, (dayCount.get(d.plan_id as string) ?? 0) + 1);
  for (const p of data.plans) {
    const n = dayCount.get(p.id as string) ?? 0;
    if (n > 0 && (p.next_day_position as number) >= n) issues.add(`plans ${p.id}：下一训练日指针超出计划范围`);
  }
  // History snapshots must be present (name + parseable equipment snapshot already checked).
  for (const r of data.workout_exercises) if (!(r.name as string).trim()) issues.add(`workout_exercises ${r.id}：缺少动作名称快照`);
  // At most one live draft of each kind (the database enforces the same with partial unique indexes).
  const liveDrafts = (t: string) => data[t].filter((r) => r.status === 'draft' && r.deleted_at === null).length;
  if (liveDrafts('workout_sessions') > 1) issues.add('备份中有多个未完成的力量训练草稿');
  if (liveDrafts('cardio_sessions') > 1) issues.add('备份中有多个未完成的有氧草稿');

  // S06: media + favourites. URLs are re-checked (http/https only), embeds must be the allowlisted derivation,
  // local assets must be a safe relative key with the authorized status (mirrors the DB CHECK).
  const creatorIds = idsOf('creators');
  const videoIds = idsOf('saved_videos');
  uniq('exercise_media', (r) => (r.seed_code === null ? `#${r.id}` : (r.seed_code as string)), '预置教学');
  uniq('creators', (r) => (r.seed_code === null ? `#${r.id}` : (r.seed_code as string)), '预置博主');
  uniq('video_exercise_links', (r) => `${r.video_id}#${r.exercise_id}`, '视频关联动作');
  ref('exercise_media', 'exercise_id', exerciseIds, '动作');
  ref('saved_videos', 'creator_id', creatorIds, '博主');
  ref('video_exercise_links', 'video_id', videoIds, '视频');
  ref('video_exercise_links', 'exercise_id', exerciseIds, '动作');
  for (const r of data.exercise_media) {
    const where = `exercise_media ${r.id}`;
    if (r.provider === 'local') {
      if (typeof r.asset_path !== 'string' || !assetExt(r.asset_path)) issues.add(`${where}：素材路径无效`);
      if (r.verification_status !== 'authorized_asset' || r.source_url !== null && !cleanHttpUrl(r.source_url)) issues.add(`${where}：本地素材状态或来源无效`);
      if (r.embed_url !== null) issues.add(`${where}：本地素材不能有嵌入地址`);
    } else {
      if (typeof r.source_url !== 'string' || !cleanHttpUrl(r.source_url) || cleanHttpUrl(r.source_url) !== r.source_url) issues.add(`${where}：链接无效`);
      else if (!isDerivedEmbed(r.provider as string, r.source_url, r.embed_url as string | null)) issues.add(`${where}：嵌入地址不在允许名单或与链接不符`);
      if (r.asset_path !== null || r.verification_status === 'authorized_asset') issues.add(`${where}：外链不能标为授权本地素材`);
    }
    if (r.asset_sha256 !== null && !/^[0-9a-f]{64}$/.test(r.asset_sha256 as string)) issues.add(`${where}：sha256 无效`);
  }
  for (const r of data.creators) if (r.profile_url !== null && cleanHttpUrl(r.profile_url) !== r.profile_url) issues.add(`creators ${r.id}：链接无效`);
  for (const r of data.saved_videos) {
    if (cleanHttpUrl(r.url) !== r.url) issues.add(`saved_videos ${r.id}：链接无效`);
    const tags = JSON.parse(r.tags as string);
    if (!Array.isArray(tags) || tags.length > 10 || tags.some((t) => typeof t !== 'string' || t.length > 20)) issues.add(`saved_videos ${r.id}：标签无效`);
  }

  return { issues: issues.list, data, settings };
}

// ---- Preview + restore --------------------------------------------------------------------------
export type Counts = Record<string, number>;
export type Preview = {
  schemaVersion: number;
  exportedAt: string | null;
  incoming: Counts;
  current: Counts;
  blockers: string[];
  epoch: number;
};

async function builtins(env: Env): Promise<Builtins> {
  const r = await env.DB.prepare('SELECT id, code FROM exercises WHERE user_id IS NULL').all<{ id: string; code: string }>();
  return { ids: new Set(r.results.map((x) => x.id)), codes: new Set(r.results.map((x) => x.code)) };
}

async function currentCounts(env: Env, userId: string): Promise<Counts> {
  const res = await env.DB.batch<{ n: number }>(TABLES.map((t) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t.table} WHERE user_id = ?`).bind(userId)));
  const out: Counts = {};
  TABLES.forEach((t, i) => (out[t.table] = res[i].results[0]?.n ?? 0));
  return out;
}

/** Server-side state that must be handled first (live drafts would be silently replaced). */
async function currentBlockers(env: Env, userId: string): Promise<string[]> {
  const r = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM workout_sessions WHERE user_id = ?1 AND status = 'draft' AND deleted_at IS NULL) AS w,
            (SELECT COUNT(*) FROM cardio_sessions WHERE user_id = ?1 AND status = 'draft' AND deleted_at IS NULL) AS c`,
  )
    .bind(userId)
    .first<{ w: number; c: number }>();
  const out: string[] = [];
  if (r && r.w > 0) out.push('服务器上有未完成的力量训练草稿：请先完成或放弃后再恢复');
  if (r && r.c > 0) out.push('服务器上有未完成的有氧草稿：请先完成或放弃后再恢复');
  return out;
}

function parseChecked(raw: unknown, b: Builtins) {
  const up = upgradeBackup(raw);
  if ('error' in up) throw new HttpError(422, up.code, up.error);
  const v = validateBackup(up.file, b);
  if (v.issues.length) throw new HttpError(422, 'invalid_backup', '备份文件校验失败，未做任何修改', { issues: v.issues });
  return { file: up.file, ...v };
}

const countsOf = (data: Record<string, Row[]>): Counts => Object.fromEntries(TABLES.map((t) => [t.table, data[t.table].length]));

export async function previewImport(env: Env, userId: string, raw: unknown, now: number): Promise<Preview> {
  await ensureTraining(env, userId, now); // guarantees the built-in catalogue exists for reference checks
  const checked = parseChecked(raw, await builtins(env));
  const [current, blockers, state] = await Promise.all([currentCounts(env, userId), currentBlockers(env, userId), getDataState(env, userId)]);
  return {
    schemaVersion: checked.file.schemaVersion,
    exportedAt: typeof checked.file.exportedAt === 'string' ? checked.file.exportedAt : null,
    incoming: countsOf(checked.data),
    current,
    blockers,
    epoch: state.epoch,
  };
}

/** Saves the current data as a short-lived restore point (chunked) and prunes old ones. */
export async function saveRestorePoint(env: Env, userId: string, now: number): Promise<string> {
  const json = JSON.stringify(await exportBackup(env, userId, now));
  const id = crypto.randomUUID();
  const db = env.DB;
  const chunks: string[] = [];
  for (let i = 0; i < json.length; i += CHUNK_CHARS) chunks.push(json.slice(i, i + CHUNK_CHARS));
  const stale = `SELECT id FROM restore_points WHERE user_id = ?1 AND (expires_at < ?2 OR id NOT IN (SELECT id FROM restore_points WHERE user_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ${RESTORE_POINTS_KEPT}))`;
  await db.batch([
    db
      .prepare('INSERT INTO restore_points (id, user_id, schema_version, size_bytes, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, userId, BACKUP_SCHEMA_VERSION, new TextEncoder().encode(json).length, now, now + RESTORE_POINT_TTL_MS),
    ...chunks.map((c, i) => db.prepare('INSERT INTO restore_point_chunks (point_id, seq, data) VALUES (?, ?, ?)').bind(id, i, c)),
    db.prepare(`DELETE FROM restore_point_chunks WHERE point_id IN (${stale})`).bind(userId, now),
    db.prepare(`DELETE FROM restore_points WHERE id IN (${stale})`).bind(userId, now),
  ]);
  return id;
}

export async function listRestorePoints(env: Env, userId: string, now: number) {
  const r = await env.DB.prepare('SELECT id, size_bytes, created_at, expires_at FROM restore_points WHERE user_id = ? AND expires_at >= ? ORDER BY created_at DESC, id DESC')
    .bind(userId, now)
    .all<{ id: string; size_bytes: number; created_at: number; expires_at: number }>();
  return r.results.map((x) => ({ id: x.id, sizeBytes: x.size_bytes, createdAt: new Date(x.created_at).toISOString(), expiresAt: new Date(x.expires_at).toISOString() }));
}

export async function readRestorePoint(env: Env, userId: string, id: string, now: number): Promise<{ json: string; createdAt: number } | null> {
  const p = await env.DB.prepare('SELECT created_at FROM restore_points WHERE id = ? AND user_id = ? AND expires_at >= ?').bind(id, userId, now).first<{ created_at: number }>();
  if (!p) return null;
  const r = await env.DB.prepare('SELECT data FROM restore_point_chunks WHERE point_id = ? ORDER BY seq').bind(id).all<{ data: string }>();
  return { json: r.results.map((x) => x.data).join(''), createdAt: p.created_at };
}

function insertStatements(env: Env, userId: string, table: string, cols: Col[], rows: Row[]): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  const sql = `INSERT INTO ${table} (user_id, ${colList(cols)}) SELECT ?1, ${cols.map((c) => J(c.name)).join(', ')} FROM json_each(?2)`;
  let chunk: Row[] = [];
  let size = 0;
  const flush = () => {
    if (chunk.length) out.push(env.DB.prepare(sql).bind(userId, JSON.stringify(chunk)));
    chunk = [];
    size = 0;
  };
  for (const r of rows) {
    // Only the known columns go in (validated already), in a stable shape.
    const row: Row = {};
    for (const c of cols) row[c.name] = r[c.name] ?? null;
    const len = JSON.stringify(row).length;
    if (size + len > CHUNK_CHARS) flush();
    chunk.push(row);
    size += len;
  }
  flush();
  return out;
}

export type RestoreOptions = {
  /** Wait for writes that passed the epoch check just before the lock (ms). */
  graceMs?: number;
  /** Test-only: add a failing statement at the end of the restore batch. */
  injectFault?: boolean;
};

export async function restoreBackup(env: Env, userId: string, raw: unknown, sentEpoch: number, now: number, opts: RestoreOptions = {}) {
  await ensureTraining(env, userId, now);
  await ensureDataState(env, userId, now);
  const checked = parseChecked(raw, await builtins(env));
  const blockers = await currentBlockers(env, userId);
  if (blockers.length) throw new HttpError(409, 'drafts_pending', blockers[0], { blockers });

  const restorePointId = await saveRestorePoint(env, userId, now);

  // Lock + new epoch in one conditional statement: concurrent restores or stale epochs lose here.
  const lock = await env.DB.prepare(
    'UPDATE data_state SET epoch = epoch + 1, lock_until = ?1, updated_at = ?2 WHERE user_id = ?3 AND epoch = ?4 AND (lock_until IS NULL OR lock_until <= ?2)',
  )
    .bind(now + LOCK_MS, now, userId, sentEpoch)
    .run();
  if (lock.meta.changes !== 1) throw new HttpError(409, 'stale_epoch', '数据状态已变化（可能另一台设备正在恢复），请刷新后重试');
  const unlock = () => env.DB.prepare('UPDATE data_state SET lock_until = NULL WHERE user_id = ?').bind(userId);

  try {
    if (opts.graceMs) await new Promise((r) => setTimeout(r, opts.graceMs));
    // A draft created between the preflight and the lock would be lost: check again under the lock.
    const late = await currentBlockers(env, userId);
    if (late.length) throw new HttpError(409, 'drafts_pending', late[0], { blockers: late });

    const db = env.DB;
    const stmts: D1PreparedStatement[] = [];
    for (const t of [...TABLES].reverse()) stmts.push(db.prepare(`DELETE FROM ${t.table} WHERE user_id = ?`).bind(userId));
    stmts.push(db.prepare('DELETE FROM user_settings WHERE user_id = ?').bind(userId));
    if (checked.settings) {
      stmts.push(...insertStatements(env, userId, 'user_settings', SETTINGS_COLS, [checked.settings]));
    } else {
      stmts.push(db.prepare('INSERT INTO user_settings (user_id, timezone, updated_at) VALUES (?, ?, ?)').bind(userId, env.APP_TIMEZONE || 'Asia/Singapore', now));
    }
    for (const t of TABLES) stmts.push(...insertStatements(env, userId, t.table, t.cols, checked.data[t.table]));
    if (opts.injectFault) stmts.push(db.prepare('INSERT INTO data_state (user_id, epoch, updated_at) VALUES (NULL, 1, 0)'));
    stmts.push(unlock());
    await db.batch(stmts);
  } catch (e) {
    await unlock().run();
    if (e instanceof HttpError) throw e;
    console.error('restore failed', e instanceof Error ? e.name : 'unknown');
    throw new HttpError(422, 'restore_failed', '恢复失败，已回滚，数据未改变');
  }
  return { epoch: sentEpoch + 1, counts: countsOf(checked.data), restorePointId };
}

// ---- CSV ------------------------------------------------------------------------------------
/** Text cells: quoted, and a leading = + - @ tab or CR is neutralised so spreadsheets never run it as a formula. */
export function csvText(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const safe = /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
  return '"' + safe.replace(/"/g, '""') + '"';
}
export const csvNum = (v: number | null | undefined, digits?: number) => (v === null || v === undefined ? '' : digits === undefined ? String(v) : v.toFixed(digits).replace(/\.?0+$/, ''));
const yesNo = (v: number | null) => (v ? '是' : '否');
export const BOM = '﻿';

const timeOf = (ms: number | null, tz: string) =>
  ms === null ? '' : new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));

export function checkRange(from?: string, to?: string) {
  if ((from && !isRealDate(from)) || (to && !isRealDate(to)) || (from && to && from > to)) throw new HttpError(400, 'invalid_range', '日期范围无效');
}

const WEIGHT_MODE: Record<string, string> = {
  machine_display: '器械显示重量',
  dumbbell_each: '每只哑铃',
  external_total: '外部总重',
  bodyweight: '自重',
  assisted: '辅助',
};
const SCALE: Record<string, string> = { kg: 'kg 刻度', level: '档位', none: '' };
const SET_STATUS: Record<string, string> = { completed: '已完成', pending: '未完成', skipped: '跳过' };
const SIDE: Record<string, string> = { none: '', left: '左', right: '右' };
const CARDIO_TYPE: Record<string, string> = { treadmill_run: '跑步机跑步', treadmill_walk: '跑步机快走', cycle: '单车', outdoor_walk: '户外步行' };

export async function strengthCsv(env: Env, userId: string, from?: string, to?: string): Promise<string> {
  checkRange(from, to);
  const r = await env.DB.prepare(
    `SELECT s.id AS sid, s.local_date, s.timezone, s.started_at, s.plan_name, s.day_name, s.is_backfill,
            we.name, we.equipment_snapshot, we.weight_mode, we.scale, we.skipped,
            ws.set_index, ws.set_type, ws.side, ws.weight_g, ws.level, ws.assist_g, ws.reps, ws.duration_sec, ws.load_multiplier, ws.rir,
            ws.status, ws.pain_flag, ws.form_flag, ws.notes
       FROM workout_sets ws
       JOIN workout_exercises we ON we.id = ws.workout_exercise_id
       JOIN workout_sessions s ON s.id = ws.session_id
      WHERE s.user_id = ?1 AND s.status = 'completed' AND s.deleted_at IS NULL
        AND (?2 IS NULL OR s.local_date >= ?2) AND (?3 IS NULL OR s.local_date <= ?3)
      ORDER BY s.local_date, s.started_at, s.id, we.position, ws.set_index, ws.side`,
  )
    .bind(userId, from ?? null, to ?? null)
    .all<Record<string, any>>();
  const head = ['日期', '开始时间', '计划', '训练日', '补录', '动作', '器械', '机器编号', '座椅', '把手', '负重口径', '刻度', '组序', '组类型', '侧别', '重量(kg)', '档位', '辅助(kg)', '次数', '时长(秒)', '负重倍数', 'RIR', '完成状态', '动作已跳过', '疼痛', '动作变形', '组备注', '训练ID'];
  const lines = [head.map(csvText).join(',')];
  for (const x of r.results) {
    let eq: { name?: string; machineNo?: string | null; seatSetting?: string | null; handle?: string | null } | null = null;
    try {
      eq = JSON.parse(x.equipment_snapshot);
    } catch {
      eq = null;
    }
    lines.push(
      [
        csvText(x.local_date),
        csvText(timeOf(x.started_at, x.timezone)),
        csvText(x.plan_name),
        csvText(x.day_name),
        csvText(yesNo(x.is_backfill)),
        csvText(x.name),
        csvText(eq?.name),
        csvText(eq?.machineNo),
        csvText(eq?.seatSetting),
        csvText(eq?.handle),
        csvText(WEIGHT_MODE[x.weight_mode] ?? x.weight_mode),
        csvText(SCALE[x.scale] ?? x.scale),
        csvNum(x.set_index + 1),
        csvText(x.set_type === 'warmup' ? '热身' : '正式'),
        csvText(SIDE[x.side] ?? x.side),
        csvNum(x.weight_g === null ? null : x.weight_g / 1000, 3),
        csvNum(x.level),
        csvNum(x.assist_g === null ? null : x.assist_g / 1000, 3),
        csvNum(x.reps),
        csvNum(x.duration_sec),
        csvNum(x.load_multiplier),
        csvNum(x.rir),
        csvText(SET_STATUS[x.status] ?? x.status),
        csvText(yesNo(x.skipped)),
        csvText(yesNo(x.pain_flag)),
        csvText(yesNo(x.form_flag)),
        csvText(x.notes),
        csvText(x.sid),
      ].join(','),
    );
  }
  return BOM + lines.join('\r\n') + '\r\n';
}

const pace = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

export async function cardioCsv(env: Env, userId: string, from?: string, to?: string): Promise<string> {
  checkRange(from, to);
  const r = await env.DB.prepare(
    `SELECT c.*, s.local_date AS strength_date
       FROM cardio_sessions c LEFT JOIN workout_sessions s ON s.id = c.strength_session_id
      WHERE c.user_id = ?1 AND c.status = 'completed' AND c.deleted_at IS NULL
        AND (?2 IS NULL OR c.local_date >= ?2) AND (?3 IS NULL OR c.local_date <= ?3)
      ORDER BY c.local_date, c.started_at, c.id`,
  )
    .bind(userId, from ?? null, to ?? null)
    .all<Record<string, any>>();
  const head = ['日期', '开始时间', '类型', '设备', '机器编号', '补录', '时长(分钟)', '距离(km)', '平均速度(km/h)', '配速(/km)', '坡度(%)', '阻力', '平均心率', '设备热量(kcal)', 'RPE', '关联力量训练日期', '备注', '记录ID'];
  const lines = [head.map(csvText).join(',')];
  for (const x of r.results) {
    const secs = x.active_seconds as number;
    const dist = x.distance_m as number | null;
    const speed = dist !== null && secs > 0 ? dist / 1000 / (secs / 3600) : null;
    const p = dist !== null && dist > 0 && secs > 0 && x.type !== 'cycle' ? Math.round(secs / (dist / 1000)) : null;
    lines.push(
      [
        csvText(x.local_date),
        csvText(timeOf(x.started_at, x.timezone)),
        csvText(CARDIO_TYPE[x.type] ?? x.type),
        csvText(x.equipment_name),
        csvText(x.machine_no),
        csvText(yesNo(x.is_backfill)),
        csvNum(secs / 60, 1),
        csvNum(dist === null ? null : dist / 1000, 3),
        csvNum(speed, 2),
        csvText(p === null ? '' : pace(p)),
        csvNum(x.incline_percent, 1),
        csvNum(x.resistance),
        csvNum(x.avg_hr),
        csvNum(x.device_kcal),
        csvNum(x.effort),
        csvText(x.strength_date),
        csvText(x.notes),
        csvText(x.id),
      ].join(','),
    );
  }
  return BOM + lines.join('\r\n') + '\r\n';
}
