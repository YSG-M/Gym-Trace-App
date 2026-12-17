# Feature: workout feedback 2026-12-17 (4 items)

Status: **confirmed by the user 2026-12-17 ("开始做"); implemented, local checks pass (Vitest 144/144, e2e 55/55); F3 visual acceptance PASS by Codex (H08, 320/390). Not deployed (needs migration 0010 on remote).**

Four independent changes. Each lives in its owning module and can ship or be reverted on its own.

## F1. 上次 column: numbers only
**Goal**: the 上次 column is read at a glance mid-set; units add noise and make it wrap ("10档 / ×9").

**Behaviour**: the 上次 cell shows `load×reps` with bare numbers for every weight mode:
machine level `8×9`, kg `40×9`, dumbbell each `5×9`, assisted `20×8`, bodyweight without extra `0×10`,
bodyweight +5 kg `5×10`. Timed exercises: `load·秒数` stays as today but with the same bare load (`0·45秒`).
Missing values stay `—` (`—×9`).

**Scope**: only the 上次 cell in the live workout. Not included: history detail, suggestions, progress pages
(they keep units).

**Owner**: `frontend/src/lib/training.ts` (new `fmtPrevShort`), call site in `ExerciseBlock.tsx`.

## F2. 复制上组 copies into the current set
**Goal**: one tap repeats the last set's numbers for the set about to be done.

**Behaviour**:
1. Source = the most recently completed set of this exercise (by completion time); if none is completed,
   the last set above the current set that has a load or count filled in.
2. Target = the current (highlighted) set; if the exercise has no current set, the first not-completed set.
3. Load and count of the target are overwritten with the source's values (other fields unchanged).
4. Nothing to copy (no source, or no target) → a hint under the table: 「还没有可复制的组」/「没有待完成的组」.
   The button never does nothing silently.

**Edge cases**: source == target → hint 「还没有可复制的组」; skipped sets are never a target; warm-up sets can be
a source only if no working set qualifies.

**Owner**: pure function `copyLastSet(exercise, currentSetId)` in `frontend/src/lib/` (unit tested),
wired in `ExerciseBlock.tsx`.

## F3. Rename built-in exercises (name only)
**Goal**: the user can use their own name for any exercise, built-in or custom.

**Behaviour**:
- Built-in detail page gets 改名 (only the name). Save → the new name shows everywhere the exercise is shown
  from now on: 动作库, plans, new workouts, pickers, search, progress.
- Under the title: 「原名：固定器械坐姿推胸」 while a custom name is set. 恢复原名 removes the custom name.
- Search matches both the custom name and the original name.
- Past workouts keep the name they were recorded with (existing snapshot rule).
- Custom exercises keep their full 编辑 form as today.

**Edge cases**: empty / whitespace → 「请填写名称」; >30 chars refused (same limit as custom); a name equal to
another exercise's current name → refused 「已有同名动作」; renaming back to the original = 恢复原名.

**Design**: built-ins are shared rows, so the name is per user in a new table `exercise_names`
(user_id, exercise_id, name, updated_at; unique user+exercise) — migration **0010**, same pattern as
`exercise_hidden` (0009). `loadExercises` merges it, API returns `name` (effective) and `originalName`
(built-ins only, when renamed). Backup contract **v7** adds `exercise_names`; v6 files upgrade with none.
PATCH `/exercises/:id` accepts `name` for built-ins (null = restore); other fields still 422 `builtin`.

## F4. Replace with any exercise + searchable picker
**Goal**: any plan row can switch to any available exercise, and finding one among 100+ is quick.

**Behaviour**:
- Plan 编辑 → 动作 opens a picker: search box (name, original name, aliases, English name), results grouped by
  body part, 「推荐替代」 group (the slot's preset alternatives) on top. Unavailable ones (equipment not
  confirmed, archived) are not offered.
- Server accepts any available, non-archived exercise for template slots too (removes the
  `not_allowed` restriction at `backend/src/training/service.ts:535`).
- The same picker replaces the 替换动作 dropdown in the live workout ⋯ menu (same rules as today: not after a
  completed set).

**Owner**: logic hook/component props by Claude (`frontend/src/lib/exercisePicker.ts`: filtering, grouping,
ranking — unit tested); picker visual/markup by Codex via `Docs/ui-handoff.md` H07.

## Acceptance criteria
1. F1: Vitest — `fmtPrevShort` gives `8×9`, `5×9`, `20×8`, `0×10`, `5×10`, `—×9` for the six modes; e2e on a
   level machine shows `8×9` in the 上次 cell.
2. F2: Vitest — the rules in F2 (completed source wins, fallback above, overwrite current, hint cases).
   e2e: all four sets pre-filled with 4/15, complete set 1 at 5/12, tap 复制上组 → set 2 shows 5/12.
3. F2: e2e — fresh exercise with no values, tap 复制上组 → hint 「还没有可复制的组」 visible.
4. F3: Vitest — rename built-in, list shows new name + originalName; restore; empty/too long/duplicate refused;
   other fields on a built-in still 422; another user is unaffected.
5. F3: Vitest — backup v7 round trip with a renamed built-in; v6 import upgrades.
6. F3: e2e — rename 固定器械坐姿推胸 → detail shows new name and 原名; new workout uses the new name;
   search by original name finds it.
7. F4: Vitest — template slot accepts any available exercise; archived / unavailable still refused.
8. F4: Vitest — picker logic: search hits name/original/alias/English, grouping, alternatives first.
9. F4: e2e — plan row from a template switches to an exercise outside its alternatives via search; live
   workout replace uses the same picker. Codex confirms visual acceptance.
10. `npm run check` and `npm run test:e2e` pass.

## Rollout
Remote migration 0010 runs only after a verified D1 backup and the user's go-ahead, like 0009.

## Open questions
None (answered 2026-12-17).
