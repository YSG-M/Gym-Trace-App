import { ChevronRight, LogOut } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert } from '../components/Alert';
import { ProfileSettings } from '../components/body/ProfileSettings';
import { Button } from '../components/Button';
import { setProgressionSetting, useProgressionSetting } from '../lib/progression';
import q from './SettingsPage.module.css';
import { Modal } from '../components/Modal';
import { NumberCell } from '../components/NumberCell';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { clearUser, hasPending, listDrafts } from '../lib/draftStore';
import { APP_TIMEZONE, formatDateTime } from '../lib/date';
import styles from './Page.module.css';

function ProgressionSwitch({ csrf }: { csrf: string }) {
  const { enabled, setEnabled, error, setError } = useProgressionSetting();
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      const result = await setProgressionSetting(!enabled, csrf);
      setEnabled(result.enabled);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="strength-set-h">
      <h2 id="strength-set-h" className={styles.section}>力量训练</h2>
      <button type="button" role="switch" className={q.toggle} aria-checked={enabled === true}
        disabled={busy || enabled === null} aria-busy={busy || (enabled === null && !error)}
        aria-describedby="progression-hint" onClick={() => void toggle()}>
        显示加重建议
        <span aria-hidden="true" />
      </button>
      <p className={styles.text} id="progression-hint">关闭后也会隐藏动作感受选项。</p>
      {error && <Alert>{error}</Alert>}
    </section>
  );
}

export function SettingsPage() {
  const { state, logout } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  // S02: default cardio target after push/pull days (new suggestions only).
  const [target, setTarget] = useState<number | null>(null);
  const [savedTarget, setSavedTarget] = useState<number | null>(null);
  const [targetMsg, setTargetMsg] = useState<string | null>(null);
  useEffect(() => {
    api<{ targetMinutes: number }>('/settings/cardio')
      .then((r) => {
        setTarget(r.targetMinutes);
        setSavedTarget(r.targetMinutes);
      })
      .catch(() => setTargetMsg('有氧设置加载失败'));
  }, []);
  if (state.status !== 'authenticated') return null;
  const s = state.session;

  /** Warn first when this device holds workout edits the server has not confirmed. */
  async function onLogoutClick() {
    setError(null);
    const drafts = await listDrafts(s.username).catch(() => []);
    const n = drafts.filter(hasPending).length;
    if (n > 0) setPending(n);
    else await onLogout();
  }

  async function saveTarget() {
    if (target === null || target < 5 || target > 240) {
      setTargetMsg('请输入 5–240 分钟');
      return;
    }
    setTargetMsg(null);
    try {
      const r = await api<{ targetMinutes: number }>('/settings/cardio', { method: 'PUT', body: { targetMinutes: target }, csrf: s.csrfToken });
      setSavedTarget(r.targetMinutes);
      setTargetMsg('已保存，之后的有氧建议使用新时长');
    } catch (e) {
      setTargetMsg(e instanceof Error ? e.message : '保存失败');
    }
  }

  async function onLogout() {
    setBusy(true);
    setError(null);
    try {
      // Private data of this account leaves the device on logout (only after the user confirmed above).
      await clearUser(s.username).catch(() => undefined);
      await logout();
      navigate('/login', { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : '退出失败，请重试');
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>设置</h1>
      </header>
      <section className={styles.panel} aria-label="账号信息">
        <dl className={styles.list}>
          <div className={styles.row}>
            <dt>账号</dt>
            <dd>{s.username}</dd>
          </div>
          <div className={styles.row}>
            <dt>时区</dt>
            <dd>{APP_TIMEZONE}</dd>
          </div>
          <div className={styles.row}>
            <dt>单位</dt>
            <dd>kg · km</dd>
          </div>
          <div className={styles.row}>
            <dt>登录有效至</dt>
            <dd className="num">{formatDateTime(new Date(s.expiresAt))}</dd>
          </div>
        </dl>
      </section>
      <ProfileSettings csrf={s.csrfToken} />
      <ProgressionSwitch csrf={s.csrfToken} />
      <section className={styles.panel} aria-labelledby="cardio-set-h">
        <h2 id="cardio-set-h" className={styles.section}>
          有氧
        </h2>
        <p className={styles.text}>
          推日、拉日力量结束后的建议有氧时长（分钟）
        </p>
        <div className={styles.inline}>
          <NumberCell className={styles.input} label="建议有氧时长（分钟）" integer max={240} value={target} onChange={setTarget} />
          <Button variant="secondary" onClick={() => void saveTarget()} disabled={target === null || target === savedTarget}>
            保存
          </Button>
        </div>
        {targetMsg ? (
          <p className={styles.text} role="status">
            {targetMsg}
          </p>
        ) : null}
      </section>
      <section className={styles.panel} aria-labelledby="data-set-h">
        <h2 id="data-set-h" className={styles.section}>
          数据
        </h2>
        <p className={styles.text}>导出备份与表格、从备份恢复、安装到主屏幕、清除本机数据。</p>
        <Link to="/settings/data" className={styles.navRow}>
          数据与备份
          <ChevronRight size={18} aria-hidden="true" />
        </Link>
      </section>
      {error ? <Alert>{error}</Alert> : null}
      <div>
        <Button variant="danger" onClick={() => void onLogoutClick()} loading={busy}>
          <LogOut size={18} aria-hidden="true" />
          {busy ? '正在退出…' : '退出登录'}
        </Button>
      </div>
      {pending !== null ? (
        <Modal
          title="有未同步的训练数据"
          onClose={() => setPending(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setPending(null)} disabled={busy}>
                取消
              </Button>
              <Button variant="danger" onClick={() => void onLogout()} loading={busy}>
                仍然退出并清除
              </Button>
            </>
          }
        >
          <p>本设备有 {pending} 个训练草稿的修改尚未同步到服务器。退出登录会清除本设备上的这些数据，无法恢复。</p>
          <p>建议先回到训练页面，联网同步后再退出。</p>
        </Modal>
      ) : null}
    </div>
  );
}
