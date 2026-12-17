# Gym-Trace-App (RepLog) architecture

Describes the code as it is (written 2026-12-14 from the repository after S06). Product rules and the
stage table live in `Docs/Project Architecture Design/SPEC.md`; this file only covers structure.

## 1. Purpose and scope
Single-user personal gym log (strength sets, cardio, plans, exercise library, teaching media, progress
charts, backup). Phone-first web app / PWA, Simplified Chinese UI. Expected growth: one user, more
feature stages (S07 body data), no multi-tenant or social features.

## 2. System picture
One Cloudflare Worker serves both the static React build and the JSON API under `/api/v1`
(same origin). Data in Cloudflare D1 (SQLite) via Drizzle; optional R2 for local teaching files.

```
Browser (React SPA, service worker, IndexedDB drafts)
   │ fetch /api/v1 (session cookie + CSRF)
   ▼
Worker: Hono app (backend/src/index.ts) → routes/* → <domain>/service.ts → D1 / R2
```

## 3. Modules
| Module | Path | Owns |
|---|---|---|
| API entry | backend/src/index.ts, middleware.ts | app wiring, HTTPS/Origin guard, session check, error shape |
| Routes | backend/src/routes/*.ts | HTTP contract (Zod/OpenAPI schemas), thin handlers |
| Auth | backend/src/auth | password check, sessions, CSRF |
| Training | backend/src/training | plans, templates, exercise catalog/library, workouts, sets; S07 progression: pure rules `progression.ts`, reference loading + setting `suggestions.ts` |
| Cardio | backend/src/cardio | cardio sessions and suggestions |
| Analytics | backend/src/analytics | PRs, trends, weekly/monthly stats (pure `compute.ts` + `service.ts`) |
| Backup | backend/src/backup | export/restore; `spec.ts` is the backup contract (schemaVersion) |
| Media | backend/src/media | teaching media URL rules, creators, R2 files |
| Body | backend/src/body | weight log, height/profile, 7-day average (pure `compute.ts`), weights CSV |
| DB schema | backend/src/db/schema.ts, backend/migrations | tables; migrations are append-only |
| Frontend shell | frontend/src/App.tsx, components/AppShell.tsx | routes, navigation |
| Frontend pages | frontend/src/pages | one page per route (logic + markup together today) |
| Frontend components | frontend/src/components | shared UI pieces, charts; `ExerciseNameSuggest.tsx` = 名称 field with suggestions (new-exercise form only) |
| Frontend data | frontend/src/data | static, generated data shipped with the app: `exercise-reference.json` (wger-derived, CC-BY-SA, built by `scripts/wger-import.mjs` from `scripts/wger/zh.json`; lazy chunk, never fetched from wger at runtime) |
| Frontend lib | frontend/src/lib | API client and per-domain calls, auth context, drafts, dates, PWA; `body.ts` = body-metrics calls + form validation; `progression.ts` S07 helpers; `bodyParts.ts` body-part grouping; `sectionState.ts` remembered open/closed sections (localStorage, view preference only); `exerciseReference.ts` lazy load + name matching + form fill + API body for the wger reference (autofill and the 参考动作 page `/exercises/reference`); `exercisePicker.ts` picker filtering/grouping (plan row 动作 + in-workout 替换动作, rendered by `components/ExercisePicker.tsx`); `exerciseRename.ts` built-in rename form state; `setCopy.ts` 复制上组 rule |
| Styles | frontend/src/styles/global.css + `*.module.css` | design tokens (CSS variables) and component styles |

## 4. Dependency direction
- Backend: `index.ts → routes → domain service → db/schema`. Domain modules do not import routes.
  `analytics/compute.ts` is pure (no I/O).
- Frontend: `pages → components → lib`; `lib` never imports pages/components. Styles are imported
  only by their own component/page.

## 5. Where new code goes
- New persisted entity: table in `db/schema.ts` + new migration (`npm run db:generate`), service in
  its domain folder, route in `routes/`, and **backup contract update** (`backup/spec.ts`, bump
  schemaVersion + upgrade step + test).
- New page: `frontend/src/pages/<Name>Page.tsx` + `.module.css`, route in `App.tsx`, nav entry only
  when the page is real. API calls in `frontend/src/lib/<domain>.ts`.
- Visual tokens: CSS variables in `global.css` (owned by Codex, see Docs/ui-handoff.md).

## 6. Data flow
Pages call `lib/*` functions → `lib/api.ts` fetch with cookie + CSRF → route validates with Zod →
service reads/writes D1 → JSON back. Strength/cardio drafts live in IndexedDB (`draftStore.ts`) with
revision conflict detection until saved. Stats are computed on read, never cached as facts.

## 6a. Security model
Single account, password from Worker secret, opaque session (hash stored), HttpOnly SameSite cookie,
CSRF token + Origin check on writes, login rate limit, HTTPS-only in production. All private routes
require a session. User-supplied media URLs are validated (`media/urls.ts`); no server-side fetching.

## 7. Cross-cutting conventions
Weights in integer grams, distance in integer metres, durations in seconds; UTC timestamps plus a
separate Asia/Singapore `local_date`. `null` is not 0. Archive instead of delete when referenced.
UI hooks for logic/tests: accessible roles/names, labels, visible Chinese texts, `data-testid`,
`data-status`, `data-mark` (see Docs/ui-handoff.md).

## 8. Decisions
### D01 2026-12-13 Cloudflare instead of FastAPI/Docker
Recorded in SPEC.md "Cloudflare 适配". Workers + D1 + Hono/Drizzle replace the original Python stack.

### D02 2026-12-14 Visual style changed by the user; UI owned by Codex
The user chose a new look inspired by a reference calorie-tracker app (warm orange→green header,
large rounded white cards, ring metrics, dark round primary button). This supersedes the SPEC.md
UI colour/"no gradient" rules (SPEC.md note added same day). Codex owns visual design per
the global rules; Claude owns logic. Layout is not copied 1:1.

### D03 2026-12-14 Body metrics without steps; kcal estimated on read
User decisions: no step tracking (a web app cannot read Apple Health; Shortcut sync and a native
wrapper were rejected), activity kcal = MET × latest weight × duration, user may override per day,
height stored only. Estimates are never stored (same rule as analytics). Spec:
Docs/features/body-metrics.md. Backup contract bumped to v4.

### D04 2026-12-16 Activity kcal removed; S07 suggestions computed on read
The user does not want manual kcal entry and the web app cannot sync it, so the estimate, the daily
override table and the UI were removed (migration 0008 drops the table; old cardio `device_kcal` values
are kept as history). S07 load suggestions follow the stage doc's conservative rules, are computed on
read for drafts (no stored suggestions), and need a one-tap effort check per exercise; equipment
carries its own smallest step (defaults by kind). Backup contract v5 (v6 since archive-builtins). Specs:
Docs/features/remove-activity-kcal.md, Docs/features/progression.md.

- 2026-12-16: built-in exercises can be archived per user. Built-ins stay shared, read-only rows; the per-user
  state lives in `exercise_hidden` (migration 0009) and is merged into `archived_at` by `loadExercises`, so every
  archived check works unchanged. Rejected: per-user editable copies of built-ins (larger change, same benefit as
  "new custom exercise"). Backup contract v6. Spec: Docs/features/archive-builtins.md.

- 2026-12-17: built-ins can be renamed per user (name only). Same pattern as archiving: `exercise_names`
  (migration 0010), merged by `loadExercises` into `name` with `original_name` kept for display and search;
  the built-in name again deletes the record. Template plan slots accept any available exercise; a slot's
  alternatives are only shown as recommendations (the `replaceAny` flag was removed). Backup contract v7.
  Spec: Docs/features/workout-feedback-2026-12-17.md.

## 9. Known structural debt
- frontend/src/pages/PlanPage.tsx (845 lines), ProgressPage.tsx (819) exceed
  the ~500-line limit (ExercisesPage.tsx split 2026-12-16: form → ExerciseFormPage.tsx, helpers → exerciseShared.tsx); pages mix data logic and markup. Split when next touched.
- backend/src/backup/service.ts (~640 lines) and backend/src/training/service.ts (1260 lines) and backend/src/training/plans.ts (531) exceed it;
  new export code goes to the owning domain (e.g. body/csv.ts) instead.
