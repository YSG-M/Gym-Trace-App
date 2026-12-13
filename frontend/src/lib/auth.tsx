import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, setDataEpoch, setOfflineMode, type Session } from './api';
import { clearAccountData, reconcileEpoch } from './draftStore';

type AuthState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'error'; message: string }
  | { status: 'authenticated'; session: Session }
  // S04: the cached app was opened without network by an account that logged in on this device before.
  // Only existing local drafts can be continued; nothing is sent until the session is checked again online.
  | { status: 'offline'; username: string };

type AuthApi = {
  state: AuthState;
  /** Drafts removed at the last session check because a backup was restored meanwhile. */
  clearedDrafts: number;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthApi | null>(null);

// Only the account name is remembered (to find its local drafts offline): never a password or session token.
const LAST_USER = 'replog:lastUser';
const readLastUser = () => {
  try {
    return localStorage.getItem(LAST_USER);
  } catch {
    return null;
  }
};
const writeLastUser = (u: string | null) => {
  try {
    if (u) localStorage.setItem(LAST_USER, u);
    else localStorage.removeItem(LAST_USER);
  } catch {
    /* storage blocked: offline mode is simply unavailable */
  }
};
export const forgetLastUser = () => writeLastUser(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [clearedDrafts, setClearedDrafts] = useState(0);

  const accept = useCallback(async (session: Session) => {
    setDataEpoch(session.dataEpoch);
    setOfflineMode(false);
    writeLastUser(session.username);
    const removed = await reconcileEpoch(session.username, session.dataEpoch).catch(() => 0);
    if (removed > 0) setClearedDrafts(removed);
    setState({ status: 'authenticated', session });
  }, []);

  const refresh = useCallback(async () => {
    setState((s) => (s.status === 'offline' ? s : { status: 'loading' }));
    try {
      await accept(await api<Session>('/auth/session'));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setOfflineMode(false);
        setState({ status: 'anonymous' });
        return;
      }
      const last = readLastUser();
      if (e instanceof ApiError && e.status === 0 && last) {
        setOfflineMode(true);
        setState({ status: 'offline', username: last });
      } else {
        setState({ status: 'error', message: e instanceof Error ? e.message : '加载失败' });
      }
    }
  }, [accept]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Back online after an offline start: check the account again before anything syncs.
  useEffect(() => {
    if (state.status !== 'offline') return;
    const onOnline = () => void refresh();
    window.addEventListener('online', onOnline);
    const t = window.setInterval(() => {
      if (navigator.onLine) void refresh();
    }, 15_000);
    return () => {
      window.removeEventListener('online', onOnline);
      window.clearInterval(t);
    };
  }, [state.status, refresh]);

  const login = useCallback(
    async (username: string, password: string) => {
      await accept(await api<Session>('/auth/login', { method: 'POST', body: { username, password } }));
    },
    [accept],
  );

  const logout = useCallback(async () => {
    if (state.status !== 'authenticated') return;
    try {
      await api('/auth/logout', { method: 'POST', csrf: state.session.csrfToken });
    } catch (e) {
      // An already-invalid session is effectively logged out.
      if (!(e instanceof ApiError && e.status === 401)) throw e;
    }
    await clearAccountData(state.session.username).catch(() => undefined);
    writeLastUser(null);
    setDataEpoch(null);
    setState({ status: 'anonymous' });
  }, [state]);

  const value = useMemo(() => ({ state, clearedDrafts, login, logout, refresh }), [state, clearedDrafts, login, logout, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthApi {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}

/** Account name + CSRF token for the draft hooks; works offline (empty CSRF: writes stay local). */
export function useAccount(): { username: string; csrf: string; offline: boolean } {
  const { state } = useAuth();
  if (state.status === 'authenticated') return { username: state.session.username, csrf: state.session.csrfToken, offline: false };
  if (state.status === 'offline') return { username: state.username, csrf: '', offline: true };
  return { username: '', csrf: '', offline: false };
}
