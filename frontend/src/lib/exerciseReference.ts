// Exercise reference for name-based autofill in the new-exercise form (Docs/features/exercise-reference.md).
// Data: frontend/src/data/exercise-reference.json, built by scripts/wger-import.mjs from wger (CC-BY-SA / CC0).
// Pure apart from the lazy import; nothing is fetched from outside the app.
import type { Measure, WeightMode } from './training';

export type ReferenceExercise = {
  id: string;
  name: string;
  nameEn: string;
  aliases: string[];
  primaryMuscles: string[];
  secondaryMuscles: string[];
  equipmentCode: string | null;
  weightMode: WeightMode;
  multiplier: 1 | 2;
  measure: Measure;
  rec: { sets: number; min: number; max: number; restSec: number };
  cues: string[];
  license: string;
  author: string;
};
export type ReferenceFile = { source: string; license: string; exercises: ReferenceExercise[] };

/** Something that can be matched by name: a reference entry or an exercise already in the library. */
export type Named = { name: string; nameEn?: string | null; aliases: string[] };

export const REFERENCE_SOURCE_URL = 'https://wger.de';
export const MAX_SUGGESTIONS = 8;

let pending: Promise<ReferenceExercise[]> | null = null;
/** Loads the data file once, as its own chunk, the first time the form needs it. */
export function loadReference(): Promise<ReferenceExercise[]> {
  if (!pending) {
    const load = import('../data/exercise-reference.json').then((m) => (m.default as ReferenceFile).exercises);
    // A failed chunk load (offline before it was cached) is retried on the next call.
    load.catch(() => {
      if (pending === load) pending = null;
    });
    pending = load;
  }
  return pending;
}

/** Lower case, no spaces, hyphens or middle dots: "Pull-Ups" and "pull ups" both become "pullups". */
export const normalize = (s: string) => s.toLowerCase().replace(/[\s\-_·./]+/g, '');

/** 0 = exact, 1 = prefix, 2 = contains, null = no match; the best over name, aliases and English name. */
export function matchRank(item: Named, query: string): number | null {
  const q = normalize(query);
  if (!q) return null;
  let best: number | null = null;
  for (const text of [item.name, ...item.aliases, item.nameEn ?? '']) {
    const t = normalize(text);
    if (!t) continue;
    const r = t === q ? 0 : t.startsWith(q) ? 1 : t.includes(q) ? 2 : null;
    if (r !== null && (best === null || r < best)) best = r;
  }
  return best;
}

/** Items matching the query, best rank first, then shorter Chinese name, then name order. */
export function searchByName<T extends Named>(items: T[], query: string, limit = MAX_SUGGESTIONS): T[] {
  return items
    .map((item) => ({ item, rank: matchRank(item, query) }))
    .filter((x): x is { item: T; rank: number } => x.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name, 'zh'))
    .slice(0, limit)
    .map((x) => x.item);
}

/** Form values a pick fills in; equipment only when it is confirmed (available) on this account. */
export type ReferenceFill = {
  name: string;
  nameEn: string;
  aliases: string;
  primary: string;
  secondary: string;
  equipmentCode: string;
  weightMode: WeightMode;
  measure: Measure;
  multiplier: 1 | 2;
  cues: string;
  sets: number;
  min: number;
  max: number;
  rest: number;
};
/** Body for POST /exercises (ExerciseInput) when a reference entry is added to the library in one tap. */
export function toExerciseInput(r: ReferenceExercise, confirmedEquipment: ReadonlySet<string>) {
  const { fill } = fillFromReference(r, confirmedEquipment);
  return {
    name: fill.name,
    nameEn: fill.nameEn,
    aliases: r.aliases,
    primaryMuscles: r.primaryMuscles,
    secondaryMuscles: r.secondaryMuscles,
    equipmentCode: fill.equipmentCode || null,
    weightMode: fill.weightMode,
    measure: fill.measure,
    defaultLoadMultiplier: fill.weightMode === 'dumbbell_each' ? fill.multiplier : 1,
    cues: r.cues,
    mistakes: [],
    substitutes: [],
    rec: { ...r.rec },
  };
}

/** The library exercise (not archived) with the same Chinese or English name, if any. */
export function findInLibrary<T extends { name: string; nameEn?: string | null; archived?: boolean }>(r: ReferenceExercise, library: T[]): T | undefined {
  const zh = normalize(r.name);
  const en = normalize(r.nameEn);
  return library.find((e) => !e.archived && (normalize(e.name) === zh || (e.nameEn ? normalize(e.nameEn) === en : false)));
}

export function fillFromReference(r: ReferenceExercise, confirmedEquipment: ReadonlySet<string>): { fill: ReferenceFill; unconfirmedEquipment: string | null } {
  const confirmed = r.equipmentCode !== null && confirmedEquipment.has(r.equipmentCode);
  return {
    fill: {
      name: r.name,
      nameEn: r.nameEn,
      aliases: r.aliases.join('、'),
      primary: r.primaryMuscles.join('、'),
      secondary: r.secondaryMuscles.join('、'),
      equipmentCode: confirmed ? r.equipmentCode! : '',
      weightMode: r.weightMode,
      measure: r.measure,
      multiplier: r.multiplier,
      cues: r.cues.join('\n'),
      sets: r.rec.sets,
      min: r.rec.min,
      max: r.rec.max,
      rest: r.rec.restSec,
    },
    unconfirmedEquipment: r.equipmentCode !== null && !confirmed ? r.equipmentCode : null,
  };
}
