import { useEffect, useState } from 'react';

type Props = {
  value: number | null;
  onChange: (v: number | null) => void;
  integer?: boolean;
  max?: number;
  label: string;
  className?: string;
  disabled?: boolean;
  min?: number; // S02: incline may be negative (decline); default 0
};

const parse = (s: string, integer: boolean, max: number, min = 0): number | null | undefined => {
  const t = s.trim().replace(',', '.');
  if (t === '') return null;
  const sign = min < 0 ? '-?' : '';
  if (!new RegExp(integer ? `^${sign}\\d{1,5}$` : `^${sign}\\d{1,4}(\\.\\d{0,3})?$`).test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
};

/** Numeric input with the phone number keyboard. Keeps the typed text (e.g. "2.") while it is still valid. */
export function NumberCell({ value, onChange, integer = false, max = 1000, label, className, disabled, min = 0 }: Props) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    const cur = parse(text, integer, max, min);
    if (cur !== value) setText(value === null ? '' : String(value));
    // Only react to outside changes of value.
  }, [value]);
  return (
    <input
      className={className}
      aria-label={label}
      aria-invalid={bad || undefined}
      inputMode={integer ? 'numeric' : 'decimal'}
      enterKeyHint="next"
      autoComplete="off"
      disabled={disabled}
      value={text}
      onFocus={(e) => {
        e.currentTarget.select();
        // Keep the field visible above the on-screen keyboard and the fixed bottom bar.
        const el = e.currentTarget;
        window.setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250);
      }}
      onChange={(e) => {
        setText(e.target.value);
        const v = parse(e.target.value, integer, max, min);
        setBad(v === undefined);
        if (v !== undefined) onChange(v);
      }}
    />
  );
}
