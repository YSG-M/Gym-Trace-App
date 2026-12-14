import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { ExerciseBlock } from '../components/ExerciseBlock';
import { Modal } from '../components/Modal';
import { StrengthCardio } from '../components/StrengthCardio';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatLocalDate, formatTime, todayLocal } from '../lib/date';
import { fmtCount, workoutTitle, fmtLoad, toSaveBody, type Workout } from '../lib/training';
import { fmtClock } from './WorkoutPage';
import styles from './Page.module.css';
import h from './HistoryDetailPage.module.css';

export function HistoryDetailPage() {
  const { id = '' } = useParams();
  const { state } = useAuth();
  const csrf = state.status === 'authenticated' ? state.session.csrfToken : '';
  const navigate = useNavigate();
  const location = useLocation() as { state?: { finished?: boolean; advanced?: boolean } };
  const [w, setW] = useState<Workout | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<Workout | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api<Workout>(`/workouts/${id}`);
      if (r.status === 'draft') {
        navigate(`/workout/${id}`, { replace: true });
        return;
      }
      setW(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    }
  }, [id, navigate]);
  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!edit || !w) return;
    setBusy(true);
    setActionError(null);
    try {
      const r = await api<Workout>(`/workouts/${id}`, { method: 'PUT', body: toSaveBody(edit, w.revision), csrf });
      setW(r);
      setEdit(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'revision_conflict') setActionError('记录已在其他地方修改，请取消后重新编辑。');
      else setActionError(e instanceof Error ? e.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setActionError(null);
    try {
      await api(`/workouts/${id}`, { method: 'DELETE', csrf });
      navigate('/history', { replace: true });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '删除失败');
      setBusy(false);
    }
  }

  if (!w) {
    return (
      <div className={styles.page}>
        <Link to="/history" className={h.back}>
          <ArrowLeft size={18} aria-hidden="true" /> 历史
        </Link>
        {error ? (
          <Alert
            action={
              <Button variant="secondary" onClick={() => void load()}>
                重试
              </Button>
            }
          >
            {error}
          </Alert>
        ) : (
          <p className={styles.text} role="status">
            加载中…
          </p>
        )}
      </div>
    );
  }

  const title = w.dayName ? workoutTitle(w.dayName) : '自由训练';
  const editing = edit !== null;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/history" className={h.back}>
          <ArrowLeft size={18} aria-hidden="true" /> 历史
        </Link>
        <h1 className={styles.title}>{title}</h1>
        <p className={`${styles.sub} num`}>
          {formatLocalDate(w.localDate)}
          {w.isBackfill ? ' · 补录' : ` · ${formatTime(w.startedAt)}${w.endedAt ? `–${formatTime(w.endedAt)} · ${fmtClock(w.endedAt - w.startedAt)}` : ''}`}
        </p>
        {w.planName ? (
          <p className={styles.sub}>
            {w.planName}（第 {w.planVersion} 版）{w.advancedPlan ? ' · 推进了计划' : ''}
          </p>
        ) : null}
      </header>
      {location.state?.finished ? (
        <p className={h.ok} role="status">
          训练已完成并保存{location.state.advanced ? '，计划已推进到下一训练日' : ''}。
        </p>
      ) : null}

      {!editing ? (
        <>
          <StrengthCardio key={`${w.id}:${w.localDate}`} strengthId={w.id} strengthDate={w.localDate} prompt={!!location.state?.finished} fallback />
          {w.notes ? <p className={styles.text}>备注：{w.notes}</p> : null}
          {w.exercises.map((e) => (
            <section key={e.id} className={styles.panel} aria-label={e.name}>
              <h2 className={styles.section}>
                {e.name}
                {e.skipped ? <span className={h.muted}>（已跳过）</span> : null}
              </h2>
              {e.equipment?.machineNo || e.equipment?.seatSetting ? (
                <p className={h.muted}>
                  {e.equipment.machineNo ? `${e.equipment.machineNo} 号机 ` : ''}
                  {e.equipment.seatSetting ? `座椅 ${e.equipment.seatSetting}` : ''}
                </p>
              ) : null}
              <ol className={h.sets}>
                {e.sets.map((s) => (
                  <li key={s.id} className={s.status === 'completed' ? '' : h.notDone}>
                    <span className={h.setNo}>{s.setType === 'warmup' ? '热身' : s.side === 'left' ? '左' : s.side === 'right' ? '右' : '组'}</span>
                    <span className="num">
                      {fmtLoad(e, s)}
                      {e.weightMode === 'machine_display' && e.scale !== 'kg' ? '' : e.weightMode === 'bodyweight' && !s.weightKg ? '' : ' kg'}{e.measure === 'duration' ? ` · ${fmtCount('duration', s)}` : ` × ${s.reps ?? '—'}`}
                      {s.rir !== null ? ` · RIR ${s.rir}` : ''}
                    </span>
                    <span className={h.muted}>{s.status === 'completed' ? '' : s.status === 'skipped' ? '跳过' : '未完成'}</span>
                  </li>
                ))}
              </ol>
              {e.notes ? <p className={h.muted}>备注：{e.notes}</p> : null}
            </section>
          ))}
          {actionError ? <Alert>{actionError}</Alert> : null}
          <div className={h.actions}>
            <Button variant="secondary" onClick={() => setEdit(structuredClone(w))}>
              编辑记录
            </Button>
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              删除
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className={h.muted}>编辑历史只改这一条记录，不影响计划模板和计划进度。</p>
          <label className={h.field}>
            <span>训练日期</span>
            <input type="date" className={h.input} value={edit.localDate} max={todayLocal()} onChange={(e) => setEdit({ ...edit, localDate: e.target.value })} />
          </label>
          <label className={h.field}>
            <span>备注</span>
            <textarea className={h.input} rows={2} maxLength={500} value={edit.notes ?? ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value || null })} />
          </label>
          {edit.exercises.map((e, i) => (
            <ExerciseBlock
              key={e.id}
              exercise={e}
              index={i}
              count={edit.exercises.length}
              live={false}
              onEdit={(fn) =>
                setEdit((cur) => {
                  if (!cur) return cur;
                  const next = structuredClone(cur);
                  fn(next.exercises[i]);
                  return next;
                })
              }
              onToggleSet={(setId) =>
                setEdit((cur) => {
                  if (!cur) return cur;
                  const next = structuredClone(cur);
                  const s = next.exercises[i].sets.find((x) => x.id === setId);
                  if (s) {
                    s.status = s.status === 'completed' ? 'pending' : 'completed';
                    s.completedAt = s.status === 'completed' ? (s.completedAt ?? Date.now()) : null;
                  }
                  return next;
                })
              }
              onMove={(delta) =>
                setEdit((cur) => {
                  if (!cur) return cur;
                  const next = structuredClone(cur);
                  const [row] = next.exercises.splice(i, 1);
                  next.exercises.splice(i + delta, 0, row);
                  return next;
                })
              }
            />
          ))}
          {actionError ? <Alert>{actionError}</Alert> : null}
          <div className={h.actions}>
            <Button onClick={() => void save()} loading={busy}>
              保存修改
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setEdit(null);
                setActionError(null);
              }}
              disabled={busy}
            >
              取消
            </Button>
          </div>
        </>
      )}

      {confirmDelete ? (
        <Modal
          title="删除这次训练？"
          onClose={() => setConfirmDelete(false)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={busy}>
                取消
              </Button>
              <Button variant="danger" onClick={() => void remove()} loading={busy}>
                确认删除
              </Button>
            </>
          }
        >
          <p>删除后不再出现在历史中，也不再作为「上次」参考。关联的有氧记录会保留（解除关联）。</p>
          {actionError ? <Alert>{actionError}</Alert> : null}
        </Modal>
      ) : null}
    </div>
  );
}
