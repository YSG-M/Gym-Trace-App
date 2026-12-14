# Feature: body metrics (weight, height, activity kcal)

Status: **delivered and deployed 2026-12-14** (version 69ccc0c3); confirmed by the user the same day. Replaces the body-data part of
S07 for now; S07's progression suggestions and waist stay deferred.

## Goal
The single user wants to see, next to training, how much energy their activity burned and how their
weight moves, without a health app or wearable sync.

## User decisions (2026-12-14)
- Steps: **dropped** (no manual entry, no iPhone Shortcut sync, no native app).
- Activity kcal: **estimated automatically, user can override** per day.
- Height: **stored in the profile only** (used for nothing visible yet; no BMI, no health score).
- Display: **cards on the home "今天" page**, trends on the progress page.

## Behaviour
1. **Height** — Settings → 个人资料: one field, cm, integer 100–250. Empty allowed.
2. **Weight log** — Home weight card → 记录体重: date (default today, back-fill allowed, no future
   dates), kg with one decimal (20.0–300.0), optional note (≤ 200 chars). Several entries per day are
   allowed; the day's value is the **last** entry of that day. Entries can be edited and deleted.
3. **Weight card (home)** — shows the latest weight, its date, and the **7-day average** (mean of
   daily values within the last 7 calendar days, shown only when ≥ 2 days have entries, with
   coverage "2/7 天"). No entries → empty state with a 记录体重 button.
4. **Activity kcal (home card)** — today's estimate = sum of
   - each finished cardio session: MET(type) × weight kg × active hours;
   - each finished strength workout: 5.0 × weight kg × (ended − started) hours.
   MET values: 跑步机慢跑 8.0, 跑步机坡度快走 6.0, 固定自行车 6.8, 散步/户外步行 3.5.
   Implementation details (2026-12-14): a cardio session with the machine's kcal entered (设备热量)
   uses that number instead of the estimate; cardio uses its recorded active time (also for
   back-filled cardio); strength sessions over 4 h are treated as left open and not counted.
   Weight = latest weight entry on or before that day. The card shows "约 N kcal（估算）" and a
   breakdown (力量 / 有氧). The user can **override** the day's total (integer 0–10000); the card then
   shows "N kcal（手动）" with a 恢复估算 action.
5. **Progress page → 身体** — weight chart (daily values + 7-day average line toggle) and activity kcal
   bars, range 7 / 30 / 90 days; real dates and units; missing days are gaps, never 0.
6. **Settings toggle** 显示身体数据: off hides the home cards and the progress tab; data is kept.

## Scope
- In: tables + migration, API, backup schema v4 (with v3→v4 upgrade), CSV export of weights,
  home cards, progress 身体 tab, settings fields, tests.
- Not in: steps, waist, BMI, food/calorie intake, goals ("Goal: 75 kg"), Health/wearable sync,
  per-session kcal editing, viewing other days on the home page via the week strip (see open question).

## Data (proposal)
- `body_weights`: id (UUID), user_id, local_date, recorded_at (UTC ms), weight_g (integer grams),
  note, created_at, updated_at, deleted_at.
- `user_settings`: add `height_cm` (integer, null), `show_body_metrics` (boolean, default true).
- `daily_activity_overrides`: user_id, local_date (unique together), kcal (integer), updated_at.
- Estimates are computed on read, never stored as facts.

## Edge cases and errors
- No weight recorded on or before the day → kcal card says "先记录体重才能估算" with a button; no number.
- Back-filled strength workout (no real duration), cardio without time and without machine kcal, or strength > 4 h → not counted; breakdown shows "N 次无时长未计入".
- Draft / unfinished / discarded sessions → not counted.
- Invalid input (empty, 0, negative, > limits, future date, NaN) → field error, nothing saved.
- Offline → save fails with the existing offline message; nothing silently lost.
- Restore of an old v3 backup → works, body tables empty.

## Acceptance criteria
1. Weight 70.0 on day 1 and 72.0 on day 3, nothing else in 7 days → home shows 72.0 kg and 7-day
   average 71.0 kg "2/7 天". (Vitest compute + Playwright)
2. Only one day in the window → no average shown. (Vitest)
3. Two entries on the same day 70.0 then 71.0 → day value 71.0; deleting 71.0 → 70.0. (API test)
4. Weight 80 kg, 30 min 跑步机慢跑 finished today → card shows 约 320 kcal（估算）; plus a 60 min
   strength workout → 约 720 kcal. (Vitest compute)
5. Override today to 500 → card shows 500 kcal（手动）; 恢复估算 → back to 720. (Playwright)
6. No weight at all → kcal card shows "先记录体重才能估算", no number. (Playwright)
7. Height 300 or weight 0 → rejected (400, the project's validation status) and field error, nothing stored. (API test)
8. Backup export → restore round-trip keeps weights, height, overrides; a v3 backup still restores. (API test)
9. Toggle off → home cards and progress 身体 tab hidden; on again → data still there. (Playwright)
10. 320 / 390 px: no horizontal scroll on home and progress. (Playwright)
11. Full suites pass: `npm run check`, `npm run test:e2e`.

## Open questions
1. Home week date strip (from the reference style): only decoration for today, or should tapping a past
   day show that day's kcal and weight? (Default if no answer: today only.)
