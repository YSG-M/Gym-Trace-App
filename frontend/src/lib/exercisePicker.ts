// Exercise picker logic (Docs/features/workout-feedback-2026-12-17.md F4). Pure, no I/O; the picker component
// (components/ExercisePicker.tsx) renders what pickerGroups returns.
import { useMemo, useState } from 'react';
import { groupByBodyPart } from './bodyParts';
import { matchRank } from './exerciseReference';

export type PickerExercise = {
  id: string;
  name: string;
  /** Built-in's own name while the user has renamed it (F3); searchable too. */
  originalName?: string | null;
  nameEn: string | null;
  aliases: string[];
  primaryMuscles: string[];
  available: boolean;
  archived: boolean;
  favorite?: boolean;
};

export type PickerGroup<T> = { key: string; label: string; items: T[] };

export const RECOMMENDED_GROUP = 'recommended';
export const RESULTS_GROUP = 'results';

const searchable = (x: PickerExercise) => ({ name: x.name, nameEn: x.nameEn, aliases: [...x.aliases, ...(x.originalName ? [x.originalName] : [])] });

/**
 * Groups for the picker. Only available, non-archived exercises other than `currentId` are offered.
 * No query: 「推荐替代」 (recommendedIds, in that order) first, then the rest by body part (favourites first in each).
 * With a query: one 「搜索结果」 group ranked exact → prefix → contains, recommended before others at equal rank.
 */
export function pickerGroups<T extends PickerExercise>(exercises: T[], query: string, recommendedIds: string[], currentId: string | null): PickerGroup<T>[] {
  const offered = exercises.filter((x) => x.available && !x.archived && x.id !== currentId);
  const recommended = new Set(recommendedIds);
  if (query.trim()) {
    const hits = offered
      .map((item) => ({ item, rank: matchRank(searchable(item), query) }))
      .filter((x): x is { item: T; rank: number } => x.rank !== null)
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          Number(recommended.has(b.item.id)) - Number(recommended.has(a.item.id)) ||
          a.item.name.length - b.item.name.length ||
          a.item.name.localeCompare(b.item.name, 'zh'),
      )
      .map((x) => x.item);
    return hits.length ? [{ key: RESULTS_GROUP, label: '搜索结果', items: hits }] : [];
  }
  const byId = new Map(offered.map((x) => [x.id, x]));
  const top = recommendedIds.map((id) => byId.get(id)).filter((x): x is T => !!x);
  const rest = offered.filter((x) => !recommended.has(x.id)).sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite));
  const groups: PickerGroup<T>[] = top.length ? [{ key: RECOMMENDED_GROUP, label: '推荐替代', items: top }] : [];
  return [...groups, ...groupByBodyPart(rest)];
}

/** State for one picker instance: the search text and the groups it yields. */
export function useExercisePicker<T extends PickerExercise>(exercises: T[], recommendedIds: string[], currentId: string | null) {
  const [query, setQuery] = useState('');
  const groups = useMemo(() => pickerGroups(exercises, query, recommendedIds, currentId), [exercises, query, recommendedIds, currentId]);
  const count = groups.reduce((n, g) => n + g.items.length, 0);
  return { query, setQuery, groups, count };
}
