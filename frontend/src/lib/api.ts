/** Thin JSON client for /api/v1. The session cookie is HttpOnly; JS only ever sees the CSRF token. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfter?: number,
    public data?: unknown,
  ) {
    super(message);
  }
}

export type Session = { authenticated: true; username: string; csrfToken: string; expiresAt: string; dataEpoch: number };

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// S04: the restore generation this tab loaded its data from. Every write carries it (X-Data-Epoch);
// the server answers 409 stale_epoch once a backup was restored elsewhere, so this tab cannot overwrite it.
let dataEpoch: number | null = null;
// Offline mode (cached app opened without network): writes never leave the device until the account is re-checked.
let offline = false;
export const setDataEpoch = (e: number | null) => {
  dataEpoch = e;
};
export const setOfflineMode = (v: boolean) => {
  offline = v;
};
export const STALE_EPOCH_EVENT = 'replog:stale-epoch';

export async function api<T>(path: string, init: { method?: string; body?: unknown; csrf?: string } = {}): Promise<T> {
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (UNSAFE.has(method) && init.csrf) headers['X-CSRF-Token'] = init.csrf;
  if (UNSAFE.has(method) && dataEpoch !== null) headers['X-Data-Epoch'] = String(dataEpoch);
  if (offline && UNSAFE.has(method) && path !== '/auth/login') throw new ApiError(0, 'network', '离线：已保存在本机，联网并确认登录后同步');
  let res: Response;
  try {
    res = await fetch('/api/v1' + path, {
      method,
      headers,
      credentials: 'same-origin',
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, 'network', '网络错误，请检查连接后重试');
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  if (!res.ok) {
    const retry = Number(res.headers.get('Retry-After')) || undefined;
    if (res.status === 409 && data?.error === 'stale_epoch') window.dispatchEvent(new Event(STALE_EPOCH_EVENT));
    throw new ApiError(res.status, data?.error ?? 'http_' + res.status, data?.message ?? `请求失败（${res.status}）`, retry, data);
  }
  return data as T;
}
