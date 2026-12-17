import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useExercisePicker, type PickerExercise, type PickerGroup } from '../lib/exercisePicker';
import styles from './ExercisePicker.module.css';

type Props = {
  label: string;
  exercises: PickerExercise[];
  recommendedIds: string[];
  currentId: string | null;
  currentName?: string;
  selectedId?: string | null;
  disabled?: boolean;
  disabledReason?: string;
  onPick: (id: string) => void;
};

function Options({ groups, selectedId, onPick }: Pick<Props, 'selectedId' | 'onPick'> & { groups: PickerGroup<PickerExercise>[] }) {
  return groups.map(({ key, label, items }) => (
    <div key={key} role="group" aria-label={label} data-group={key}>
      <div className={styles.heading} aria-hidden="true">
        {label}<span>{items.length}</span>
      </div>
      {items.map(({ id, name, originalName }) => (
        <button key={id} type="button" role="option" data-exercise-id={id} aria-selected={selectedId === id}
          className={styles.option} tabIndex={-1} onClick={() => onPick(id)}>
          <span>{name}{originalName && originalName !== name && <small>原名：{originalName}</small>}</span>
          {selectedId === id && <span aria-hidden="true">✓</span>}
        </button>
      ))}
    </div>
  ));
}

function navigate(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key === 'Escape') {
    // Keep the enclosing plan Modal's window listener from closing it too.
    event.stopPropagation();
    if (!event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.close();
    }
    return;
  }
  if (event.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
  const fields = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, [role="option"]'));
  const index = fields.indexOf(event.target as HTMLElement);
  if (index < 0) return;
  if (event.key === 'Enter') {
    if (index === 0) event.preventDefault();
    return;
  }
  event.preventDefault();
  fields[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
}

export function ExercisePicker(props: Props) {
  const { label, exercises, recommendedIds, currentId, currentName, selectedId, disabled, disabledReason, onPick } = props;
  const { query, setQuery, groups } = useExercisePicker(exercises, recommendedIds, currentId);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  const shown = exercises.find((x) => x.id === selectedId)?.name ?? currentName
    ?? exercises.find((x) => x.id === currentId)?.name ?? '选择动作';
  const reason = disabled && disabledReason;

  function pick(value: string) {
    dialog.current?.close();
    onPick(value);
  }

  return (
    <div className={styles.field}>
      <span>{label}</span>
      <button type="button" className={styles.trigger} disabled={disabled} aria-label={`${label}：${shown}`}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={id} aria-describedby={reason ? id + '-reason' : undefined}
        onClick={() => { dialog.current?.showModal(); setOpen(true); }}>
        <span>{shown}</span>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
          <path d="m4 7 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {reason && <span className={styles.reason} id={id + '-reason'}>{reason}</span>}
      <dialog className={styles.dialog} ref={dialog} aria-label={label} onKeyDown={navigate}
        onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
        onClose={() => { setOpen(false); setQuery(''); }}>
        <div className={styles.panel}>
          <div className={styles.toolbar}>
            <input type="search" aria-label="搜索动作" placeholder="搜索动作" value={query}
              onChange={(e) => setQuery(e.target.value)} />
            <button type="button" onClick={() => dialog.current?.close()}>取消</button>
          </div>
          {open && (
            <div key={query} className={styles.list} id={id} role="listbox" aria-label={label} data-testid="exercise-picker">
              <Options groups={groups} selectedId={selectedId} onPick={pick} />
            </div>
          )}
          {open && !groups.length && <p className={styles.empty} role="status">没有匹配的动作</p>}
        </div>
      </dialog>
    </div>
  );
}
