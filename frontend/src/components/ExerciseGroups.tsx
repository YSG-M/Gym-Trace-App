import type { ReactNode } from 'react';
import { groupByBodyPart } from '../lib/bodyParts';
import { useSectionState, type SectionScope } from '../lib/sectionState';
import c from './Collapsible.module.css';
import { SectionToggle } from './SectionToggle';
import s from './ExerciseGroups.module.css';

type Props<T> = {
  items: T[];
  /** Must return the row's own <li> with a key. */
  renderItem: (item: T) => ReactNode;
  /** Search or filter active: groups with matches are shown open, the remembered state is kept. */
  searching: boolean;
  listClassName: string;
  /** Remembered open/closed state key (default 'exercises' = 动作库). */
  scope?: SectionScope;
  /** Accessible name of the whole list (default 动作列表). */
  label?: string;
};

/** 动作 library grouped by body part (Docs/features/collapsible-sections.md); closed by default, state remembered. */
export function ExerciseGroups<T extends { id: string; primaryMuscles: string[] }>({ items, searching, listClassName, renderItem, scope = 'exercises', label = '动作列表' }: Props<T>) {
  const { isOpen, toggle } = useSectionState(scope, false);
  return (
    <div className={s.groups} role="group" aria-label={label}>
      {groupByBodyPart(items).map((g) => {
        const open = searching || isOpen(g.key);
        const listId = `${scope}-part-${g.key}`;
        return (
          <section key={g.key} className={s.group} aria-label={g.label} data-testid="body-part-group" data-part={g.key}>
            <h2 className={s.heading}>
              <SectionToggle open={open} onToggle={() => toggle(g.key)} label={`${g.label} ${g.items.length}`} controls={listId} disabled={searching}>
                <span>{g.label}</span>
                <span className={c.count} aria-hidden="true">
                  {g.items.length}
                </span>
              </SectionToggle>
            </h2>
            {open ? (
              <ul id={listId} className={listClassName} aria-label={`${g.label} 动作`}>
                {g.items.map(renderItem)}
              </ul>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
