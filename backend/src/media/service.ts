// S06: teaching media (links, allowlisted embeds, private local assets) and creator favourites.
// Rules: nothing is fetched from user URLs; embed URLs are derived by classifyUrl(); local assets are only
// registered by the deployer CLI (scripts/media-register.mjs) and served to a logged-in user from the private
// MEDIA bucket with a fixed content type. Missing storage/file degrades to "素材缺失/待补", never an error page.
import type { Env } from '../env';
import { EXERCISES } from '../training/catalog';
import { exerciseAvailable, exerciseOut, HttpError, loadEquipment, loadExercises, planInsertStmts, type ExerciseRow } from '../training/service';
import { CUSTOM_SLOT } from '../training/templates';
import { ASSET_TYPES, assetExt, classifyUrl, cleanHttpUrl, MAX_ASSET_BYTES } from './urls';

// ---- Presets (seeded once per user; unique seed_code, so edits/hiding are never undone) ----------
const PAGE_CHECKED_AT = Date.UTC(2026, 11, 13);
export const PRESET_CREATORS = [
  { seed: 'creator_a', name: '博主 A', url: 'https://v.douyin.com/pMy6z_9020Q/' },
  { seed: 'creator_b', name: '博主 B', url: 'https://v.douyin.com/N7y8cp0j4SY/' },
];
const CREATOR_NOTE = '抖音分享短链接（预置）。昵称、头像与训练方法未核实，可自行编辑。';
export const PRESET_MEDIA = [
  {
    seed: 'mns_incline_db_press',
    exerciseCode: 'incline_db_press',
    url: 'https://www.muscleandstrength.com/exercises/incline-dumbbell-bench-press.html',
    title: 'Muscle & Strength 原站教学页',
    note: '2026-12-13 检查过页面标题；未验证视频播放，不代表拥有媒体授权。',
  },
];

export async function ensureMedia(env: Env, userId: string, now: number) {
  const db = env.DB;
  const stmts: D1PreparedStatement[] = PRESET_CREATORS.map((c) =>
    db
      .prepare('INSERT OR IGNORE INTO creators (id, user_id, seed_code, name, profile_url, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), userId, c.seed, c.name, c.url, CREATOR_NOTE, now, now),
  );
  for (const m of PRESET_MEDIA) {
    const ex = EXERCISES.find((e) => e.code === m.exerciseCode);
    if (!ex) continue;
    const { provider, embedUrl } = classifyUrl(m.url);
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO exercise_media (id, user_id, exercise_id, seed_code, provider, source_url, embed_url, title, note, verification_status, verified_at, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'page_checked', ?, ?, ? WHERE EXISTS (SELECT 1 FROM exercises WHERE id = ?)`,
        )
        .bind(crypto.randomUUID(), userId, ex.id, m.seed, provider, m.url, embedUrl, m.title, m.note, PAGE_CHECKED_AT, now, now, ex.id),
    );
  }
  await db.batch(stmts);
}

// ---- Exercise media -----------------------------------------------------------------------------
type MediaRow = {
  id: string;
  exercise_id: string;
  seed_code: string | null;
  provider: 'link' | 'youtube' | 'bilibili' | 'local';
  source_url: string | null;
  embed_url: string | null;
  asset_path: string | null;
  title: string | null;
  author: string | null;
  license: string | null;
  note: string | null;
  verification_status: 'provided_unverified' | 'page_checked' | 'authorized_asset';
  verified_at: number | null;
  archived_at: number | null;
  created_at: number;
};

async function fileStatus(env: Env, path: string | null): Promise<'ok' | 'missing' | 'unavailable'> {
  if (!path || !assetExt(path)) return 'missing';
  if (!env.MEDIA) return 'unavailable';
  const head = await env.MEDIA.head(path);
  return head && head.size <= MAX_ASSET_BYTES ? 'ok' : 'missing';
}

async function mediaOut(env: Env, r: MediaRow) {
  const local = r.provider === 'local';
  const ext = local && r.asset_path ? assetExt(r.asset_path) : null;
  return {
    id: r.id,
    exerciseId: r.exercise_id,
    provider: r.provider,
    sourceUrl: r.source_url,
    embedUrl: r.embed_url,
    fileUrl: local ? `/api/v1/media/${r.id}/file` : null,
    mediaType: (local ? (ext === 'gif' ? 'gif' : 'video') : r.embed_url ? 'video' : 'page') as 'video' | 'gif' | 'page',
    fileStatus: local ? await fileStatus(env, r.asset_path) : null,
    title: r.title,
    author: r.author,
    license: r.license,
    note: r.note,
    verificationStatus: r.verification_status,
    verifiedAt: r.verified_at,
    preset: r.seed_code !== null,
    archived: r.archived_at !== null,
    createdAt: r.created_at,
  };
}

async function visibleExercise(env: Env, userId: string, exerciseId: string) {
  const ex = await env.DB.prepare('SELECT id FROM exercises WHERE id = ? AND (user_id IS NULL OR user_id = ?)').bind(exerciseId, userId).first();
  if (!ex) throw new HttpError(404, 'not_found', '动作不存在');
}

export async function listExerciseMedia(env: Env, userId: string, exerciseId: string, includeArchived = false) {
  await visibleExercise(env, userId, exerciseId);
  const r = await env.DB.prepare(
    `SELECT * FROM exercise_media WHERE user_id = ? AND exercise_id = ? ${includeArchived ? '' : 'AND archived_at IS NULL'}
     ORDER BY CASE verification_status WHEN 'authorized_asset' THEN 0 WHEN 'page_checked' THEN 1 ELSE 2 END, created_at, id`,
  )
    .bind(userId, exerciseId)
    .all<MediaRow>();
  const items = await Promise.all(r.results.map((m) => mediaOut(env, m)));
  // "Available" means something the user can actually open: a link/embed, or a local file that exists.
  const usable = items.some((m) => !m.archived && (m.provider !== 'local' || m.fileStatus === 'ok'));
  return { exerciseId, teachingStatus: (usable ? 'available' : 'pending') as 'available' | 'pending', items };
}

const MAX_MEDIA_PER_EXERCISE = 10;

export async function addMedia(
  env: Env,
  userId: string,
  exerciseId: string,
  x: { id: string; url: string; title?: string | null; author?: string | null; note?: string | null },
  now: number,
) {
  await visibleExercise(env, userId, exerciseId);
  const existing = await env.DB.prepare('SELECT user_id, exercise_id FROM exercise_media WHERE id = ?').bind(x.id).first<{ user_id: string; exercise_id: string }>();
  if (existing) {
    if (existing.user_id !== userId || existing.exercise_id !== exerciseId) throw new HttpError(409, 'id_conflict', 'ID 冲突，请重试');
    return; // idempotent retry
  }
  const url = cleanHttpUrl(x.url);
  if (!url) throw new HttpError(422, 'bad_url', '链接无效：只支持 http/https 网址');
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM exercise_media WHERE user_id = ? AND exercise_id = ? AND archived_at IS NULL').bind(userId, exerciseId).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_MEDIA_PER_EXERCISE) throw new HttpError(422, 'too_many', `每个动作最多 ${MAX_MEDIA_PER_EXERCISE} 条教学`);
  const { provider, embedUrl } = classifyUrl(url);
  await env.DB.prepare(
    `INSERT INTO exercise_media (id, user_id, exercise_id, provider, source_url, embed_url, title, author, note, verification_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'provided_unverified', ?, ?)`,
  )
    .bind(x.id, userId, exerciseId, provider, url, embedUrl, x.title || null, x.author || null, x.note || null, now, now)
    .run();
}

async function ownMedia(env: Env, userId: string, id: string): Promise<MediaRow> {
  const r = await env.DB.prepare('SELECT * FROM exercise_media WHERE id = ? AND user_id = ?').bind(id, userId).first<MediaRow>();
  if (!r) throw new HttpError(404, 'not_found', '教学条目不存在');
  return r;
}

export async function patchMedia(
  env: Env,
  userId: string,
  id: string,
  p: { title?: string | null; author?: string | null; note?: string | null; status?: 'provided_unverified' | 'page_checked'; archived?: boolean },
  now: number,
) {
  const r = await ownMedia(env, userId, id);
  if (p.status !== undefined && r.provider === 'local') throw new HttpError(422, 'asset_status', '本地授权素材的状态只能由部署者登记');
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];
  const set = (col: string, v: string | number | null) => (sets.push(`${col} = ?`), vals.push(v));
  if (p.title !== undefined) set('title', p.title || null);
  if (p.author !== undefined) set('author', p.author || null);
  if (p.note !== undefined) set('note', p.note || null);
  if (p.status !== undefined && p.status !== r.verification_status) {
    set('verification_status', p.status);
    set('verified_at', p.status === 'page_checked' ? now : null);
  }
  if (p.archived !== undefined) set('archived_at', p.archived ? (r.archived_at ?? now) : null);
  if (!sets.length) return (await mediaOut(env, r));
  set('updated_at', now);
  await env.DB.prepare(`UPDATE exercise_media SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`)
    .bind(...vals, id, userId)
    .run();
  return mediaOut(env, await ownMedia(env, userId, id));
}

/** Streams a registered private asset to its owner. Fixed type by extension, nosniff, sandboxed, Range-aware. */
export async function serveAsset(env: Env, userId: string, id: string, range: string | undefined): Promise<Response> {
  const json = (status: number, error: string, message: string) =>
    new Response(JSON.stringify({ error, message }), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  const r = await env.DB.prepare("SELECT asset_path FROM exercise_media WHERE id = ? AND user_id = ? AND provider = 'local' AND archived_at IS NULL")
    .bind(id, userId)
    .first<{ asset_path: string }>();
  if (!r) return json(404, 'not_found', '素材不存在');
  const ext = assetExt(r.asset_path);
  if (!ext) return json(404, 'media_invalid', '素材路径无效');
  if (!env.MEDIA) return json(404, 'media_unavailable', '素材存储未配置，暂不可播放');
  const head = await env.MEDIA.head(r.asset_path);
  if (!head) return json(404, 'media_missing', '素材文件缺失');
  if (head.size > MAX_ASSET_BYTES) return json(404, 'media_invalid', '素材文件过大');
  const headers = new Headers({
    'Content-Type': ASSET_TYPES[ext],
    'Content-Disposition': `inline; filename="teaching.${ext}"`,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  });
  let offset = 0;
  let length = head.size;
  let partial = false;
  const m = range ? /^bytes=(\d+)-(\d*)$/.exec(range.trim()) : null;
  if (m) {
    const start = Number(m[1]);
    const end = m[2] ? Math.min(Number(m[2]), head.size - 1) : head.size - 1;
    if (!Number.isSafeInteger(start) || start >= head.size || end < start) {
      headers.set('Content-Range', `bytes */${head.size}`);
      return new Response(null, { status: 416, headers });
    }
    offset = start;
    length = end - start + 1;
    partial = true;
  }
  const obj = await env.MEDIA.get(r.asset_path, partial ? { range: { offset, length } } : undefined);
  if (!obj || !('body' in obj)) return json(404, 'media_missing', '素材文件缺失');
  headers.set('Content-Length', String(length));
  if (partial) headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${head.size}`);
  return new Response(obj.body, { status: partial ? 206 : 200, headers });
}

// ---- Creators + saved videos --------------------------------------------------------------------
type CreatorRow = { id: string; seed_code: string | null; name: string; profile_url: string | null; note: string | null; n: number };

export async function listCreators(env: Env, userId: string) {
  const r = await env.DB.prepare(
    `SELECT c.id, c.seed_code, c.name, c.profile_url, c.note, (SELECT COUNT(*) FROM saved_videos v WHERE v.creator_id = c.id) AS n
     FROM creators c WHERE c.user_id = ? ORDER BY c.seed_code IS NULL, c.seed_code, c.created_at, c.id`,
  )
    .bind(userId)
    .all<CreatorRow>();
  return r.results.map((c) => ({ id: c.id, name: c.name, profileUrl: c.profile_url, note: c.note, preset: c.seed_code !== null, videoCount: c.n }));
}

async function ownCreator(env: Env, userId: string, id: string) {
  const r = await env.DB.prepare('SELECT id FROM creators WHERE id = ? AND user_id = ?').bind(id, userId).first();
  if (!r) throw new HttpError(422, 'unknown_creator', '博主不存在');
}

export async function patchCreator(env: Env, userId: string, id: string, p: { name?: string; profileUrl?: string | null; note?: string | null }, now: number) {
  const row = await env.DB.prepare('SELECT id FROM creators WHERE id = ? AND user_id = ?').bind(id, userId).first();
  if (!row) throw new HttpError(404, 'not_found', '博主不存在');
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];
  if (p.name !== undefined) sets.push('name = ?'), vals.push(p.name);
  if (p.profileUrl !== undefined) {
    const u = p.profileUrl === null || p.profileUrl === '' ? null : cleanHttpUrl(p.profileUrl);
    if (p.profileUrl && !u) throw new HttpError(422, 'bad_url', '链接无效：只支持 http/https 网址');
    sets.push('profile_url = ?'), vals.push(u);
  }
  if (p.note !== undefined) sets.push('note = ?'), vals.push(p.note || null);
  if (sets.length) {
    await env.DB.prepare(`UPDATE creators SET ${sets.join(', ')}, updated_at = ? WHERE id = ? AND user_id = ?`)
      .bind(...vals, now, id, userId)
      .run();
  }
  return (await listCreators(env, userId)).find((c) => c.id === id)!;
}

export function siteLabel(url: string): string {
  const host = new URL(url).hostname.toLowerCase();
  if (host === 'douyin.com' || host.endsWith('.douyin.com')) return '抖音';
  if (host === 'youtu.be' || host.endsWith('youtube.com')) return 'YouTube';
  if (host.endsWith('bilibili.com') || host === 'b23.tv') return 'B站';
  return host;
}

type VideoRow = { id: string; creator_id: string | null; url: string; title: string | null; tags: string; note: string | null; created_at: number; updated_at: number };

export async function listVideos(env: Env, userId: string, creatorId?: string) {
  const [videos, links, eq, exs] = await Promise.all([
    env.DB.prepare(`SELECT * FROM saved_videos WHERE user_id = ? ${creatorId ? 'AND creator_id = ?' : ''} ORDER BY created_at DESC, id`)
      .bind(...(creatorId ? [userId, creatorId] : [userId]))
      .all<VideoRow>(),
    env.DB.prepare('SELECT video_id, exercise_id FROM video_exercise_links WHERE user_id = ? ORDER BY created_at, id').bind(userId).all<{ video_id: string; exercise_id: string }>(),
    loadEquipment(env, userId),
    loadExercises(env, userId),
  ]);
  const byId = new Map(exs.map((e) => [e.id, e]));
  const linked = new Map<string, { exerciseId: string; name: string; available: boolean; archived: boolean }[]>();
  for (const l of links.results) {
    const e = byId.get(l.exercise_id);
    if (!e) continue;
    const list = linked.get(l.video_id) ?? [];
    list.push({ exerciseId: e.id, name: e.name, available: exerciseAvailable(e, eq), archived: e.archived_at !== null });
    linked.set(l.video_id, list);
  }
  return videos.results.map((v) => ({
    id: v.id,
    creatorId: v.creator_id,
    url: v.url,
    site: siteLabel(v.url),
    title: v.title,
    tags: parseTags(v.tags),
    note: v.note,
    exercises: linked.get(v.id) ?? [],
    createdAt: v.created_at,
    updatedAt: v.updated_at,
  }));
}

const parseTags = (s: string): string[] => {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const cleanTags = (tags: string[]) => [...new Set(tags.map((t) => t.trim()).filter(Boolean))];

async function checkExercises(env: Env, userId: string, ids: string[]): Promise<ExerciseRow[]> {
  const exs = await loadExercises(env, userId);
  const byId = new Map(exs.map((e) => [e.id, e]));
  const out: ExerciseRow[] = [];
  for (const id of new Set(ids)) {
    const e = byId.get(id);
    if (!e) throw new HttpError(422, 'unknown_exercise', '动作不存在');
    out.push(e);
  }
  return out;
}

function linkStmts(env: Env, userId: string, videoId: string, exerciseIds: string[], now: number) {
  return [
    env.DB.prepare('DELETE FROM video_exercise_links WHERE video_id = ? AND user_id = ?').bind(videoId, userId),
    ...[...new Set(exerciseIds)].map((ex, i) =>
      env.DB.prepare('INSERT INTO video_exercise_links (id, user_id, video_id, exercise_id, created_at) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), userId, videoId, ex, now + i),
    ),
  ];
}

const MAX_VIDEOS = 500;

export async function addVideo(
  env: Env,
  userId: string,
  x: { id: string; url: string; creatorId?: string | null; title?: string | null; tags?: string[]; note?: string | null; exerciseIds?: string[] },
  now: number,
) {
  const existing = await env.DB.prepare('SELECT user_id FROM saved_videos WHERE id = ?').bind(x.id).first<{ user_id: string }>();
  if (existing) {
    if (existing.user_id !== userId) throw new HttpError(409, 'id_conflict', 'ID 冲突，请重试');
    return;
  }
  const url = cleanHttpUrl(x.url);
  if (!url) throw new HttpError(422, 'bad_url', '链接无效：只支持 http/https 网址');
  if (x.creatorId) await ownCreator(env, userId, x.creatorId);
  if (x.exerciseIds?.length) await checkExercises(env, userId, x.exerciseIds);
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM saved_videos WHERE user_id = ?').bind(userId).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_VIDEOS) throw new HttpError(422, 'too_many', `最多收藏 ${MAX_VIDEOS} 条视频`);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO saved_videos (id, user_id, creator_id, url, title, tags, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(
      x.id,
      userId,
      x.creatorId ?? null,
      url,
      x.title || null,
      JSON.stringify(cleanTags(x.tags ?? [])),
      x.note || null,
      now,
      now,
    ),
    ...(x.exerciseIds?.length ? linkStmts(env, userId, x.id, x.exerciseIds, now) : []),
  ]);
}

async function ownVideo(env: Env, userId: string, id: string) {
  const r = await env.DB.prepare('SELECT * FROM saved_videos WHERE id = ? AND user_id = ?').bind(id, userId).first<VideoRow>();
  if (!r) throw new HttpError(404, 'not_found', '收藏的视频不存在');
  return r;
}

export async function getVideo(env: Env, userId: string, id: string) {
  await ownVideo(env, userId, id);
  return (await listVideos(env, userId)).find((v) => v.id === id)!;
}

export async function patchVideo(
  env: Env,
  userId: string,
  id: string,
  p: { url?: string; creatorId?: string | null; title?: string | null; tags?: string[]; note?: string | null; exerciseIds?: string[] },
  now: number,
) {
  await ownVideo(env, userId, id);
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];
  if (p.url !== undefined) {
    const u = cleanHttpUrl(p.url);
    if (!u) throw new HttpError(422, 'bad_url', '链接无效：只支持 http/https 网址');
    sets.push('url = ?'), vals.push(u);
  }
  if (p.creatorId !== undefined) {
    if (p.creatorId) await ownCreator(env, userId, p.creatorId);
    sets.push('creator_id = ?'), vals.push(p.creatorId);
  }
  if (p.title !== undefined) sets.push('title = ?'), vals.push(p.title || null);
  if (p.tags !== undefined) sets.push('tags = ?'), vals.push(JSON.stringify(cleanTags(p.tags)));
  if (p.note !== undefined) sets.push('note = ?'), vals.push(p.note || null);
  if (p.exerciseIds !== undefined) await checkExercises(env, userId, p.exerciseIds);
  const stmts = [
    env.DB.prepare(`UPDATE saved_videos SET ${[...sets, 'updated_at = ?'].join(', ')} WHERE id = ? AND user_id = ?`).bind(...vals, now, id, userId),
    ...(p.exerciseIds !== undefined ? linkStmts(env, userId, id, p.exerciseIds, now) : []),
  ];
  await env.DB.batch(stmts);
  return getVideo(env, userId, id);
}

export async function deleteVideo(env: Env, userId: string, id: string) {
  await ownVideo(env, userId, id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM video_exercise_links WHERE video_id = ? AND user_id = ?').bind(id, userId),
    env.DB.prepare('DELETE FROM saved_videos WHERE id = ? AND user_id = ?').bind(id, userId),
  ]);
}

/** Copies the exercises the user CONFIRMED into a new, editable, inactive one-day plan. Nothing about the
 *  creator's method is invented: targets are the exercise library's own recommendation (or 3×8–12). */
export async function videoToPlan(env: Env, userId: string, videoId: string, x: { planId: string; name?: string; exerciseIds: string[] }, now: number) {
  const v = await ownVideo(env, userId, videoId);
  const exists = await env.DB.prepare('SELECT user_id FROM plans WHERE id = ?').bind(x.planId).first<{ user_id: string }>();
  if (exists) {
    if (exists.user_id !== userId) throw new HttpError(409, 'id_conflict', 'ID 冲突，请重试');
    return x.planId; // idempotent retry
  }
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM plans WHERE user_id = ?').bind(userId).first<{ n: number }>();
  if ((count?.n ?? 0) >= 30) throw new HttpError(422, 'too_many_plans', '最多 30 个计划，请先归档或整理');
  const [eq, exs] = await Promise.all([loadEquipment(env, userId), loadExercises(env, userId)]);
  const all = new Map(exs.map((e) => [e.id, e]));
  const chosen = await checkExercises(env, userId, x.exerciseIds);
  const blocked = chosen.filter((e) => !exerciseAvailable(e, eq));
  if (blocked.length) {
    throw new HttpError(422, 'equipment_unavailable', `以下动作已归档或所需器械未确认：${blocked.map((e) => e.name).join('、')}`, { exerciseIds: blocked.map((e) => e.id) });
  }
  const dayId = crypto.randomUUID();
  const items = chosen.map((e, i) => {
    const rec = exerciseOut(e, eq, all, new Set()).rec;
    const dur = e.measure === 'duration';
    return {
      id: crypto.randomUUID(),
      day: dayId,
      slot: CUSTOM_SLOT,
      ex: e.id,
      position: i,
      enabled: 1,
      sets: rec?.sets ?? 3,
      repMin: rec?.min ?? (dur ? 30 : 8),
      repMax: rec?.max ?? (dur ? 60 : 12),
      rest: rec?.restSec ?? (dur ? 60 : 90),
      mult: e.default_load_multiplier,
    };
  });
  const name = (x.name ?? v.title ?? '视频计划').slice(0, 40);
  await env.DB.batch(
    planInsertStmts(env, userId, { id: x.planId, templateCode: `custom:${x.planId}`, name, active: false }, { days: [{ id: dayId, key: 'train', name: '训练日 1', position: 0, cardio: null, cardioType: null }] as never, items: items as never }, now),
  );
  return x.planId;
}
