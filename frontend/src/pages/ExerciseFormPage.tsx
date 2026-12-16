import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { ExerciseNameSuggest, type LibraryEntry } from '../components/ExerciseNameSuggest';
import { NumberCell } from '../components/NumberCell';
import { api } from '../lib/api';
import { fillFromReference, REFERENCE_SOURCE_URL, type ReferenceExercise } from '../lib/exerciseReference';
import type { Equipment, Exercise, Measure, WeightMode } from '../lib/training';
import { errText, Loading, MODE_LABEL, useCsrf } from './exerciseShared';
import styles from './Page.module.css';
import x from './ExercisesPage.module.css';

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
  // New exercises only: the library for "动作库已有" suggestions, and what the last reference pick filled in.
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [picked, setPicked] = useState<{ ref: ReferenceExercise; unconfirmedEquipment: string | null } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [eq, ex, all] = await Promise.all([
        api<Equipment[]>('/equipment'),
        id ? api<Exercise>(`/exercises/${id}`) : Promise.resolve(null),
        id ? Promise.resolve([]) : api<Exercise[]>('/exercises'),
      ]);
      setEquipment(eq);
      setOrig(ex);
      setLibrary(all.filter((e) => !e.archived));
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
  const equipmentName = (code: string) => equipment.find((q) => q.code === code)?.name ?? code;

  const pick = (r: ReferenceExercise) => {
    const confirmed = new Set(equipment.filter((q) => q.available).map((q) => q.code));
    const { fill, unconfirmedEquipment } = fillFromReference(r, confirmed);
    setForm({ ...f, ...fill });
    setPicked({ ref: r, unconfirmedEquipment });
  };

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
          {orig ? (
            <label className={x.col}>
              <span>名称</span>
              <input className={x.input} maxLength={30} value={f.name} onChange={(e) => up({ name: e.target.value })} />
            </label>
          ) : (
            <ExerciseNameSuggest value={f.name} onChange={(name) => up({ name })} library={library} onPick={pick} inputClassName={x.input} />
          )}
          {picked ? (
            <p className={x.meta} role="status">
              已按 wger 动作「{picked.ref.nameEn}」填写（{picked.ref.license}，作者 {picked.ref.author}），保存前可修改。
              {picked.unconfirmedEquipment ? ` 原动作使用「${equipmentName(picked.unconfirmedEquipment)}」，你还没确认这个器械，器械已留空。` : ''}
            </p>
          ) : null}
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
        {orig ? null : (
          <p className={x.meta}>
            动作参考数据来自{' '}
            <a href={REFERENCE_SOURCE_URL} target="_blank" rel="noreferrer">
              wger
            </a>
            （CC-BY-SA），中文名称和要点为翻译整理。
          </p>
        )}
        <div className={`${x.toolbar} ${x.formActions}`}>
          <Button onClick={() => void save()} loading={busy}>
            保存
          </Button>
        </div>
      </section>
    </div>
  );
}
