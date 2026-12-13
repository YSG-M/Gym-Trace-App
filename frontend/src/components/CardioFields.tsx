import { NumberCell } from './NumberCell';
import { CARDIO_TYPES, fmtPace, fmtSpeed, isTreadmill, type Cardio } from '../lib/cardio';
import { todayLocal } from '../lib/date';
import styles from './CardioFields.module.css';

type Props = {
  value: Cardio;
  onEdit: (fn: (c: Cardio) => void, opts?: { immediate?: boolean }) => void;
  /** Hide the actual-time input while the live timer owns it. */
  timerOwnsTime?: boolean;
  /** Derived values are only shown once the server confirmed the current numbers. */
  synced: boolean;
  /** Text shown for speed/pace while not synced. */
  pendingLabel?: string;
  showDate: boolean;
};

/** Cardio inputs (live page and history edit). Numbers first; optional fields folded away. */
export function CardioFields({ value: c, onEdit, timerOwnsTime, synced, pendingLabel = '同步后计算', showDate }: Props) {
  const min = Math.floor(c.activeSeconds / 60);
  const sec = c.activeSeconds % 60;
  const setActive = (m: number | null, s: number | null) => onEdit((x) => void (x.activeSeconds = (m ?? 0) * 60 + (s ?? 0)));
  return (
    <div className={styles.form}>
      <fieldset className={styles.types}>
        <legend className={styles.label}>类型</legend>
        {CARDIO_TYPES.map((t) => (
          <label key={t.value} className={`${styles.type} ${c.type === t.value ? styles.typeOn : ''}`}>
            <input
              type="radio"
              name="cardio-type"
              value={t.value}
              checked={c.type === t.value}
              onChange={() =>
                onEdit(
                  (x) => {
                    x.type = t.value;
                    if (!isTreadmill(t.value)) x.inclinePercent = null;
                    if (t.value !== 'cycle') x.resistance = null;
                  },
                  { immediate: true },
                )
              }
            />
            {t.label}
          </label>
        ))}
      </fieldset>

      <div className={styles.grid}>
        {timerOwnsTime ? (
          <p className={styles.hint}>实际运动时长由计时器记录，结束计时后可以修正。</p>
        ) : (
          <div className={styles.field}>
            <span className={styles.label}>实际运动时长</span>
            <span className={styles.pair}>
              <NumberCell className={styles.input} label="实际时长（分）" integer max={1440} value={c.activeSeconds ? min : null} onChange={(v) => setActive(v, sec)} />
              <span className={styles.unit}>分</span>
              <NumberCell className={styles.input} label="实际时长（秒）" integer max={59} value={c.activeSeconds ? sec : null} onChange={(v) => setActive(min, v)} />
              <span className={styles.unit}>秒</span>
            </span>
          </div>
        )}
        <label className={styles.field}>
          <span className={styles.label}>距离 km</span>
          <NumberCell className={styles.input} label="距离（km）" max={300} value={c.distanceKm} onChange={(v) => onEdit((x) => void (x.distanceKm = v))} />
        </label>
        {isTreadmill(c.type) ? (
          <div className={styles.field}>
            <span className={styles.label}>平均坡度 %</span>
            <span className={styles.pair}>
              <NumberCell className={styles.input} label="坡度（%）" min={-10} max={40} value={c.inclinePercent} onChange={(v) => onEdit((x) => void (x.inclinePercent = v))} />
              <button
                type="button"
                className={styles.sign}
                aria-label="切换上坡/下坡"
                disabled={!c.inclinePercent}
                onClick={() => onEdit((x) => void (x.inclinePercent = x.inclinePercent === null ? null : -x.inclinePercent))}
              >
                ±
              </button>
            </span>
          </div>
        ) : null}
        {c.type === 'cycle' ? (
          <label className={styles.field}>
            <span className={styles.label}>阻力档位</span>
            <NumberCell className={styles.input} label="阻力档位" integer max={100} value={c.resistance} onChange={(v) => onEdit((x) => void (x.resistance = v))} />
          </label>
        ) : null}
      </div>

      <dl className={styles.derived} aria-label="计算结果">
        <div>
          <dt>平均速度</dt>
          <dd className="num">{synced ? (fmtSpeed(c.speedKmh) ?? '未知') : pendingLabel}</dd>
        </div>
        {c.type !== 'cycle' ? (
          <div>
            <dt>配速</dt>
            <dd className="num">{synced ? (fmtPace(c.paceSecPerKm) ?? (c.distanceKm === 0 ? '不适用' : '未知')) : pendingLabel}</dd>
          </div>
        ) : null}
      </dl>

      <details className={styles.more}>
        <summary>更多（可选）</summary>
        <div className={styles.grid}>
          <label className={styles.field}>
            <span className={styles.label}>平均心率 bpm</span>
            <NumberCell className={styles.input} label="平均心率（bpm）" integer max={250} value={c.avgHr} onChange={(v) => onEdit((x) => void (x.avgHr = v))} />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>主观强度 1–10</span>
            <NumberCell className={styles.input} label="主观强度（1–10）" integer max={10} value={c.effort} onChange={(v) => onEdit((x) => void (x.effort = v === 0 ? null : v))} />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>器械显示热量 kcal</span>
            <NumberCell className={styles.input} label="器械显示热量（kcal）" integer max={5000} value={c.deviceKcal} onChange={(v) => onEdit((x) => void (x.deviceKcal = v))} />
            <span className={styles.hint}>器械估计或手填，仅作记录</span>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>目标时长（分）</span>
            <NumberCell
              className={styles.input}
              label="目标时长（分）"
              integer
              max={600}
              value={c.targetSeconds === null ? null : Math.round(c.targetSeconds / 60)}
              onChange={(v) => onEdit((x) => void (x.targetSeconds = v ? v * 60 : null))}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>设备编号</span>
            <input className={styles.input} maxLength={40} value={c.machineNo ?? ''} onChange={(e) => onEdit((x) => void (x.machineNo = e.target.value || null))} />
          </label>
          {showDate ? (
            <label className={styles.field}>
              <span className={styles.label}>日期</span>
              <input type="date" className={styles.input} value={c.localDate} max={todayLocal()} onChange={(e) => e.target.value && onEdit((x) => void (x.localDate = e.target.value))} />
            </label>
          ) : null}
        </div>
        <label className={styles.field}>
          <span className={styles.label}>备注</span>
          <textarea className={styles.input} rows={2} maxLength={500} value={c.notes ?? ''} onChange={(e) => onEdit((x) => void (x.notes = e.target.value || null))} />
        </label>
      </details>
    </div>
  );
}
