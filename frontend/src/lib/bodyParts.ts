// Body-part groups for the 动作 page (Docs/features/collapsible-sections.md). Pure, no I/O.

export type BodyPart = 'chest' | 'back' | 'shoulders' | 'arms' | 'legs' | 'core' | 'other';

/** Display order and the words a muscle name is matched against (first match wins, in this order). */
export const BODY_PARTS: { key: BodyPart; label: string; words: string[] }[] = [
  { key: 'chest', label: '胸', words: ['胸'] },
  { key: 'back', label: '背', words: ['背', '斜方'] },
  { key: 'shoulders', label: '肩', words: ['肩'] },
  { key: 'arms', label: '手臂', words: ['二头', '三头', '前臂', '肱'] },
  { key: 'legs', label: '腿臀', words: ['股四头', '臀', '腘绳', '小腿', '内收', '外展', '腿'] },
  { key: 'core', label: '核心', words: ['腹', '核心'] },
  { key: 'other', label: '其他', words: [] },
];

/** The part of an exercise = the part of its first primary muscle; unmatched → 'other'. */
export function bodyPartOf(primaryMuscles: string[]): BodyPart {
  const m = primaryMuscles[0] ?? '';
  return BODY_PARTS.find((p) => p.words.some((w) => m.includes(w)))?.key ?? 'other';
}

/** Non-empty groups in display order; items keep their incoming order. */
export function groupByBodyPart<T extends { primaryMuscles: string[] }>(items: T[]): { key: BodyPart; label: string; items: T[] }[] {
  const by = new Map<BodyPart, T[]>();
  for (const it of items) {
    const k = bodyPartOf(it.primaryMuscles);
    by.set(k, [...(by.get(k) ?? []), it]);
  }
  return BODY_PARTS.filter((p) => by.has(p.key)).map((p) => ({ key: p.key, label: p.label, items: by.get(p.key)! }));
}
