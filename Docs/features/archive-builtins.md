# Feature: archive built-in exercises

Status: **chosen by the user 2026-12-16 (option 2 of 3: hide, not edit); user said "直接做吧，然后上线" — built
and deployed without a separate spec review.**

## Goal
Built-in exercises the user does not use can be removed from 动作库 the same way custom ones are (归档),
instead of only being able to create a custom copy.

## Behaviour
- Built-in detail page shows 归档 / 取消归档 (no 编辑). Note: 内置动作不能编辑，可以归档 …
- An archived built-in behaves exactly like an archived custom exercise: not in the list unless 含已归档,
  shown as 已归档, cannot be added to plans or chosen as a replacement, history and records stay.
  Plan rows that already use it stay and show as unavailable (as for unconfirmed equipment).
- 取消归档 restores it. Editing a built-in is still refused (422 `builtin`), also when sent with `archived`.

## Design
Built-ins are shared rows (user_id NULL), so the state is per user in a new table `exercise_hidden`
(migration 0009, unique user+exercise). `loadExercises` merges it into `archived_at`, so all existing archived
checks apply unchanged. Backup contract v6 adds `exercise_hidden` (only built-in ids allowed); v5 files are
upgraded with none hidden.

## Acceptance results (2026-12-16)
1. Archive hides from list / plans, unarchive restores — Vitest `backend/test/hidden-builtins.test.ts` (pass).
2. Built-in edit still refused — same file (pass).
3. Backup v6 round trip, v5 upgrade, bad reference refused — same file (pass).
4. UI flow 归档 → 含已归档 → 取消归档 — e2e `tests/e2e/archive-builtin.spec.ts` (pass).
