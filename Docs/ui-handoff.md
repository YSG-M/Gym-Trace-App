# UI handoff: Claude → Codex

Owner of this file: Claude (coordinator `2026-12-14-ui-restyle-claude`). Codex writes only in
"Proposed hook changes" at the end. Rules: `~/.claude/rules/agent-workflow.md` §11.

## H01 (2026-12-14) Restyle the whole app to the reference style

### Requirement (from the user)
The user wants the existing web app to take on the **style, colour system and UI feel** of a
reference phone app (a calorie tracker). The user's words: not the layout 1:1. They like the style.
The reference's features (food logging, water, macros, paywall "Get Plus", discount timer)
are **not** wanted. Only its look is wanted.

Reference screenshots (10 PNG, local, may be cleaned by the OS; ask Claude if missing):
`D:\Users\Micheal_Yang\AppData\Local\Temp\wmux\screenshot-1797235102530.png`,
`...107544.png`, `...110715.png`, `...114204.png`, `...117478.png`, `...120571.png`,
`...123877.png`, `...128630.png`, `...144664.png`, `...148059.png` (same folder).

What Claude reads as the style (you decide the final visual design):
- Header area with a warm horizontal gradient (orange → yellow-green → green), white text, a week
  date strip of rounded pill chips, the current day highlighted.
- Light grey page background; large white cards with very round corners; generous padding.
- Metric cards: icon inside a thin ring (progress ring), big bold number, muted "/goal" unit text.
- Round light-grey icon buttons (+, edit); dark near-black pill and circular primary buttons.
- Bottom tab bar with simple glyph icons and a dark round centre "+" action.
- Rounded geometric sans font feel, big bold numbers, muted grey secondary text.
- Accent colours per metric (orange for steps/fire, blue for activity, green/blue/orange tags).
- Charts: soft bars and lines, light axis labels on the right, "Last 7 days" subtitle.

### Scope
- In: design tokens (`frontend/src/styles/global.css`), all `*.module.css`, markup/DOM structure of
  pages and components, the app shell (top bar, sidebar, bottom nav), charts' visual config
  (colours, strokes, radii in `components/charts`), icons choice (lucide-react already installed),
  login page, all states (loading, empty, error, offline, update prompt).
- Not in: any business logic, API calls, state, data shapes, routes, texts' meaning. No new
  features (no water, food, steps, weight cards yet; those come later in H02 after the user
  confirms the spec). No fake data to make screens look full (SPEC: never fake records).
- Fonts: no CDN (CSP + offline PWA). A self-hosted font file is a new asset; ask Claude first.
  System font stack is fine.
- New npm dependencies: not allowed without Claude asking the user first.

### Fixed constraints (still valid from SPEC.md UI section)
- Simplified Chinese UI; WCAG AA contrast (watch white text on the light part of the gradient),
  `:focus-visible`, touch targets ≥ 44px, `prefers-reduced-motion` respected.
- Widths 320 / 375 / 390 / 430 / 768 / 1280: no horizontal scroll. Desktop keeps a sidebar or an
  equivalent; content max ~1100px; workout input max ~720px; safe-area insets on phones.
- Workout (`/workout/:id`) and cardio (`/cardio/:id`) screens hide the main nav and keep a fixed
  bottom timer/finish bar.
- Do not turn table rows into cards where a table is used for data.
- Charts keep real dates, axes and units; no 3D, no fake smoothing.

### Component responsibilities
Unchanged. Each page in `frontend/src/pages` keeps its data logic; you change markup and styles.
`.tsx` files mix logic and markup: **you may edit JSX structure, classNames and presentational
wrappers, but not hooks, handlers, API calls, conditions or the data passed around.** If a visual
change needs a logic change (e.g. a new piece of state), write it under "Proposed hook changes".

### DOM hooks (contract; keep name and meaning)
Tests (`tests/e2e/*.spec.ts`, 39 tests) and logic depend on these. Keep them working:
1. Accessible roles and accessible names (buttons, links, headings, dialogs, `role="status"`,
   `role="timer"`), form labels (`getByLabel`), and visible Chinese texts used by tests.
   Change a visible text only through a proposal.
2. `data-testid`: `offline-banner`, `update-prompt`, `cardio-countdown`, `cardio-elapsed`.
3. `data-status` on the sync status line (WorkoutPage, CardioPage) with values
   synced / offline / error / conflict (CSS may style by it).
4. `data-mark="strength"` / `data-mark="cardio"` on history calendar markers.
5. Elements tests locate structurally: `footer` (workout bar), `tbody tr`, `<option>`, `video`,
   `iframe`, `img`, Recharts classes (`.recharts-surface`, `.recharts-line-dot`,
   `.recharts-bar-rectangle`, `.recharts-tooltip-wrapper`). Keep a `<footer>` for the workout bar,
   real `<table>` where one exists, native `<select>`, and Recharts as the chart library.
6. Navigation entries and their labels: 训练 / 计划 / 动作 / 历史 / 进步, plus 设置.

### Acceptance (Codex checks visually, Claude checks the rest)
1. Every page in `App.tsx` uses the new style; tokens defined once in `global.css`.
2. `npm run check` passes (typecheck, 97 Vitest, build).
3. `npm run test:e2e` passes 39/39 (stop any stale server on port 8788 first).
4. No horizontal scroll at 320 and 390; screenshots of home, workout, history, progress, plan,
   exercises, login at 390px and home at 1280px, saved under your scratch folder (not the repo).
5. Contrast AA on header text and muted text (state the ratios you measured).
6. No changes outside `frontend/` except this file's proposal section.

### How to report back
Send Claude (`SendMessage` to the session that spawned you, or tell the user) a short report:
files changed, check results with commands, screenshot paths, contrast numbers, open issues,
and visual acceptance pass/fail. Do not commit or push.

## H01b (2026-12-14) Header colours: use the reference's exact colours

User feedback on H01: they do not like the current header colours (darker orange → dark green) and want
**the same colours as the reference screenshots** (bright orange on the left, through yellow-green, to a
bright saturated green, e.g. sampled from `screenshot-1797235102530.png`, top area). Match them as
closely as you can; also use them wherever H01 used the old header colours.
Constraint still valid (SPEC UI section): text on the header must meet WCAG AA. White text on the
reference's bright green/orange is only about 2.0–2.4 : 1, so choose how to keep the colours and still
pass AA (e.g. dark text, or another treatment); state the measured ratios. Do this before continuing H02.
Report with new 390px home/progress screenshots.

Follow-up decided between the user and Codex directly (2026-12-14): on phones the header gradient extends
about 920px behind the cards and fades to white while scrolling; desktop layout unchanged.

## H02 (2026-12-14) Body metrics UI: home cards, weight form, progress 身体 tab, settings

Start after H01 is accepted. Spec: `Docs/features/body-metrics.md` (confirmed by the user).
Data layer is ready in `frontend/src/lib/body.ts` (Claude): types, API calls, validation
(`validateWeightForm`, `validateHeight`, `validateKcal`) and text helpers (`activityLabel`,
`uncountedNote`, `coverageLabel`, `fmtKg`). Use these; do not call `fetch` or re-implement rules.
Steps are **not** part of the product (the user dropped them): no steps card.

### Screens and data contract
1. Home (`HomePage`), only when `getProfile().showBodyMetrics` is true, below the training content:
   - **Activity card** from `getSummary()`.activity: big number `kcal` (or the `needs_weight` text with
     a 记录体重 button), label via `activityLabel`, breakdown 力量 `strengthKcal` / 有氧 `cardioKcal`,
     `uncountedNote(uncounted)`. Action 修改 opens a kcal input (`validateKcal`) →
     `setActivityOverride(date, kcal, csrf)`; when `source === 'manual'` show 恢复估算 →
     `clearActivityOverride`. Both return the new summary: render it directly.
   - **Weight card** from `getSummary()`.weight: `latestKg` + `latestDate`, 7 日均值 `avg7Kg` with
     `coverageLabel(avg7Days)` (hide the average when null), button 记录体重. Empty state when
     `latestKg === null`.
2. Weight form (dialog using the existing `Modal`): fields 日期 (default today, max today), 体重 (kg),
   备注. Validate with `validateWeightForm(form, todayLocal())`, show field errors next to fields,
   then `saveWeight(value, csrf, editId, createId)`; keep `createId` stable while the dialog is open
   (generate it when opening) so a retry does not create a second entry. After saving, reload the
   summary. Server errors: show `ApiError.message` in an `Alert`.
3. Progress page: new tab/section 身体 (only when `showBodyMetrics`): range 7 / 30 / 90 天
   (`getTrends(days)`), weight line chart of `weight[].kg` with a toggle for the `avg7Kg` line, and an
   activity kcal bar chart of `activity[].kcal`. `null` = gap (Recharts `connectNulls={false}`), never 0.
   A list of entries (`listWeights()`) with 编辑 / 删除 (confirm via `Modal`, then `deleteWeight`).
4. Settings: section 个人资料 with 身高 (cm) (`validateHeight`) and a switch 显示身体数据, saved with
   `saveProfile`. Link to the weights CSV: `/api/v1/export/weights.csv` on the 数据与备份 page next to
   the existing CSV links.
5. States: loading, error with 重试, empty, offline (writes fail with the existing offline message).

### Logic split for H02
Codex builds the components and their markup in new files (e.g. `components/body/*.tsx` +
`.module.css`). State and handlers inside those new components are allowed **only** as the thin glue
described above (open/close, form values, calling the `lib/body.ts` functions, showing the returned
data/errors). Any other rule, calculation or API change goes to Claude via a proposal.

### Hooks to add (contract for tests)
- `data-testid="body-activity-card"`, `"body-weight-card"`, `"body-trends"`.
- Accessible names: buttons 记录体重, 修改, 恢复估算, 保存, 删除; inputs labelled 日期, 体重（kg）,
  备注, 活动热量（kcal）, 身高（cm）; switch labelled 显示身体数据; tab 身体.

### Acceptance (H02)
Criteria 1, 5, 6, 9, 10 of `Docs/features/body-metrics.md` are checked by Claude with Playwright
after you finish; you report visual acceptance (390 / 320 / 1280 screenshots of home cards, the form
with errors, progress 身体, settings) the same way as H01.

## Proposed hook changes
(Codex writes here: hook, proposed change, reason. Claude answers below each one.)
