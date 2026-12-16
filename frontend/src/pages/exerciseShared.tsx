// Helpers shared by the 动作 pages (ExercisesPage.tsx, ExerciseFormPage.tsx).
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { useAuth } from '../lib/auth';
import type { Exercise, WeightMode } from '../lib/training';
import styles from './Page.module.css';

export const MODE_LABEL: Record<WeightMode, string> = {
  machine_display: '器械显示重量',
  dumbbell_each: '哑铃（每只）',
  external_total: '外部总重',
  bodyweight: '自重（可加重）',
  assisted: '辅助（如辅助引体）',
};
export const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
export const equipLabel = (e: Exercise) => [e.equipmentName ?? '徒手', e.requiresName].filter(Boolean).join(' + ');

export function useCsrf() {
  const { state } = useAuth();
  return state.status === 'authenticated' ? state.session.csrfToken : '';
}

export function Loading({ error, retry, title }: { error: string | null; retry: () => void; title: string }) {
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
