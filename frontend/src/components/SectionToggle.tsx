import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import c from './Collapsible.module.css';

type Props = {
  open: boolean;
  onToggle: () => void;
  /** Accessible name of the button (e.g. "胸 3", "展开/收起 推日"). */
  label: string;
  controls?: string;
  disabled?: boolean;
  /** Visible content after the chevron. */
  children: ReactNode;
};

/** Header button of a collapsible section (Docs/features/collapsible-sections.md). */
export function SectionToggle({ open, onToggle, label, controls, disabled, children }: Props) {
  return (
    <button type="button" className={c.toggle} aria-expanded={open} aria-controls={controls} aria-label={label} disabled={disabled} onClick={onToggle}>
      <ChevronDown size={20} className={c.chevron} aria-hidden="true" />
      {children}
    </button>
  );
}
