import { Pencil, Undo2 } from 'lucide-react';
import { MAX_NAME, useBuiltinRename } from '../lib/exerciseRename';
import type { Exercise } from '../lib/training';
import { Alert } from './Alert';
import { Button } from './Button';
import styles from './BuiltinRename.module.css';

type Props = { exercise: Exercise; csrf: string; onSaved: (e: Exercise) => void };

export function BuiltinRename({ exercise, csrf, onSaved }: Props) {
  const rename = useBuiltinRename(exercise, csrf, onSaved);
  if (!rename.canRename) return null;

  if (!rename.open) {
    return (
      <div className={styles.actions}>
        <Button variant="secondary" disabled={rename.busy} onClick={rename.start}>
          <Pencil size={16} aria-hidden="true" /> 改名
        </Button>
        {rename.renamed && (
          <Button variant="secondary" loading={rename.busy} onClick={rename.restore}>
            <Undo2 size={16} aria-hidden="true" /> 恢复原名
          </Button>
        )}
        {rename.error && <Alert>{rename.error}</Alert>}
      </div>
    );
  }

  return (
    <form className={styles.editor} onSubmit={(event) => {
      event.preventDefault();
      rename.save();
    }}>
      <label>
        新名称
        <input
          autoFocus
          aria-label="新名称"
          maxLength={MAX_NAME}
          value={rename.draft}
          disabled={rename.busy}
          onChange={(event) => rename.setDraft(event.target.value)}
        />
      </label>
      {rename.error && <Alert>{rename.error}</Alert>}
      <div className={styles.actions}>
        <Button type="button" variant="secondary" aria-label="取消改名" disabled={rename.busy} onClick={rename.cancel}>
          取消
        </Button>
        <Button type="submit" aria-label="保存名称" loading={rename.busy}>保存</Button>
      </div>
    </form>
  );
}
