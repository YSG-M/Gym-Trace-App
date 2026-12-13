import { useEffect, useState } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { STALE_EPOCH_EVENT } from '../lib/api';
import { useAuth } from '../lib/auth';
import { hasPending, listDrafts, type LocalDraft } from '../lib/draftStore';
import { Alert } from './Alert';
import { Button } from './Button';
import styles from './RequireAuth.module.css';

export function FullPageStatus() {
  const { state, refresh } = useAuth();
  return (
    <div className={styles.center}>
      {state.status === 'error' ? (
        <div className={styles.box}>
          <Alert>{state.message}</Alert>
          <Button variant="secondary" onClick={() => void refresh()}>
            重试
          </Button>
        </div>
      ) : (
        <p className={styles.muted} role="status">
          加载中…
        </p>
      )}
    </div>
  );
}

/** Offline start: only drafts already saved on this device can be opened. No new workouts, no login. */
function OfflineHome({ username }: { username: string }) {
  const { refresh } = useAuth();
  const [drafts, setDrafts] = useState<LocalDraft<unknown>[] | null>(null);
  useEffect(() => {
    listDrafts(username)
      .then((d) => setDrafts(d.sort((a, b) => b.updatedAt - a.updatedAt)))
      .catch(() => setDrafts([]));
  }, [username]);
  return (
    <div className={styles.center}>
      <div className={styles.box}>
        <h1 className={styles.title}>离线</h1>
        <p className={styles.muted}>
          当前没有网络。只能继续本机已保存的训练草稿；不能登录、开始新训练或正式完成。联网后会先核对账号，再同步本机修改。
        </p>
        {drafts === null ? (
          <p className={styles.muted}>读取本机草稿…</p>
        ) : drafts.length === 0 ? (
          <p className={styles.muted}>本机没有可继续的草稿。</p>
        ) : (
          <ul className={styles.drafts} aria-label="本机草稿">
            {drafts.map((d) => {
              const w = d.workout as { localDate?: string; dayName?: string | null };
              const label = d.kind === 'cardio' ? '有氧草稿' : `力量草稿${w.dayName ? ' · ' + w.dayName : ''}`;
              return (
                <li key={d.key}>
                  <Link className={styles.draftLink} to={d.kind === 'cardio' ? `/cardio/${d.workoutId}` : `/workout/${d.workoutId}`}>
                    <span>{label}</span>
                    <span className={styles.muted}>
                      {w.localDate ?? ''} {hasPending(d) ? '· 有未同步修改' : ''}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <Button variant="secondary" onClick={() => void refresh()}>
          重新连接
        </Button>
      </div>
    </div>
  );
}

const OFFLINE_ROUTES = /^\/(workout|cardio)\/[^/]+$/;

export function RequireAuth() {
  const { state, clearedDrafts } = useAuth();
  const location = useLocation();
  const [stale, setStale] = useState(false);
  const [clearedSeen, setClearedSeen] = useState(0);
  useEffect(() => {
    const on = () => setStale(true);
    window.addEventListener(STALE_EPOCH_EVENT, on);
    return () => window.removeEventListener(STALE_EPOCH_EVENT, on);
  }, []);

  if (state.status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (state.status === 'offline') {
    if (!OFFLINE_ROUTES.test(location.pathname)) return <OfflineHome username={state.username} />;
  } else if (state.status !== 'authenticated') return <FullPageStatus />;

  const offline = state.status === 'offline';
  return (
    <>
      {offline ? (
        <div className={styles.notice} role="status" data-testid="offline-banner">
          离线模式：修改只保存在本机，联网并核对账号后自动同步。
        </div>
      ) : null}
      {stale ? (
        <div className={styles.notice} role="alert">
          <span>数据已在其他地方恢复备份，本页内容已过期，修改不会再提交。</span>
          <Button variant="secondary" onClick={() => window.location.reload()}>
            刷新页面
          </Button>
        </div>
      ) : null}
      {clearedDrafts > clearedSeen ? (
        <div className={styles.notice} role="status">
          <span>因数据已恢复备份，本机 {clearedDrafts} 个旧草稿已清除（它们属于恢复前的数据）。</span>
          <Button variant="secondary" onClick={() => setClearedSeen(clearedDrafts)}>
            知道了
          </Button>
        </div>
      ) : null}
      {/* Remount pages when going from offline to online so draft hooks restart with the real session. */}
      <Outlet key={offline ? 'offline' : 'online'} />
    </>
  );
}
