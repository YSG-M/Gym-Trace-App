// Remembered open/closed state of collapsible sections, per page scope, on this device
// (Docs/features/collapsible-sections.md). Not synced: it is a view preference, not data.
import { useCallback, useState } from 'react';

export type SectionScope = 'exercises' | 'plan' | 'reference';
const key = (scope: SectionScope) => `replog.sections.v1.${scope}`;

function load(scope: SectionScope): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(key(scope));
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([, b]) => typeof b === 'boolean')) as Record<string, boolean>;
  } catch {
    return {}; // storage blocked or corrupt: the spec says fall back to the defaults silently
  }
}

function save(scope: SectionScope, state: Record<string, boolean>) {
  try {
    localStorage.setItem(key(scope), JSON.stringify(state));
  } catch {
    // storage full or blocked: the toggle still works for this visit (spec: no error shown)
  }
}

/** `isOpen(id)` uses the remembered value or `defaultOpen`; `toggle(id)` flips and remembers it. */
export function useSectionState(scope: SectionScope, defaultOpen: boolean) {
  const [state, setState] = useState(() => load(scope));
  const isOpen = useCallback((id: string) => state[id] ?? defaultOpen, [state, defaultOpen]);
  const toggle = useCallback(
    (id: string) =>
      setState((s) => {
        const next = { ...s, [id]: !(s[id] ?? defaultOpen) };
        save(scope, next);
        return next;
      }),
    [scope, defaultOpen],
  );
  return { isOpen, toggle };
}
