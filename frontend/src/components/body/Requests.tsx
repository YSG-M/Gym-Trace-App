import { useEffect, useState } from 'react';
import { Alert } from '../Alert';
import { Button } from '../Button';
import styles from './Body.module.css';

export function useBodyData<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    setData(null);
    setError('');
    load().then((result) => {
      if (current) setData(result);
    }).catch((e) => {
      if (current) setError(e instanceof Error ? e.message : '加载失败');
    });
    return () => { current = false; };
  }, [load, revision]);
  return { data, setData, error, reload: () => setRevision((n) => n + 1) };
}

export function RequestStatus({ error, reload }: { error: string; reload: () => void }) {
  if (error) return <Alert action={<Button variant="secondary" onClick={reload}>重试</Button>}>{error}</Alert>;
  return <p role="status" className={styles.note}>正在加载身体数据…</p>;
}

export function useBodySave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(save: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await save();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试');
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

// Keep dialogs mounted until the server confirms a pending write or returns an error.
export const ignoreClose = () => {};
