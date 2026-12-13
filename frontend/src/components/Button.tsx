import type { ButtonHTMLAttributes } from 'react';
import styles from './Button.module.css';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger';
  loading?: boolean;
  block?: boolean;
};

export function Button({ variant = 'primary', loading, block, className, disabled, children, ...rest }: Props) {
  const cls = [styles.btn, styles[variant], block ? styles.block : '', className ?? ''].join(' ');
  return (
    <button className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {children}
    </button>
  );
}
