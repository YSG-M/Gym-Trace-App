// One-off import of the wger exercise data (CC-BY-SA / CC0) into RepLog's autofill reference.
// Spec: Docs/features/exercise-reference.md. Not used at runtime; nothing is fetched from wger by the app.
//
//   node scripts/wger-import.mjs extract <wger>/wger/exercises/fixtures <wger>/wger/core/fixtures <out.json>
//       → the selected exercises in English (name, description text, muscles, equipment, licence), for translating
//   node scripts/wger-import.mjs build <out.json> scripts/wger/zh.json frontend/src/data/exercise-reference.json
//       → merges the reviewed Chinese names and cues (zh.json, keyed by wger uuid) into the app's data file;
//         entries without a translation are left out.
// Input files are read as JSON only; paths come from the command line of whoever runs the script.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

// wger ids → RepLog names (fixtures: exercises/fixtures/muscles.json, equipment.json).
const MUSCLE_ZH = {
  1: '二头', 2: '肩前束', 3: '前锯', 4: '胸', 5: '三头', 6: '腹', 7: '小腿', 8: '臀',
  9: '斜方', 10: '股四头', 11: '腘绳', 12: '背阔', 13: '肱肌', 14: '腹斜', 15: '小腿', 16: '下背',
};
const EQ = { BARBELL: 1, SZ: 2, DUMBBELL: 3, MAT: 4, BALL: 5, PULLUP: 6, BODYWEIGHT: 7, BENCH: 8, INCLINE: 9, KETTLEBELL: 10, BAND: 11, CABLE: 12 };
/** Equipment the user has (bench excluded until confirmed); see the spec's user decisions. */
const USABLE = new Set([EQ.DUMBBELL, EQ.CABLE, EQ.PULLUP, EQ.BODYWEIGHT, EQ.MAT]);
const NOT_OWNED = new Set([EQ.BARBELL, EQ.SZ, EQ.KETTLEBELL, EQ.BAND, EQ.BALL]);
const CARDIO_CATEGORY = 15;
const MACHINE = /machine|leg press|pec deck|butterfly|lat pull|pulldown|pull down|seated row|leg curl|leg extension|chest press/i;
const LICENSE = { 1: 'CC-BY-SA 3.0', 2: 'CC-BY-SA 4.0', 3: 'CC0 1.0', 4: 'CC-BY 4.0' };

/** RepLog equipment code for a wger exercise (only codes RepLog seeds; null = 徒手 / unknown). */
function equipmentCode(name, eqs) {
  const n = name.toLowerCase();
  if (/leg press/.test(n)) return 'leg_press';
  if (/leg curl/.test(n)) return 'leg_curl';
  if (/leg extension/.test(n)) return 'leg_extension';
  if (/pec deck|butterfly/.test(n)) return 'pec_deck';
  if (/chest press/.test(n)) return 'chest_press_machine';
  if (/lat pull|pulldown|pull down/.test(n)) return 'lat_pulldown';
  if (/seated row|cable row/.test(n)) return 'seated_row';
  if (eqs.includes(EQ.DUMBBELL)) return 'dumbbells';
  if (eqs.includes(EQ.PULLUP)) return 'pull_up_bar';
  if (eqs.includes(EQ.CABLE)) return 'low_pulley';
  return null;
}

function weightMode(code, eqs) {
  if (code === 'dumbbells') return 'dumbbell_each';
  if (code && code !== 'pull_up_bar') return 'machine_display';
  if (eqs.length === 0 || eqs.every((e) => e === EQ.BODYWEIGHT || e === EQ.MAT || e === EQ.PULLUP)) return 'bodyweight';
  return 'external_total';
}

const text = (html) => (html ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

function extract(exDir, coreDir, out) {
  const base = readJson(join(exDir, 'exercise-base-data.json'));
  const all = readJson(join(exDir, 'translations.json'));
  const langs = new Map(readJson(join(coreDir, 'languages.json')).map((l) => [l.pk, l.fields.short_name]));
  const tr = all.filter((x) => x.model === 'exercises.translation');
  const en = new Map(tr.filter((x) => langs.get(x.fields.language) === 'en').map((x) => [x.fields.exercise, x.fields]));
  const zh = new Map(tr.filter((x) => langs.get(x.fields.language) === 'zh').map((x) => [x.fields.exercise, x.fields.name]));
  const enIds = new Set([...en.values()].map((t) => t.uuid));
  const aliases = new Map();
  for (const a of all.filter((x) => x.model === 'exercises.alias')) {
    const t = tr.find((x) => x.pk === a.fields.translation);
    if (t && enIds.has(t.fields.uuid)) aliases.set(t.fields.exercise, [...(aliases.get(t.fields.exercise) ?? []), a.fields.alias]);
  }
  const picked = [];
  for (const x of base) {
    const f = x.fields;
    const t = en.get(x.pk);
    if (!t || f.category === CARDIO_CATEGORY || f.muscles.length === 0) continue;
    const name = t.name.trim();
    const eqs = f.equipment;
    const usable = (eqs.length > 0 && eqs.every((e) => USABLE.has(e))) || (MACHINE.test(name) && !eqs.some((e) => NOT_OWNED.has(e)));
    if (!usable) continue;
    const code = equipmentCode(name, eqs);
    picked.push({
      uuid: f.uuid,
      nameEn: name,
      nameZhWger: zh.get(x.pk) ?? null,
      aliasesEn: aliases.get(x.pk) ?? [],
      description: text(t.description).slice(0, 1200),
      primaryMuscles: [...new Set(f.muscles.map((m) => MUSCLE_ZH[m]).filter(Boolean))],
      secondaryMuscles: [...new Set(f.muscles_secondary.map((m) => MUSCLE_ZH[m]).filter(Boolean))],
      equipmentCode: code,
      weightMode: weightMode(code, eqs),
      license: LICENSE[f.license] ?? `wger licence ${f.license}`,
      author: (f.license_author || t.license_author || 'wger.de').trim(),
    });
  }
  picked.sort((a, b) => a.nameEn.localeCompare(b.nameEn));
  writeFileSync(out, JSON.stringify(picked, null, 1) + '\n');
  console.log(`extracted ${picked.length} exercises → ${out}`);
}

/** Default recommendation: timed holds 3×30–60 s, core 3×12–20, the rest 3×8–12 (compound) or 3×10–15. */
function rec(e, measure) {
  if (measure === 'duration') return { sets: 3, min: 30, max: 60, restSec: 60 };
  if (e.primaryMuscles[0] === '腹' || e.primaryMuscles[0] === '腹斜') return { sets: 3, min: 12, max: 20, restSec: 60 };
  const compound = e.primaryMuscles.length + e.secondaryMuscles.length >= 3;
  return compound ? { sets: 3, min: 8, max: 12, restSec: 90 } : { sets: 3, min: 10, max: 15, restSec: 60 };
}

/** Default dumbbells per set: one for single-arm/single-dumbbell names, otherwise one per hand. */
const ONE_DUMBBELL = /single|one[- ]arm|unilateral|goblet|concentration|kickback/i;

// zh.json entries may correct the wger data: primaryMuscles, secondaryMuscles (wger uses one "shoulders"
// id for all delts), equipmentCode (null = 徒手), weightMode, multiplier (1|2), measure ('duration').
// Limits match the exercise form (ExerciseInputSchema): aliases ≤ 5 × 20 chars, nameEn ≤ 60, cues ≤ 5 × 80.
function build(src, zhPath, out) {
  const source = readJson(src);
  const zh = readJson(zhPath);
  const rows = [];
  for (const e of source) {
    const t = zh[e.uuid];
    if (!t) continue;
    const measure = t.measure === 'duration' ? 'duration' : 'reps';
    const primaryMuscles = t.primaryMuscles ?? e.primaryMuscles;
    const secondaryMuscles = (t.secondaryMuscles ?? e.secondaryMuscles).filter((m) => !primaryMuscles.includes(m));
    const equipmentCode = 'equipmentCode' in t ? t.equipmentCode : e.equipmentCode;
    const weightMode = t.weightMode ?? e.weightMode;
    const aliases = [...new Set([...(t.aliases ?? []), ...e.aliasesEn])].filter((a) => a !== t.name && a.length <= 20).slice(0, 5);
    rows.push({
      id: e.uuid,
      name: t.name,
      nameEn: e.nameEn.slice(0, 60),
      aliases,
      primaryMuscles,
      secondaryMuscles,
      equipmentCode,
      weightMode,
      multiplier: weightMode === 'dumbbell_each' ? (t.multiplier ?? (ONE_DUMBBELL.test(e.nameEn) ? 1 : 2)) : 1,
      measure,
      rec: rec({ primaryMuscles, secondaryMuscles }, measure),
      cues: (t.cues ?? []).slice(0, 5),
      license: e.license,
      author: e.author,
    });
  }
  const file = {
    source: 'wger Workout Manager exercise data (https://wger.de, https://github.com/wger-project/wger)',
    license:
      'Entries keep their wger licence (CC-BY-SA 3.0/4.0 or CC0) and author; translated names and cues are derived work under the same licence (share-alike).',
    exercises: rows,
  };
  writeFileSync(out, JSON.stringify(file) + '\n');
  console.log(`built ${rows.length} of ${source.length} → ${out}`);
}

const [mode, ...args] = process.argv.slice(2);
if (mode === 'extract' && args.length === 3) extract(...args);
else if (mode === 'build' && args.length === 3) build(...args);
else {
  console.error('usage: wger-import.mjs extract <exercises-fixtures> <core-fixtures> <out.json> | build <source.json> <zh.json> <out.json>');
  process.exit(2);
}
