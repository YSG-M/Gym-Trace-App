import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { api } from '../lib/api';
import { formatLocalDate, formatTime, todayLocal } from '../lib/date';
import { fmtDuration, fmtKm, typeLabel, type CardioSummary } from '../lib/cardio';
import { dayTitle, type WorkoutSummary } from '../lib/training';
import styles from './Page.module.css';
import h from './HistoryPage.module.css';

const pad = (n: number) => String(n).padStart(2, '0');
const monthDays = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// Strength and cardio are separate records; the calendar and list show both by their own local date.
type Item = { kind: 'strength'; w: WorkoutSummary; date: string; at: number } | { kind: 'cardio'; c: CardioSummary; date: string; at: number };

export function HistoryPage() {
  const today = todayLocal();
  const [ym, setYm] = useState(() => today.slice(0, 7));
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [y, m] = ym.split('-').map(Number);

  const load = useCallback(async () => {
    setError(null);
    setItems(null);
    try {
      const q = `from=${ym}-01&to=${ym}-${pad(monthDays(y, m))}`;
      const [ws, cs] = await Promise.all([api<WorkoutSummary[]>(`/workouts?${q}`), api<CardioSummary[]>(`/cardio?${q}`)]);
      const all: Item[] = [
        ...ws.map((w) => ({ kind: 'strength' as const, w, date: w.localDate, at: w.startedAt })),
        ...cs.map((c) => ({ kind: 'cardio' as const, c, date: c.localDate, at: c.startedAt ?? c.createdAt })),
      ];
      all.sort((a, b) => (a.date === b.date ? b.at - a.at : a.date < b.date ? 1 : -1));
      setItems(all);
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    }
  }, [ym, y, m]);
  useEffect(() => {
    void load();
  }, [load]);

  const byDate = useMemo(() => {
    const map = new Map<string, { strength: number; cardio: number }>();
    for (const it of items ?? []) {
      const v = map.get(it.date) ?? { strength: 0, cardio: 0 };
      v[it.kind] += 1;
      map.set(it.date, v);
    }
    return map;
  }, [items]);

  const shift = (delta: number) => {
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    setYm(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`);
    setSelected(null);
  };
  // Monday-first grid.
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: monthDays(y, m) }, (_, i) => `${ym}-${pad(i + 1)}`)];
  const shown = (items ?? []).filter((it) => !selected || it.date === selected);
  const dayLabel = (c: string) => {
    const v = byDate.get(c);
    if (!v) return formatLocalDate(c);
    return `${formatLocalDate(c)}，${[v.strength ? `力量 ${v.strength} 次` : '', v.cardio ? `有氧 ${v.cardio} 次` : ''].filter(Boolean).join('，')}`;
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>历史</h1>
      </header>
      <section className={styles.panel} aria-label="训练日历">
        <div className={h.monthBar}>
          <button type="button" className={h.nav} onClick={() => shift(-1)} aria-label="上个月">
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <h2 className={`${h.month} num`}>
            {y} 年 {m} 月
          </h2>
          <button type="button" className={h.nav} onClick={() => shift(1)} aria-label="下个月" disabled={ym >= today.slice(0, 7)}>
            <ChevronRight size={20} aria-hidden="true" />
          </button>
        </div>
        <div className={h.grid} role="grid" aria-label={`${y}年${m}月`}>
          {['一', '二', '三', '四', '五', '六', '日'].map((d) => (
            <span key={d} className={h.wd} role="columnheader">
              {d}
            </span>
          ))}
          {cells.map((c, i) =>
            c === null ? (
              <span key={`e${i}`} />
            ) : (
              <button
                key={c}
                type="button"
                role="gridcell"
                className={`${h.day} ${byDate.has(c) ? h.has : ''} ${selected === c ? h.sel : ''} ${c === today ? h.today : ''}`}
                aria-label={dayLabel(c)}
                aria-pressed={selected === c}
                onClick={() => setSelected((s) => (s === c ? null : c))}
              >
                <span className="num">{Number(c.slice(8))}</span>
                {byDate.has(c) ? (
                  <span className={h.marks} aria-hidden="true">
                    {byDate.get(c)!.strength ? <span className={h.dot} data-mark="strength" /> : null}
                    {byDate.get(c)!.cardio ? <span className={h.ring} data-mark="cardio" /> : null}
                  </span>
                ) : null}
              </button>
            ),
          )}
        </div>
        <p className={h.legend} aria-hidden="true">
          <span className={h.dot} /> 力量
          <span className={h.ring} /> 有氧
        </p>
      </section>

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
      ) : items === null ? (
        <p className={styles.text} role="status">
          加载中…
        </p>
      ) : shown.length === 0 ? (
        <p className={styles.text}>{selected ? '这一天没有训练记录。' : '这个月还没有训练记录。'}</p>
      ) : (
        <ul className={h.list} aria-label="训练列表">
          {shown.map((x) =>
            x.kind === 'strength' ? (
              <li key={x.w.id}>
                <Link to={`/history/${x.w.id}`} className={h.item}>
                  <span className={h.itemMain}>
                    <strong>
                      <span className={h.dot} aria-hidden="true" /> {x.w.dayName ? dayTitle(x.w.dayName) : '自由训练'}
                    </strong>
                    <span className={h.muted}>
                      {formatLocalDate(x.w.localDate)}
                      {x.w.isBackfill ? ' · 补录' : ` · ${formatTime(x.w.startedAt)}`}
                    </span>
                  </span>
                  <span className={`${h.muted} num`}>
                    {x.w.exerciseCount} 个动作 · {x.w.completedSets} 组
                  </span>
                </Link>
              </li>
            ) : (
              <li key={x.c.id}>
                <Link to={`/history/cardio/${x.c.id}`} className={h.item}>
                  <span className={h.itemMain}>
                    <strong>
                      <span className={h.ring} aria-hidden="true" /> 有氧 · {typeLabel(x.c.type)}
                    </strong>
                    <span className={h.muted}>
                      {formatLocalDate(x.c.localDate)}
                      {x.c.isBackfill || x.c.startedAt === null ? ' · 补录' : ` · ${formatTime(x.c.startedAt)}`}
                      {x.c.strengthSessionId ? ' · 关联力量' : ''}
                    </span>
                  </span>
                  <span className={`${h.muted} num`}>
                    {fmtDuration(x.c.activeSeconds)}
                    {x.c.distanceKm !== null ? ` · ${fmtKm(x.c.distanceKm)}` : ''}
                  </span>
                </Link>
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}
