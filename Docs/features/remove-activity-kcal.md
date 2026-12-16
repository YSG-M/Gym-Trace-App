# Feature: remove activity kcal

Status: **delivered 2026-12-16 (local), waiting for the user's check; not deployed.** Changes the delivered
`Docs/features/body-metrics.md` (weight and height stay).

## Goal
The user does not want to type activity kcal by hand and the app cannot sync it automatically, so the
activity-kcal estimate, the daily override and their display go away. Weight and height stay.

## User decisions (2026-12-16)
- Remove the home activity card, the progress kcal bars and the override API.
- Stored daily overrides: **delete** them (migration drops the table; backup format bumps).
- Cardio "器械显示热量" input: **remove from the form**.

## Behaviour after the change
1. Home: only the weight card remains (same content as today).
2. Progress → 身体: weight chart only; the activity kcal bar chart is gone.
3. Cardio form (live timer, back-fill, edit): no 器械显示热量 field.
4. Settings 显示身体数据 still hides/shows the weight card and the 身体 tab.

## Data
- Migration 0008 drops `daily_activity_overrides`. A remote backup is taken before applying it.
- Backup schema v4 → v5: the overrides section is removed; restoring a v4 file ignores its
  overrides and restores everything else.
- `cardio_sessions.device_kcal`: **kept (user 2026-12-16)** — keep the column and the values already
  saved (they are part of past cardio records and still show in the cardio detail page and the cardio
  CSV); only new records stop asking for it. Dropping it would delete that history.

## Not included
Any new calorie feature, steps, food logging.

## Edge cases
- Old v4 backup with overrides → restores without error, overrides discarded.
- Old v3 backup → still restores.
- API calls to the removed endpoints → 404 like any unknown route.

## Acceptance criteria
1. Home with body data on shows the weight card and no activity card. (Playwright)
2. Progress 身体 shows the weight chart and no kcal chart. (Playwright)
3. Cardio form shows no 器械显示热量 field; saving a cardio session still works. (Playwright)
4. `GET /api/v1/body/summary` has no `activity` field; the override routes return 404. (API test)
5. Restoring a v4 backup containing overrides succeeds and keeps weights/height. (API test)
6. Migration 0008 applies locally and remotely; remote backup taken first. (command output)
7. `npm run check` and `npm run test:e2e` pass.

## Split
Claude: backend, migration, backup, `lib/body.ts`, `lib/cardio.ts`, tests, removing the kcal
components' use from pages. Codex: any layout cleanup that the removed card/chart leaves behind
(H04 in `Docs/ui-handoff.md`).
