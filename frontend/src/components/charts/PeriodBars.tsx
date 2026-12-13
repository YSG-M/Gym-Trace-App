import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CHART_PRIMARY, CHART_SECONDARY } from './TrendChart';
import styles from './Charts.module.css';

const GRID = '#E1E6E0';
const AXIS = '#606B63';

/** Grouped bars per week/month (no stacking: strength and cardio are never added together). */
export function PeriodBars({ data, bars, height = 220 }: { data: Record<string, number | string>[]; bars: { key: string; name: string }[]; height?: number }) {
  const colors = [CHART_PRIMARY, CHART_SECONDARY];
  return (
    <div className={styles.chart} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 4, left: -16 }} accessibilityLayer>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 12 }} stroke={GRID} minTickGap={8} />
          <YAxis allowDecimals={false} tick={{ fill: AXIS, fontSize: 12 }} stroke={GRID} width={40} />
          <Tooltip cursor={{ fill: 'rgba(40,90,67,0.06)' }} contentStyle={{ borderRadius: 10, borderColor: GRID, fontSize: 13 }} />
          <Legend wrapperStyle={{ fontSize: 13 }} />
          {bars.map((b, i) => (
            <Bar key={b.key} dataKey={b.key} name={b.name} fill={colors[i % colors.length]} radius={[3, 3, 0, 0]} isAnimationActive={false} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
