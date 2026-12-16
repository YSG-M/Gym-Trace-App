# Feature: S07 double-progression suggestions

Status: **delivered 2026-12-16 (local), waiting for the user's check; not deployed.** Source rules:
`Docs/Project Architecture Design/docs/stages/S07.md` (section 双进阶). Body data of S07 is already
covered by height + weight (`Docs/features/body-metrics.md`); waist, sleep and fatigue notes are
**not** done (user 2026-12-16: height and weight are enough).

## Goal
During a workout the app shows, next to each exercise, a conservative and explained suggestion:
keep the load and add reps, or add the smallest increment, based on the last full workout of the
same exercise.

## User decisions (2026-12-16)
- Effort check: **one tap per exercise** after its last set: 轻松 / 正好 / 吃力 / 有不适.
- Increments: **defaults, editable per equipment**: level scale +1 档, kg-labelled machine/cable
  +5 kg, dumbbells +2 kg per dumbbell; other external loads (barbell etc.) +2.5 kg.

## Behaviour
1. **Effort check**: when every working set of an exercise in the draft is completed or skipped,
   a one-line choice appears under it: 轻松 / 正好 / 吃力 / 有不适. Optional; can be changed until the
   workout is finished. Stored per workout exercise.
2. **Suggestion** (computed on read, never stored), shown in one line near "上次" for each exercise
   in a new draft. Reference = the most recent **finished** workout with the same comparison key
   (same exercise, equipment, load mode) and the same target sets and rep range.
   - All target working sets done with the **same load**, each at or above the rep max (unilateral:
     both sides), and effort 轻松 or 正好 → **加重**: "上次 4×12 @ 30 kg 都到上限 → 建议 32 kg".
   - Same, but no effort check recorded → "达到次数目标，先确认余力与动作质量", no new load.
   - Effort 吃力 → "保持 30 kg，继续加次数".
   - Effort 有不适 → "上次有不适：先检查技术或减轻重量", no increase.
   - Not all sets at the rep max → "保持 30 kg，先把每组做到 12 次".
   - Missing sets, mixed loads, changed equipment or target → no suggestion.
   - Any target set of the last workout below the rep min → "低于下限：检查技术、负重或回退" (implementation
     2026-12-16: applies whether or not the load was just increased; a below-min result never gets an increase).
   - Bodyweight, assisted and timed exercises → no load suggestion.
3. **Adopt**: button 采用 fills the suggested load into the **not yet completed** working sets of the
   current draft only. 忽略 hides it for this workout. History is never changed.
4. **Equipment increment**: Plan → 器械设置 gets one field per equipment: 最小加重 (kg or 档).
   Defaults as above; empty = no increase suggestion for that equipment ("档位未知，不猜").
5. **Switch**: Settings → 显示加重建议 (default on). Off hides suggestions and the effort check.

## Data
- Migration `0008_s07_progression_drop_kcal.sql` (shared with the kcal removal):
  `workout_exercises.effort` (text, null | easy | ok | hard | discomfort);
  `equipment_profiles.increment_g` (integer grams, null) and `increment_level` (integer, null);
  `user_settings.show_progression` (boolean, default true).
- Backup contract bumped (together with the kcal removal → v5), upgrade step from v4.
- Rules live in a pure module `backend/src/training/progression.ts` (no I/O), unit-tested; the
  reference loading is `backend/src/training/suggestions.ts`; `GET /workouts/{id}` returns
  `suggestions` (drafts only). Setting: `GET/PUT /settings/progression`. Equipment PATCH accepts
  `incrementKg` / `incrementLevel`.

## Not included
Automatic load changes, weekly forced increases, deload/periodisation, AI coach, health diagnosis,
per-set RIR entry (existing set fields stay as they are), waist, sleep/fatigue notes.

## Acceptance criteria (from the S07 gate)
1. Target 4×8–12, last time 30 kg × 12/12/12/12, effort 正好, increment 2.5 kg → 建议 32.5 kg. (Vitest)
2. 12/12/11/12, a missing set, mixed loads, different equipment, or one side short → no increase. (Vitest)
3. No effort check → "先确认余力与动作质量"; 有不适 → no increase. (Vitest)
4. Increment empty → no increase suggestion. (Vitest)
5. 采用 changes only uncompleted sets of the current draft; finished history unchanged. (Playwright)
6. 忽略 and the settings switch hide the suggestion; 320 / 390 px no horizontal scroll. (Playwright)
7. Backup round-trip keeps effort and increments; a v4 backup restores. (API test)
8. `npm run check` and `npm run test:e2e` pass.

## Split
Claude: rules, migration, API, backup, `lib/` calls, tests. Codex: the suggestion line, the effort
choice and the increment field markup/styles (handoff H05).

## Open questions
None beyond the user's confirmation of this spec.
