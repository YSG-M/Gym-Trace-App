import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import { loadReference, MAX_SUGGESTIONS, searchByName, type Named, type ReferenceExercise } from '../lib/exerciseReference';
import s from './ExerciseNameSuggest.module.css';

export type LibraryEntry = Named & { id: string };

type Props = {
  value: string;
  onChange: (name: string) => void;
  /** Exercises already in the user's library (not archived): shown as links, never filled in. */
  library: LibraryEntry[];
  onPick: (r: ReferenceExercise) => void;
  inputClassName: string;
};

/**
 * 名称 field of the new-exercise form with name-based suggestions (Docs/features/exercise-reference.md):
 * library matches link to the existing exercise, reference matches fill the form when picked.
 */
export function ExerciseNameSuggest({ value, onChange, library, onPick, inputClassName }: Props) {
  const listId = useId();
  const [reference, setReference] = useState<ReferenceExercise[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const query = value.trim();

  useEffect(() => {
    if (!open || !query || reference) return;
    let live = true;
    loadReference().then(
      (rows) => {
        if (!live) return;
        setReference(rows);
        setLoadFailed(false);
      },
      () => {
        if (live) setLoadFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [open, query, reference]);

  const inLibrary = query ? searchByName(library, query, 3) : [];
  const fromReference = query && reference ? searchByName(reference, query, MAX_SUGGESTIONS - inLibrary.length) : [];
  const show = open && query !== '' && (inLibrary.length > 0 || fromReference.length > 0 || loadFailed);

  return (
    <div className={s.wrap}>
      <label className={s.col}>
        <span>名称</span>
        <input
          className={inputClassName}
          maxLength={30}
          value={value}
          autoComplete="off"
          aria-controls={show ? listId : undefined}
          aria-describedby={`${listId}-hint`}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        />
      </label>
      <span id={`${listId}-hint`} className={s.hint}>
        输入中文名、别名或英文名，可从动作参考中选择自动填写。
      </span>
      {show ? (
        <ul id={listId} className={s.list} aria-label="动作建议">
          {inLibrary.map((e) => (
            <li key={e.id}>
              <Link to={`/exercises/${e.id}`} className={s.item}>
                <span className={s.name}>{e.name}</span>
                <span className={s.meta}>动作库已有 · 查看</span>
              </Link>
            </li>
          ))}
          {fromReference.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className={s.item}
                onClick={() => {
                  onPick(r);
                  setOpen(false);
                }}
              >
                <span className={s.name}>{r.name}</span>
                <span className={s.meta}>
                  {r.nameEn} · {r.primaryMuscles.join('、')}
                </span>
              </button>
            </li>
          ))}
          {loadFailed ? <li className={s.meta}>动作参考加载失败，联网后再试。</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
