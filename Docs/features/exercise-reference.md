# Feature: exercise reference from wger + name-based autofill

Status: **delivered for review 2026-12-16** (not deployed, not committed). As built: see "Delivered" at the end.

## Goal
When the user creates a custom exercise, typing a name should find matching exercises and fill the
form (muscles, equipment, load mode, recommendation, cues) so nothing has to be typed by hand.

## Source data (checked 2026-12-16 in the wger repository fixtures, read-only copy)
- wger (https://wger.de, https://github.com/wger-project/wger) ships 872 exercises: every one has an
  English name, 48 have a Simplified Chinese name, 681 have an English description of > 80 chars.
- Licences: exercises CC-BY-SA 4 (719), CC-BY-SA 3 (133), CC0 (20); per-entry author in
  `license_author`. Software is AGPL; **no wger code is used**, only data.
- Equipment in wger: barbell, SZ-bar, dumbbell, mat, Swiss ball, pull-up bar, bodyweight, bench,
  incline bench, kettlebell, band, cable machine. There is no "machine" equipment; machine exercises
  are found by name (57 candidates such as Leg Press, Leg Curl, Lat Pull Down, Leverage Machine Chest
  Press). With the user's equipment (dumbbells, cables, pull-up bar, bodyweight, bench) about 330
  exercises are usable, plus the machine ones.

## Behaviour (confirmed 2026-12-16; deviations listed under "Delivered")
1. A one-off script (`scripts/wger-import.mjs`, run by Claude, not at runtime) reads the wger
   fixtures, keeps the selected subset, maps muscles and equipment to RepLog names, and writes a
   reviewed data file `frontend/src/data/exercise-reference.json` (lazy-loaded chunk) with Chinese names, aliases (English name
   kept as alias), muscles, equipment code, load mode, measure, and up to 5 Chinese cues, plus each
   entry's licence and author.
2. New exercise form: typing in 名称 shows up to 8 matches from the built-in library **and** the
   reference (Chinese name, alias, English name; prefix and contains match). Picking one fills every
   field; the user can edit before 保存. Nothing is filled without a pick.
3. Equipment mapping: only to equipment the user has confirmed; otherwise the field stays 徒手 and a
   note says which equipment the source assumed.
4. Attribution: under the form "动作数据来自 wger（CC-BY-SA）" with a link; the data file carries the
   licence notice (share-alike applies to that file).
5. No runtime call to wger: works offline, nothing about the user is sent anywhere.

## Not included
Images/videos from wger, the wger API at runtime, nutrition, adding all 872 to the visible library.

## User decisions (2026-12-16)
1. Import only exercises the user can do with their equipment (dumbbells, cables, pull-up bar,
   bodyweight; bench ones only if the bench is confirmed) plus the machine exercises found by name.
2. Autofill only: the entries appear as suggestions in the new-exercise form; the 动作 library list
   does not grow.
3. Cues: translate the wger descriptions into up to 5 short Chinese cues per exercise (reviewed).

## Acceptance criteria (draft)
1. Typing 侧平举 / lateral / 腿举 in 名称 lists matching entries within 200 ms on a phone. (Playwright)
2. Picking an entry fills 名称, 别名, 主要/次要肌群, 器械 (only confirmed), 负重口径, 记录方式, 建议组次, 要点. (Playwright)
3. The data file has a licence and author for every entry; the form shows the wger attribution. (unit test + manual)
4. No request leaves the app during search. (Playwright network check)
5. `npm run check` and `npm run test:e2e` pass.

## Delivered (2026-12-16)
- **Data**: 89 hand-picked wger exercises (of 347 extracted), translated in `scripts/wger/zh.json`
  (keyed by wger uuid; may correct muscles, equipment, load mode, dumbbell count, timed measure because
  wger has one "shoulders" muscle id and sparse equipment tags). Left out: duplicates of built-in exercises
  (they are found as library matches instead), stretches/foam rolling/mobility, entries whose source text is
  not English or is too vague, gear the user does not have (TRX, bands, barbell, Smith/hack machines, dip bars,
  ab wheel, machines other than the user's), and exercises that need a bench (bench not confirmed). Bench
  exercises can be added later once the bench is confirmed. Cues are short Chinese cues written per exercise,
  checked against the wger description.
- **Form**: new-exercise form only. The 名称 field lists up to 8 suggestions: up to 3 exercises already in the
  library (link "动作库已有 · 查看", no fill, avoids duplicates) and reference matches (exact > prefix >
  contains over Chinese name, aliases, English name). A pick fills name, English name, aliases, muscles,
  equipment (only if confirmed; otherwise left empty with a note naming the source equipment), record type,
  load mode, dumbbell count, sets/reps/rest and cues; 常见错误 is kept. A status line names the wger entry,
  its licence and author; the attribution line with a link to wger.de sits above 保存.
- **Code**: `frontend/src/lib/exerciseReference.ts` (lazy load, matching, fill),
  `frontend/src/components/ExerciseNameSuggest.tsx` (+ .module.css), `frontend/src/pages/ExerciseFormPage.tsx`
  (split out of ExercisesPage.tsx, helpers in `exerciseShared.tsx`).

## Acceptance results (2026-12-16)
1. Pass — e2e `tests/e2e/exercise-reference.spec.ts`: 侧平举 / lateral → built-in link, 腿举 → 蹬腿机提踵;
   warm search shows results < 200 ms in desktop Chromium at 320 px. A real phone is not measured.
2. Pass — same spec: picking 哑铃前蹲 fills every listed field (dumbbells confirmed); 靠墙静蹲 switches to 计时.
3. Pass — Vitest `backend/test/exercise-reference.test.ts`: licence + author on every entry, every pick makes a
   body that `ExerciseInputSchema` accepts with known equipment codes; attribution checked in e2e and screenshots.
4. Pass — e2e records every request during search: none outside the app origin.
5. Pass — `npm run check` (Vitest 125/125, build ok), `npm run test:e2e` 47/47.
