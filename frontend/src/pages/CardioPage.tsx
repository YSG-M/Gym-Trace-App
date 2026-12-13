import { ArrowLeft, Pause, Play, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { CardioFields } from '../components/CardioFields';
import { Modal } from '../components/Modal';
import {
  activeMs,
  fmtDuration,
  SAFETY_NOTE,
  timerPause,
  timerResume,
  timerStart,
  timerState,
  timerStop,
  typeLabel,
  type Cardio,
  type CardioTimer,
} from '../lib/cardio';
import { formatLocalDate, todayLocal } from '../lib/date';
import { dayTitle } from '../lib/training';
import { useCardioDraft } from '../lib/useCardioDraft';
import type { SyncStatus } from '../lib/useWorkoutDraft';
import { useNow } from './WorkoutPage';
import styles from './WorkoutPage.module.css';
import k from './CardioPage.module.css';

const STATUS_TEXT: Record<SyncStatus, string> = {
  loading: '加载中…',
  local: '已保存在本机，等待同步',
  syncing: '同步中…',
  synced: '已同步',
  offline: '离线：已保存在本机，联网后自动同步',
  error: '同步失败',
  conflict: '版本冲突',
  finished: '已完成',
};

export function CardioPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const d = useCardioDraft(id);
  const now = useNow(1000);
  const [dialog, setDialog] = useState<'finish' | 'discard' | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [buzzed, setBuzzed] = useState(false);

  useEffect(() => {
    if (d.status === 'finished' && d.cardio) navigate(`/history/cardio/${d.cardio.id}`, { replace: true });
  }, [d.status, d.cardio, navigate]);

  const c = d.cardio;
  const t = c?.timer;
  const state = t ? timerState(t) : 'idle';
  const elapsed = t ? Math.floor(activeMs(t, now) / 1000) : 0;
  const target = c?.targetSeconds ?? null;
  const reached = target !== null && elapsed >= target && state !== 'idle';
  // The target only notifies (once); it never stops or saves anything.
  useEffect(() => {
    if (reached && state === 'running' && !buzzed) {
      setBuzzed(true);
      navigator.vibrate?.(300);
    }
  }, [reached, state, buzzed]);

  if (!c || !t) {
    return (
      <div className={styles.center}>
        {d.status === 'error' ? (
          <div className={styles.stack}>
            <Alert>{d.error}</Alert>
            <Link to="/">返回首页</Link>
          </div>
        ) : (
          <p role="status">加载中…</p>
        )}
      </div>
    );
  }

  /** Timer actions are edits with absolute timestamps; activeSeconds follows the timer. */
  const setTimer = (fn: (t: CardioTimer, now: number) => CardioTimer) =>
    d.edit(
      (x: Cardio) => {
        const at = Date.now();
        const first = x.timer.startedAt === null;
        x.timer = fn(x.timer, at);
        x.activeSeconds = Math.floor(activeMs(x.timer, at) / 1000);
        if (first && !x.isBackfill) x.localDate = todayLocal(new Date(at)); // the actual local start date
      },
      { immediate: true },
    );

  async function doFinish() {
    setBusy(true);
    setActionError(null);
    try {
      if (state === 'running' || state === 'paused') setTimer(timerStop);
      const r = await d.finish();
      navigate(`/history/cardio/${r.cardio.id}`, { replace: true, state: { finished: true } });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '保存失败，记录仍保留');
      setBusy(false);
    }
  }
  async function doDiscard() {
    setBusy(true);
    setActionError(null);
    try {
      await d.discard();
      navigate('/', { replace: true });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '放弃失败');
      setBusy(false);
    }
  }

  const live = !c.isBackfill;
  const remaining = target === null ? null : target - elapsed;
  const pendingTime = state === 'running' || state === 'paused' ? elapsed : c.activeSeconds;

  return (
    <div className={styles.page}>
      <header className={styles.top}>
        <Link to="/" className={styles.back} aria-label="返回首页（记录保留）">
          <ArrowLeft size={22} aria-hidden="true" />
        </Link>
        <div className={styles.titleBox}>
          <h1 className={styles.title}>有氧 · {typeLabel(c.type)}</h1>
          <p className={styles.elapsed}>
            {c.isBackfill ? `补录 · ${formatLocalDate(c.localDate)}` : formatLocalDate(c.localDate)}
            {c.strength ? ` · 关联${c.strength.dayName ? dayTitle(c.strength.dayName) : ''}力量` : ''}
          </p>
        </div>
      </header>

      <main className={styles.main}>
        <p className={styles.sync} role="status" data-status={d.status}>
          <span className={styles.dot} aria-hidden="true" />
          {STATUS_TEXT[d.status]}
          {d.status === 'error' && d.error ? `：${d.error}` : ''}
          {d.status === 'offline' || d.status === 'error' ? (
            <button type="button" className={styles.retry} onClick={() => void d.syncNow()}>
              重试
            </button>
          ) : null}
        </p>
        {!d.storageOk ? <Alert>本机存储不可用：未同步的修改无法保存在本机，刷新或关闭页面会丢失。请保持联网。</Alert> : null}
        {d.conflict ? (
          <section className={styles.conflict} aria-label="版本冲突">
            <h2 className={styles.section}>此有氧记录已在其他设备或页面被修改</h2>
            <p className={styles.muted}>
              自动保存已暂停。服务器版本：{fmtDuration(d.conflict.activeSeconds)}（第 {d.conflict.revision} 版）；本机版本：{fmtDuration(c.activeSeconds)}。
            </p>
            <div className={styles.row}>
              <Button variant="secondary" onClick={() => void d.resolveConflict('server')}>
                保留服务器版本
              </Button>
              <Button variant="danger" onClick={() => void d.resolveConflict('local')}>
                用本机版本覆盖
              </Button>
            </div>
          </section>
        ) : null}

        {live ? (
          <section className={k.timer} aria-label="有氧计时">
            <p className={k.kicker}>{target === null ? '计时' : reached ? '已达到目标' : '目标剩余'}</p>
            <p className={`${k.big} num`} role="timer" aria-live="off" data-testid="cardio-countdown">
              {remaining === null ? fmtDuration(elapsed) : remaining >= 0 ? fmtDuration(remaining) : `+${fmtDuration(-remaining)}`}
            </p>
            <p className={`${k.sub} num`} data-testid="cardio-elapsed">
              已运动 {fmtDuration(elapsed)}
              {target !== null ? ` / 目标 ${fmtDuration(target)}` : ''}
              {state === 'paused' ? ' · 已暂停' : state === 'stopped' ? ' · 已结束计时' : ''}
            </p>
            {reached && state !== 'stopped' ? <p className={k.reached}>已达到目标时长，可以继续，也可以结束计时（不会自动保存）。</p> : null}
            <div className={k.buttons}>
              {state === 'idle' ? (
                <Button onClick={() => setTimer((_, at) => timerStart(at))}>
                  <Play size={18} aria-hidden="true" />
                  开始计时
                </Button>
              ) : null}
              {state === 'running' ? (
                <Button variant="secondary" onClick={() => setTimer(timerPause)}>
                  <Pause size={18} aria-hidden="true" />
                  暂停
                </Button>
              ) : null}
              {state === 'paused' || state === 'stopped' ? (
                <Button variant="secondary" onClick={() => setTimer(timerResume)}>
                  <Play size={18} aria-hidden="true" />
                  继续
                </Button>
              ) : null}
              {state === 'running' || state === 'paused' ? (
                <Button variant="secondary" onClick={() => setTimer(timerStop)}>
                  <Square size={16} aria-hidden="true" />
                  结束计时
                </Button>
              ) : null}
            </div>
          </section>
        ) : null}
        <p className={k.safety}>{SAFETY_NOTE}</p>

        <CardioFields
          value={c}
          onEdit={d.edit}
          timerOwnsTime={state === 'running' || state === 'paused'}
          synced={d.status === 'synced'}
          showDate={c.isBackfill}
        />

        <div>
          <Button variant="danger" onClick={() => setDialog('discard')}>
            放弃有氧
          </Button>
        </div>
      </main>

      <footer className={styles.bar}>
        <div className={k.barInner}>
          <span className={`${styles.muted} num`}>实际 {fmtDuration(pendingTime)}</span>
          <Button onClick={() => setDialog('finish')}>完成并保存</Button>
        </div>
      </footer>

      {dialog === 'finish' ? (
        <Modal
          title={pendingTime > 0 ? '保存有氧记录' : '还没有运动时长'}
          onClose={() => setDialog(null)}
          actions={
            pendingTime > 0 ? (
              <>
                <Button variant="secondary" onClick={() => setDialog(null)} disabled={busy}>
                  继续
                </Button>
                <Button onClick={() => void doFinish()} loading={busy}>
                  {state === 'running' || state === 'paused' ? '结束计时并保存' : '确认保存'}
                </Button>
              </>
            ) : (
              <Button variant="secondary" onClick={() => setDialog(null)}>
                返回
              </Button>
            )
          }
        >
          {pendingTime > 0 ? (
            <>
              <p className="num">实际运动 {fmtDuration(pendingTime)}{target !== null && pendingTime < target ? `（目标 ${fmtDuration(target)}，按实际记录）` : ''}。</p>
              <p>保存需要联网，且所有修改已同步。</p>
            </>
          ) : (
            <p>请先开始计时，或在下方填写实际运动时长。可以放弃这次有氧，力量记录不受影响。</p>
          )}
          {actionError ? <Alert>{actionError}</Alert> : null}
        </Modal>
      ) : null}
      {dialog === 'discard' ? (
        <Modal
          title="放弃这次有氧？"
          onClose={() => setDialog(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)} disabled={busy}>
                取消
              </Button>
              <Button variant="danger" onClick={() => void doDiscard()} loading={busy}>
                确认放弃
              </Button>
            </>
          }
        >
          <p>这次有氧不会出现在历史中。已保存的力量训练不受影响。</p>
          {actionError ? <Alert>{actionError}</Alert> : null}
        </Modal>
      ) : null}
    </div>
  );
}
