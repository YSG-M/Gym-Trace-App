// S06: teaching media + creator favourites (API types and display helpers).

export type VerificationStatus = 'provided_unverified' | 'page_checked' | 'authorized_asset';

export type Media = {
  id: string;
  exerciseId: string;
  provider: 'link' | 'youtube' | 'bilibili' | 'local';
  sourceUrl: string | null;
  embedUrl: string | null;
  fileUrl: string | null;
  mediaType: 'video' | 'gif' | 'page';
  fileStatus: 'ok' | 'missing' | 'unavailable' | null;
  title: string | null;
  author: string | null;
  license: string | null;
  note: string | null;
  verificationStatus: VerificationStatus;
  verifiedAt: number | null;
  preset: boolean;
  archived: boolean;
  createdAt: number;
};

export type ExerciseMedia = { exerciseId: string; teachingStatus: 'pending' | 'available'; items: Media[] };

export type Creator = { id: string; name: string; profileUrl: string | null; note: string | null; preset: boolean; videoCount: number };

export type SavedVideo = {
  id: string;
  creatorId: string | null;
  url: string;
  site: string;
  title: string | null;
  tags: string[];
  note: string | null;
  exercises: { exerciseId: string; name: string; available: boolean; archived: boolean }[];
  createdAt: number;
  updatedAt: number;
};

/** Frames the CSP allows (frontend/public/_headers). An embed outside this list is never rendered. */
const EMBED_ORIGINS = ['https://www.youtube-nocookie.com', 'https://player.bilibili.com'];

/** href only for http/https (defence in depth: the server already validates). */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

export function safeEmbed(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return EMBED_ORIGINS.includes(u.origin) ? u.href : null;
  } catch {
    return null;
  }
}

/** Same-origin API path only. */
export const safeFile = (url: string | null) => (url && /^\/api\/v1\/media\/[0-9a-f-]{36}\/file$/.test(url) ? url : null);

export const PROVIDER_LABEL: Record<Media['provider'], string> = { link: '外部链接', youtube: 'YouTube', bilibili: 'B站', local: '本地授权素材' };

export function statusLabel(m: Pick<Media, 'verificationStatus' | 'verifiedAt'>): string {
  switch (m.verificationStatus) {
    case 'authorized_asset':
      return '已授权素材';
    case 'page_checked':
      return `页面已检查${m.verifiedAt ? `（${new Date(m.verifiedAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Singapore' })}）` : ''} · 未验证视频播放与授权`;
    default:
      return '用户提供 · 未核实';
  }
}

export function hostOf(url: string | null): string {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

/** General search entry (not exercise-specific teaching; never presented as such). */
export const GENERAL_LIBRARY_URL = 'https://www.muscleandstrength.com/exercises/all.html';
