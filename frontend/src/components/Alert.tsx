import { AlertCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './Alert.module.css';

/** Error message with an icon (state is not conveyed by colour alone). */
export function Alert({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className={styles.alert} role="alert">
      <AlertCircle size={18} aria-hidden="true" className={styles.icon} />
      <div className={styles.body}>{children}</div>
      {action}
    </div>
  );
}
