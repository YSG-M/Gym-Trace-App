import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { dayMs, fmtValue, unitLabel, type HomeAnalytics } from '../lib/analytics';
import { formatLocalDate } from '../lib/date';
import { ChartBoundary } from './charts/ChartBoundary';
import styles from '../pages/Page.module.css';
import s from '../pages/ProgressPage.module.css';

// Recharts loads lazily: the home page and training never wait for (or break on) the chart bundle.
const TrendChart = lazy(() => import('./charts/TrendChart').then((m) => ({ default: m.TrendChart })));

/** Home: a short "this week" line and the one focus curve the user picked. Failure hides it quietly. */
export function WeekSummary() {
  const [d, setD] = useState<HomeAnalytics | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api<HomeAnalytics>('/analytics/home')
      .then(setD)
      .catch(() => setFailed(true));
  }, []);
  if (failed) return <p className={s.note}>本周统计暂时无法加载（不影响训练）。</p>;
  if (!d) return null;
  const w = d.week;
  const f = d.focus;
  const pts = (f?.points ?? []).filter((p) => p.value !== null);
  return (
    <section className={styles.panel} aria-labelledby="week-h">
      <h2 id="week-h" className={styles.section}>
        本周
      </h2>
      <p className={s.week}>
        <span>力量 <strong>{w.strengthSessions}</strong> 次</span>
        <span>有氧 <strong>{Math.round(w.cardioActiveSec / 60)}</strong> 分钟</span>
        <span>训练 <strong>{w.trainingDays}</strong> 天</span>
        <span><strong>{w.strengthSets}</strong> 组</span>
      </p>
      {f && f.unit && pts.length > 0 ? (
        <>
          <p className={s.note}>
            关注：{f.name}（近 90 天{f.unit === 'kg' ? '最大重量' : f.unit === 'level' ? '最高档位' : f.unit === 'assist_kg' ? '最少辅助' : '最多次数'}，最近 {fmtValue(pts[pts.length - 1].value, f.unit)}）
          </p>
          <ChartBoundary>
            <Suspense fallback={<div style={{ height: 120 }} />}>
              <TrendChart
                compact
                height={120}
                yLabel={unitLabel(f.unit)}
                reversed={f.unit === 'assist_kg'}
                points={pts.map((p, i) => ({ x: dayMs(p.localDate) + i, y: p.value, lines: [formatLocalDate(p.localDate), fmtValue(p.value, f.unit) + (p.reps && f.unit !== 'reps' && f.unit !== 'sec' ? ` × ${p.reps} 次` : '')] }))}
              />
            </Suspense>
          </ChartBoundary>
        </>
      ) : f ? (
        <p className={s.note}>关注动作近 90 天没有记录。</p>
      ) : null}
      <Link className={s.linkBtn} to="/progress">
        {f ? '查看进步' : '查看进步 · 选择一个首页关注动作'}
      </Link>
    </section>
  );
}
