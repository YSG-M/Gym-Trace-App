import { describe, expect, it } from 'vitest';
import data from '../../frontend/src/data/exercise-reference.json';
import { fillFromReference, findInLibrary, matchRank, searchByName, toExerciseInput, type ReferenceFile } from '../../frontend/src/lib/exerciseReference';
import { EQUIPMENT } from '../src/training/catalog';
import { ExerciseInputSchema } from '../src/training/schemas';

// T-004 (Docs/features/exercise-reference.md): the wger-derived reference file is complete and every entry,
// once picked, makes a body the exercise API accepts; name matching for the new-exercise form.
// Lives with the backend tests because it checks the data against the API schema; the matcher is pure.

const file = data as ReferenceFile;
const rows = file.exercises;

describe('exercise reference data', () => {
  it('names its source and licence, and every entry has a licence and an author', () => {
    expect(file.source).toMatch(/wger/);
    expect(file.license).toMatch(/CC-BY-SA/);
    expect(rows.length).toBeGreaterThan(50);
    for (const r of rows) {
      expect(r.license, r.nameEn).toMatch(/^(CC-BY-SA [34]\.0|CC0 1\.0|CC-BY 4\.0)$/);
      expect(r.author.trim(), r.nameEn).not.toBe('');
    }
  });

  it('has unique ids and Chinese names', () => {
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    expect(new Set(rows.map((r) => r.name)).size).toBe(rows.length);
  });

  it('fills a form whose body passes ExerciseInputSchema, with known equipment codes', () => {
    const codes = new Set(EQUIPMENT.map((e) => e.code));
    for (const r of rows) {
      if (r.equipmentCode !== null) expect(codes.has(r.equipmentCode), `${r.nameEn}: ${r.equipmentCode}`).toBe(true);
      const parsed = ExerciseInputSchema.safeParse(toExerciseInput(r, codes));
      expect(parsed.success, `${r.nameEn}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
      expect(r.cues.length, r.nameEn).toBeGreaterThan(0);
    }
  });
});

describe('name matching and fill', () => {
  const lib = [
    { name: '哑铃侧平举', nameEn: 'Dumbbell Lateral Raise', aliases: ['侧平举'] },
    { name: '坐姿蹬腿', nameEn: 'Seated Leg Press', aliases: ['蹬腿'] },
  ];

  it('ranks exact before prefix before contains, over name, alias and English name', () => {
    expect(matchRank(lib[0], '侧平举')).toBe(0);
    expect(matchRank(lib[0], '哑铃')).toBe(1);
    expect(matchRank(lib[0], 'lateral')).toBe(2);
    expect(matchRank(lib[0], 'LATERAL raise')).toBe(2);
    expect(matchRank(lib[0], '深蹲')).toBeNull();
    expect(matchRank(lib[0], '  ')).toBeNull();
  });

  it('finds reference entries by Chinese name, alias and English name, at most 8', () => {
    expect(searchByName(rows, '腿举').map((r) => r.name)).toContain('蹬腿机提踵');
    expect(searchByName(rows, 'chin').map((r) => r.name)).toContain('反手引体向上');
    expect(searchByName(rows, '澳式引体')[0].name).toBe('反向划船');
    expect(searchByName(rows, '哑铃').length).toBe(8);
  });

  it('finds a library twin by Chinese or English name, ignoring archived ones', () => {
    const row = rows.find((r) => r.name === '哑铃前蹲')!;
    expect(findInLibrary(row, [{ name: '哑铃前蹲', nameEn: null }])).toBeTruthy();
    expect(findInLibrary(row, [{ name: '前蹲', nameEn: 'dumbbell front squat' }])).toBeTruthy();
    expect(findInLibrary(row, [{ name: '哑铃前蹲', nameEn: null, archived: true }])).toBeUndefined();
    expect(findInLibrary(row, [{ name: '哑铃深蹲', nameEn: 'Goblet Squat' }])).toBeUndefined();
  });

  it('builds a body without unconfirmed equipment', () => {
    const row = rows.find((r) => r.equipmentCode === 'dumbbells')!;
    expect(toExerciseInput(row, new Set()).equipmentCode).toBeNull();
    expect(toExerciseInput(row, new Set(['dumbbells'])).equipmentCode).toBe('dumbbells');
  });

  it('fills equipment only when it is confirmed, and reports the unconfirmed one', () => {
    const row = rows.find((r) => r.equipmentCode === 'lat_pulldown')!;
    const ok = fillFromReference(row, new Set(['lat_pulldown']));
    expect(ok.fill.equipmentCode).toBe('lat_pulldown');
    expect(ok.unconfirmedEquipment).toBeNull();
    const missing = fillFromReference(row, new Set());
    expect(missing.fill.equipmentCode).toBe('');
    expect(missing.unconfirmedEquipment).toBe('lat_pulldown');
  });
});
