import { useEffect, useState } from 'react';
import { applyUpdate, onUpdateReady } from '../lib/pwa';
import { Button } from './Button';
import styles from './UpdatePrompt.module.css';

/** Shown only inside the main shell (never on the workout / cardio screens), and only switches on a tap. */
export function UpdatePrompt() {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => onUpdateReady(setReady), []);
  if (!ready) return null;
  return (
    <div className={styles.bar} role="status" data-testid="update-prompt">
      <span>新版本已就绪。本机草稿已保存，更新不会丢失数据。</span>
      <Button
        variant="secondary"
        loading={busy}
        onClick={() => {
          setBusy(true);
          applyUpdate();
        }}
      >
        更新
      </Button>
    </div>
  );
}
