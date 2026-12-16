# Feature: exercise reference from wger + name-based autofill

Status: **open questions answered by the user 2026-12-16; to start after S07 is delivered.**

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

## Proposed behaviour (to confirm)
1. A one-off script (`scripts/wger-import.mjs`, run by Claude, not at runtime) reads the wger
   fixtures, keeps the selected subset, maps muscles and equipment to RepLog names, and writes a
   reviewed data file `backend/src/training/reference.json` with Chinese names, aliases (English name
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
