import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert } from '../components/Alert';
import { BodyProgress } from '../components/body/BodyProgress';
import { Button } from '../components/Button';
import { ChartBoundary } from '../components/charts/ChartBoundary';
import { PeriodBars } from '../components/charts/PeriodBars';
import { TrendChart, type TrendPoint } from '../components/charts/TrendChart';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { typeLabel, type CardioType } from '../lib/cardio';
import { dayTitle } from '../lib/training';
import {
  dayMs,
  fmtChange,
  fmtKm,
  fmtMinutes,
  fmtPace,
  fmtValue,
  query,
  RANGES,
  rangeDates,
  seriesLabel,
  shortDate,
  unitLabel,
  countUnit,
  type CardioAnalytics,
  type Overview,
  type RangeValue,
  type Series,
  type StrengthSeries,
  type Unit,
} from '../lib/analytics';
import { formatLocalDate } from '../lib/date';
import styles from './Page.module.css';
import s from './ProgressPage.module.css';

type Tab = 'strength' | 'cardio' | 'overview';
const TABS: { value: Tab; label: string }[] = [
  { value: 'strength', label: '力量' },
  { value: 'cardio', label: '有氧' },
  { value: 'overview', label: '总览' },
];

/** Small fetch hook with loading / error / retry. Every mount refetches, so edits and deletes show at once. */
function useLoad<T>(path: string | null) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    setState((st) => ({ ...st, loading: true, error: null }));
    api<T>(path)
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((e) => live && setState({ data: null, error: e instanceof Error ? e.message : '加载失败', loading: false }));
    return () => {
      live = false;
    };
  }, [path, n]);
  return { ...state, retry: useCallback(() => setN((x) => x + 1), []) };
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className={s.seg} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className={s.segBtn} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function LoadState({ loading, error, retry, children }: { loading: boolean; error: string | null; retry: () => void; children: ReactNode }) {
  if (error)
    return (
      <Alert action={<Button variant="secondary" onClick={retry}>重试</Button>}>
        {error}（训练记录不受影响）
      </Alert>
    );
  if (loading) return <p className={styles.text} aria-live="polite">加载中…</p>;
  return <>{children}</>;
}

export function ProgressPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'strength') as Tab;
  const range = (RANGES.some((r) => r.value === params.get('range')) ? params.get('range') : '90') as RangeValue;
  const set = (k: string, v: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v === null) n.delete(k);
        else n.set(k, v);
        return n;
      },
      { replace: true },
    );
  return (
    <div className={styles.page}>
      <BodyProgress selected={params.get('tab') === 'body'} navigation={(visible, active) => (
        <>
          <header className={styles.header}>
            <h1 className={styles.title}>进步</h1>
            <p className={styles.sub}>{active ? '查看体重变化和每日活动热量。' : '所有数值由已完成的真实记录计算；热身、未完成、跳过、草稿与已删除记录不计入。'}</p>
          </header>
          <Segmented label="进步分类" value={active ? 'body' : tab}
            options={visible ? [...TABS, { value: 'body', label: '身体' }] : TABS} onChange={(v) => set('tab', v)} />
        </>
      )}>
        <Segmented label="时间范围" value={range} options={[...RANGES]} onChange={(v) => set('range', v)} />
        {tab === 'strength' ? <StrengthTab range={range} params={params} set={set} /> : tab === 'cardio' ? <CardioTab range={range} /> : <OverviewTab range={range} />}
      </BodyProgress>
    </div>
  );
}

// ---- Strength -----------------------------------------------------------------------------------------
type Metric = 'top' | 'reps' | 'volume' | 'e1rm';

function topLabel(u: Unit) {
  return u === 'kg' ? '最大重量' : u === 'level' ? '最高档位' : u === 'assist_kg' ? '最少辅助' : u === 'sec' ? '最长时长' : '最多次数';
}

function StrengthTab({ range, params, set }: { range: RangeValue; params: URLSearchParams; set: (k: string, v: string | null) => void }) {
  const { state } = useAuth();
  const csrf = state.status === 'authenticated' ? state.session.csrfToken : undefined;
  const list = useLoad<Series[]>('/analytics/strength/series');
  const all = list.data ?? [];
  const selected = all.find((x) => x.key === params.get('s')) ?? all[0] ?? null;
  const side = selected?.loadConfig === 'unilateral' ? (params.get('side') === 'right' ? 'right' : 'left') : undefined;
  const metrics: { value: Metric; label: string }[] = selected
    ? [
        { value: 'top', label: topLabel(selected.unit) },
        ...(selected.kind !== 'bodyweight' && selected.kind !== 'duration' ? [{ value: 'reps' as const, label: '同次数' }] : []),
        ...(selected.kind === 'load' ? [{ value: 'volume' as const, label: '训练量' }] : []),
        ...(selected.e1rm ? [{ value: 'e1rm' as const, label: '估算1RM' }] : []),
      ]
    : [];
  const metric = (metrics.find((m) => m.value === params.get('m'))?.value ?? 'top') as Metric;
  const repsWanted = Number(params.get('reps')) || (selected?.reps.includes(10) ? 10 : selected?.reps[0]);
  const reps = metric === 'reps' ? repsWanted : undefined;
  const { from, to } = rangeDates(range);
  const path = selected ? `/analytics/strength?${query({ key: selected.key, side, from, to, reps })}` : null;
  const data = useLoad<StrengthSeries>(path);
  const [focusMsg, setFocusMsg] = useState<string | null>(null);

  async function setFocus() {
    if (!selected) return;
    setFocusMsg(null);
    try {
      await api('/settings/focus', { method: 'PUT', body: { key: selected.key }, csrf });
      setFocusMsg('已设为首页关注动作');
    } catch (e) {
      setFocusMsg(e instanceof Error ? e.message : '保存失败');
    }
  }

  return (
    <LoadState loading={list.loading} error={list.error} retry={list.retry}>
      {all.length === 0 ? (
        <section className={`${styles.panel} ${s.empty}`}>
          <h2 className={styles.section}>还没有力量记录</h2>
          <p className={styles.text}>完成一次力量训练后，这里会显示真实的重量、次数和训练量曲线。</p>
          <Link className={s.linkBtn} to="/">
            去开始训练
          </Link>
        </section>
      ) : selected ? (
        <>
          <section className={`${styles.panel} ${s.controls}`} aria-label="曲线选择">
            <label className={s.field}>
              <span>动作 · 器械 · 负重口径</span>
              <select className={s.select} value={selected.key} onChange={(e) => set('s', e.target.value)}>
                {all.map((x) => (
                  <option key={x.key} value={x.key}>
                    {seriesLabel(x)}
                  </option>
                ))}
              </select>
            </label>
            {side ? (
              <div className={s.field}>
                <span>侧别</span>
                <Segmented label="侧别" value={side} options={[{ value: 'left', label: '左侧' }, { value: 'right', label: '右侧' }]} onChange={(v) => set('side', v)} />
              </div>
            ) : null}
            <div className={s.field}>
              <span>指标</span>
              <Segmented label="指标" value={metric} options={metrics} onChange={(v) => set('m', v)} />
            </div>
            {metric === 'reps' ? (
              <label className={s.field}>
                <span>固定次数（只取恰好等于该次数的组）</span>
                <select className={s.select} value={reps} onChange={(e) => set('reps', e.target.value)}>
                  {selected.reps.map((r) => (
                    <option key={r} value={r}>
                      {r} 次
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </section>
          <LoadState loading={data.loading} error={data.error} retry={data.retry}>
            {data.data ? <StrengthView d={data.data} metric={metric} reps={reps} range={range} /> : null}
          </LoadState>
          <div>
            <Button variant="secondary" onClick={() => void setFocus()}>
              设为首页关注动作
            </Button>
            {focusMsg ? (
              <p className={s.note} role="status">
                {focusMsg}
              </p>
            ) : null}
          </div>
        </>
      ) : null}
    </LoadState>
  );
}

function StrengthView({ d, metric, reps, range }: { d: StrengthSeries; metric: Metric; reps?: number; range: RangeValue }) {
  const unit: Unit = metric === 'volume' || metric === 'e1rm' ? 'kg' : d.unit;
  const yOf = (p: StrengthSeries['points'][number]) =>
    metric === 'top' ? (p.top?.value ?? null) : metric === 'reps' ? p.atReps : metric === 'volume' ? p.volumeKg : p.e1rmKg;
  // Same-day sessions keep separate points: offset them a little along the time axis.
  const seen = new Map<string, number>();
  const all = d.points.map((p) => {
    const i = seen.get(p.localDate) ?? 0;
    seen.set(p.localDate, i + 1);
    return { p, x: dayMs(p.localDate) + i * 3 * 3600000, y: yOf(p) };
  });
  const chart: TrendPoint[] = all
    .filter((a) => a.y !== null)
    .map(({ p, x, y }) => ({
      x,
      y,
      lines: [
        formatLocalDate(p.localDate),
        metric === 'volume' ? `训练量 ${fmtValue(y, 'kg')}` : metric === 'e1rm' ? `估算1RM ${fmtValue(y, 'kg')}` : `${fmtValue(y, d.unit)}${metric === 'top' && !countUnit(d.unit) && p.top ? ` × ${p.top.reps} 次` : metric === 'reps' ? ` × ${reps} 次` : ''}`,
        `${p.sets} 组${p.incompleteSets ? `（${p.incompleteSets} 组单侧不完整）` : ''}`,
        p.equipment ? `器械：${p.equipment}` : '',
      ].filter(Boolean),
    }));
  const missing = all.length - chart.length;
  const ch = metric === 'top' ? d.change.top : metric === 'reps' ? d.change.atReps : metric === 'volume' ? d.change.volumeKg : d.change.e1rmKg;
  const withValue = all.filter((a) => a.y !== null);
  const rangeLabel = RANGES.find((r) => r.value === range)?.label;
  const metricName = metric === 'top' ? topLabel(d.unit) : metric === 'reps' ? `${reps} 次时的${d.unit === 'assist_kg' ? '辅助' : d.unit === 'level' ? '档位' : '重量'}` : metric === 'volume' ? '训练量' : '估算1RM';

  return (
    <>
      <section className={styles.panel} aria-labelledby="chart-h">
        <h2 id="chart-h" className={styles.section}>
          {metricName}
          {d.side !== 'none' ? `（${d.side === 'left' ? '左侧' : '右侧'}）` : ''}
        </h2>
        {chart.length === 0 ? (
          <p className={styles.text}>{d.points.length === 0 ? `最近 ${rangeLabel} 内没有这条曲线的记录。可切换到「全部」。` : '所选范围内没有符合该指标的组（不取近似值、不补 0）。'}</p>
        ) : (
          <ChartBoundary>
            <TrendChart points={chart} yLabel={unitLabel(unit)} baseline={ch?.baseline} reversed={unit === 'assist_kg'} />
          </ChartBoundary>
        )}
        {chart.length === 1 ? <p className={s.note}>只有 1 次记录：显示真实单点和基线，暂无趋势。</p> : null}
        {missing > 0 && chart.length > 0 ? <p className={s.note}>{missing} 次训练没有符合该指标的组，未画点。</p> : null}
        <p className={s.note}>
          {d.unit === 'kg' && d.loadConfig !== 'single' ? '哑铃显示每只重量。' : ''}
          {d.unit === 'level' ? '器械档位只显示刻度趋势，不推算真实阻力。' : ''}
          {d.unit === 'assist_kg' ? '辅助重量越少代表越接近自重完成，纵轴已反向。' : ''}
          {metric === 'volume' ? '训练量 = 重量 × 次数 × 负重倍数，只是粗略记录量，不代表肌肉增长或绝对力量；器械显示负重在不同器械间不可比。' : ''}
          {metric === 'e1rm' ? 'Epley 估算值（1–10 次有效组），仅作参考，不建议实际测试极限。' : ''}
        </p>
      </section>

      <section className={styles.panel} aria-labelledby="change-h">
        <h2 id="change-h" className={styles.section}>
          最近值与基线
        </h2>
        {ch && withValue.length > 0 ? (
          <dl className={`${styles.list} ${s.keepDt}`}>
            <div className={styles.row}>
              <dt>比较区间</dt>
              <dd>
                {formatLocalDate(withValue[0].p.localDate)} → {formatLocalDate(withValue[withValue.length - 1].p.localDate)}（所选 {rangeLabel} 内第一次 → 最近一次）
              </dd>
            </div>
            <div className={styles.row}>
              <dt>基线</dt>
              <dd>{fmtValue(ch.baseline, unit)}</dd>
            </div>
            <div className={styles.row}>
              <dt>最近</dt>
              <dd>{fmtValue(ch.latest, unit)}</dd>
            </div>
            <div className={styles.row}>
              <dt>变化</dt>
              <dd>{ch.points < 2 ? 'N/A（只有一个数据点）' : fmtChange(ch, unit)}</dd>
            </div>
          </dl>
        ) : (
          <p className={styles.text}>N/A：所选范围内没有可比较的数据。</p>
        )}
      </section>

      <PrSection d={d} />

      <section className={styles.panel} aria-labelledby="hist-h">
        <h2 id="hist-h" className={styles.section}>
          历次表现（数据表）
        </h2>
        {d.points.length === 0 ? (
          <p className={styles.text}>所选范围内没有记录。</p>
        ) : (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th scope="col">日期</th>
                  <th scope="col">{topLabel(d.unit)}</th>
                  {metric === 'reps' ? <th scope="col">{reps} 次</th> : null}
                  <th scope="col">组数</th>
                  {d.kind === 'load' ? <th scope="col">训练量</th> : null}
                  {d.e1rmEligible ? <th scope="col">估算1RM</th> : null}
                  <th scope="col">器械</th>
                </tr>
              </thead>
              <tbody>
                {[...d.points].reverse().map((p) => (
                  <tr key={p.sessionId}>
                    <td>
                      <Link to={`/history/${p.sessionId}`}>{shortDate(p.localDate)}</Link>
                    </td>
                    <td>{p.top ? `${fmtValue(p.top.value, d.unit)}${!countUnit(d.unit) ? ` × ${p.top.reps}` : ''}` : '—'}</td>
                    {metric === 'reps' ? <td>{fmtValue(p.atReps, d.unit)}</td> : null}
                    <td>
                      {p.sets}
                      {p.incompleteSets ? `（${p.incompleteSets} 不完整）` : ''}
                    </td>
                    {d.kind === 'load' ? <td>{fmtValue(p.volumeKg, 'kg')}</td> : null}
                    {d.e1rmEligible ? <td>{fmtValue(p.e1rmKg, 'kg')}</td> : null}
                    <td>{p.equipment ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function PrSection({ d }: { d: StrengthSeries }) {
  const pr = d.prs;
  const tag = (baseline: boolean) => <span className={baseline ? s.tag : s.prTag}>{baseline ? '基线' : 'PR'}</span>;
  const kindLabel = { max_value: topLabel(d.unit), reps_at_value: '同重量最多次数', value_at_reps: '同次数最大重量', e1rm: '估算1RM' } as const;
  return (
    <section className={styles.panel} aria-labelledby="pr-h">
      <h2 id="pr-h" className={styles.section}>
        个人纪录（全部历史{d.side !== 'none' ? `，${d.side === 'left' ? '左侧' : '右侧'}` : ''}）
      </h2>
      {!pr.maxValue ? (
        <p className={styles.text}>还没有有效记录。</p>
      ) : (
        <>
          <dl className={styles.list}>
            <div className={styles.row}>
              <dt>{topLabel(d.unit)}</dt>
              <dd>
                {fmtValue(pr.maxValue.value, d.unit)}
                {!countUnit(d.unit) && pr.maxValue.reps ? ` × ${pr.maxValue.reps} 次` : ''} · {shortDate(pr.maxValue.localDate)}
                {tag(pr.maxValue.baseline)}
              </dd>
            </div>
            {pr.e1rmKg ? (
              <div className={styles.row}>
                <dt>估算1RM</dt>
                <dd>
                  {fmtValue(pr.e1rmKg.value, 'kg')} · {shortDate(pr.e1rmKg.localDate)}
                  {tag(pr.e1rmKg.baseline)}
                </dd>
              </div>
            ) : null}
          </dl>
          <p className={s.note}>首次记录为基线，不算破纪录；与纪录持平也不算新 PR。不同器械、编号或负重口径各自计算。</p>
          {pr.valueAtReps.length > 0 ? (
            <details className={s.details}>
              <summary>同次数最大{d.unit === 'level' ? '档位' : d.unit === 'assist_kg' ? '（最少）辅助' : '重量'}</summary>
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead>
                    <tr>
                      <th scope="col">次数</th>
                      <th scope="col">纪录</th>
                      <th scope="col">日期</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pr.valueAtReps.map((x) => (
                      <tr key={x.reps}>
                        <td>{x.reps} 次</td>
                        <td>
                          {fmtValue(x.value, d.unit)}
                          {tag(x.baseline)}
                        </td>
                        <td>{shortDate(x.localDate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ) : null}
          {pr.repsAtValue.length > 0 ? (
            <details className={s.details}>
              <summary>同重量最多次数</summary>
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead>
                    <tr>
                      <th scope="col">{d.unit === 'level' ? '档位' : '重量'}</th>
                      <th scope="col">最多次数</th>
                      <th scope="col">日期</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pr.repsAtValue.map((x) => (
                      <tr key={x.value}>
                        <td>{fmtValue(x.value, d.unit)}</td>
                        <td>
                          {x.reps} 次{tag(x.baseline)}
                        </td>
                        <td>{shortDate(x.localDate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ) : null}
          {pr.events.length > 0 ? (
            <details className={s.details} open>
              <summary>破纪录记录（最近在前）</summary>
              <ul className={`${styles.list} ${s.plain}`}>
                {pr.events.map((e, i) => (
                  <li key={i} className={styles.row}>
                    <span>
                      {shortDate(e.localDate)} · {kindLabel[e.kind]}
                    </span>
                    <span>
                      {e.kind === 'reps_at_value'
                        ? `${fmtValue(e.value, d.unit)}：${e.previous} → ${e.reps} 次`
                        : e.kind === 'value_at_reps'
                          ? `${e.reps} 次：${fmtValue(e.previous, d.unit)} → ${fmtValue(e.value, d.unit)}`
                          : `${fmtValue(e.previous, e.kind === 'e1rm' ? 'kg' : d.unit)} → ${fmtValue(e.value, e.kind === 'e1rm' ? 'kg' : d.unit)}`}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : (
            <p className={s.note}>目前还没有超过基线的新纪录。</p>
          )}
        </>
      )}
    </section>
  );
}

// ---- Cardio ---------------------------------------------------------------------------------------------
type CMetric = 'time' | 'distance' | 'speed' | 'pace';

function CardioTab({ range }: { range: RangeValue }) {
  const { from, to } = rangeDates(range);
  const r = useLoad<CardioAnalytics>(`/analytics/cardio?${query({ from, to, period: 'week' })}`);
  const [groupIdx, setGroupIdx] = useState(0);
  const [metric, setMetric] = useState<CMetric>('time');
  const d = r.data;
  const g = d?.groups[Math.min(groupIdx, (d?.groups.length ?? 1) - 1)];
  const isCycle = g?.type === 'cycle';
  const m = isCycle && metric === 'pace' ? 'speed' : metric;
  const chart = useMemo<TrendPoint[]>(() => {
    if (!g) return [];
    const seen = new Map<string, number>();
    return g.sessions
      .map((x) => {
        const i = seen.get(x.localDate) ?? 0;
        seen.set(x.localDate, i + 1);
        const y = m === 'time' ? Math.round(x.activeSeconds / 6) / 10 : m === 'distance' ? x.distanceKm : m === 'speed' ? x.speedKmh : x.paceSecPerKm === null ? null : Math.round(x.paceSecPerKm / 6) / 10;
        return {
          x: dayMs(x.localDate) + i * 3 * 3600000,
          y,
          lines: [
            formatLocalDate(x.localDate),
            `实际 ${fmtMinutes(x.activeSeconds)}${x.targetSeconds ? ` / 目标 ${fmtMinutes(x.targetSeconds)}` : ''}`,
            x.distanceKm !== null ? `距离 ${x.distanceKm} km` : '距离未知',
            x.speedKmh !== null ? `速度 ${x.speedKmh} km/h` : '',
            x.paceSecPerKm !== null ? `配速 ${fmtPace(x.paceSecPerKm)}` : '',
            x.inclinePercent !== null ? `坡度 ${x.inclinePercent}%` : '',
            x.resistance !== null ? `阻力 ${x.resistance}` : '',
            x.avgHr !== null ? `平均心率 ${x.avgHr}` : '',
          ].filter(Boolean),
        };
      })
      .filter((p) => p.y !== null);
  }, [g, m]);

  return (
    <LoadState loading={r.loading} error={r.error} retry={r.retry}>
      {d ? (
        <>
          <section className={styles.panel} aria-labelledby="cw-h">
            <h2 id="cw-h" className={styles.section}>
              本周（周一起）
            </h2>
            <dl className={s.stats}>
              <div>
                <dt>实际分钟</dt>
                <dd>{Math.round(d.thisWeek.activeSec / 60)}</dd>
              </div>
              <div>
                <dt>距离</dt>
                <dd>{fmtKm(d.thisWeek.distanceM)}</dd>
              </div>
              <div>
                <dt>场次</dt>
                <dd>{d.thisWeek.sessions}</dd>
              </div>
            </dl>
            {d.thisWeek.sessions > d.thisWeek.distanceKnown ? <p className={s.note}>距离只统计已填写距离的 {d.thisWeek.distanceKnown} 条记录。</p> : null}
          </section>
          {d.groups.length === 0 || !g ? (
            <section className={`${styles.panel} ${s.empty}`}>
              <h2 className={styles.section}>所选范围内没有有氧记录</h2>
              <p className={styles.text}>没有记录就不生成曲线。完成或补录一次有氧后再来看。</p>
            </section>
          ) : (
            <>
              <section className={`${styles.panel} ${s.controls}`} aria-label="有氧曲线选择">
                <label className={s.field}>
                  <span>类型 · 设备（分开统计）</span>
                  <select className={s.select} value={d.groups.indexOf(g)} onChange={(e) => setGroupIdx(Number(e.target.value))}>
                    {d.groups.map((x, i) => (
                      <option key={i} value={i}>
                        {[typeLabel(x.type as CardioType), x.equipment].filter(Boolean).join(' · ')}（{x.totals.sessions} 次）
                      </option>
                    ))}
                  </select>
                </label>
                <div className={s.field}>
                  <span>指标</span>
                  <Segmented
                    label="有氧指标"
                    value={m}
                    options={[
                      { value: 'time', label: '时长' },
                      { value: 'distance', label: '距离' },
                      { value: 'speed', label: '速度' },
                      ...(isCycle ? [] : [{ value: 'pace' as const, label: '配速' }]),
                    ]}
                    onChange={setMetric}
                  />
                </div>
              </section>
              <section className={styles.panel} aria-labelledby="ct-h">
                <h2 id="ct-h" className={styles.section}>
                  {m === 'time' ? '实际时长（分钟）' : m === 'distance' ? '距离（km）' : m === 'speed' ? '速度（km/h）' : '配速（分钟/km，越低越快）'}
                </h2>
                {chart.length === 0 ? (
                  <p className={styles.text}>没有可画的记录（未填写距离的记录不画速度/距离/配速）。</p>
                ) : (
                  <ChartBoundary>
                    <TrendChart points={chart} yLabel={m === 'time' ? '分钟' : m === 'distance' ? 'km' : m === 'speed' ? 'km/h' : '分/km'} reversed={m === 'pace'} />
                  </ChartBoundary>
                )}
                {chart.length === 1 ? <p className={s.note}>只有 1 次记录，暂无趋势。</p> : null}
                <dl className={styles.list}>
                  <div className={styles.row}>
                    <dt>合计时长</dt>
                    <dd>{fmtMinutes(g.totals.activeSec)}</dd>
                  </div>
                  <div className={styles.row}>
                    <dt>合计距离</dt>
                    <dd>
                      {fmtKm(g.totals.distanceM)}
                      {g.totals.distanceKnown < g.totals.sessions ? `（${g.totals.sessions - g.totals.distanceKnown} 条未知距离不计）` : ''}
                    </dd>
                  </div>
                  <div className={styles.row}>
                    <dt>平均速度</dt>
                    <dd>
                      {g.totals.avgSpeedKmh === null ? 'N/A' : `${g.totals.avgSpeedKmh} km/h`}（仅 {g.totals.validDistance} 条有效距离记录：总距离 ÷ 对应时长）
                    </dd>
                  </div>
                  {!isCycle ? (
                    <div className={styles.row}>
                      <dt>平均配速</dt>
                      <dd>{fmtPace(g.totals.avgPaceSecPerKm)}</dd>
                    </div>
                  ) : null}
                </dl>
                <p className={s.note}>坡度、阻力、心率只作背景（见数据表）；不同坡度/阻力下的速度变化不等于心肺改善，阻力档位不跨器械比较。目标时长是计划，实际时长才计入统计。</p>
              </section>
              <section className={styles.panel} aria-labelledby="cs-h">
                <h2 id="cs-h" className={styles.section}>
                  记录（数据表）
                </h2>
                <div className={s.tableWrap}>
                  <table className={s.table}>
                    <thead>
                      <tr>
                        <th scope="col">日期</th>
                        <th scope="col">实际 / 目标</th>
                        <th scope="col">距离</th>
                        <th scope="col">速度</th>
                        {!isCycle ? <th scope="col">配速</th> : null}
                        <th scope="col">{isCycle ? '阻力' : '坡度'}</th>
                        <th scope="col">心率</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...g.sessions].reverse().map((x) => (
                        <tr key={x.id}>
                          <td>
                            <Link to={`/history/cardio/${x.id}`}>{shortDate(x.localDate)}</Link>
                          </td>
                          <td>
                            {Math.round(x.activeSeconds / 60)} / {x.targetSeconds ? Math.round(x.targetSeconds / 60) : '—'} 分
                          </td>
                          <td>{x.distanceKm === null ? '未知' : `${x.distanceKm} km`}</td>
                          <td>{x.speedKmh === null ? '—' : `${x.speedKmh} km/h`}</td>
                          {!isCycle ? <td>{fmtPace(x.paceSecPerKm)}</td> : null}
                          <td>{isCycle ? (x.resistance ?? '—') : x.inclinePercent === null ? '—' : `${x.inclinePercent}%`}</td>
                          <td>{x.avgHr ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </>
      ) : null}
    </LoadState>
  );
}

// ---- Overview ---------------------------------------------------------------------------------------------
function OverviewTab({ range }: { range: RangeValue }) {
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const { from, to } = rangeDates(range);
  const r = useLoad<Overview>(`/analytics/overview?${query({ from, to, period })}`);
  const d = r.data;
  const label = (k: string) => (period === 'week' ? shortDate(k) : `${Number(k.slice(5, 7))}月`);
  const maxP = Math.max(1, ...(d?.muscles.primary.map((m) => m.sets) ?? []));
  const maxS = Math.max(1, ...(d?.muscles.secondary.map((m) => m.sets) ?? []));
  return (
    <>
      <Segmented
        label="汇总周期"
        value={period}
        options={[
          { value: 'week', label: '按周（周一起）' },
          { value: 'month', label: '按月' },
        ]}
        onChange={setPeriod}
      />
      <LoadState loading={r.loading} error={r.error} retry={r.retry}>
        {d ? (
          <>
            <section className={styles.panel} aria-labelledby="ot-h">
              <h2 id="ot-h" className={styles.section}>
                {d.range.from} 至 {d.range.to}
              </h2>
              <dl className={styles.list}>
                <div className={styles.row}>
                  <dt>力量场次 / 有氧场次</dt>
                  <dd>
                    {d.totals.strengthSessions} / {d.totals.cardioSessions}
                  </dd>
                </div>
                <div className={styles.row}>
                  <dt>训练天数（两类日期合并）</dt>
                  <dd>{d.totals.trainingDays}</dd>
                </div>
                <div className={styles.row}>
                  <dt>力量正式组数</dt>
                  <dd>
                    {d.totals.strengthSets}
                    {d.totals.incompleteSets ? `（${d.totals.incompleteSets} 组单侧不完整）` : ''}
                  </dd>
                </div>
                <div className={styles.row}>
                  <dt>力量时长</dt>
                  <dd>
                    {fmtMinutes(d.totals.strengthDurationSec)}
                    {d.totals.sessionsWithoutDuration ? `（${d.totals.sessionsWithoutDuration} 次补录无时长）` : ''}
                  </dd>
                </div>
                <div className={styles.row}>
                  <dt>有氧实际时长</dt>
                  <dd>{fmtMinutes(d.totals.cardioActiveSec)}</dd>
                </div>
                <div className={styles.row}>
                  <dt>粗略力量训练量</dt>
                  <dd>{d.totals.roughVolumeKg} kg</dd>
                </div>
              </dl>
              <p className={s.note}>
                训练量只含 kg 负重（档位、徒手、辅助不计吨数），只是粗略记录量{d.totals.machineInVolume ? '，含器械显示负重，不同设备负荷不可比' : ''}。力量与有氧不合并成吨数。
              </p>
            </section>
            {d.totals.strengthSessions + d.totals.cardioSessions === 0 ? (
              <section className={`${styles.panel} ${s.empty}`}>
                <h2 className={styles.section}>所选范围内没有训练</h2>
                <Link className={s.linkBtn} to="/">
                  去开始训练
                </Link>
              </section>
            ) : (
              <>
                <section className={styles.panel} aria-labelledby="ob-h">
                  <h2 id="ob-h" className={styles.section}>
                    {period === 'week' ? '每周' : '每月'}场次
                  </h2>
                  <ChartBoundary>
                    <PeriodBars
                      data={d.periods.map((p) => ({ label: label(p.key), strength: p.strengthSessions, cardio: p.cardioSessions }))}
                      bars={[
                        { key: 'strength', name: '力量' },
                        { key: 'cardio', name: '有氧' },
                      ]}
                    />
                  </ChartBoundary>
                  <details className={s.details}>
                    <summary>数据表</summary>
                    <div className={s.tableWrap}>
                      <table className={s.table}>
                        <thead>
                          <tr>
                            <th scope="col">{period === 'week' ? '周（周一）' : '月份'}</th>
                            <th scope="col">力量</th>
                            <th scope="col">有氧</th>
                            <th scope="col">天数</th>
                            <th scope="col">组数</th>
                            <th scope="col">有氧分钟</th>
                            <th scope="col">训练量 kg</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...d.periods].reverse().map((p) => (
                            <tr key={p.key}>
                              <td>{period === 'week' ? p.key : p.key}</td>
                              <td>{p.strengthSessions}</td>
                              <td>{p.cardioSessions}</td>
                              <td>{p.trainingDays}</td>
                              <td>{p.strengthSets}</td>
                              <td>{Math.round(p.cardioActiveSec / 60)}</td>
                              <td>{p.roughVolumeKg}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>
                </section>
                <section className={styles.panel} aria-labelledby="om-h">
                  <h2 id="om-h" className={styles.section}>
                    肌群组数
                  </h2>
                  <p className={s.note}>一个复合动作的组会同时计入它的每个主要肌群，各肌群相加不等于总组数。</p>
                  <h3 className={s.note}>主要肌群</h3>
                  <MuscleBars items={d.muscles.primary} max={maxP} />
                  {d.muscles.secondary.length > 0 ? (
                    <>
                      <h3 className={s.note}>辅助肌群（单独统计）</h3>
                      <MuscleBars items={d.muscles.secondary} max={maxS} secondary />
                    </>
                  ) : null}
                </section>
                {d.planDays.length > 0 ? (
                  <section className={styles.panel} aria-labelledby="op-h">
                    <h2 id="op-h" className={styles.section}>
                      计划日完成记录
                    </h2>
                    <ul className={`${styles.list} ${s.plain}`}>
                      {d.planDays.map((p) => (
                        <li key={p.name} className={styles.row}>
                          <span>{dayTitle(p.name)}</span>
                          <span>{p.count} 次</span>
                        </li>
                      ))}
                    </ul>
                    <p className={s.note}>循环计划没有固定的每周目标，这里只列出实际完成的计划日。</p>
                  </section>
                ) : null}
              </>
            )}
          </>
        ) : null}
      </LoadState>
    </>
  );
}

function MuscleBars({ items, max, secondary }: { items: { name: string; sets: number }[]; max: number; secondary?: boolean }) {
  if (items.length === 0) return <p className={styles.text}>没有记录。</p>;
  return (
    <ul className={s.bars}>
      {items.map((m) => (
        <li key={m.name}>
          <span>{m.name}</span>
          <span className={s.track} aria-hidden="true">
            <span className={secondary ? s.fill2 : s.fill} style={{ width: `${(m.sets / max) * 100}%`, display: 'block' }} />
          </span>
          <span className={s.num}>{m.sets} 组</span>
        </li>
      ))}
    </ul>
  );
}
