import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { CardioFields } from '../components/CardioFields';
import { Modal } from '../components/Modal';
import { api, ApiError } from '../lib/api';
import { workoutTitle } from '../lib/training';
import { useAuth } from '../lib/auth';
import { fmtDuration, fmtKm, fmtPace, fmtSpeed, isTreadmill, toCardioBody, typeLabel, type Cardio } from '../lib/cardio';
import { formatLocalDate, formatTime } from '../lib/date';
import styles from './Page.module.css';
import h from './HistoryDetailPage.module.css';

export function CardioDetailPage() {
  const { id = '' } = useParams();
  const { state } = useAuth();
  const csrf = state.status === 'authenticated' ? state.session.csrfToken : '';
  const navigate = useNavigate();
  const location = useLocation() as { state?: { finished?: boolean } };
  const [c, setC] = useState<Cardio | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<Cardio | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await api<Cardio>(`/cardio/${id}`);
      if (r.status === 'draft') {
        navigate(`/cardio/${id}`, { replace: true });
        return;
      }
      setC(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    }
  }, [id, navigate]);
  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!edit || !c) return;
    setBusy(true);
    setActionError(null);
    try {
      setC(await api<Cardio>(`/cardio/${id}`, { method: 'PUT', body: toCardioBody(edit, c.revision), csrf }));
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
      await api(`/cardio/${id}`, { method: 'DELETE', csrf });
      navigate('/history', { replace: true });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : '删除失败');
      setBusy(false);
    }
  }

  if (!c) {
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

  const rows: [string, string | null][] = [
    ['实际运动时长', fmtDuration(c.activeSeconds)],
    ['目标时长', c.targetSeconds === null ? null : fmtDuration(c.targetSeconds)],
    ['距离', fmtKm(c.distanceKm) ?? '未记录'],
    ['平均速度', fmtSpeed(c.speedKmh) ?? '未知'],
    ...(c.type !== 'cycle' ? ([['配速', fmtPace(c.paceSecPerKm) ?? (c.distanceKm === 0 ? '不适用' : '未知')]] as [string, string][]) : []),
    ['平均坡度', isTreadmill(c.type) && c.inclinePercent !== null ? `${c.inclinePercent}%` : null],
    ['阻力档位', c.type === 'cycle' && c.resistance !== null ? `${c.resistance} 档` : null],
    ['平均心率', c.avgHr === null ? null : `${c.avgHr} bpm`],
    ['主观强度', c.effort === null ? null : `${c.effort} / 10`],
    ['器械显示热量', c.deviceKcal === null ? null : `${c.deviceKcal} kcal（器械估计/手填）`],
    ['器械', [c.equipmentName, c.machineNo ? `${c.machineNo} 号` : null].filter(Boolean).join(' ') || null],
  ];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/history" className={h.back}>
          <ArrowLeft size={18} aria-hidden="true" /> 历史
        </Link>
        <h1 className={styles.title}>{typeLabel(c.type)}</h1>
        <p className={`${styles.sub} num`}>
          {formatLocalDate(c.localDate)}
          {c.isBackfill ? ' · 补录' : c.timer.startedAt !== null ? ` · ${formatTime(c.timer.startedAt)}` : ''}
        </p>
        {c.strength ? (
          <p className={styles.sub}>
            关联力量：<Link to={`/history/${c.strength.id}`}>{c.strength.dayName ? workoutTitle(c.strength.dayName) : '自由训练'}（{formatLocalDate(c.strength.localDate)}）</Link>
          </p>
        ) : null}
      </header>
      {location.state?.finished ? (
        <p className={h.ok} role="status">
          有氧已保存。
        </p>
      ) : null}

      {!edit ? (
        <>
          <section className={styles.panel} aria-label="有氧数据">
            <dl className={styles.list}>
              {rows
                .filter((r): r is [string, string] => r[1] !== null)
                .map(([k, v]) => (
                  <div key={k} className={styles.row}>
                    <dt>{k}</dt>
                    <dd className="num">{v}</dd>
                  </div>
                ))}
            </dl>
          </section>
          {c.notes ? <p className={styles.text}>备注：{c.notes}</p> : null}
          {actionError ? <Alert>{actionError}</Alert> : null}
          <div className={h.actions}>
            <Button variant="secondary" onClick={() => setEdit(structuredClone(c))}>
              编辑记录
            </Button>
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              删除
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className={h.muted}>编辑只改这条有氧记录，不影响力量训练。</p>
          <CardioFields value={edit} synced={false} pendingLabel="保存后计算" showDate onEdit={(fn) => setEdit((cur) => (cur ? (() => { const n = structuredClone(cur); fn(n); return n; })() : cur))} />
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
          title="删除这次有氧？"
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
          <p>只删除这条有氧记录，力量训练不受影响。</p>
          {actionError ? <Alert>{actionError}</Alert> : null}
        </Modal>
      ) : null}
    </div>
  );
}
