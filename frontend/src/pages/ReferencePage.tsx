import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../components/Button';
import { ExerciseGroups } from '../components/ExerciseGroups';
import { api } from '../lib/api';
import { findInLibrary, loadReference, REFERENCE_SOURCE_URL, searchByName, toExerciseInput, type ReferenceExercise } from '../lib/exerciseReference';
import type { Equipment, Exercise } from '../lib/training';
import { errText, Loading, useCsrf } from './exerciseShared';
import styles from './Page.module.css';
import x from './ExercisesPage.module.css';
import r from './ReferencePage.module.css';

type Data = { reference: ReferenceExercise[]; library: Exercise[]; equipment: Equipment[] };

/** 参考动作: browse the wger-derived reference and add entries to the library in one tap (Docs/features/reference-browse.md). */
export function ReferencePage() {
  const csrf = useCsrf();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [reference, library, equipment] = await Promise.all([
        loadReference().catch(() => {
          throw new Error('动作参考加载失败，联网后再试。');
        }),
        api<Exercise[]>('/exercises'),
        api<Equipment[]>('/equipment'),
      ]);
      setData({ reference, library, equipment });
    } catch (err) {
      setError(errText(err, '加载失败'));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const confirmed = useMemo(() => new Set((data?.equipment ?? []).filter((q) => q.available).map((q) => q.code)), [data]);
  if (!data) return <Loading error={error} retry={() => void load()} title="参考动作" />;

  const query = q.trim();
  const shown = query ? searchByName(data.reference, query, data.reference.length) : data.reference;
  const equipmentName = (code: string | null) => (code ? (data.equipment.find((e) => e.code === code)?.name ?? code) : '徒手');

  const add = async (ref: ReferenceExercise) => {
    if (adding) return;
    setAdding(ref.id);
    setRowError(null);
    try {
      const saved = await api<Exercise>('/exercises', { method: 'POST', body: toExerciseInput(ref, confirmed), csrf });
      setData({ ...data, library: [...data.library, saved] });
      setAdded(new Set([...added, ref.id]));
    } catch (err) {
      setRowError({ id: ref.id, text: errText(err, '加入失败，请重试') });
    } finally {
      setAdding(null);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/exercises" className={x.back}>
          ‹ 动作库
        </Link>
        <h1 className={styles.title}>参考动作</h1>
        <p className={styles.sub}>{data.reference.length} 个精选动作 · 点「加入」放进你的动作库</p>
      </header>
      <div className={x.filters}>
        <input type="search" className={x.input} placeholder="搜索名称、英文名或别名" aria-label="搜索参考动作" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {shown.length === 0 ? <p className={styles.text}>没有符合条件的参考动作。</p> : null}
      <ExerciseGroups
        items={shown}
        scope="reference"
        label="参考动作列表"
        searching={query !== ''}
        listClassName={x.list}
        renderItem={(e) => {
          const twin = findInLibrary(e, data.library);
          const open = openId === e.id;
          return (
            <li key={e.id} aria-label={e.name} className={r.row}>
              <div className={r.top}>
                <div className={x.main}>
                  <button type="button" className={r.nameButton} aria-expanded={open} onClick={() => setOpenId(open ? null : e.id)}>
                    {e.name}
                  </button>
                  <span className={x.meta}>
                    {e.primaryMuscles.join('、')} · {equipmentName(e.equipmentCode)}
                    {e.measure === 'duration' ? ' · 计时' : ''}
                  </span>
                </div>
                {twin ? (
                  <Link to={`/exercises/${twin.id}`} className={r.state}>
                    {added.has(e.id) ? '已加入' : '已在动作库'} · 查看
                  </Link>
                ) : (
                  <Button variant="secondary" className={r.add} loading={adding === e.id} disabled={adding !== null} onClick={() => void add(e)} aria-label={`加入 ${e.name}`}>
                    加入
                  </Button>
                )}
              </div>
              {rowError?.id === e.id ? (
                <p className={r.error} role="alert">
                  {rowError.text}
                </p>
              ) : null}
              {open ? (
                <div className={r.details}>
                  <p className={x.meta}>
                    {e.nameEn}
                    {e.aliases.length ? ` · 又名 ${e.aliases.join('、')}` : ''}
                  </p>
                  <ul className={r.cues}>
                    {e.cues.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                  <p className={x.meta}>
                    建议 {e.rec.sets} 组 × {e.rec.min}–{e.rec.max} {e.measure === 'duration' ? '秒' : '次'} · 休息 {e.rec.restSec} 秒
                  </p>
                  <p className={x.meta}>
                    {e.license} · 作者 {e.author}
                  </p>
                  {e.equipmentCode && !confirmed.has(e.equipmentCode) ? <p className={x.meta}>器械「{equipmentName(e.equipmentCode)}」还没确认，加入后器械留空。</p> : null}
                </div>
              ) : null}
            </li>
          );
        }}
      />
      <p className={x.meta}>
        动作参考数据来自{' '}
        <a href={REFERENCE_SOURCE_URL} target="_blank" rel="noreferrer">
          wger
        </a>
        （CC-BY-SA），中文名称和要点为翻译整理。
      </p>
    </div>
  );
}
