import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fmtAxisDate } from '../../lib/analytics';
import styles from './Charts.module.css';

export const CHART_PRIMARY = 'var(--c-chart-1)';
export const CHART_SECONDARY = 'var(--c-chart-2)';
const GRID = 'var(--c-border)';
const AXIS = 'var(--c-text-2)';

export type TrendPoint = { x: number; y: number | null; lines: string[] };

/**
 * Real-date line chart. Straight segments between real points only (no smoothing, no interpolation,
 * gaps stay gaps); a single point is drawn as a single dot. Touch or hover shows the point's details.
 */
export function TrendChart({
  points,
  yLabel,
  baseline,
  height = 220,
  compact = false,
  reversed = false,
}: {
  points: TrendPoint[];
  yLabel: string;
  baseline?: number | null;
  height?: number;
  compact?: boolean;
  reversed?: boolean;
}) {
  const xs = points.map((p) => p.x);
  const day = 86400000;
  const domain: [number, number] = xs.length ? [Math.min(...xs) - day, Math.max(...xs) + day] : [0, 1];
  return (
    <div className={styles.chart} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 12, bottom: 4, left: 6 }} accessibilityLayer>
          {!compact ? <CartesianGrid stroke={GRID} vertical={false} /> : null}
          <XAxis
            dataKey="x"
            type="number"
            scale="time"
            domain={domain}
            tickFormatter={fmtAxisDate}
            tick={{ fill: AXIS, fontSize: 12 }}
            stroke={GRID}
            minTickGap={24}
          />
          <YAxis
            orientation="right"
            padding={{ top: 8, bottom: 8 }}
            tick={{ fill: AXIS, fontSize: 12 }}
            stroke={GRID}
            width={compact ? 40 : 48}
            domain={['auto', 'auto']}
            reversed={reversed}
            allowDecimals
            label={compact ? undefined : { value: yLabel, angle: -90, position: 'insideRight', fill: AXIS, fontSize: 12, dx: -6 }}
          />
          {baseline !== undefined && baseline !== null ? (
            <ReferenceLine y={baseline} stroke={CHART_SECONDARY} strokeDasharray="4 4" label={compact ? undefined : { value: '基线', position: 'insideTopRight', fill: CHART_SECONDARY, fontSize: 12 }} />
          ) : null}
          <Tooltip
            cursor={{ stroke: GRID }}
            content={({ active, payload }) => {
              const p = active && payload?.[0] ? (payload[0].payload as TrendPoint) : null;
              if (!p) return null;
              return (
                <div className={styles.tip}>
                  {p.lines.map((l, i) => (
                    <div key={i} className={i === 0 ? styles.tipHead : undefined}>
                      {l}
                    </div>
                  ))}
                </div>
              );
            }}
          />
          <Line
            type="linear"
            dataKey="y"
            stroke={CHART_PRIMARY}
            strokeWidth={2.5}
            connectNulls={false}
            dot={{ r: 4, fill: CHART_PRIMARY, stroke: CHART_PRIMARY }}
            activeDot={{ r: 7 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
