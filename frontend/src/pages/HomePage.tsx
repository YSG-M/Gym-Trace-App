import { CalendarDays, Dumbbell, Footprints, History, Play, Plus, Repeat2, Timer } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { StrengthCardio } from '../components/StrengthCardio';
import { HomeBody } from '../components/body/HomeBody';
import { WeekSummary } from '../components/WeekSummary';
import { CARDIO_TYPES, typeLabel, type Cardio, type CardioHome, type CardioType } from '../lib/cardio';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatLongDate, todayLocal } from '../lib/date';
import { deleteDraft } from '../lib/draftStore';
import { dayTitle, fmtTarget, uuid, type Plan, type PlanDay, type Workout } from '../lib/training';
import styles from './Page.module.css';
import home from './HomePage.module.css';

type Data = { plan: Plan; draft: Workout | null; cardio: CardioHome | null };

export function HomePage() {
  const { state } = useAuth();
  const session = state.status === 'authenticated' ? state.session : null;
  const navigate = useNavigate();
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | 'discard' | 'other' | 'backfill' | 'cardio' | 'cardioBackfill' | 'discardCardio'>(null);
  const [cardioType, setCardioType] = useState<CardioType>('treadmill_run');
  const [cardioDate, setCardioDate] = useState('');
  const [backfillDate, setBackfillDate] = useState('');
  const [backfillDay, setBackfillDay] = useState('');
  // Reusing the id for retries of the same start keeps it idempotent.
  const startId = useRef<{ key: string; id: string } | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      // Cardio state never blocks strength: if it fails to load, the home page still works without it.
      const [plan, active, cardio] = await Promise.all([
        api<Plan>('/plans/current'),
        api<{ draft: Workout | null }>('/workouts/active'),
        api<CardioHome>('/cardio/active').catch(() => null),
      ]);
      setData({ plan, draft: active.draft, cardio });
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '加载失败');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function start(planDayId: string | null, backfill = false, localDate?: string) {
    const key = `${planDayId}|${backfill}|${localDate ?? ''}`;
    if (startId.current?.key !== key) startId.current = { key, id: uuid() };
    setBusy(true);
    setError(null);
    try {
      const w = await api<Workout>('/workouts', { method: 'POST', body: { id: startId.current.id, planDayId, backfill, localDate }, csrf: session?.csrfToken });
      startId.current = null;
      navigate(`/workout/${w.id}`);
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.code === 'draft_exists') {
        startId.current = null;
        setDialog(null);
        await load();
      }
      setError(e instanceof Error ? e.message : '开始失败');
    }
  }

  async function startCardio(backfill: boolean) {
    const key = `cardio|${cardioType}|${backfill}|${backfill ? cardioDate : ''}`;
    if (startId.current?.key !== key) startId.current = { key, id: uuid() };
    setBusy(true);
    setError(null);
    try {
      const c = await api<Cardio>('/cardio', {
        method: 'POST',
        body: { id: startId.current.id, type: cardioType, strengthSessionId: null, backfill, localDate: backfill ? cardioDate : undefined },
        csrf: session?.csrfToken,
      });
      startId.current = null;
      navigate(`/cardio/${c.id}`);
    } catch (e) {
      setBusy(false);
      startId.current = null;
      setDialog(null);
      if (e instanceof ApiError && (e.code === 'cardio_draft_exists' || e.code === 'strength_draft_exists')) await load();
      setError(e instanceof Error ? e.message : '开始失败');
    }
  }

  async function discardCardio() {
    if (!data?.cardio?.draft || !session) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/cardio/${data.cardio.draft.id}/discard`, { method: 'POST', csrf: session.csrfToken });
      await deleteDraft(session.username, data.cardio.draft.id).catch(() => undefined);
      setDialog(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '放弃失败');
    } finally {
      setBusy(false);
    }
  }

  async function discardDraft() {
    if (!data?.draft || !session) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/workouts/${data.draft.id}/discard`, { method: 'POST', csrf: session.csrfToken });
      await deleteDraft(session.username, data.draft.id).catch(() => undefined);
      setDialog(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '放弃失败');
    } finally {
      setBusy(false);
    }
  }

  async function skipRest(plan: Plan) {
    setBusy(true);
    setError(null);
    try {
      const next = (plan.nextDayPosition + 1) % plan.days.length;
      const p = await api<Plan>(`/plans/${plan.id}/next-day`, { method: 'PUT', body: { position: next }, csrf: session?.csrfToken });
      setData((d) => (d ? { ...d, plan: p } : d));
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <header className={`${styles.header} ${home.heading}`}>
      <h1 className={styles.title}>训练</h1>
      <p className={home.date}><CalendarDays size={16} aria-hidden="true" />{formatLongDate(new Date())}</p>
    </header>
  );

  if (!data) {
    return (
      <div className={`${styles.page} ${home.dashboard}`}>
        {header}
        {loadError ? (
          <Alert
            action={
              <Button variant="secondary" onClick={() => void load()}>
                重试
              </Button>
            }
          >
            {loadError}
          </Alert>
        ) : (
          <p className={styles.text} role="status">
            加载中…
          </p>
        )}
      </div>
    );
  }

  const { plan, draft } = data;
  const cardioDraft = data.cardio?.draft ?? null;
  const pendingOffer = data.cardio?.pendingOffer ?? null;
  const next = plan.days.find((d) => d.position === plan.nextDayPosition) ?? plan.days[0];
  const trainingDays = plan.days.filter((d) => d.dayKey !== 'rest');
  const enabled = (d: PlanDay) => d.exercises.filter((e) => e.enabled);

  return (
    <div className={`${styles.page} ${home.dashboard}`}>
      {header}
      {error ? <Alert>{error}</Alert> : null}

      {cardioDraft ? (
        <section className={styles.panel} aria-labelledby="cardio-draft-h">
          <h2 id="cardio-draft-h" className={styles.section}>
            有未完成的有氧
          </h2>
          <p className={styles.text}>
            {typeLabel(cardioDraft.type)} · {cardioDraft.localDate}
            {cardioDraft.isBackfill ? ' · 补录' : ''}
          </p>
          <div className={home.actions}>
            <Button onClick={() => navigate(`/cardio/${cardioDraft.id}`)}>继续有氧</Button>
            <Button variant="danger" onClick={() => setDialog('discardCardio')}>
              放弃有氧
            </Button>
          </div>
        </section>
      ) : pendingOffer && !draft ? (
        <StrengthCardio strengthId={pendingOffer.strengthSessionId} strengthDate={pendingOffer.strengthLocalDate} prompt onChange={() => void load()} />
      ) : null}

      {draft ? (
        <section className={styles.panel} aria-labelledby="draft-h">
          <h2 id="draft-h" className={styles.section}>
            有未完成的训练
          </h2>
          <p className={styles.text}>
            {draft.dayName ? dayTitle(draft.dayName) : '自由训练'} · {draft.localDate}
            {draft.isBackfill ? ' · 补录' : ''}
          </p>
          <div className={home.actions}>
            <Button onClick={() => navigate(`/workout/${draft.id}`)}>恢复训练</Button>
            <Button variant="danger" onClick={() => setDialog('discard')}>
              放弃草稿
            </Button>
          </div>
        </section>
      ) : (
        <section className={styles.panel} aria-labelledby="next-h">
          <p className={home.kicker}>下一次</p>
          {next.dayKey === 'rest' ? (
            <>
              <h2 id="next-h" className={home.big}>
                休息日
              </h2>
              <p className={styles.text}>建议今天休息恢复。休息日不强制日期，可以直接跳过。</p>
              <div className={home.actions}>
                <Button variant="secondary" onClick={() => void skipRest(plan)} loading={busy}>
                  跳过休息
                </Button>
              </div>
            </>
          ) : (
            <>
              <h2 id="next-h" className={home.big}>
                {dayTitle(next.name)}
              </h2>
              <p className={home.metrics}>
                <Dumbbell aria-hidden="true" /><strong>{enabled(next).length}</strong> 个动作 · 约 <Timer aria-hidden="true" /><strong>{next.estMinutes}</strong> 分钟
              </p>
              <p className={home.note}>
                {next.cardioTargetSec ? `力量 + 有氧 ${Math.round(next.cardioTargetSec / 60)} 分钟。` : '只安排力量。'}
                时长仅为估计，有氧不计入力量时长。
              </p>
              <ul className={home.exList}>
                {enabled(next).map((e) => (
                  <li key={e.id}>
                    <span>{e.exerciseName}</span>
                    <span className="num">
                      {e.targetSets}×{fmtTarget(e.measure, e.repMin, e.repMax)}
                    </span>
                  </li>
                ))}
              </ul>
              <Button block onClick={() => void start(next.id)} loading={busy}>
                <Play size={18} fill="currentColor" aria-hidden="true" />
                开始训练
              </Button>
            </>
          )}
        </section>
      )}

      {!draft ? (
        <section aria-label="其他训练方式" className={home.more}>
          <button type="button" className={home.link} onClick={() => setDialog('other')}>
            <Repeat2 aria-hidden="true" />改练其他训练日
          </button>
          <button type="button" className={home.link} onClick={() => void start(null)} disabled={busy}>
            <Plus aria-hidden="true" />自由训练
          </button>
          <button
            type="button"
            className={home.link}
            onClick={() => {
              setBackfillDate(todayLocal());
              setBackfillDay(trainingDays[0]?.id ?? '');
              setDialog('backfill');
            }}
          >
            <History aria-hidden="true" />补录训练
          </button>
          {!cardioDraft ? (
            <>
              <button type="button" className={home.link} onClick={() => setDialog('cardio')}>
                <Footprints aria-hidden="true" />单独开始有氧
              </button>
              <button
                type="button"
                className={home.link}
                onClick={() => {
                  setCardioDate(todayLocal());
                  setDialog('cardioBackfill');
                }}
              >
                <History aria-hidden="true" />补录有氧
              </button>
            </>
          ) : null}
        </section>
      ) : null}

      <WeekSummary />
      {session && <HomeBody csrf={session.csrfToken} />}

      {dialog === 'cardio' || dialog === 'cardioBackfill' ? (
        <Modal
          title={dialog === 'cardio' ? '单独开始有氧' : '补录有氧'}
          onClose={() => setDialog(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)}>
                取消
              </Button>
              <Button onClick={() => void startCardio(dialog === 'cardioBackfill')} loading={busy} disabled={dialog === 'cardioBackfill' && !cardioDate}>
                {dialog === 'cardio' ? '开始' : '开始补录'}
              </Button>
            </>
          }
        >
          <p>{dialog === 'cardio' ? '进入有氧页面后再开始计时，不会自动开始。' : '补录不需要计时，直接填写实际时长等数据。'}</p>
          {dialog === 'cardioBackfill' ? (
            <label className={home.field}>
              <span>日期</span>
              <input type="date" className={home.input} value={cardioDate} max={todayLocal()} onChange={(e) => setCardioDate(e.target.value)} />
            </label>
          ) : null}
          <label className={home.field}>
            <span>类型</span>
            <select className={home.input} value={cardioType} onChange={(e) => setCardioType(e.target.value as CardioType)}>
              {CARDIO_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        </Modal>
      ) : null}
      {dialog === 'discardCardio' ? (
        <Modal
          title="放弃未完成的有氧？"
          onClose={() => setDialog(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)} disabled={busy}>
                取消
              </Button>
              <Button variant="danger" onClick={() => void discardCardio()} loading={busy}>
                确认放弃
              </Button>
            </>
          }
        >
          <p>这次有氧（包括本机尚未同步的修改）将被放弃。力量记录不受影响。</p>
        </Modal>
      ) : null}

      {dialog === 'discard' ? (
        <Modal
          title="放弃未完成的训练？"
          onClose={() => setDialog(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)} disabled={busy}>
                取消
              </Button>
              <Button variant="danger" onClick={() => void discardDraft()} loading={busy}>
                确认放弃
              </Button>
            </>
          }
        >
          <p>草稿中的记录（包括本机尚未同步的修改）将被放弃，不会进入历史。</p>
        </Modal>
      ) : null}
      {dialog === 'other' ? (
        <Modal
          title="改练其他训练日"
          onClose={() => setDialog(null)}
          actions={
            <Button variant="secondary" onClick={() => setDialog(null)}>
              取消
            </Button>
          }
        >
          <p>手动替换的训练不会推进计划；下一次仍是「{next.name}」。</p>
          <div className={home.dayBtns}>
            {trainingDays
              .filter((d) => d.id !== next.id)
              .map((d) => (
                <Button key={d.id} variant="secondary" onClick={() => void start(d.id)} loading={busy}>
                  {dayTitle(d.name)}（{enabled(d).length} 个动作）
                </Button>
              ))}
          </div>
        </Modal>
      ) : null}
      {dialog === 'backfill' ? (
        <Modal
          title="补录训练"
          onClose={() => setDialog(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)}>
                取消
              </Button>
              <Button onClick={() => void start(backfillDay || null, true, backfillDate)} loading={busy} disabled={!backfillDate}>
                开始补录
              </Button>
            </>
          }
        >
          <p>补录不会推进计划。同一天可以有多次训练。</p>
          <label className={home.field}>
            <span>日期</span>
            <input type="date" className={home.input} value={backfillDate} max={todayLocal()} onChange={(e) => setBackfillDate(e.target.value)} />
          </label>
          <label className={home.field}>
            <span>训练日</span>
            <select className={home.input} value={backfillDay} onChange={(e) => setBackfillDay(e.target.value)}>
              {trainingDays.map((d) => (
                <option key={d.id} value={d.id}>
                  {dayTitle(d.name)}
                </option>
              ))}
              <option value="">自由训练（无预设动作）</option>
            </select>
          </label>
        </Modal>
      ) : null}
    </div>
  );
}
