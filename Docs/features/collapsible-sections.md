# Feature: body-part groups on 动作, collapsible plan days, remembered open/closed state

Status: **delivered 2026-12-16 (local), waiting for the user's check.** Confirmed by the user 2026-12-16 (defaults and search behaviour as proposed).

## Goal
The 动作 page should not show one long list: exercises are grouped by the main body part they train,
each group can be expanded or collapsed. On 计划 each day's section can be collapsed too. The
open/closed state of every group and day is remembered and restored on the next visit. No
"expand all / collapse all" button (user, 2026-12-16).

## Behaviour
1. **Body parts** (by the exercise's first primary muscle):
   胸 (胸, 上胸, 下胸) · 背 (背阔, 背, 斜方, 下背) · 肩 (肩前束, 肩中束, 肩后束, 肩) ·
   手臂 (二头, 三头, 前臂) · 腿臀 (股四头, 臀, 腘绳, 小腿, 内收, 外展) · 核心 (腹, 腹斜, 核心) ·
   其他 (anything not matched, e.g. a custom exercise with an unusual muscle name).
   Matching is by the muscle name containing one of the words above, so custom names like "胸大肌" still
   land in 胸. Groups show their count; empty groups are not shown.
2. Each group header is a button with the body part and count; tapping toggles the group.
3. **Search and filters**: while a search text or filter is active, every group that has a match
   is shown expanded (results are never hidden), without changing the remembered state; clearing the
   search restores it.
4. **Plan page**: each day section's header toggles the day's exercise list; the header row (name,
   move buttons, 设置) stays visible.
5. **Remembered state**: stored on this device (browser local storage), per group / per day id. A day
   that is deleted is simply forgotten; a new day or group uses the default.
6. **Default before anything is remembered**: 动作 groups collapsed; plan days expanded.

## Not included
Expand/collapse-all buttons, syncing the state across devices, regrouping by secondary muscles.

## Edge cases
- Local storage unavailable (private mode) or corrupt → defaults, no error shown.
- An exercise with several primary muscles is listed once, under its first one.

## Acceptance criteria
1. 动作 shows body-part headers with counts and no exercise rows until a group is opened (first visit). (Playwright)
2. Open 胸, reload → 胸 still open, others closed. (Playwright)
3. Search "下拉" → the 背 group shows 高位下拉 even if 背 was closed; clearing the search closes it again. (Playwright)
4. Collapse 推日 on 计划, reload → 推日 still collapsed, other days expanded. (Playwright)
5. `bodyPartOf` maps every built-in exercise to a part other than 其他. (unit-style check in Playwright or a pure test)
6. 320 / 390 px: no horizontal scroll on both pages. (Playwright)
7. `npm run check` and `npm run test:e2e` pass.

## Split
All by Claude on 2026-12-16 (user moved UI to Claude for that day): `lib/bodyParts.ts`,
`lib/sectionState.ts`, `components/ExerciseGroups.tsx`, `components/SectionToggle.tsx`, PlanPage day headers.
