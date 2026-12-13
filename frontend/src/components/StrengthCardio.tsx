import { HeartPulse } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert } from './Alert';
import { Button } from './Button';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDuration, fmtKm, typeLabel, type Cardio, type CardioType, type StrengthCardio as Data } from '../lib/cardio';
import { todayLocal } from '../lib/date';
import { uuid } from '../lib/training';
import styles from './StrengthCardio.module.css';

type Props = {
  strengthId: string;
  strengthDate: string;
  /** Right after finishing (or on the home page): show the suggestion as a prompt that can be put off. */
  prompt?: boolean;
  /** With prompt: once the prompt is not applicable (put off, skipped, done, legs day) show the normal panel. */
  fallback?: boolean;
  onChange?: () => void;
};

/** Cardio linked to one completed strength workout: the push/pull suggestion and the linked records. */
export function StrengthCardio({ strengthId, strengthDate, prompt, fallback, onChange }: Props) {
  const { state } = useAuth();
  const csrf = state.status === 'authenticated' ? state.session.csrfToken : '';
  const navigate = useNavigate();
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<{ text: string; draftLink?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [later, setLater] = useState(false);
  const startId = useRef<{ key: string; id: string } | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setData(await api<Data>(`/workouts/${strengthId}/cardio`));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '加载失败');
    }
  }, [strengthId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function start(backfill: boolean, type: CardioType) {
    const key = `${backfill}|${type}`;
    if (startId.current?.key !== key) startId.current = { key, id: uuid() };
    setBusy(true);
    setError(null);
    try {
      const c = await api<Cardio>('/cardio', {
        method: 'POST',
        body: { id: startId.current.id, type, strengthSessionId: strengthId, backfill, localDate: backfill ? strengthDate : undefined },
        csrf,
      });
      navigate(`/cardio/${c.id}`);
    } catch (e) {
      setBusy(false);
      startId.current = null;
      const draftId = e instanceof ApiError ? (e.data as { draftId?: string } | undefined)?.draftId : undefined;
      if (e instanceof ApiError && e.code === 'cardio_draft_exists' && draftId) setError({ text: e.message, draftLink: `/cardio/${draftId}` });
      else if (e instanceof ApiError && e.code === 'strength_draft_exists' && draftId) setError({ text: e.message, draftLink: `/workout/${draftId}` });
      else setError({ text: e instanceof Error ? e.message : '开始失败' });
    }
  }

  async function setOffer(action: 'skip' | 'restore') {
    setBusy(true);
    setError(null);
    try {
      setData(await api<Data>(`/workouts/${strengthId}/cardio-offer/${action}`, { method: 'POST', csrf }));
      onChange?.();
    } catch (e) {
      setError({ text: e instanceof Error ? e.message : '操作失败' });
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return loadError ? (
      <Alert
        action={
          <Button variant="secondary" onClick={() => void load()}>
            重试
          </Button>
        }
      >
        有氧信息：{loadError}
      </Alert>
    ) : null;
  }

  const { offer, sessions } = data;
  const isToday = strengthDate === todayLocal();
  const errorBox = error ? (
    <Alert action={error.draftLink ? <Link to={error.draftLink}>去处理</Link> : undefined}>{error.text}</Alert>
  ) : null;

  // Prompt mode: only a pending suggestion, and it can be put off ("稍后补录") without changing anything.
  if (prompt && offer?.status === 'pending' && !later) {
    return (
      <section className={styles.prompt} aria-labelledby={`offer-${strengthId}`}>
        <h2 id={`offer-${strengthId}`} className={styles.title}>
          <HeartPulse size={18} aria-hidden="true" />
          力量已保存 · 建议有氧 {Math.round(offer.targetSeconds / 60)} 分钟
        </h2>
        <p className={styles.muted}>{typeLabel(offer.cardioType)}，能交谈的中等强度。疲劳时可以跳过，力量记录不受影响。</p>
        <div className={styles.actions}>
          {isToday ? (
            <Button onClick={() => void start(false, offer.cardioType)} loading={busy}>
              开始有氧 {fmtDuration(offer.targetSeconds)}
            </Button>
          ) : (
            <Button onClick={() => void start(true, offer.cardioType)} loading={busy}>
              补录有氧
            </Button>
          )}
          <Button variant="secondary" onClick={() => setLater(true)} disabled={busy}>
            稍后补录
          </Button>
          <Button variant="secondary" onClick={() => void setOffer('skip')} disabled={busy}>
            跳过
          </Button>
        </div>
        {errorBox}
      </section>
    );
  }

  if (prompt && !fallback) return null;
  return (
    <section className={styles.panel} aria-label="有氧">
      <h2 className={styles.title}>有氧</h2>
      {offer?.status === 'pending' ? <p className={styles.muted}>建议：{typeLabel(offer.cardioType)} {Math.round(offer.targetSeconds / 60)} 分钟（尚未记录）</p> : null}
      {offer?.status === 'skipped' ? <p className={styles.muted}>已跳过有氧建议（没有有氧记录）。</p> : null}
      {sessions.length > 0 ? (
        <ul className={styles.list}>
          {sessions.map((s) => (
            <li key={s.id}>
              <Link to={`/history/cardio/${s.id}`} className={styles.item}>
                <span>{typeLabel(s.type)}</span>
                <span className="num">
                  {fmtDuration(s.activeSeconds)}
                  {s.distanceKm !== null ? ` · ${fmtKm(s.distanceKm)}` : ''}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : offer === null ? (
        <p className={styles.muted}>这次训练没有默认有氧，也可以手动记录。</p>
      ) : null}
      <div className={styles.actions}>
        {isToday ? (
          <Button variant="secondary" onClick={() => void start(false, offer?.cardioType ?? 'treadmill_run')} loading={busy}>
            开始有氧
          </Button>
        ) : null}
        <Button variant="secondary" onClick={() => void start(true, offer?.cardioType ?? 'treadmill_run')} loading={busy}>
          补录有氧
        </Button>
        {offer?.status === 'pending' ? (
          <Button variant="secondary" onClick={() => void setOffer('skip')} disabled={busy}>
            跳过建议
          </Button>
        ) : null}
        {offer?.status === 'skipped' ? (
          <Button variant="secondary" onClick={() => void setOffer('restore')} disabled={busy}>
            恢复建议
          </Button>
        ) : null}
      </div>
      {errorBox}
    </section>
  );
}
