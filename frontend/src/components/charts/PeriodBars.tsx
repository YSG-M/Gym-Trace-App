import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CHART_PRIMARY, CHART_SECONDARY } from './TrendChart';
import styles from './Charts.module.css';

const GRID = 'var(--c-border)';
const AXIS = 'var(--c-text-2)';

/** Grouped bars per week/month (no stacking: strength and cardio are never added together). */
export function PeriodBars({ data, bars, height = 220 }: { data: Record<string, number | string>[]; bars: { key: string; name: string }[]; height?: number }) {
  const colors = [CHART_PRIMARY, CHART_SECONDARY];
  return (
    <div className={styles.chart} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 4, left: 6 }} accessibilityLayer>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 12 }} stroke={GRID} minTickGap={8} />
          <YAxis orientation="right" allowDecimals={false} tick={{ fill: AXIS, fontSize: 12 }} stroke={GRID} width={40} />
          <Tooltip cursor={{ fill: 'var(--c-soft)' }} contentStyle={{ borderRadius: 16, borderColor: GRID, fontSize: 13 }} />
          <Legend wrapperStyle={{ fontSize: 13 }} />
          {bars.map((b, i) => (
            <Bar key={b.key} dataKey={b.key} name={b.name} fill={colors[i % colors.length]} radius={[7, 7, 0, 0]} isAnimationActive={false} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
