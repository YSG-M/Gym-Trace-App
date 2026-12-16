import { ArrowLeft, Pause, Play, SkipForward } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { ExerciseBlock } from '../components/ExerciseBlock';
import { useProgressionSetting } from '../lib/progression';
import { Modal } from '../components/Modal';
import { Teaching } from '../components/Teaching';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { RestTimer } from '../lib/draftStore';
import { uuid, workoutTitle, type Equipment, type Exercise, type Workout, type WorkoutExercise, type WorkoutSet } from '../lib/training';
import { useWorkoutDraft, type SyncStatus } from '../lib/useWorkoutDraft';
import styles from './WorkoutPage.module.css';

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

export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    const vis = () => setNow(Date.now());
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [ms]);
  return now;
}

export const fmtClock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

const timerLeft = (t: RestTimer, now: number) => (t.endsAt !== null ? Math.max(0, t.endsAt - now) : (t.pausedLeft ?? 0));

function stats(w: Workout) {
  let done = 0;
  let target = 0;
  let partial = false;
  for (const e of w.exercises) {
    const groups = new Set(e.sets.filter((s) => s.setType === 'working' && s.status === 'completed').map((s) => s.groupId)).size;
    if (!e.skipped) done += groups;
    target += e.targetSets ?? 0;
    if (e.skipped || (e.targetSets ?? 0) > groups) partial = true;
  }
  return { done, target, partial };
}

export function WorkoutPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const d = useWorkoutDraft(id);
  const { enabled: progression } = useProgressionSetting();
  const now = useNow(1000);
  const [catalog, setCatalog] = useState<Exercise[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [dialog, setDialog] = useState<'finish' | 'discard' | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [restOver, setRestOver] = useState(false);
  // S06: teaching sheet over the workout (the page and its draft stay mounted; closing returns to the same state).
  const [teach, setTeach] = useState<{ exerciseId: string; name: string } | null>(null);
  const { state: auth } = useAuth();
  const csrf = auth.status === 'authenticated' ? auth.session.csrfToken : '';

  useEffect(() => {
    Promise.all([api<Exercise[]>('/exercises'), api<Equipment[]>('/equipment')])
      .then(([c, e]) => {
        setCatalog(c);
        setEquipment(e);
      })
      .catch(() => undefined); // only needed for add/replace; the workout itself works without it
  }, []);

  useEffect(() => {
    if (d.status === 'finished' && d.workout) navigate(`/history/${d.workout.id}`, { replace: true });
  }, [d.status, d.workout, navigate]);

  const w = d.workout;
  const current = useMemo(() => {
    if (!w) return null;
    for (const e of w.exercises) {
      if (e.skipped) continue;
      const s = e.sets.find((x) => x.status === 'pending');
      if (s) return s.id;
    }
    return null;
  }, [w]);

  // Rest timer: absolute end time, so it stays right after the tab was in the background.
  const timer = d.timer;
  const left = timer ? timerLeft(timer, now) : 0;
  useEffect(() => {
    if (timer && timer.endsAt !== null && left === 0 && !restOver) {
      setRestOver(true);
      navigator.vibrate?.(200);
    }
  }, [timer, left, restOver]);
  const startRest = useCallback(
    (sec: number) => {
      setRestOver(false);
      d.setTimer(sec > 0 ? { total: sec, endsAt: Date.now() + sec * 1000, pausedLeft: null } : null);
    },
    [d],
  );
  const adjustRest = (deltaSec: number) => {
    if (!timer) return;
    if (timer.endsAt !== null) d.setTimer({ ...timer, endsAt: Math.max(Date.now(), timer.endsAt + deltaSec * 1000) });
    else d.setTimer({ ...timer, pausedLeft: Math.max(0, (timer.pausedLeft ?? 0) + deltaSec * 1000) });
    setRestOver(false);
  };
  const pauseRest = () => timer && timer.endsAt !== null && d.setTimer({ ...timer, endsAt: null, pausedLeft: timerLeft(timer, Date.now()) });
  const resumeRest = () => timer && timer.endsAt === null && d.setTimer({ ...timer, endsAt: Date.now() + (timer.pausedLeft ?? 0), pausedLeft: null });

  const scaleFor = (ex: Exercise) => equipment.find((q) => q.code === ex.equipmentCode)?.scale ?? 'none';
  const rowFrom = (ex: Exercise, keep?: WorkoutExercise): WorkoutExercise => {
    const sets: WorkoutSet[] = (keep?.sets.filter((s) => s.status !== 'completed') ?? [null, null, null]).map(() => {
      const sid = uuid();
      return { id: sid, setIndex: 0, groupId: sid, setType: 'working', weightKg: null, level: null, assistKg: null, reps: null, durationSec: null, side: 'none', loadMultiplier: ex.defaultLoadMultiplier as 1 | 2, rir: null, status: 'pending', completedAt: null, notes: null, painFlag: false, formFlag: false };
    });
    return {
      id: uuid(),
      exerciseId: ex.id,
      position: 0,
      skipped: false,
      notes: keep?.notes ?? null,
      targetSets: keep?.targetSets ?? null,
      repMin: keep && keep.measure === ex.measure ? keep.repMin : (ex.rec?.min ?? null),
      repMax: keep && keep.measure === ex.measure ? keep.repMax : (ex.rec?.max ?? null),
      restSec: keep?.restSec ?? 90,
      sets,
      name: ex.name,
      primaryMuscles: ex.primaryMuscles,
      weightMode: ex.weightMode,
      scale: scaleFor(ex),
      measure: ex.measure,
      comparisonKey: '',
      equipment: null,
    };
  };

  if (!w) {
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

  const s = stats(w);
  const title = w.dayName ? workoutTitle(w.dayName) : '自由训练';

  async function doFinish(advance?: boolean) {
    setBusy(true);
    setActionError(null);
    try {
      const r = await d.finish(advance);
      d.setTimer(null);
      navigate(`/history/${r.workout.id}`, { replace: true, state: { finished: true, advanced: r.workout.advancedPlan } });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '结束失败，草稿仍保留');
      setBusy(false);
    }
  }
  async function doDiscard() {
    setBusy(true);
    setActionError(null);
    try {
      await d.discard();
      d.setTimer(null);
      navigate('/', { replace: true });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '放弃失败');
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.top}>
        <Link to="/" className={styles.back} aria-label="返回首页（草稿保留）">
          <ArrowLeft size={22} aria-hidden="true" />
        </Link>
        <div className={styles.titleBox}>
          <h1 className={styles.title}>{title}</h1>
          <p className={`${styles.elapsed} num`} aria-label="已训练时长">
            {w.isBackfill ? `补录 · ${w.localDate}` : fmtClock(now - w.startedAt)}
          </p>
        </div>
        <Button onClick={() => setDialog('finish')}>结束</Button>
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
            <h2 className={styles.section}>此训练已在其他设备或页面被修改</h2>
            <p className={styles.muted}>
              自动保存已暂停。服务器版本：已完成 {stats(d.conflict).done} 组（第 {d.conflict.revision} 版）；本机版本：已完成 {s.done} 组。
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

        {w.exercises.length === 0 ? <p className={styles.muted}>还没有动作。请在下方添加动作。</p> : null}
        {w.exercises.map((e, i) => (
          <ExerciseBlock
            key={e.id}
            exercise={e}
            index={i}
            count={w.exercises.length}
            previous={w.previous[e.comparisonKey]}
            suggestion={w.suggestions?.[e.id]}
            progression={progression === true}
            currentSetId={current}
            live
            catalog={catalog}
            onTeach={() => setTeach({ exerciseId: e.exerciseId, name: e.name })}
            onEdit={(fn, opts) => d.edit((x) => fn(x.exercises[i]), opts)}
            onToggleSet={(setId) => {
              const set = e.sets.find((x) => x.id === setId);
              const completing = set?.status !== 'completed';
              d.edit(
                (x) => {
                  const t = x.exercises[i].sets.find((y) => y.id === setId);
                  if (!t) return;
                  t.status = completing ? 'completed' : 'pending';
                  t.completedAt = completing ? Date.now() : null;
                },
                { immediate: true },
              );
              if (completing) startRest(e.restSec ?? 0);
            }}
            onMove={(delta) =>
              d.edit((x) => {
                const [row] = x.exercises.splice(i, 1);
                x.exercises.splice(i + delta, 0, row);
              })
            }
            onReplace={(exerciseId) => {
              const ex = catalog.find((c) => c.id === exerciseId);
              if (ex) d.edit((x) => void (x.exercises[i] = rowFrom(ex, x.exercises[i])), { immediate: true });
            }}
            onRemove={() => d.edit((x) => void x.exercises.splice(i, 1), { immediate: true })}
          />
        ))}

        <label className={styles.field}>
          <span className={styles.muted}>添加动作</span>
          <select
            className={styles.select}
            value=""
            onChange={(ev) => {
              const ex = catalog.find((c) => c.id === ev.target.value);
              if (ex) d.edit((x) => void x.exercises.push(rowFrom(ex)), { immediate: true });
            }}
          >
            <option value="">选择动作…</option>
            {catalog
              .filter((c) => c.available)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
        <label className={styles.field}>
          <span className={styles.muted}>训练备注</span>
          <textarea className={styles.textarea} rows={2} maxLength={500} value={w.notes ?? ''} onChange={(ev) => d.edit((x) => void (x.notes = ev.target.value || null))} />
        </label>
        <div>
          <Button variant="danger" onClick={() => setDialog('discard')}>
            放弃训练
          </Button>
        </div>
      </main>

      <footer className={styles.bar}>
        {timer ? (
          <div className={styles.timer} aria-label="组间休息计时">
            <span className={`${styles.clock} num`} role="timer" aria-live="off">
              {restOver ? '休息结束' : fmtClock(left)}
            </span>
            <button type="button" className={styles.tbtn} onClick={() => adjustRest(-15)} aria-label="减少15秒">
              −15
            </button>
            <button type="button" className={styles.tbtn} onClick={() => adjustRest(15)} aria-label="增加15秒">
              +15
            </button>
            {timer.endsAt !== null ? (
              <button type="button" className={styles.tbtn} onClick={pauseRest} aria-label="暂停计时">
                <Pause size={18} aria-hidden="true" />
              </button>
            ) : (
              <button type="button" className={styles.tbtn} onClick={resumeRest} aria-label="继续计时">
                <Play size={18} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className={styles.tbtn}
              onClick={() => {
                d.setTimer(null);
                setRestOver(false);
              }}
              aria-label="跳过休息"
            >
              <SkipForward size={18} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <span className={`${styles.muted} num`}>
            已完成 {s.done}
            {s.target ? ` / ${s.target}` : ''} 组 · 勾选完成后自动开始休息计时
          </span>
        )}
      </footer>

      {dialog === 'finish' ? (
        <Modal
          title={s.done === 0 ? '还没有完成任何正式组' : '结束训练'}
          onClose={() => setDialog(null)}
          actions={
            s.done === 0 ? (
              <>
                <Button variant="secondary" onClick={() => setDialog(null)}>
                  继续训练
                </Button>
                <Button variant="danger" onClick={() => setDialog('discard')}>
                  放弃训练
                </Button>
              </>
            ) : w.isPlannedDay && s.partial ? (
              <>
                <Button variant="secondary" onClick={() => setDialog(null)} disabled={busy}>
                  继续训练
                </Button>
                <Button variant="secondary" onClick={() => void doFinish(false)} loading={busy}>
                  完成，不推进
                </Button>
                <Button onClick={() => void doFinish(true)} loading={busy}>
                  完成并推进
                </Button>
              </>
            ) : (
              <>
                <Button variant="secondary" onClick={() => setDialog(null)} disabled={busy}>
                  继续训练
                </Button>
                <Button onClick={() => void doFinish()} loading={busy}>
                  确认结束
                </Button>
              </>
            )
          }
        >
          {s.done === 0 ? (
            <p>正式完成至少需要一组已完成的正式组。可以继续训练，或放弃这次草稿。</p>
          ) : (
            <>
              <p className="num">
                已完成 {s.done}
                {s.target ? ` / 计划 ${s.target}` : ''} 组。
              </p>
              {w.isPlannedDay && s.partial ? <p>这次是部分完成。是否把计划推进到下一训练日？</p> : null}
              {w.isPlannedDay && !s.partial ? <p>完成后计划将推进到下一训练日。</p> : null}
              {!w.isPlannedDay ? <p>这次不是计划中的当日训练（补录、自由训练或手动换日），不会推进计划。</p> : null}
              <p>完成需要联网，且所有修改已同步。</p>
            </>
          )}
          {actionError ? <Alert>{actionError}</Alert> : null}
        </Modal>
      ) : null}
      {dialog === 'discard' ? (
        <Modal
          title="放弃这次训练？"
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
          <p>草稿和其中的记录将被放弃，不会出现在历史中，也不会推进计划。</p>
          {actionError ? <Alert>{actionError}</Alert> : null}
        </Modal>
      ) : null}
      {teach ? (
        <Modal
          title={`${teach.name} · 教学`}
          onClose={() => setTeach(null)}
          actions={
            <Button variant="secondary" onClick={() => setTeach(null)}>
              返回训练
            </Button>
          }
        >
          <Teaching exerciseId={teach.exerciseId} csrf={csrf} editable={false} />
          {(() => {
            const cues = catalog.find((c) => c.id === teach.exerciseId)?.cues ?? [];
            return cues.length ? (
              <section aria-label="动作要点">
                <h3 className={styles.cuesTitle}>动作要点</h3>
                <ol className={styles.cues}>
                  {cues.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ol>
              </section>
            ) : null;
          })()}
        </Modal>
      ) : null}
    </div>
  );
}
