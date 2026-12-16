import { Check, ChevronDown, ChevronUp, MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import { adoptSuggestion, canAdopt, EFFORT_OPTIONS, effortReady, setEffort, suggestionText } from '../lib/progression';
import type { Suggestion } from '../lib/training';
import { completeBlocker, fmtLoad, fmtTarget, loadField, uuid, type Exercise, type Previous, type WorkoutExercise, type WorkoutSet } from '../lib/training';
import { Button } from './Button';
import { NumberCell } from './NumberCell';
import styles from './ExerciseBlock.module.css';

type Props = {
  exercise: WorkoutExercise;
  index: number;
  count: number;
  previous?: Previous;
  suggestion?: Suggestion;
  progression?: boolean;
  currentSetId?: string | null;
  live: boolean; // live workout (timer, previous) vs. history edit
  catalog?: Exercise[]; // for replacement
  onEdit: (fn: (e: WorkoutExercise) => void, opts?: { immediate?: boolean }) => void;
  onToggleSet: (setId: string) => void;
  onMove: (delta: -1 | 1) => void;
  onReplace?: (exerciseId: string) => void;
  onRemove?: () => void;
  /** S06: opens the teaching sheet (live workout only; the draft page stays mounted). */
  onTeach?: () => void;
};

const blankSet = (e: WorkoutExercise, type: 'working' | 'warmup', side: WorkoutSet['side'] = 'none', groupId?: string): WorkoutSet => {
  const id = uuid();
  const last = e.sets[e.sets.length - 1];
  return {
    id,
    setIndex: e.sets.reduce((m, s) => Math.max(m, s.setIndex + 1), 0),
    groupId: groupId ?? id,
    setType: type,
    weightKg: null,
    level: null,
    assistKg: null,
    reps: null,
    durationSec: null,
    side,
    loadMultiplier: last?.loadMultiplier ?? 1,
    rir: null,
    status: 'pending',
    completedAt: null,
    notes: null,
    painFlag: false,
    formFlag: false,
  };
};

/** Labels: 热 for warm-ups, working sets numbered by group (left/right of one set share a number). */
function labels(e: WorkoutExercise): Map<string, string> {
  const out = new Map<string, string>();
  const groups: string[] = [];
  for (const s of e.sets) {
    if (s.setType === 'warmup') {
      out.set(s.id, '热');
      continue;
    }
    let n = groups.indexOf(s.groupId);
    if (n < 0) n = groups.push(s.groupId) - 1;
    out.set(s.id, `${n + 1}${s.side === 'left' ? '左' : s.side === 'right' ? '右' : ''}`);
  }
  return out;
}

/** Previous working sets matched by working-set order and side. */
function prevFor(e: WorkoutExercise, prev: Previous | undefined, s: WorkoutSet) {
  if (!prev || s.setType !== 'working') return null;
  const groupOrder = [...new Set(e.sets.filter((x) => x.setType === 'working').map((x) => x.groupId))].indexOf(s.groupId);
  const sameSide = prev.sets.filter((p) => p.side === s.side);
  const pool = sameSide.length ? sameSide : prev.sets;
  return pool[groupOrder] ?? null;
}

function SuggestionLine({ exercise, suggestion, onEdit }: Pick<Props, 'exercise' | 'onEdit'> & { suggestion: Suggestion }) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <div className={styles.suggestion} data-testid="progression-suggestion" data-kind={suggestion.kind}>
      <span>{suggestionText(suggestion, exercise.targetSets)}</span>
      <div>
        {canAdopt(suggestion) && (
          <Button type="button" onClick={() => onEdit((x) => adoptSuggestion(x, suggestion))}>采用</Button>
        )}
        <button type="button" className={styles.link} onClick={() => setHidden(true)}>忽略</button>
      </div>
    </div>
  );
}

function EffortRow({ exercise, onEdit }: Pick<Props, 'exercise' | 'onEdit'>) {
  return (
    <div role="radiogroup" aria-label="动作感受" className={styles.effort}>
      <p>动作感受 <span>选填</span></p>
      {EFFORT_OPTIONS.map(({ value, label }) => (
        <label key={value}>
          <input type="radio" name={`effort-${exercise.id}`} checked={exercise.effort === value}
            onChange={() => onEdit((x) => setEffort(x, value))} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

export function ExerciseBlock({ exercise: e, index, count, previous, suggestion, progression, currentSetId, live, catalog, onEdit, onToggleSet, onMove, onReplace, onRemove, onTeach }: Props) {
  const [menu, setMenu] = useState(false);
  const [openSet, setOpenSet] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const field = loadField(e);
  const names = labels(e);
  const done = new Set(e.sets.filter((s) => s.setType === 'working' && s.status === 'completed').map((s) => s.groupId)).size;
  const hasCompleted = e.sets.some((s) => s.status === 'completed');
  const target = e.targetSets ? `${e.targetSets} 组` : '';
  const timed = e.measure === 'duration';
  const reps = e.repMin && e.repMax ? ` × ${fmtTarget(e.measure, e.repMin, e.repMax)}` : '';
  const countKey = timed ? ('durationSec' as const) : ('reps' as const);
  const countLabel = timed ? '秒' : '次数';
  const editSet = (id: string, patch: Partial<WorkoutSet>, immediate = false) =>
    onEdit((x) => {
      const s = x.sets.find((y) => y.id === id);
      if (s) Object.assign(s, patch);
    }, { immediate });

  const copyPrevious = () =>
    onEdit((x) => {
      for (const s of x.sets) {
        const p = prevFor(x, previous, s);
        if (!p || s.status === 'completed') continue;
        Object.assign(s, { weightKg: p.weightKg, level: p.level, assistKg: p.assistKg, reps: p.reps, durationSec: p.durationSec });
      }
    });
  const copyLastSet = () =>
    onEdit((x) => {
      const filled = [...x.sets].reverse().find((s) => s[countKey] !== null || s[field.key] !== null);
      const target = x.sets.find((s) => s.status === 'pending' && s.id !== filled?.id && s[countKey] === null && s[field.key] === null);
      if (filled && target) Object.assign(target, { weightKg: filled.weightKg, level: filled.level, assistKg: filled.assistKg, reps: filled.reps, durationSec: filled.durationSec });
    });

  const toggle = (s: WorkoutSet) => {
    if (s.status !== 'completed') {
      const why = completeBlocker(e, s);
      if (why) {
        setHint(why);
        return;
      }
    }
    setHint(null);
    onToggleSet(s.id);
  };

  return (
    <section className={`${styles.block} ${e.skipped ? styles.skipped : ''}`} aria-label={e.name}>
      <header className={styles.head}>
        <div className={styles.titleWrap}>
          <div className={styles.nameRow}>
            <h2 className={styles.name}>{e.name}</h2>
            {onTeach ? (
              <button type="button" className={styles.teachBtn} aria-label={`${e.name} 教学`} onClick={onTeach}>
                教学
              </button>
            ) : null}
          </div>
          <p className={styles.meta}>
            <span className="num">
              {target}
              {reps}
            </span>
            {e.restSec ? <span> · 休息 {e.restSec}s</span> : null}
            <span className="num"> · 已完成 {done}</span>
            {e.equipment?.machineNo ? <span> · {e.equipment.machineNo} 号机</span> : null}
            {e.equipment?.seatSetting ? <span> · 座椅 {e.equipment.seatSetting}</span> : null}
            {e.skipped ? <strong> · 已跳过</strong> : null}
          </p>
        </div>
        <button type="button" className={styles.iconBtn} aria-label={`${e.name} 更多操作`} aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
          <MoreHorizontal size={20} aria-hidden="true" />
        </button>
      </header>

      {menu ? (
        <div className={styles.menu}>
          <Button variant="secondary" type="button" disabled={index === 0} onClick={() => onMove(-1)} aria-label="上移">
            <ChevronUp size={18} aria-hidden="true" />
            上移
          </Button>
          <Button variant="secondary" type="button" disabled={index === count - 1} onClick={() => onMove(1)} aria-label="下移">
            <ChevronDown size={18} aria-hidden="true" />
            下移
          </Button>
          <Button variant="secondary" type="button" onClick={() => onEdit((x) => void (x.skipped = !x.skipped))}>
            {e.skipped ? '取消跳过' : '跳过动作'}
          </Button>
          {onRemove && !hasCompleted ? (
            <Button variant="danger" type="button" onClick={onRemove}>
              移除动作
            </Button>
          ) : null}
          <label className={styles.full}>
            <span className={styles.small}>动作备注</span>
            <textarea className={styles.textarea} rows={2} maxLength={500} value={e.notes ?? ''} onChange={(ev) => onEdit((x) => void (x.notes = ev.target.value || null))} />
          </label>
          {onReplace && catalog ? (
            <label className={styles.full}>
              <span className={styles.small}>替换动作{hasCompleted ? '（已有完成组，不能替换；可在下方添加新动作）' : ''}</span>
              <select className={styles.select} disabled={hasCompleted} value="" onChange={(ev) => ev.target.value && onReplace(ev.target.value)}>
                <option value="">选择替换动作…</option>
                {catalog
                  .filter((c) => c.available && c.id !== e.exerciseId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}

      {live && progression && suggestion && <SuggestionLine exercise={e} suggestion={suggestion} onEdit={onEdit} />}
      <div className={styles.table} role="table" aria-label={`${e.name} 组记录`}>
        <div className={`${styles.row} ${styles.th}`} role="row">
          <span role="columnheader">组</span>
          <span role="columnheader">{live ? '上次' : '状态'}</span>
          <span role="columnheader">{field.label}</span>
          <span role="columnheader">{countLabel}</span>
          <span role="columnheader" className={styles.center}>
            完成
          </span>
        </div>
        {e.sets.map((s) => {
          const label = names.get(s.id) ?? '';
          const p = live ? prevFor(e, previous, s) : null;
          const current = s.id === currentSetId;
          const completed = s.status === 'completed';
          return (
            <div key={s.id} className={styles.setWrap}>
              <div className={`${styles.row} ${current ? styles.current : ''} ${completed ? styles.done : ''}`} role="row" data-testid="set-row">
                <span role="cell">
                  <button
                    type="button"
                    className={styles.setLabel}
                    aria-label={`第${label}组选项`}
                    aria-expanded={openSet === s.id}
                    onClick={() => setOpenSet((o) => (o === s.id ? null : s.id))}
                  >
                    {label}
                  </button>
                </span>
                <span role="cell" className={`${styles.prev} num`}>
                  {live ? (p ? (timed ? `${fmtLoad(e, p)}·${p.durationSec ?? '—'}秒` : `${fmtLoad(e, p)}×${p.reps ?? '—'}`) : '—') : completed ? '完成' : s.status === 'skipped' ? '跳过' : '未完成'}
                </span>
                <span role="cell">
                  <NumberCell
                    className={styles.input}
                    label={`第${label}组 ${field.label}`}
                    value={s[field.key]}
                    integer={field.integer}
                    max={field.integer ? 999 : 1000}
                    onChange={(v) => editSet(s.id, { [field.key]: v })}
                  />
                </span>
                <span role="cell">
                  <NumberCell className={styles.input} label={`第${label}组 ${countLabel}`} value={s[countKey]} integer max={timed ? 7200 : 1000} onChange={(v) => editSet(s.id, { [countKey]: v })} />
                </span>
                <span role="cell" className={styles.center}>
                  <button
                    type="button"
                    className={`${styles.check} ${completed ? styles.checked : ''}`}
                    aria-pressed={completed}
                    aria-label={completed ? `取消完成第${label}组` : `完成第${label}组`}
                    onClick={() => toggle(s)}
                  >
                    <Check size={20} aria-hidden="true" />
                  </button>
                </span>
              </div>
              {current && live ? (
                <div className={styles.stepper} aria-label="步进调整">
                  <button type="button" onClick={() => editSet(s.id, { [field.key]: Math.max(0, (s[field.key] ?? 0) - field.step) })}>
                    −{field.step}
                  </button>
                  <button type="button" onClick={() => editSet(s.id, { [field.key]: Math.min(1000, (s[field.key] ?? 0) + field.step) })}>
                    +{field.step}
                  </button>
                  <button type="button" onClick={() => editSet(s.id, { [countKey]: Math.max(0, (s[countKey] ?? 0) - (timed ? 5 : 1)) })}>
                    {timed ? '秒 −5' : '次 −1'}
                  </button>
                  <button type="button" onClick={() => editSet(s.id, { [countKey]: Math.min(timed ? 7200 : 1000, (s[countKey] ?? 0) + (timed ? 5 : 1)) })}>
                    {timed ? '秒 +5' : '次 +1'}
                  </button>
                </div>
              ) : null}
              {openSet === s.id ? (
                <div className={styles.setMore}>
                  <label className={styles.inline}>
                    <span className={styles.small}>RIR（可选）</span>
                    <NumberCell className={styles.input} label={`第${label}组 RIR`} value={s.rir} integer max={10} onChange={(v) => editSet(s.id, { rir: v })} />
                  </label>
                  {e.weightMode === 'dumbbell_each' ? (
                    <label className={styles.inline}>
                      <span className={styles.small}>哑铃数</span>
                      <select className={styles.select} value={s.loadMultiplier} onChange={(ev) => editSet(s.id, { loadMultiplier: Number(ev.target.value) as 1 | 2 })}>
                        <option value={1}>1 只</option>
                        <option value={2}>2 只</option>
                      </select>
                    </label>
                  ) : null}
                  <label className={styles.inline}>
                    <input type="checkbox" checked={s.setType === 'warmup'} onChange={(ev) => editSet(s.id, { setType: ev.target.checked ? 'warmup' : 'working' })} />
                    <span>热身组</span>
                  </label>
                  <label className={styles.inline}>
                    <input type="checkbox" checked={s.painFlag} onChange={(ev) => editSet(s.id, { painFlag: ev.target.checked })} />
                    <span>有疼痛</span>
                  </label>
                  <label className={styles.inline}>
                    <input type="checkbox" checked={s.formFlag} onChange={(ev) => editSet(s.id, { formFlag: ev.target.checked })} />
                    <span>动作变形</span>
                  </label>
                  <label className={styles.full}>
                    <span className={styles.small}>本组备注</span>
                    <input className={styles.text} maxLength={500} value={s.notes ?? ''} onChange={(ev) => editSet(s.id, { notes: ev.target.value || null })} />
                  </label>
                  <div className={styles.rowBtns}>
                    {!completed ? (
                      <Button variant="secondary" type="button" onClick={() => editSet(s.id, { status: s.status === 'skipped' ? 'pending' : 'skipped' })}>
                        {s.status === 'skipped' ? '取消跳过本组' : '跳过本组'}
                      </Button>
                    ) : null}
                    <Button
                      variant="danger"
                      type="button"
                      onClick={() => {
                        setOpenSet(null);
                        onEdit((x) => void (x.sets = x.sets.filter((y) => y.id !== s.id)));
                      }}
                    >
                      删除本组
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {hint ? (
        <p className={styles.hint} role="status">
          {hint}
        </p>
      ) : null}
      {live && progression && effortReady(e) && <EffortRow exercise={e} onEdit={onEdit} />}
      <div className={styles.actions}>
        <button type="button" className={styles.link} onClick={() => onEdit((x) => void x.sets.push(blankSet(x, 'working')))}>
          + 添加组
        </button>
        <button type="button" className={styles.link} onClick={() => onEdit((x) => void x.sets.unshift({ ...blankSet(x, 'warmup') }))}>
          + 热身
        </button>
        <button
          type="button"
          className={styles.link}
          onClick={() =>
            onEdit((x) => {
              const g = uuid();
              x.sets.push(blankSet(x, 'working', 'left', g));
              x.sets.push({ ...blankSet(x, 'working', 'right', g), setIndex: x.sets[x.sets.length - 1].setIndex + 1 });
            })
          }
        >
          + 单侧组
        </button>
        {live && previous ? (
          <button type="button" className={styles.link} onClick={copyPrevious}>
            复制上次
          </button>
        ) : null}
        <button type="button" className={styles.link} onClick={copyLastSet}>
          复制上组
        </button>
      </div>
    </section>
  );
}
