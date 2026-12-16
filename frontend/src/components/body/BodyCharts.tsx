import { Scale } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { shortDate } from '../../lib/analytics';
import type { BodyTrends } from '../../lib/body';
import s from './Body.module.css';

type Props = { data: BodyTrends; average: boolean; onAverage: (checked: boolean) => void };
const tick = { fill: 'var(--c-text-2)', fontSize: 12 };
const grid = 'var(--c-border)';
const tip = { borderRadius: 'var(--radius)', borderColor: grid, fontSize: 13 };
const xAxis = { dataKey: 'date', tickFormatter: shortDate, minTickGap: 16, stroke: grid, tick };

export function BodyCharts({ data, average, onAverage }: Props) {
  return (
    <section className={s.card} aria-label="体重趋势">
      <div className={s.row}>
        <h2><Scale aria-hidden="true" />体重（kg）</h2>
        <label className={s.check}>
          <input type="checkbox" checked={average} onChange={(e) => onAverage(e.target.checked)} />
          7 日均值
        </label>
      </div>
      <p className={s.note}>{data.from} 至 {data.to}</p>
      {data.weight.some((day) => day.kg !== null || (average && day.avg7Kg !== null)) ? (
        <ResponsiveContainer width="100%" height={185}>
          <LineChart data={data.weight}>
            <CartesianGrid stroke={grid} vertical={false} />
            <XAxis {...xAxis} padding={{ left: 7, right: 7 }} />
            <YAxis orientation="right" width={44} padding={{ top: 10, bottom: 10 }} domain={['auto', 'auto']} tick={tick} stroke={grid} />
            <Tooltip contentStyle={tip} />
            <Line dataKey="kg" name="体重" unit=" kg" type="linear" connectNulls={false} isAnimationActive={false}
              stroke="var(--c-chart-1)" strokeWidth={2.5} dot={{ r: 3 }} />
            {average && <Line dataKey="avg7Kg" name="7 日均值" unit=" kg" type="linear" connectNulls={false}
              isAnimationActive={false} stroke="var(--c-chart-2)" strokeDasharray="5 3" strokeWidth={2} dot={{ r: 3, strokeDasharray: 'none', fill: 'var(--c-chart-2)' }} />}
          </LineChart>
        </ResponsiveContainer>
      ) : <p className={s.note}>这段时间还没有体重记录。</p>}
    </section>
  );
}
