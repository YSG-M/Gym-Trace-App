// Rename a built-in exercise (Docs/features/workout-feedback-2026-12-17.md F3). The server keeps the name per user;
// sending the built-in's own name removes it (恢复原名).
import { useState } from 'react';
import { api } from './api';
import type { Exercise } from './training';

export const MAX_NAME = 30;

/** Client check before saving; mirrors the server (1–30 characters after trimming). */
export function renameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return '请填写名称';
  if (n.length > MAX_NAME) return `名称最多 ${MAX_NAME} 个字`;
  return null;
}

/** Form state for the 改名 panel on a built-in's detail page. */
export function useBuiltinRename(e: Exercise, csrf: string, onSaved: (e: Exercise) => void) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(e.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const original = e.originalName ?? e.name;

  const send = async (name: string) => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await api<Exercise>(`/exercises/${e.id}`, { method: 'PATCH', body: { name }, csrf }));
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '改名失败');
    } finally {
      setBusy(false);
    }
  };

  return {
    /** Only built-ins use this panel; custom exercises have the full 编辑 form. */
    canRename: !e.custom,
    renamed: e.originalName !== null,
    originalName: e.originalName,
    open,
    draft,
    busy,
    error,
    start: () => {
      setDraft(e.name);
      setError(null);
      setOpen(true);
    },
    cancel: () => {
      setError(null);
      setOpen(false);
    },
    setDraft,
    save: () => {
      const problem = renameProblem(draft);
      if (problem) return setError(problem);
      if (draft.trim() === e.name) {
        setError(null);
        return setOpen(false);
      }
      void send(draft.trim());
    },
    restore: () => void send(original),
  };
}
