import { Plus, Star } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Alert } from '../components/Alert';
import { BuiltinRename } from '../components/BuiltinRename';
import { ExerciseGroups } from '../components/ExerciseGroups';
import { Button } from '../components/Button';
import { Teaching } from '../components/Teaching';
import { api } from '../lib/api';
import { fmtValue, type Unit } from '../lib/analytics';
import { formatLocalDate } from '../lib/date';
import type { Exercise, ExerciseRecord } from '../lib/training';
import { equipLabel, errText, Loading, MODE_LABEL, useCsrf } from './exerciseShared';
import styles from './Page.module.css';
import x from './ExercisesPage.module.css';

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
      .filter((e) => !k || [e.name, e.originalName ?? '', e.nameEn ?? '', ...e.aliases].some((s) => s.toLowerCase().includes(k)))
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
        <Link to="/exercises/reference" className={x.toolLink}>
          参考动作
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
        {e.originalName && <p className={x.original} data-testid="original-name">原名：{e.originalName}</p>}
        <p className={styles.sub}>
          {[e.nameEn, e.aliases.length ? `又名 ${e.aliases.join('、')}` : null].filter(Boolean).join(' · ')}
        </p>
      </header>
      {!e.custom && <BuiltinRename exercise={e} csrf={csrf} onSaved={setE} />}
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
      <div className={x.toolbar}>
        {e.custom && !e.archived ? (
          <Link to={`/exercises/${e.id}/edit`} className={x.toolLink}>
            编辑
          </Link>
        ) : null}
        <Button variant="secondary" loading={busy} onClick={() => void archive(!e.archived)}>
          {e.archived ? '取消归档' : '归档'}
        </Button>
      </div>
      {e.custom ? null : <p className={x.meta}>内置动作可以改名和归档；其他内容不能修改。归档后不在动作库列表里显示，也不能加入计划，记录保留，随时可取消归档。</p>}
    </div>
  );
}
