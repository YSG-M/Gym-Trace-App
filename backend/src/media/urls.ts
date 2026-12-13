// S06: URL rules for teaching media and saved videos. Pure functions (shared by API, backup validation, tests).
// - Only http/https URLs; no credentials, whitespace, control or quote characters; length-limited.
// - Embeds come from an explicit allowlist and are DERIVED here from a recognised video URL (never accepted
//   from the client). Everything else is a plain external link opened on the original site.
// - The server never fetches user URLs.

export const MAX_URL_LENGTH = 2048;

/** Frame origins the static CSP allows (frontend/public/_headers frame-src must list exactly these). */
export const EMBED_ORIGINS = ['https://www.youtube-nocookie.com', 'https://player.bilibili.com'] as const;

export type Provider = 'link' | 'youtube' | 'bilibili' | 'local';

/** Normalised http(s) URL or null. */
export function cleanHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > MAX_URL_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f<>"'`\\{}|^]/.test(s)) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  if (!u.hostname || !u.hostname.includes('.') || u.hostname.endsWith('.')) return null;
  return u.href.length > MAX_URL_LENGTH ? null : u.href;
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const BV_ID = /^BV[0-9A-Za-z]{10}$/;

/** Allowlisted embed for a recognised video page URL, else a plain link. */
export function classifyUrl(url: string): { provider: Exclude<Provider, 'local'>; embedUrl: string | null } {
  const u = new URL(url);
  const host = u.hostname.toLowerCase();
  let yt: string | null = null;
  if (host === 'youtu.be') yt = u.pathname.split('/')[1] ?? null;
  else if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') yt = u.searchParams.get('v');
    else if ((parts[0] === 'shorts' || parts[0] === 'embed') && parts[1]) yt = parts[1];
  }
  if (yt && YT_ID.test(yt)) return { provider: 'youtube', embedUrl: `https://www.youtube-nocookie.com/embed/${yt}` };
  if (host === 'www.bilibili.com' || host === 'bilibili.com' || host === 'm.bilibili.com') {
    const m = /^\/video\/([^/]+)\/?$/.exec(u.pathname);
    if (m && BV_ID.test(m[1])) return { provider: 'bilibili', embedUrl: `https://player.bilibili.com/player.html?bvid=${m[1]}&autoplay=0` };
  }
  return { provider: 'link', embedUrl: null };
}

/** True when an embed URL is exactly what classifyUrl derives for an allowlisted provider (backup check). */
export function isDerivedEmbed(provider: string, sourceUrl: string, embedUrl: string | null): boolean {
  const clean = cleanHttpUrl(sourceUrl);
  if (!clean) return false;
  const c = classifyUrl(clean);
  return c.provider === provider && c.embedUrl === embedUrl;
}

// ---- Private local assets (R2 keys) -------------------------------------------------------------
export const ASSET_TYPES = { mp4: 'video/mp4', webm: 'video/webm', gif: 'image/gif' } as const;
export type AssetExt = keyof typeof ASSET_TYPES;
export const MAX_ASSET_BYTES = 50 * 1024 * 1024;
/** Relative key inside the private media bucket: media/<name>.<mp4|webm|gif>. No dirs, dots or traversal. */
export const ASSET_PATH_RE = /^media\/[a-z0-9][a-z0-9_-]{0,80}\.(mp4|webm|gif)$/;

export function assetExt(path: string): AssetExt | null {
  const m = ASSET_PATH_RE.exec(path);
  return m ? (m[1] as AssetExt) : null;
}
