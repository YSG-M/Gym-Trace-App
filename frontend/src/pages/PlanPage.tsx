import { ChevronDown, ChevronUp, Library, Plus, Settings2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { NumberCell } from '../components/NumberCell';
import { SectionToggle } from '../components/SectionToggle';
import { useSectionState } from '../lib/sectionState';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  CARDIO_TYPE_LABEL,
  dayTitle,
  fmtTarget,
  uuid,
  type Exercise,
  type Plan,
  type PlanDay,
  type PlanExercise,
  type PlanSummary,
  type Template,
} from '../lib/training';
import styles from './Page.module.css';
import p from './PlanPage.module.css';

type Draft = { exerciseId: string; enabled: boolean; targetSets: number | null; repMin: number | null; repMax: number | null; restSec: number | null; loadMultiplier: number };
type DayDraft = { day: PlanDay; name: string; cardio: boolean; minutes: number | null; type: string };
type AddDraft = { day: PlanDay; exerciseId: string; q: string; targetSets: number | null; repMin: number | null; repMax: number | null; restSec: number | null };

/** Template codes whose push/pull days are "quick" versions of the PPL days (cardio off by default, may be inherited). */
const QUICK = 'quick_30';
const INHERIT_MIN = 30;

const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export function PlanPage() {
  const { planId } = useParams();
  const navigate = useNavigate();
  const { state } = useAuth();
  const csrf = state.status === 'authenticated' ? state.session.csrfToken : '';
  const [plan, setPlan] = useState<Plan | null>(null);
  // Day sections open by default; each day's open/closed state is remembered on this device.
  const { isOpen, toggle } = useSectionState('plan', true);
  const [plans, setPlans] = useState<PlanSummary[] | null>(null);
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [library, setLibrary] = useState<Exercise[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<PlanExercise | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [rename, setRename] = useState<string | null>(null);
  const [dayDraft, setDayDraft] = useState<DayDraft | null>(null);
  const [addDraft, setAddDraft] = useState<AddDraft | null>(null);
  const [newDay, setNewDay] = useState<{ name: string; rest: boolean } | null>(null);
  const [lightConfirm, setLightConfirm] = useState(false);
  const [openTemplate, setOpenTemplate] = useState<string | null>(null);
  const isOverview = !planId;

  const load = useCallback(async () => {
    setError(null);
    try {
      setPlan(await api<Plan>(planId ? `/plans/${planId}` : '/plans/current'));
      if (!planId) {
        const [ps, ts] = await Promise.all([api<PlanSummary[]>('/plans'), api<Template[]>('/plan-templates')]);
        setPlans(ps);
        setTemplates(ts);
      }
    } catch (e) {
      setError(errText(e, '加载失败'));
    }
  }, [planId]);
  useEffect(() => {
    setPlan(null);
    void load();
  }, [load]);

  const loadLibrary = useCallback(async () => {
    if (library) return library;
    const l = await api<Exercise[]>('/exercises');
    setLibrary(l);
    return l;
  }, [library]);

  async function mutate(path: string, method: string, body: unknown, after?: () => void) {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      setPlan(await api<Plan>(path, { method, body, csrf }));
      after?.();
    } catch (e) {
      setActionError(errText(e, '保存失败'));
    } finally {
      setBusy(false);
    }
  }
  /** Plan-list actions (copy, switch, archive): refresh the overview afterwards. */
  async function listAction(path: string, method: string, body: unknown, done: string, go?: (plan: Plan) => void) {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await api<Plan>(path, { method, body, csrf });
      if (go) go(res);
      else {
        await load();
        setNotice(done);
      }
    } catch (e) {
      setActionError(errText(e, '操作失败'));
    } finally {
      setBusy(false);
    }
  }

  if (!plan) {
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <h1 className={styles.title}>计划</h1>
        </header>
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
        ) : (
          <p className={styles.text} role="status">
            加载中…
          </p>
        )}
      </div>
    );
  }

  const editable = !plan.archived;
  const templateOf = plan.templateCode;
  const moveExercise = (day: PlanDay, idx: number, delta: -1 | 1) => {
    const ids = day.exercises.map((e) => e.id);
    const [x] = ids.splice(idx, 1);
    ids.splice(idx + delta, 0, x);
    void mutate(`/plans/${plan.id}/days/${day.id}/order`, 'PUT', { ids });
  };
  const moveDay = (idx: number, delta: -1 | 1) => {
    const ids = plan.days.map((d) => d.id);
    const [x] = ids.splice(idx, 1);
    ids.splice(idx + delta, 0, x);
    void mutate(`/plans/${plan.id}/day-order`, 'PUT', { ids });
  };
  const openEdit = (e: PlanExercise) => {
    setEditing(e);
    setActionError(null);
    setDraft({ exerciseId: e.exerciseId, enabled: e.enabled, targetSets: e.targetSets, repMin: e.repMin, repMax: e.repMax, restSec: e.restSec, loadMultiplier: e.loadMultiplier });
    if (e.replaceAny) void loadLibrary().catch(() => undefined);
  };
  const saveEdit = () => {
    if (!editing || !draft) return;
    if (!draft.targetSets || !draft.repMin || !draft.repMax || draft.restSec === null) {
      setActionError(`请填写组数、${editing.measure === 'duration' ? '秒数' : '次数'}和休息时间`);
      return;
    }
    const body: Record<string, unknown> = {};
    if (draft.exerciseId !== editing.exerciseId) body.exerciseId = draft.exerciseId;
    for (const k of ['enabled', 'targetSets', 'repMin', 'repMax', 'restSec', 'loadMultiplier'] as const) {
      if (draft[k] !== editing[k] && !(k === 'loadMultiplier' && body.exerciseId)) body[k] = draft[k];
    }
    void mutate(`/plan-exercises/${editing.id}`, 'PATCH', body, () => setEditing(null));
  };
  const openDay = (day: PlanDay) => {
    setActionError(null);
    setDayDraft({
      day,
      name: day.name,
      cardio: day.cardioTargetSec !== null,
      minutes: day.cardioTargetSec !== null ? Math.round(day.cardioTargetSec / 60) : INHERIT_MIN,
      type: day.cardioType ?? 'treadmill_run',
    });
  };
  const saveDay = () => {
    if (!dayDraft) return;
    const { day } = dayDraft;
    const body: Record<string, unknown> = {};
    if (dayDraft.name.trim() && dayDraft.name.trim() !== day.name) body.name = dayDraft.name.trim();
    if (day.dayKey !== 'rest') {
      if (dayDraft.cardio && (!dayDraft.minutes || dayDraft.minutes < 1 || dayDraft.minutes > 120)) {
        setActionError('有氧时长需在 1–120 分钟之间');
        return;
      }
      const sec = dayDraft.cardio ? (dayDraft.minutes as number) * 60 : null;
      if (sec !== day.cardioTargetSec) body.cardioTargetSec = sec;
      if (dayDraft.cardio && dayDraft.type !== day.cardioType) body.cardioType = dayDraft.type;
    }
    if (!Object.keys(body).length) {
      setDayDraft(null);
      return;
    }
    void mutate(`/plans/${plan.id}/days/${day.id}`, 'PATCH', body, () => setDayDraft(null));
  };
  const openAdd = async (day: PlanDay) => {
    setActionError(null);
    setAddDraft({ day, exerciseId: '', q: '', targetSets: 3, repMin: null, repMax: null, restSec: 90 });
    try {
      await loadLibrary();
    } catch (e) {
      setActionError(errText(e, '动作库加载失败'));
    }
  };
  const pickForAdd = (id: string) => {
    if (!addDraft) return;
    const ex = library?.find((x) => x.id === id);
    setAddDraft({
      ...addDraft,
      exerciseId: id,
      targetSets: ex?.rec?.sets ?? addDraft.targetSets,
      repMin: ex?.rec?.min ?? (ex?.measure === 'duration' ? 30 : 8),
      repMax: ex?.rec?.max ?? (ex?.measure === 'duration' ? 60 : 12),
      restSec: ex?.rec?.restSec ?? addDraft.restSec,
    });
  };
  const saveAdd = () => {
    if (!addDraft) return;
    if (!addDraft.exerciseId) {
      setActionError('请选择动作');
      return;
    }
    if (!addDraft.targetSets || !addDraft.repMin || !addDraft.repMax || addDraft.restSec === null) {
      setActionError('请填写组数、目标和休息时间');
      return;
    }
    const { exerciseId, targetSets, repMin, repMax, restSec } = addDraft;
    void mutate(`/plans/${plan.id}/days/${addDraft.day.id}/exercises`, 'POST', { exerciseId, targetSets, repMin, repMax, restSec }, () => setAddDraft(null));
  };

  const others = (plans ?? []).filter((x) => x.id !== plan.id);
  const editingMeasure = editing?.measure ?? 'reps';
  const countWord = editingMeasure === 'duration' ? '秒' : '次数';
  const countMax = editingMeasure === 'duration' ? 600 : 100;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        {!isOverview ? (
          <Link to="/plan" className={p.back}>
            ‹ 返回计划
          </Link>
        ) : null}
        <h1 className={styles.title}>{isOverview ? '计划' : plan.name}</h1>
        <p className={styles.sub}>
          {isOverview ? plan.name : plan.isActive ? '当前计划' : plan.archived ? '已归档' : '未使用的计划'}
          {isOverview ? <span className={p.badge}>当前</span> : null}
          {editable ? (
            <button
              type="button"
              className={p.link}
              onClick={() => {
                setActionError(null);
                setRename(plan.name);
              }}
            >
              改名
            </button>
          ) : null}
        </p>
      </header>
      {actionError && !editing && rename === null && !dayDraft && !addDraft && !newDay ? <Alert>{actionError}</Alert> : null}
      {notice ? (
        <p className={p.notice} role="status">
          {notice}
        </p>
      ) : null}
      <div className={p.toolbar}>
        <Link to="/plan/equipment" className={p.toolLink}>
          <Settings2 size={18} aria-hidden="true" /> 器械设置
        </Link>
        <Link to="/exercises" className={p.toolLink}>
          <Library size={18} aria-hidden="true" /> 动作库
        </Link>
        {editable ? (
          <button type="button" className={p.link} onClick={() => setLightConfirm(true)}>
            轻量版本
          </button>
        ) : null}
        {!isOverview && !plan.isActive && !plan.archived ? (
          <Button onClick={() => void listAction(`/plans/${plan.id}/activate`, 'POST', undefined, '', () => navigate('/plan'))} loading={busy}>
            设为当前计划
          </Button>
        ) : null}
      </div>

      {plan.days.map((day, di) => (
        <section key={day.id} className={styles.panel} aria-label={dayTitle(day.name)}>
          <div className={p.dayHead}>
            <h2 className={`${styles.section} ${p.dayTitle}`}>
              <SectionToggle open={isOpen(day.id)} onToggle={() => toggle(day.id)} label={`展开/收起 ${dayTitle(day.name)}`} controls={`day-body-${day.id}`}>
                <span>{dayTitle(day.name)}</span>
                {plan.isActive && day.position === plan.nextDayPosition ? <span className={p.badge}>下一次</span> : null}
              </SectionToggle>
            </h2>
            {editable ? (
              <div className={p.dayTools}>
                <button type="button" className={p.icon} aria-label={`${day.name} 前移`} disabled={di === 0 || busy} onClick={() => moveDay(di, -1)}>
                  <ChevronUp size={18} aria-hidden="true" />
                </button>
                <button type="button" className={p.icon} aria-label={`${day.name} 后移`} disabled={di === plan.days.length - 1 || busy} onClick={() => moveDay(di, 1)}>
                  <ChevronDown size={18} aria-hidden="true" />
                </button>
                <button type="button" className={p.link} onClick={() => openDay(day)} aria-label={`设置 ${day.name}`}>
                  设置
                </button>
              </div>
            ) : null}
          </div>
          {!isOpen(day.id) ? null : day.dayKey === 'rest' ? (
            <p id={`day-body-${day.id}`} className={styles.text}>休息为建议，不强制日期；在首页可以跳过。</p>
          ) : (
            <>
              <p id={`day-body-${day.id}`} className={`${p.muted} num`}>
                约 {day.estMinutes} 分钟 · 正式组，不含热身 · {day.cardioTargetSec ? `力量后有氧 ${Math.round(day.cardioTargetSec / 60)} 分钟（${CARDIO_TYPE_LABEL[day.cardioType ?? ''] ?? '有氧'}）` : '不安排有氧'}
              </p>
              {day.exercises.length === 0 ? <p className={p.muted}>还没有动作。</p> : null}
              <ul className={p.list}>
                {day.exercises.map((e, i) => (
                  <li key={e.id} className={e.enabled ? '' : p.off}>
                    <div className={p.exMain}>
                      <span className={p.exName}>
                        {e.exerciseName}
                        {!e.enabled ? <span className={p.tag}>未启用</span> : null}
                        {!e.available ? <span className={p.tag}>器械未确认</span> : null}
                      </span>
                      <span className={`${p.muted} num`}>
                        {e.targetSets} 组 × {fmtTarget(e.measure, e.repMin, e.repMax)} · 休息 {e.restSec}s{e.loadMultiplier === 2 ? ' · 双哑铃' : ''}
                      </span>
                    </div>
                    {editable ? (
                      <div className={p.exTools}>
                        <button type="button" className={p.icon} aria-label={`${e.exerciseName} 上移`} disabled={i === 0 || busy} onClick={() => moveExercise(day, i, -1)}>
                          <ChevronUp size={18} aria-hidden="true" />
                        </button>
                        <button type="button" className={p.icon} aria-label={`${e.exerciseName} 下移`} disabled={i === day.exercises.length - 1 || busy} onClick={() => moveExercise(day, i, 1)}>
                          <ChevronDown size={18} aria-hidden="true" />
                        </button>
                        <button type="button" className={p.link} onClick={() => openEdit(e)} aria-label={`编辑 ${e.exerciseName}`}>
                          编辑
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
              {editable ? (
                <div className={p.dayFoot}>
                  <button type="button" className={p.link} onClick={() => void openAdd(day)} aria-label={`给 ${day.name} 添加动作`}>
                    <Plus size={16} aria-hidden="true" /> 添加动作
                  </button>
                </div>
              ) : null}
            </>
          )}
          {editable && plan.isActive && day.position !== plan.nextDayPosition ? (
            <div className={p.dayFoot}>
              <button type="button" className={p.link} disabled={busy} onClick={() => void mutate(`/plans/${plan.id}/next-day`, 'PUT', { position: day.position })}>
                设为下一次
              </button>
            </div>
          ) : null}
        </section>
      ))}
      {editable ? (
        <div className={p.toolbar}>
          <Button
            variant="secondary"
            onClick={() => {
              setActionError(null);
              setNewDay({ name: '', rest: false });
            }}
          >
            <Plus size={18} aria-hidden="true" /> 添加一天
          </Button>
        </div>
      ) : null}
      <p className={p.muted}>修改计划只影响以后开始的训练；已完成和进行中的训练保留各自的快照（动作、目标和有氧建议）。</p>

      {!isOverview ? (
        <PlanFooter
          plan={plan}
          busy={busy}
          onCopy={() => void listAction('/plans', 'POST', { id: uuid(), copyOf: plan.id }, '', (np) => navigate(`/plan/${np.id}`))}
          onArchive={(archived) => void listAction(`/plans/${plan.id}`, 'PATCH', { archived }, '', (np) => setPlan(np))}
        />
      ) : null}

      {isOverview ? (
        <>
          <section className={styles.panel} aria-labelledby="other-h">
            <h2 id="other-h" className={styles.section}>
              其他计划
            </h2>
            {others.length === 0 ? <p className={p.muted}>还没有其他计划。可以从下面的模板复制，或新建空白计划。</p> : null}
            <ul className={p.compact}>
              {others.map((o) => (
                <li key={o.id} aria-label={o.name}>
                  <div className={p.exMain}>
                    <Link to={`/plan/${o.id}`} className={p.exName}>
                      {o.name}
                    </Link>
                    <span className={`${p.muted} num`}>
                      {o.trainingDays} 训练日{o.restDays ? ` · ${o.restDays} 休息日` : ''} · {o.exerciseCount} 个动作{o.archived ? ' · 已归档' : ''}
                    </span>
                  </div>
                  <div className={p.exTools}>
                    {!o.archived ? (
                      <button type="button" className={p.link} disabled={busy} onClick={() => void listAction(`/plans/${o.id}/activate`, 'POST', undefined, `已切换到「${o.name}」`)}>
                        切换
                      </button>
                    ) : null}
                    <button type="button" className={p.link} disabled={busy} onClick={() => void listAction(`/plans/${o.id}`, 'PATCH', { archived: !o.archived }, o.archived ? '已取消归档' : '已归档')}>
                      {o.archived ? '取消归档' : '归档'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <div className={p.toolbar}>
              <button type="button" className={p.link} disabled={busy} onClick={() => void listAction('/plans', 'POST', { id: uuid(), copyOf: plan.id }, '', (np) => navigate(`/plan/${np.id}`))}>
                复制当前计划
              </button>
              <button type="button" className={p.link} disabled={busy} onClick={() => void listAction('/plans', 'POST', { id: uuid(), name: '我的计划' }, '', (np) => navigate(`/plan/${np.id}`))}>
                新建空白计划
              </button>
            </div>
            <p className={p.muted}>切换计划不改历史，也不会推进原计划；原计划停在原来的下一天。</p>
          </section>

          <section className={styles.panel} aria-labelledby="tpl-h">
            <h2 id="tpl-h" className={styles.section}>
              计划模板
            </h2>
            <p className={p.muted}>复制后成为你自己的计划，可随意修改；不会自动切换。组数均为正式组，默认保留 1–3 RIR。</p>
            <ul className={p.compact}>
              {(templates ?? []).map((t) => (
                <li key={t.code} className={p.tplItem} aria-label={`模板 ${t.name}`}>
                  <div className={p.tplHead}>
                    <div className={p.exMain}>
                      <span className={p.exName}>
                        {t.name}
                        {t.isDefault ? <span className={p.tag}>默认</span> : null}
                      </span>
                      <span className={`${p.muted} num`}>
                        {t.frequency} · {t.exerciseCount} 个动作 · 每次约 {t.estMinutes.min === t.estMinutes.max ? t.estMinutes.min : `${t.estMinutes.min}–${t.estMinutes.max}`} 分钟 · 每轮 {t.weeklySets} 组
                      </span>
                    </div>
                    <div className={p.exTools}>
                      <button type="button" className={p.link} aria-expanded={openTemplate === t.code} onClick={() => setOpenTemplate((c) => (c === t.code ? null : t.code))}>
                        {openTemplate === t.code ? '收起' : '详情'}
                      </button>
                      <button
                        type="button"
                        className={p.link}
                        disabled={busy}
                        aria-label={`复制模板 ${t.name}`}
                        onClick={() => void listAction('/plans', 'POST', { id: uuid(), template: t.code }, '', (np) => navigate(`/plan/${np.id}`))}
                      >
                        复制
                      </button>
                    </div>
                  </div>
                  {openTemplate === t.code ? <TemplateDetail t={t} /> : null}
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}

      {editing && draft ? (
        <Modal
          title={`编辑：${editing.exerciseName}`}
          onClose={() => setEditing(null)}
          actions={
            <>
              <Button variant="danger" onClick={() => void mutate(`/plan-exercises/${editing.id}`, 'DELETE', undefined, () => setEditing(null))} disabled={busy}>
                移除
              </Button>
              <Button variant="secondary" onClick={() => setEditing(null)} disabled={busy}>
                取消
              </Button>
              <Button onClick={saveEdit} loading={busy}>
                保存
              </Button>
            </>
          }
        >
          <div className={p.form}>
            <label>
              <span>组数</span>
              <NumberCell className={p.input} label="组数" integer max={10} value={draft.targetSets} onChange={(v) => setDraft({ ...draft, targetSets: v })} />
            </label>
            <label>
              <span>{countWord}下限</span>
              <NumberCell className={p.input} label={`${countWord}下限`} integer max={countMax} value={draft.repMin} onChange={(v) => setDraft({ ...draft, repMin: v })} />
            </label>
            <label>
              <span>{countWord}上限</span>
              <NumberCell className={p.input} label={`${countWord}上限`} integer max={countMax} value={draft.repMax} onChange={(v) => setDraft({ ...draft, repMax: v })} />
            </label>
            <label>
              <span>休息（秒）</span>
              <NumberCell className={p.input} label="休息秒数" integer max={600} value={draft.restSec} onChange={(v) => setDraft({ ...draft, restSec: v })} />
            </label>
          </div>
          {draft.exerciseId !== editing.exerciseId ? <p className={p.muted}>换动作后，组数之外的目标会按新动作重新给出建议。</p> : null}
          <label className={p.check}>
            <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
            启用此动作
          </label>
          {editing.replaceAny ? (
            <label className={p.col}>
              <span>动作</span>
              <select className={p.input} value={draft.exerciseId} onChange={(e) => setDraft({ ...draft, exerciseId: e.target.value })}>
                <option value={editing.exerciseId}>{editing.exerciseName}</option>
                {(library ?? [])
                  .filter((x) => x.available && x.id !== editing.exerciseId)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </select>
            </label>
          ) : editing.alternatives.length ? (
            <label className={p.col}>
              <span>动作</span>
              <select className={p.input} value={draft.exerciseId} onChange={(e) => setDraft({ ...draft, exerciseId: e.target.value })}>
                <option value={editing.exerciseId}>{editing.exerciseName}</option>
                {editing.alternatives.map((a) => (
                  <option key={a.exerciseId} value={a.exerciseId} disabled={!a.available}>
                    {a.name}
                    {a.available ? '' : '（需先在器械设置中确认）'}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {editing.weightMode === 'dumbbell_each' && draft.exerciseId === editing.exerciseId ? (
            <label className={p.col}>
              <span>重量口径</span>
              <select className={p.input} value={draft.loadMultiplier} onChange={(e) => setDraft({ ...draft, loadMultiplier: Number(e.target.value) })}>
                <option value={1}>单只哑铃（×1）</option>
                <option value={2}>每手一只（×2）</option>
              </select>
            </label>
          ) : null}
          {actionError ? <Alert>{actionError}</Alert> : null}
        </Modal>
      ) : null}

      {addDraft ? (
        <AddExerciseModal
          draft={addDraft}
          library={library}
          busy={busy}
          error={actionError}
          onChange={setAddDraft}
          onPick={pickForAdd}
          onClose={() => setAddDraft(null)}
          onSave={saveAdd}
        />
      ) : null}

      {dayDraft ? (
        <Modal
          title={`设置：${dayDraft.day.name}`}
          onClose={() => setDayDraft(null)}
          actions={
            <>
              <Button variant="danger" disabled={busy} onClick={() => void mutate(`/plans/${plan.id}/days/${dayDraft.day.id}`, 'DELETE', undefined, () => setDayDraft(null))}>
                删除这一天
              </Button>
              <Button variant="secondary" onClick={() => setDayDraft(null)} disabled={busy}>
                取消
              </Button>
              <Button onClick={saveDay} loading={busy}>
                保存
              </Button>
            </>
          }
        >
          <label className={p.col}>
            <span>名称</span>
            <input className={p.input} maxLength={20} value={dayDraft.name} onChange={(e) => setDayDraft({ ...dayDraft, name: e.target.value })} />
          </label>
          {dayDraft.day.dayKey !== 'rest' ? (
            <>
              <label className={p.check}>
                <input type="checkbox" checked={dayDraft.cardio} onChange={(e) => setDayDraft({ ...dayDraft, cardio: e.target.checked })} />
                力量后建议有氧
              </label>
              {templateOf === QUICK && (dayDraft.day.dayKey === 'push' || dayDraft.day.dayKey === 'pull') && dayDraft.day.cardioTargetSec === null ? (
                <p className={p.muted}>
                  快速{dayDraft.day.dayKey === 'push' ? '推' : '拉'}默认不安排有氧。原推拉腿的{dayDraft.day.dayKey === 'push' ? '推' : '拉'}日有 {INHERIT_MIN} 分钟有氧，
                  <button type="button" className={p.inlineLink} onClick={() => setDayDraft({ ...dayDraft, cardio: true, minutes: INHERIT_MIN, type: 'treadmill_run' })}>
                    继承原日有氧
                  </button>
                  。
                </p>
              ) : null}
              {dayDraft.cardio ? (
                <div className={p.form}>
                  <label>
                    <span>时长（分钟）</span>
                    <NumberCell className={p.input} label="有氧分钟" integer max={120} value={dayDraft.minutes} onChange={(v) => setDayDraft({ ...dayDraft, minutes: v })} />
                  </label>
                  <label>
                    <span>类型</span>
                    <select className={p.input} value={dayDraft.type} onChange={(e) => setDayDraft({ ...dayDraft, type: e.target.value })}>
                      {Object.entries(CARDIO_TYPE_LABEL).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : null}
              <p className={p.muted}>有氧建议在开始训练时记入那次训练；之后改这里不影响已开始的训练。</p>
            </>
          ) : null}
          <p className={p.muted}>已有训练记录用过的一天不能删除（可以改名或移除动作）。</p>
          {actionError ? <Alert>{actionError}</Alert> : null}
        </Modal>
      ) : null}

      {newDay ? (
        <Modal
          title="添加一天"
          onClose={() => setNewDay(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setNewDay(null)} disabled={busy}>
                取消
              </Button>
              <Button
                loading={busy}
                disabled={!newDay.rest && !newDay.name.trim()}
                onClick={() => void mutate(`/plans/${plan.id}/days`, 'POST', { name: newDay.rest ? newDay.name.trim() || '休息' : newDay.name.trim(), rest: newDay.rest }, () => setNewDay(null))}
              >
                添加
              </Button>
            </>
          }
        >
          <label className={p.check}>
            <input type="radio" name="dayKind" checked={!newDay.rest} onChange={() => setNewDay({ ...newDay, rest: false })} />
            训练日
          </label>
          <label className={p.check}>
            <input type="radio" name="dayKind" checked={newDay.rest} onChange={() => setNewDay({ ...newDay, rest: true })} />
            休息日
          </label>
          <label className={p.col}>
            <span>名称</span>
            <input className={p.input} maxLength={20} value={newDay.name} placeholder={newDay.rest ? '休息' : '例如：手臂'} onChange={(e) => setNewDay({ ...newDay, name: e.target.value })} />
          </label>
          {actionError ? <Alert>{actionError}</Alert> : null}
        </Modal>
      ) : null}

      {rename !== null ? (
        <Modal
          title="计划改名"
          onClose={() => setRename(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setRename(null)} disabled={busy}>
                取消
              </Button>
              <Button loading={busy} disabled={!rename.trim()} onClick={() => void mutate(`/plans/${plan.id}`, 'PATCH', { name: rename.trim() }, () => setRename(null))}>
                保存
              </Button>
            </>
          }
        >
          <label className={p.col}>
            <span>名称</span>
            <input className={p.input} maxLength={40} value={rename} onChange={(e) => setRename(e.target.value)} />
          </label>
          {actionError ? <Alert>{actionError}</Alert> : null}
        </Modal>
      ) : null}

      {lightConfirm ? (
        <Modal
          title="切换到轻量版本？"
          onClose={() => setLightConfirm(false)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setLightConfirm(false)} disabled={busy}>
                取消
              </Button>
              <Button loading={busy} onClick={() => void mutate(`/plans/${plan.id}/light`, 'POST', { confirm: true }, () => setLightConfirm(false))}>
                确认切换
              </Button>
            </>
          }
        >
          <p>每个动作减少一组（4 组 → 3 组，3 组 → 2 组），即每动作 2–3 组。之后仍可逐个修改。</p>
          {actionError ? <Alert>{actionError}</Alert> : null}
        </Modal>
      ) : null}
    </div>
  );
}

function PlanFooter({ plan, busy, onCopy, onArchive }: { plan: Plan; busy: boolean; onCopy: () => void; onArchive: (archived: boolean) => void }) {
  return (
    <div className={p.toolbar}>
      <button type="button" className={p.link} disabled={busy} onClick={onCopy}>
        复制这个计划
      </button>
      {!plan.isActive ? (
        <button type="button" className={p.link} disabled={busy} onClick={() => onArchive(!plan.archived)}>
          {plan.archived ? '取消归档' : '归档'}
        </button>
      ) : null}
    </div>
  );
}

function TemplateDetail({ t }: { t: Template }) {
  const missing = t.equipment.filter((e) => !e.available);
  return (
    <div className={p.tplBody}>
      <p className={p.muted}>{t.description}</p>
      <p className={p.muted}>
        器械：
        {t.equipment.map((e, i) => (
          <span key={e.code}>
            {i ? '、' : ''}
            {e.name}
            {e.available ? '' : '（未确认）'}
          </span>
        ))}
      </p>
      {missing.length ? <p className={p.muted}>未确认的器械：复制时自动换成可用的替代动作；没有替代的动作会先停用。</p> : null}
      {t.days.map((d, i) => (
        <div key={i} className={p.tplDay}>
          <strong>
            {dayTitle(d.name)}
            {d.dayKey !== 'rest' ? <span className={`${p.muted} num`}> · 约 {d.estMinutes} 分钟</span> : null}
          </strong>
          {d.exercises.length ? (
            <ul>
              {d.exercises.map((e, j) => (
                <li key={j} className={e.enabled ? '' : p.off}>
                  {e.name} <span className="num">{e.sets}×{fmtTarget(e.measure, e.repMin, e.repMax)}</span>
                  {e.replaced ? <span className={p.tag}>替代</span> : null}
                  {!e.enabled ? <span className={p.tag}>停用</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function AddExerciseModal({
  draft,
  library,
  busy,
  error,
  onChange,
  onPick,
  onClose,
  onSave,
}: {
  draft: AddDraft;
  library: Exercise[] | null;
  busy: boolean;
  error: string | null;
  onChange: (d: AddDraft) => void;
  onPick: (id: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const q = draft.q.trim().toLowerCase();
  const list = useMemo(
    () =>
      (library ?? [])
        .filter((x) => x.available)
        .filter((x) => !q || [x.name, x.nameEn ?? '', ...x.aliases, ...x.primaryMuscles].some((s) => s.toLowerCase().includes(q)))
        .sort((a, b) => Number(b.favorite) - Number(a.favorite)),
    [library, q],
  );
  const picked = library?.find((x) => x.id === draft.exerciseId);
  const word = picked?.measure === 'duration' ? '秒' : '次数';
  const max = picked?.measure === 'duration' ? 600 : 100;
  return (
    <Modal
      title={`添加动作：${draft.day.name}`}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button onClick={onSave} loading={busy}>
            添加
          </Button>
        </>
      }
    >
      <label className={p.col}>
        <span>搜索</span>
        <input className={p.input} value={draft.q} placeholder="名称、别名或肌群" onChange={(e) => onChange({ ...draft, q: e.target.value })} />
      </label>
      <label className={p.col}>
        <span>动作</span>
        <select className={p.input} value={draft.exerciseId} onChange={(e) => onPick(e.target.value)}>
          <option value="">{library ? `选择动作（${list.length}）…` : '加载中…'}</option>
          {list.map((x) => (
            <option key={x.id} value={x.id}>
              {x.favorite ? '★ ' : ''}
              {x.name}
              {x.measure === 'duration' ? '（计时）' : ''}
            </option>
          ))}
        </select>
      </label>
      <p className={p.muted}>只列出器械已确认的动作。</p>
      {picked ? (
        <div className={p.form}>
          <label>
            <span>组数</span>
            <NumberCell className={p.input} label="组数" integer max={10} value={draft.targetSets} onChange={(v) => onChange({ ...draft, targetSets: v })} />
          </label>
          <label>
            <span>休息（秒）</span>
            <NumberCell className={p.input} label="休息秒数" integer max={600} value={draft.restSec} onChange={(v) => onChange({ ...draft, restSec: v })} />
          </label>
          <label>
            <span>{word}下限</span>
            <NumberCell className={p.input} label={`${word}下限`} integer max={max} value={draft.repMin} onChange={(v) => onChange({ ...draft, repMin: v })} />
          </label>
          <label>
            <span>{word}上限</span>
            <NumberCell className={p.input} label={`${word}上限`} integer max={max} value={draft.repMax} onChange={(v) => onChange({ ...draft, repMax: v })} />
          </label>
        </div>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
    </Modal>
  );
}
