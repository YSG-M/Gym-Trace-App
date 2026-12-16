# Feature: browse the exercise reference and add entries to the library

Status: **confirmed 2026-12-16, delivered and deployed (c62ff6eb) for the user's online check; not committed.** Follows Docs/features/exercise-reference.md
(the user changed decision 2 on 2026-12-16: the reference is now also browsable; entries join the library
only on a tap).

## Goal
The user wants to see the 89 translated wger exercises in 动作库 and pick the ones they want, without the
library list suddenly growing by 89.

## Behaviour
1. 动作库 toolbar gets a third link **参考动作** next to 新建自定义动作 / 博主收藏. It opens `/exercises/reference`.
2. The page shows a search box (Chinese name, alias, English name; same matching as the autofill) and the
   entries grouped by body part (胸/背/肩/手臂/腿臀/核心), collapsible like 动作库, open/closed state
   remembered separately from 动作库.
3. Each row: Chinese name, then muscles · equipment (· 计时), and on the right a button **加入**.
   Tapping the name opens a small inline view of the cues and the recommended sets (no separate page).
4. **加入** creates the exercise in one tap (same fields the autofill fills; equipment only when confirmed,
   otherwise empty). The row then shows **已加入 · 查看** (link to the new exercise). It appears in 动作库
   as a custom exercise (· 自定义), can be edited, archived, used in plans and workouts.
5. A row whose name or English name already exists in the library (not archived) shows **已在动作库 · 查看**
   instead of 加入, so nothing is added twice (this also covers the 33 built-in exercises' twins).
6. Attribution line at the bottom: 动作参考数据来自 wger（CC-BY-SA）, with link; licence and author of an
   entry are shown in its inline view.

## Not included
"Add all" in one tap; editing reference entries themselves; images/videos; bench exercises (bench not confirmed).
No backend or database change: 加入 uses the existing `POST /exercises`.

## Edge cases
- Offline before the data was loaded once → "动作参考加载失败，联网后再试" with a retry button.
- 加入 fails (offline, server error) → error under the row, button usable again; nothing half-added.
- Double tap on 加入 → button disabled while saving; one exercise only.
- Added exercise archived later → row shows 加入 again (archived ones do not count).

## Acceptance criteria
1. 动作库 → 参考动作 lists 89 entries in body-part groups; searching 引体 shows only matching rows. (e2e)
2. 加入 on 哑铃前蹲 creates one exercise with the reference fields; the row shows 已加入 · 查看; 动作库 count
   goes up by 1 and lists it under 腿臀 as 自定义. (e2e)
3. A reference entry whose name exists in the library shows 已在动作库 and no 加入 button. (e2e)
4. Tapping a name shows its cues, sets and licence/author. (e2e)
5. No horizontal scroll at 320 px; no request outside the app. (e2e)
6. `npm run check` and `npm run test:e2e` pass.

## Acceptance results (2026-12-16)
1–5 Pass — e2e `tests/e2e/exercise-reference.spec.ts` "参考动作 …" (320 px: groups, search 引体, details with
licence/author, 加入 creates exactly one custom exercise with the reference fields, reload shows 已在动作库,
listed under 腿臀 as 自定义, no request outside the app). Unit: `toExerciseInput` / `findInLibrary` in
`backend/test/exercise-reference.test.ts`.
6 Pass — `npm run check` (Vitest 127/127, build), `npm run test:e2e` 49/49.
Code: `frontend/src/pages/ReferencePage.tsx` (+ .module.css), route `/exercises/reference`, toolbar link in
ExercisesPage; `ExerciseGroups` takes `scope`/`label`; section scope `reference` in `lib/sectionState.ts`.
