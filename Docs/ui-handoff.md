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

## H03 (2026-12-16) Bottom navigation: icons only

### Requirement (from the user)
"下面的导航栏，有图标就够了，很容易就能看懂，不需要文字。" Remove the visible text labels
(训练 / 计划 / 动作 / 历史 / 进步) from the **bottom** navigation (`components/AppShell.tsx`,
`nav.bottomNav`, phone widths). The desktop sidebar (`aside`, >= 900 px) is not part of this request:
keep it as it is.

### Constraints and hooks (contract; keep name and meaning)
- Each bottom-nav link keeps its accessible name equal to the old label (e.g. `aria-label="历史"`),
  so screen readers and the Playwright tests (`getByRole('link', { name: '历史' })`) still work.
- `nav` keeps `aria-label="主导航"`; the active state stays visible without text (your choice how).
- Touch targets stay >= 44 px; icons stay `aria-hidden="true"`.
- No change to routes, the `NAV` array's meaning, or the sidebar.

### Acceptance (H03)
Codex: 390 / 320 px screenshots of the bottom nav on two pages (active state visible), plus 1280 px
showing the sidebar unchanged. Claude: `npm run check` and `npm run test:e2e` stay green.

## H04 (2026-12-16) Remove activity kcal from the UI

Spec: `Docs/features/remove-activity-kcal.md` (confirmed by the user 2026-12-16).

### What to remove
1. `components/body/HomeBody.tsx`: the whole activity card (`data-testid="body-activity-card"`), its
   `Breakdown` and `ActivityDialog`, and the imports they use (`activityLabel`,
   `clearActivityOverride`, `setActivityOverride`, `uncountedNote`, `validateKcal`). Keep the weight
   card and the weight dialog unchanged. Read only `summary.data.weight` and `summary.data.date`.
2. `components/body/BodyCharts.tsx` (and `BodyProgress.tsx` if it refers to it): the activity kcal bar
   chart. Keep the weight chart and its 7-day toggle. Do not read `data.activity`.
3. `components/CardioFields.tsx`: the 器械显示热量 field (label + `NumberCell`). Do not touch the
   `deviceKcal` value in state: an old session's value must still be sent back unchanged on save.
   `pages/CardioDetailPage.tsx` keeps showing old values: no change there.
4. Tidy the layout these removals leave (e.g. the home card grid with one card), your call.

### Constraints
- After your change nothing in `components/` or `pages/` may import the five lib names above or read
  `activity` from body data: Claude then deletes them from `lib/body.ts` and the API.
- Hooks stay: `body-weight-card`, `body-trends`, button 记录体重, tab 身体, switch 显示身体数据.

### Acceptance (H04)
Codex: 390 / 320 / 1280 screenshots of home (body data on), progress 身体, and the cardio form.
Claude: type check, `npm run check`, updated `tests/e2e/body.spec.ts`, `npm run test:e2e`.

## H05 (2026-12-16) S07 load suggestions, effort check, equipment step, switch

Spec: `Docs/features/progression.md` (confirmed by the user 2026-12-16). Start after H04 is done if you
touch the same files; otherwise in parallel. The rules are on the server; the data layer is ready
(Claude) in `frontend/src/lib/progression.ts` and `lib/training.ts`:
`Workout.suggestions?: Record<workoutExerciseId, Suggestion>`, `WorkoutExercise.effort`,
`Equipment.incrementKg / incrementLevel`, `EFFORT_OPTIONS`, `suggestionText(s, targetSets)`,
`canAdopt(s)`, `adoptSuggestion(e, s)` and `setEffort(e, effort)` (both mutate the draft passed by
`onEdit`), `effortReady(e)`, `validateIncrementKg`, `validateIncrementLevel`,
`getProgressionSetting()`, `setProgressionSetting(enabled, csrf)`. Use these; no new rules or fetches.

### Screens and data contract
1. **Live workout** (`components/ExerciseBlock.tsx`, `live` only; `WorkoutPage` passes
   `suggestion={w.suggestions?.[e.id]}` and the setting): when the setting is on and a suggestion
   exists, one line near 上次 with `suggestionText(s, e.targetSets)`. If `canAdopt(s)`: button 采用 →
   `onEdit((x) => adoptSuggestion(x, s))`. Button 忽略 hides the line for this workout (component
   state is enough). No blocking dialog.
2. **Effort check** (same block, live only, setting on): when `effortReady(e)`, a single-choice row
   from `EFFORT_OPTIONS` bound to `e.effort`; choosing → `onEdit((x) => setEffort(x, value))`; choosing
   the selected one again may clear it (`null`). Optional; never blocks finishing.
3. **Equipment** (`pages/EquipmentPage.tsx`): per equipment one field 最小加重: kg input
   (`incrementKg`, `validateIncrementKg`) for all kinds except cardio; for machines/cables with
   scale 档位 also 最小加重（档） (`incrementLevel`, `validateIncrementLevel`). Save through the page's
   existing PATCH call with `{ incrementKg }` / `{ incrementLevel }`; empty = `null` with the hint
   "留空 = 不建议加重".
4. **Settings** (`pages/SettingsPage.tsx`): switch 显示加重建议 (`getProgressionSetting` /
   `setProgressionSetting`). Off hides 1 and 2.

### Logic split for H05
Thin glue only (props, open/hide state, calling the lib functions above, showing errors). Any other
rule or API change goes to Claude via a proposal below.

### Hooks to add (contract for tests)
- `data-testid="progression-suggestion"` on the suggestion line, with `data-kind="<kind>"`.
- Buttons 采用, 忽略; radio group labelled 动作感受 with options 轻松 / 正好 / 吃力 / 有不适.
- Inputs labelled 最小加重（kg） and 最小加重（档）; switch labelled 显示加重建议.

### Acceptance (H05)
Codex: 390 / 320 / 1280 screenshots of a live workout with a suggestion and the effort row, the
equipment page fields with an error, and the settings switch. Claude: acceptance criteria 5–8 of
the spec with Playwright.

## H06 (2026-12-16) Body-part groups on 动作, collapsible plan days

**Done by Claude** (user decision 2026-12-16: Claude owns UI for the rest of that day; the Codex
session was stopped before editing). Implemented in `components/ExerciseGroups.tsx`,
`components/SectionToggle.tsx`, `components/Collapsible.module.css`, `pages/PlanPage.tsx` day headers.
The plan toggle's accessible name uses the displayed title (`展开/收起 推日`). Codex may restyle later.

Spec: `Docs/features/collapsible-sections.md` (confirmed by the user 2026-12-16). Data layer (Claude):
- `frontend/src/lib/bodyParts.ts`: `groupByBodyPart(items)` → non-empty groups `{ key, label, items }`
  in display order (胸, 背, 肩, 手臂, 腿臀, 核心, 其他).
- `frontend/src/lib/sectionState.ts`: `useSectionState(scope, defaultOpen)` → `{ isOpen(id), toggle(id) }`,
  remembered per device. Use scope `'exercises'` with `defaultOpen = false` (ids = group `key`) and
  scope `'plan'` with `defaultOpen = true` (ids = `day.id`).

### Screens
1. **动作 list** (`pages/ExercisesPage.tsx`, the `aria-label="动作列表"` list): render
   `groupByBodyPart(<the already filtered list>)`. Each group: a header button with label and count
   that toggles the group; the group's rows as today. Open state:
   `searching || isOpen(group.key)` where `searching` = any search text or filter is set. While
   searching, the header still shows the count; tapping it then does nothing visible, so you may disable it.
   Keep the empty-result message as it is.
2. **计划 days** (`pages/PlanPage.tsx`, each `<section aria-label={dayTitle(day.name)}>`): the day header
   gets a toggle (the day name can be the button); collapsed hides the day's exercise list / rest text
   and the add-exercise link; the move buttons and 设置 stay visible. `isOpen(day.id)`.
3. No expand-all / collapse-all buttons (user decision).

### Hooks to add (contract for tests)
- Group header: `<button aria-expanded>` with accessible name `"<label> <count>"`, e.g. `胸 3`; the group
  region `role="region"` with `aria-label="<label>"` and `data-testid="body-part-group"`, `data-part="<key>"`.
- Plan day toggle: `<button aria-expanded>` with accessible name `展开/收起 <day name>`; existing hooks
  (`aria-label` of the section, 前移/后移/设置 buttons, `给 <day> 添加动作`) unchanged.

### Acceptance (H06)
Codex: 390 / 320 / 1280 screenshots of 动作 (collapsed, one group open, during a search) and 计划 (one
day collapsed). Claude: spec criteria 1–7 with Playwright (including the existing plans/media specs
that open the library and plan days).

## H07 (2026-12-17) Searchable exercise picker

Spec: `Docs/features/workout-feedback-2026-12-17.md` **F4** (confirmed by the user 2026-12-17). The plan
row 动作 dropdown only offered a few preset alternatives and the library has 100+ exercises; the user
wants to switch to any exercise and find it quickly. One picker is used in two places (integrated by Claude):
plan 编辑 modal (`PlanPage.tsx`, the 动作 field) and the live workout ⋯ menu 替换动作 (`ExerciseBlock.tsx`).

### What Codex builds
`frontend/src/components/ExercisePicker.tsx` (+ `ExercisePicker.module.css`), presentational only.
Codex owns these two files. **Do not edit** `PlanPage.tsx` / `ExerciseBlock.tsx` / anything in `lib/`;
Claude wires the picker in after your delivery (tell Claude if the surrounding markup needs changes).

### Data contract (Claude, `frontend/src/lib/exercisePicker.ts`, already written)
- `useExercisePicker(exercises, recommendedIds, currentId)` → `{ query, setQuery, groups, count }`.
- `groups`: `{ key, label, items }[]`. No query: `key = 'recommended'` (「推荐替代」) first when present,
  then body-part groups (`chest`, `back`, …, label 胸/背/…). With a query: one group `key = 'results'`
  (「搜索结果」), or `[]` when nothing matches. Items are `PickerExercise` (`id`, `name`, `originalName`,
  `nameEn`, `aliases`, `primaryMuscles`, `favorite`). Filtering and order are done; render as given.

### Component props (fixed)
```ts
type Props = {
  label: string;                 // field label, e.g. 动作 / 替换动作
  exercises: PickerExercise[];   // full library; the hook filters
  recommendedIds: string[];
  currentId: string | null;      // the exercise in use now (excluded from the list)
  currentName?: string;          // shown as the current value
  selectedId?: string | null;    // a picked-but-not-saved choice (plan modal); show its name as the value
  disabled?: boolean;
  disabledReason?: string;       // e.g. 已有完成组，不能替换 — show it when disabled
  onPick: (id: string) => void;
};
```
Behaviour you decide visually: closed state shows the current/selected name; opening shows a search
input (focused) and the groups, scrollable; picking calls `onPick` and closes; Esc / outside tap closes.
It must work inside the existing `Modal` (plan) and inside the exercise card menu (workout), on 320–390px
phones. Empty search result: 「没有匹配的动作」. Show `originalName` small under a renamed name if you like.

### Hooks to add (contract for tests)
- Trigger: `<button aria-haspopup="listbox" aria-expanded>` with accessible name `"<label>：<shown name>"`.
- Search: `<input type="search" aria-label="搜索动作">`.
- List: `role="listbox"` `aria-label="<label>"`, `data-testid="exercise-picker"`; groups
  `role="group"` `aria-label="<group label>"` `data-group="<key>"`; each item `role="option"`
  `data-exercise-id="<id>"`, accessible name starts with the exercise name.
- Empty: element with text 没有匹配的动作.

### Acceptance (H07)
Codex: 390 / 320 screenshots — closed, open without query (推荐替代 + body parts), open with a query,
no match, disabled with reason; `npm run check` passes. Claude: spec criteria 8–9 with Vitest/Playwright
after integration.

## H08 (2026-12-17) Rename built-in exercises

Spec: `Docs/features/workout-feedback-2026-12-17.md` **F3** (confirmed 2026-12-17). Built-ins could only
be archived; the user wants to give any exercise their own name, with the original shown underneath.
API and logic are done (Claude).

### What Codex builds
- New `frontend/src/components/BuiltinRename.tsx` (+ `.module.css`): props
  `{ exercise: Exercise; csrf: string; onSaved: (e: Exercise) => void }`. Inside, call
  `useBuiltinRename(exercise, csrf, onSaved)` from `frontend/src/lib/exerciseRename.ts` (hook must be called
  unconditionally, so it lives in this component, not in the page). It returns `canRename, renamed,
  originalName, open, draft, busy, error, start(), cancel(), setDraft(), save(), restore()`.
  Render nothing when `!canRename`. Closed: an 改名 action (and 恢复原名 when `renamed`). Open: a name
  input (`maxLength` 30, value `draft`), 保存 / 取消, `error` shown.
- `frontend/src/pages/ExercisesPage.tsx`, **only `ExerciseDetailPage`**: place `<BuiltinRename …/>` (e.g. in
  the toolbar next to 归档; for built-ins only); under the title show 「原名：{e.originalName}」 when
  `e.originalName` is set; change the built-in note to 「内置动作可以改名和归档；其他内容不能修改…」
  (keep the archive explanation). Do not touch the list part or the filters (Claude edited line ~71).
- Optional: show 原名 small in the 动作 list rows when renamed (list markup only).

### Hooks to add (contract for tests)
- Buttons with accessible names `改名`, `恢复原名`, `保存名称`, `取消改名`.
- Name input `aria-label="新名称"`.
- Original name line: element with `data-testid="original-name"`, text `原名：<name>`.
- Error: `role="alert"` with the server/client message.

### Acceptance (H08)
Codex: 390 / 320 screenshots — built-in detail (not renamed), rename open, renamed (原名 shown), error
(「已有同名动作…」); custom exercise detail unchanged; `npm run check`. Claude: spec criteria 4–6.

## H09 (2026-12-17) Smoother orange → green page gradient

User feedback (phone screenshot, 训练 home, 2026-12-17): in the middle between the two colours the gradient
is too hard; a clear vertical dividing line is visible.

Cause found by Claude: `--banner` in `frontend/src/styles/global.css:21` ramps orange → green over 0–50% of the
width and then stops at `#00bf63` with flat green for the right half. The abrupt end of the ramp at 50% shows
as a vertical edge (Mach band), stronger on a phone where 50% is ~195px. The vertical white fade
(`--page-gradient`) is separate and not part of the complaint.

### What Codex does
Make the horizontal transition visually seamless (no visible line at any width 320–1280), keeping the same two
end colours and overall look (orange on the left edge, green on the right). How (wider ramp, eased stops,
different interpolation space, extra layer) is Codex's choice. Files: `frontend/src/styles/global.css`
(`--banner` / `--page-gradient` only) and `WorkoutPage.module.css` only if needed. No logic, no hooks change.

### Acceptance (H09)
Codex (reduced 2026-12-17, user agreed: small change, light check): one after-screenshot of 训练 home at 390,
no visible seam; `npm run check`. Claude: full e2e still passes (includes the earlier "gradient jump on expand" fix).

## Proposed hook changes
(Codex writes here: hook, proposed change, reason. Claude answers below each one.)
