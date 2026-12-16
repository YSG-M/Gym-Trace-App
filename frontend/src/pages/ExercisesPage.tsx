import { Plus, Star } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert } from '../components/Alert';
import { ExerciseGroups } from '../components/ExerciseGroups';
import { Button } from '../components/Button';
import { NumberCell } from '../components/NumberCell';
import { Teaching } from '../components/Teaching';
import { api } from '../lib/api';
import { fmtValue, type Unit } from '../lib/analytics';
import { useAuth } from '../lib/auth';
import { formatLocalDate } from '../lib/date';
import type { Equipment, Exercise, ExerciseRecord, Measure, WeightMode } from '../lib/training';
import styles from './Page.module.css';
import x from './ExercisesPage.module.css';

const MODE_LABEL: Record<WeightMode, string> = {
  machine_display: '器械显示重量',
  dumbbell_each: '哑铃（每只）',
  external_total: '外部总重',
  bodyweight: '自重（可加重）',
  assisted: '辅助（如辅助引体）',
};
const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const equipLabel = (e: Exercise) => [e.equipmentName ?? '徒手', e.requiresName].filter(Boolean).join(' + ');

function useCsrf() {
  const { state } = useAuth();
  return state.status === 'authenticated' ? state.session.csrfToken : '';
}

function Loading({ error, retry, title }: { error: string | null; retry: () => void; title: string }) {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>{title}</h1>
      </header>
      {error ? (
        <Alert
          action={
            <Button variant="secondary" onClick={retry}>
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

function FavButton({ e, csrf, onChange }: { e: Exercise; csrf: string; onChange: (e: Exercise) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`${x.star} ${e.favorite ? x.starOn : ''}`}
      aria-pressed={e.favorite}
      aria-label={e.favorite ? `取消收藏 ${e.name}` : `收藏 ${e.name}`}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          onChange(await api<Exercise>(`/exercises/${e.id}/favorite`, { method: 'PUT', body: { favorite: !e.favorite }, csrf }));
        } catch {
          // The list keeps the old state; the next load shows the truth.
        } finally {
          setBusy(false);
        }
      }}
    >
      <Star size={20} aria-hidden="true" fill={e.favorite ? 'currentColor' : 'none'} />
    </button>
  );
}

// ---- List ---------------------------------------------------------------------------------------
export function ExercisesPage() {
  const csrf = useCsrf();
  const [list, setList] = useState<Exercise[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Filters live in component state (synchronous updates keep controlled inputs stable).
  const [filters, setFilters] = useState({ q: '', muscle: '', equip: '', fav: '', archived: '' });
  const { q, muscle, equip } = filters;
  const fav = filters.fav === '1';
  const archived = filters.archived === '1';
  const set = (k: keyof typeof filters, v: string) => setFilters((f) => ({ ...f, [k]: v }));

  const load = useCallback(async () => {
    setError(null);
    try {
      setList(await api<Exercise[]>(`/exercises${archived ? '?archived=1' : ''}`));
    } catch (e) {
      setError(errText(e, '加载失败'));
    }
  }, [archived]);
  useEffect(() => {
    void load();
  }, [load]);

  const all = useMemo(() => list ?? [], [list]);
  const muscles = useMemo(() => [...new Set(all.flatMap((e) => e.primaryMuscles))].sort((a, b) => a.localeCompare(b, 'zh')), [all]);
  const equipments = useMemo(() => [...new Set(all.map((e) => e.equipmentName ?? '徒手'))].sort((a, b) => a.localeCompare(b, 'zh')), [all]);
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return all
      .filter((e) => !k || [e.name, e.nameEn ?? '', ...e.aliases].some((s) => s.toLowerCase().includes(k)))
      .filter((e) => !muscle || e.primaryMuscles.includes(muscle) || e.secondaryMuscles.includes(muscle))
      .filter((e) => !equip || (e.equipmentName ?? '徒手') === equip)
      .filter((e) => !fav || e.favorite)
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || Number(b.available) - Number(a.available));
  }, [all, q, muscle, equip, fav]);

  if (!list) return <Loading error={error} retry={() => void load()} title="动作库" />;
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>动作库</h1>
        <p className={styles.sub}>{all.length} 个动作 · 器械未确认的动作只能查看</p>
      </header>
      <div className={x.filters}>
        <input className={x.input} type="search" aria-label="搜索动作" placeholder="搜索名称、英文名或别名" value={q} onChange={(e) => set('q', e.target.value)} />
        <select className={x.input} aria-label="按肌群筛选" value={muscle} onChange={(e) => set('muscle', e.target.value)}>
          <option value="">全部肌群</option>
          {muscles.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <select className={x.input} aria-label="按器械筛选" value={equip} onChange={(e) => set('equip', e.target.value)}>
          <option value="">全部器械</option>
          {equipments.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <label className={x.check}>
          <input type="checkbox" checked={fav} onChange={(e) => set('fav', e.target.checked ? '1' : '')} />
          只看收藏
        </label>
        <label className={x.check}>
          <input type="checkbox" checked={archived} onChange={(e) => set('archived', e.target.checked ? '1' : '')} />
          含已归档
        </label>
      </div>
      <div className={x.toolbar}>
        <Link to="/exercises/new" className={x.toolLink}>
          <Plus size={18} aria-hidden="true" /> 新建自定义动作
        </Link>
        <Link to="/collections" className={x.toolLink}>
          博主收藏
        </Link>
      </div>
      {shown.length === 0 ? <p className={styles.text}>没有符合条件的动作。</p> : null}
      <ExerciseGroups
        items={shown}
        searching={q.trim() !== '' || muscle !== '' || equip !== '' || fav || archived}
        listClassName={x.list}
        renderItem={(e) => (
          <li key={e.id} className={e.available ? '' : x.unavailable} aria-label={e.name}>
            <div className={x.main}>
              <Link to={`/exercises/${e.id}`} className={x.name}>
                {e.name}
              </Link>
              <span className={x.meta}>
                {e.primaryMuscles.join('、')} · {equipLabel(e)}
                {e.measure === 'duration' ? ' · 计时' : ''}
                {e.custom ? ' · 自定义' : ''}
                {e.archived ? ' · 已归档' : !e.available ? ' · 器械未确认' : ''}
              </span>
            </div>
            <FavButton e={e} csrf={csrf} onChange={(n) => setList((l) => (l ?? []).map((y) => (y.id === n.id ? n : y)))} />
          </li>
        )}
      />
    </div>
  );
}

// ---- Detail -------------------------------------------------------------------------------------
export function ExerciseDetailPage() {
  const { id = '' } = useParams();
  const csrf = useCsrf();
  const [e, setE] = useState<Exercise | null>(null);
  const [rec, setRec] = useState<ExerciseRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setError(null);
    setE(null);
    try {
      const [a, b] = await Promise.all([api<Exercise>(`/exercises/${id}`), api<ExerciseRecord>(`/exercises/${id}/record`)]);
      setE(a);
      setRec(b);
    } catch (err) {
      setError(errText(err, '加载失败'));
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!e) return <Loading error={error} retry={() => void load()} title="动作" />;

  const archive = async (archived: boolean) => {
    setBusy(true);
    setActionError(null);
    try {
      setE(await api<Exercise>(`/exercises/${e.id}`, { method: 'PATCH', body: { archived }, csrf }));
    } catch (err) {
      setActionError(errText(err, '操作失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/exercises" className={x.back}>
          ‹ 动作库
        </Link>
        <div className={x.titleRow}>
          <h1 className={styles.title}>{e.name}</h1>
          <FavButton e={e} csrf={csrf} onChange={setE} />
        </div>
        <p className={styles.sub}>
          {[e.nameEn, e.aliases.length ? `又名 ${e.aliases.join('、')}` : null].filter(Boolean).join(' · ')}
        </p>
      </header>
      {e.archived ? <Alert>这个动作已归档：历史记录仍保留，但不能再加入计划或训练。</Alert> : !e.available ? <Alert>所需器械或能力未确认，暂不能使用。可在「计划 → 器械设置」确认后启用。</Alert> : null}
      {actionError ? <Alert>{actionError}</Alert> : null}
      <div className={styles.panel}>
        <Teaching exerciseId={e.id} csrf={csrf} editable />
      </div>
      <section className={styles.panel} aria-label="基本信息">
        <dl className={x.dl}>
          <div>
            <dt>主要肌群</dt>
            <dd>{e.primaryMuscles.join('、')}</dd>
          </div>
          {e.secondaryMuscles.length ? (
            <div>
              <dt>次要肌群</dt>
              <dd>{e.secondaryMuscles.join('、')}</dd>
            </div>
          ) : null}
          <div>
            <dt>器械</dt>
            <dd>{equipLabel(e)}</dd>
          </div>
          <div>
            <dt>记录方式</dt>
            <dd>
              {e.measure === 'duration' ? '计时（秒），不计次数、训练量和 1RM' : MODE_LABEL[e.weightMode]}
              {e.defaultLoadMultiplier === 2 ? ' · 默认两只' : ''}
            </dd>
          </div>
          {e.rec ? (
            <div>
              <dt>建议</dt>
              <dd className="num">
                {e.rec.sets} 组 × {e.rec.min}–{e.rec.max} {e.measure === 'duration' ? '秒' : '次'} · 休息 {e.rec.restSec} 秒
              </dd>
            </div>
          ) : null}
        </dl>
      </section>
      {e.cues.length ? (
        <section className={styles.panel} aria-labelledby="cues-h">
          <h2 id="cues-h" className={styles.section}>
            动作要点
          </h2>
          <ol className={x.text}>
            {e.cues.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ol>
        </section>
      ) : null}
      {e.mistakes.length ? (
        <section className={styles.panel} aria-labelledby="mis-h">
          <h2 id="mis-h" className={styles.section}>
            常见错误
          </h2>
          <ul className={x.text}>
            {e.mistakes.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {e.substitutes.length ? (
        <section className={styles.panel} aria-labelledby="sub-h">
          <h2 id="sub-h" className={styles.section}>
            替代动作
          </h2>
          <ul className={x.text}>
            {e.substitutes.map((s) => (
              <li key={s.exerciseId}>
                <Link to={`/exercises/${s.exerciseId}`}>{s.name}</Link>
                {s.available ? '' : '（器械未确认）'}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className={styles.panel} aria-labelledby="pr-h">
        <h2 id="pr-h" className={styles.section}>
          个人记录
        </h2>
        {!rec || rec.series.length === 0 ? (
          <p className={styles.text}>还没有完成的正式组。</p>
        ) : (
          <ul className={x.text}>
            {rec.series.map((s) => (
              <li key={s.key}>
                {s.equipment ? `${s.equipment}：` : ''}
                {s.best ? (
                  <span className="num">
                    最好 {fmtValue(s.best.value, s.unit as Unit)}
                    {s.best.reps ? ` × ${s.best.reps} 次` : ''}（{formatLocalDate(s.best.localDate)}）
                  </span>
                ) : (
                  '—'
                )}
                <span className={x.meta}> · {s.sessions} 次训练</span>
              </li>
            ))}
          </ul>
        )}
        {rec && rec.series.length ? (
          <Link to={`/progress?s=${encodeURIComponent(rec.series[0].key)}`} className={x.toolLink}>
            查看趋势
          </Link>
        ) : null}
      </section>
      {e.custom ? (
        <div className={x.toolbar}>
          {!e.archived ? (
            <Link to={`/exercises/${e.id}/edit`} className={x.toolLink}>
              编辑
            </Link>
          ) : null}
          <Button variant="secondary" loading={busy} onClick={() => void archive(!e.archived)}>
            {e.archived ? '取消归档' : '归档'}
          </Button>
        </div>
      ) : (
        <p className={x.meta}>内置动作不能修改；可以新建一个自定义动作。</p>
      )}
    </div>
  );
}

// ---- Create / edit ------------------------------------------------------------------------------
type Form = {
  name: string;
  nameEn: string;
  aliases: string;
  primary: string;
  secondary: string;
  equipmentCode: string;
  weightMode: WeightMode;
  measure: Measure;
  multiplier: 1 | 2;
  cues: string;
  mistakes: string;
  sets: number | null;
  min: number | null;
  max: number | null;
  rest: number | null;
};
const split = (s: string) =>
  s
    .split(/[,，、\n]/)
    .map((t) => t.trim())
    .filter(Boolean);
const lines = (s: string) =>
  s
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean);

export function ExerciseFormPage() {
  const { id } = useParams();
  const csrf = useCsrf();
  const navigate = useNavigate();
  const [equipment, setEquipment] = useState<Equipment[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [orig, setOrig] = useState<Exercise | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [eq, ex] = await Promise.all([api<Equipment[]>('/equipment'), id ? api<Exercise>(`/exercises/${id}`) : Promise.resolve(null)]);
      setEquipment(eq);
      setOrig(ex);
      setForm(
        ex
          ? {
              name: ex.name,
              nameEn: ex.nameEn ?? '',
              aliases: ex.aliases.join('、'),
              primary: ex.primaryMuscles.join('、'),
              secondary: ex.secondaryMuscles.join('、'),
              equipmentCode: ex.equipmentCode ?? '',
              weightMode: ex.weightMode,
              measure: ex.measure,
              multiplier: ex.defaultLoadMultiplier === 2 ? 2 : 1,
              cues: ex.cues.join('\n'),
              mistakes: ex.mistakes.join('\n'),
              sets: ex.rec?.sets ?? null,
              min: ex.rec?.min ?? null,
              max: ex.rec?.max ?? null,
              rest: ex.rec?.restSec ?? null,
            }
          : { name: '', nameEn: '', aliases: '', primary: '', secondary: '', equipmentCode: '', weightMode: 'bodyweight', measure: 'reps', multiplier: 1, cues: '', mistakes: '', sets: 3, min: 8, max: 12, rest: 90 },
      );
    } catch (err) {
      setError(errText(err, '加载失败'));
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!form || !equipment) return <Loading error={error} retry={() => void load()} title={id ? '编辑动作' : '新建动作'} />;

  const f = form;
  const up = (patch: Partial<Form>) => setForm({ ...f, ...patch });
  // Only confirmed, non-cardio equipment can be chosen (an unchanged one may stay).
  const choices = equipment.filter((q) => q.kind !== 'cardio' && (q.available || q.code === orig?.equipmentCode));
  const word = f.measure === 'duration' ? '秒' : '次';

  const save = async () => {
    setSaveError(null);
    const primaryMuscles = split(f.primary);
    if (!f.name.trim() || primaryMuscles.length === 0) {
      setSaveError('请填写名称和至少一个主要肌群');
      return;
    }
    const recFilled = f.sets !== null && f.min !== null && f.max !== null && f.rest !== null;
    const body = {
      name: f.name.trim(),
      nameEn: f.nameEn.trim() || null,
      aliases: split(f.aliases),
      primaryMuscles,
      secondaryMuscles: split(f.secondary),
      equipmentCode: f.equipmentCode || null,
      weightMode: f.weightMode,
      measure: f.measure,
      defaultLoadMultiplier: f.weightMode === 'dumbbell_each' ? f.multiplier : 1,
      cues: lines(f.cues),
      mistakes: lines(f.mistakes),
      ...(orig ? {} : { substitutes: [] }),
      rec: recFilled ? { sets: f.sets, min: f.min, max: f.max, restSec: f.rest } : null,
    };
    setBusy(true);
    try {
      const saved = orig
        ? await api<Exercise>(`/exercises/${orig.id}`, { method: 'PATCH', body, csrf })
        : await api<Exercise>('/exercises', { method: 'POST', body, csrf });
      navigate(`/exercises/${saved.id}`, { replace: true });
    } catch (err) {
      setSaveError(errText(err, '保存失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to={orig ? `/exercises/${orig.id}` : '/exercises'} className={x.back}>
          ‹ 返回
        </Link>
        <h1 className={styles.title}>{orig ? '编辑动作' : '新建自定义动作'}</h1>
        <p className={styles.sub}>修改只影响以后的训练；已有记录保留当时的名称和口径。</p>
      </header>
      <section className={styles.panel}>
        <div className={x.form}>
          <label className={x.col}>
            <span>名称</span>
            <input className={x.input} maxLength={30} value={f.name} onChange={(e) => up({ name: e.target.value })} />
          </label>
          <label className={x.col}>
            <span>英文名（可选）</span>
            <input className={x.input} maxLength={60} value={f.nameEn} onChange={(e) => up({ nameEn: e.target.value })} />
          </label>
          <label className={x.col}>
            <span>别名（用顿号或逗号分隔）</span>
            <input className={x.input} value={f.aliases} onChange={(e) => up({ aliases: e.target.value })} />
          </label>
          <label className={x.col}>
            <span>主要肌群</span>
            <input className={x.input} placeholder="例如：胸、三头" value={f.primary} onChange={(e) => up({ primary: e.target.value })} />
          </label>
          <label className={x.col}>
            <span>次要肌群（可选）</span>
            <input className={x.input} value={f.secondary} onChange={(e) => up({ secondary: e.target.value })} />
          </label>
          <label className={x.col}>
            <span>器械</span>
            <select className={x.input} value={f.equipmentCode} onChange={(e) => up({ equipmentCode: e.target.value })}>
              <option value="">徒手 / 无器械</option>
              {choices.map((q) => (
                <option key={q.code} value={q.code}>
                  {q.name}
                </option>
              ))}
            </select>
            <span className={x.meta}>只列出已确认的器械。</span>
          </label>
          <label className={x.col}>
            <span>记录方式</span>
            <select className={x.input} value={f.measure} onChange={(e) => up({ measure: e.target.value as Measure, ...(e.target.value === 'duration' ? { min: 30, max: 60 } : { min: 8, max: 12 }) })}>
              <option value="reps">次数</option>
              <option value="duration">计时（秒）</option>
            </select>
          </label>
          <label className={x.col}>
            <span>负重口径</span>
            <select className={x.input} value={f.weightMode} onChange={(e) => up({ weightMode: e.target.value as WeightMode })}>
              {(Object.keys(MODE_LABEL) as WeightMode[]).map((m) => (
                <option key={m} value={m}>
                  {MODE_LABEL[m]}
                </option>
              ))}
            </select>
          </label>
          {f.weightMode === 'dumbbell_each' ? (
            <label className={x.col}>
              <span>默认哑铃数</span>
              <select className={x.input} value={f.multiplier} onChange={(e) => up({ multiplier: Number(e.target.value) as 1 | 2 })}>
                <option value={1}>1 只</option>
                <option value={2}>2 只（每手一只）</option>
              </select>
            </label>
          ) : null}
        </div>
        <div className={x.grid}>
          <label className={x.col}>
            <span>建议组数</span>
            <NumberCell className={x.input} label="建议组数" integer max={10} value={f.sets} onChange={(v) => up({ sets: v })} />
          </label>
          <label className={x.col}>
            <span>休息（秒）</span>
            <NumberCell className={x.input} label="建议休息秒数" integer max={600} value={f.rest} onChange={(v) => up({ rest: v })} />
          </label>
          <label className={x.col}>
            <span>{word}下限</span>
            <NumberCell className={x.input} label={`建议${word}下限`} integer max={600} value={f.min} onChange={(v) => up({ min: v })} />
          </label>
          <label className={x.col}>
            <span>{word}上限</span>
            <NumberCell className={x.input} label={`建议${word}上限`} integer max={600} value={f.max} onChange={(v) => up({ max: v })} />
          </label>
        </div>
        <div className={x.form}>
          <label className={x.col}>
            <span>动作要点（每行一条，最多 5 条）</span>
            <textarea className={x.textarea} rows={4} value={f.cues} onChange={(e) => up({ cues: e.target.value })} />
          </label>
          <label className={x.col}>
            <span>常见错误（每行一条，可选）</span>
            <textarea className={x.textarea} rows={3} value={f.mistakes} onChange={(e) => up({ mistakes: e.target.value })} />
          </label>
        </div>
        {saveError ? <Alert>{saveError}</Alert> : null}
        <div className={`${x.toolbar} ${x.formActions}`}>
          <Button onClick={() => void save()} loading={busy}>
            保存
          </Button>
        </div>
      </section>
    </div>
  );
}
