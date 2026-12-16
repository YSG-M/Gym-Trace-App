# Gym-Trace-App

A web app for tracking gym workouts. It runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/)
and can be developed and tested fully on your own machine before deploying.

> **Status:** stages S00–S06 done: single-user login, default push/pull/legs plan plus other plan
> templates, custom plans and an exercise library (S05), teaching media and two followed creators (S06), equipment
> settings, set-by-set strength logging with drafts, rest timer, history, cardio (30-minute suggestion
> after push/pull days, timer, standalone and backfilled cardio, calendar), progress charts, personal
> records and weekly/monthly statistics, and (S04) JSON backup/restore, CSV export, an installable PWA
> that reopens offline, and a production deploy on `*.workers.dev` over HTTPS. Real-phone (iOS Safari /
> Android Chrome) checks are still pending; see [Known limits](#known-limits).
> This README is updated as features land.

---

## Contents

- [Tech stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Getting started](#getting-started)
- [Logging in to Cloudflare](#logging-in-to-cloudflare)
- [Local development](#local-development)
- [Testing](#testing)
- [Using the app](#using-the-app)
- [How login works](#how-login-works)
- [Configuration and secrets](#configuration-and-secrets)
- [Deploying](#deploying)
- [Backups (operations)](#backups-operations)
- [Security checks](#security-checks)
- [Known limits](#known-limits)
- [Project structure](#project-structure)
- [npm scripts](#npm-scripts)
- [Troubleshooting](#troubleshooting)
- [License](#license)

---

## Tech stack

| Part | Choice | Why |
|---|---|---|
| Hosting / runtime | Cloudflare Workers (with static assets) | Free tier, global edge, one deploy command |
| CLI | [Wrangler](https://developers.cloudflare.com/workers/wrangler/) 4.x, installed **per project** as a devDependency | Each project pins its own version; nothing global to keep in sync |
| Local emulation | Wrangler / Miniflare (`workerd`, the same runtime as production) | What works locally works in production |
| API | [Hono](https://hono.dev/) + Zod + `@hono/zod-openapi` under `/api/v1` | Small, fast on Workers; OpenAPI contract generated from the code |
| Data | Cloudflare D1 (SQLite) via [Drizzle ORM](https://orm.drizzle.team/) | Relational workout data; emulated locally |
| Frontend | React + TypeScript + Vite, React Router, CSS Modules + CSS variables, Lucide icons | Served by the same Worker (static assets), same origin as the API |
| Tests | Vitest inside `workerd` (`@cloudflare/vitest-plugin`), Playwright end to end | Tests run on the production runtime with a throwaway D1 |

## Prerequisites

- **Node.js 20 or newer** (developed on Node 24) and npm. Check with `node -v`.
- **Git.**
- **A Cloudflare account** (the free plan is enough). Sign up at <https://dash.cloudflare.com/sign-up>.
- Windows, macOS or Linux. Commands below work in PowerShell, Git Bash and Unix shells unless noted.

You do **not** need to install Wrangler globally. It is a devDependency and runs through `npx`
or the npm scripts.

## Getting started

```bash
git clone <your-fork-or-this-repo-url>
cd Gym-Trace-App
npm install          # installs everything locally into node_modules (versions are pinned)
npx wrangler --version
cp .dev.vars.example .dev.vars   # then edit .dev.vars: set APP_PASSWORD and SESSION_SECRET
npm run db:migrate:local         # creates the local D1 tables (safe to re-run)
npm run dev                      # open http://localhost:5173 and log in as YSG
```

## Logging in to Cloudflare

Wrangler needs to know which Cloudflare account to deploy to. There are two ways.

### Option A: interactive login (your own machine)

```bash
npm run cf:login     # same as: npx wrangler login
```

1. A browser window opens on Cloudflare's consent page.
2. Sign in and click **Allow**.
3. The terminal prints `Successfully logged in`.

Check it worked:

```bash
npm run cf:whoami    # shows the account name and account ID you are logged in as
```

The login is stored **in your user profile, not in this project**, so it is shared by every project
on the machine that uses Wrangler. You log in once per machine, not once per project.

To log out: `npm run cf:logout`.

### Option B: API token (CI, or machines without a browser)

1. In the Cloudflare dashboard go to **My Profile → API Tokens → Create Token**.
2. Use the **Edit Cloudflare Workers** template (add D1 permissions if the app uses D1).
3. Set the token as environment variables in the shell or CI system (never in a committed file):

   ```bash
   CLOUDFLARE_API_TOKEN=<your token>
   CLOUDFLARE_ACCOUNT_ID=<your account id>   # shown by `wrangler whoami` or on the dashboard
   ```

Wrangler picks these up automatically and skips the browser login.

## Local development

```bash
npm run dev          # http://localhost:5173 : React app + Worker API on one origin
```

- Vite serves the React app with hot reload; the Cloudflare Vite plugin runs the Worker (`/api/v1`) in
  `workerd`, the same runtime Cloudflare uses in production. Same origin, so no proxy setup is needed.
- Needs `.dev.vars` (see [Configuration and secrets](#configuration-and-secrets)). Without
  `APP_PASSWORD` the login answers "登录暂不可用" (HTTP 503): there is no default password.
- Run `npm run db:migrate:local` once after cloning and again after pulling new migrations.
  Already-applied migrations are skipped. Health check: <http://localhost:5173/api/v1/health>.
- API contract (development only, or when logged in): <http://localhost:5173/api/v1/openapi.json>.
- Bindings such as D1, KV and R2 are **emulated locally**. Their data lives in `.wrangler/state/`
  (git-ignored) and never touches your production data.
- To reset local data, stop the server and delete `.wrangler/state/`, then run `npm run db:migrate:local`.
- To change the database schema: edit `backend/src/db/schema.ts`, run `npm run db:generate` (writes a
  new SQL file to `backend/migrations/`), then `npm run db:migrate:local`. Never edit a migration that
  has already been applied or committed.

## Testing

```bash
npm run typecheck    # TypeScript for worker, app and tooling
npm test             # API tests inside workerd, on a local test D1 with migrations applied
npm run test:e2e     # Playwright: builds, starts an isolated server, runs login, S01 workout, S02 cardio, S05 plans and library, S06 media and creators, S03 progress and S04 release (backup/restore, PWA offline) flows
npm run check        # typecheck + test + build
```

- First Playwright run: `npx playwright install chromium`.
- End-to-end tests use their own data folder `.wrangler/e2e` (wiped at the start of every run) and
  test-only fixture secrets, so they never touch your local data in `.wrangler/state`.
- Screenshots of each tested screen width land in `test-results/screens/` (ignored, not committed).
- Service workers are blocked in every spec except `release.spec.ts` (PWA part), so older specs see plain
  network behaviour. `release.spec.ts` restores the e2e database it found when it ends (also on failure).

## Using the app

Bottom navigation on phones (sidebar on desktop): **训练 / 计划 / 动作 / 历史 / 进步**, settings top right.

- **First time:** 计划 → 器械设置. Machines start in levels (档位); switch a machine to `kg` only when its
  stack is really labelled in kg. Unconfirmed extras (adjustable bench, low pulley, triceps attachment,
  kneeling-crunch setup) start disabled; enabling one allows its replacement exercises in the plan.
  Changing scale, machine number or handle starts a separate comparable history; old records keep theirs.
- **Train:** 训练 shows today's date and the next day of the cycle 推 → 拉 → 腿 → 休息, its exercises and
  an estimated time. 开始训练 opens the workout screen (main navigation hidden): per exercise a table
  组 | 上次 | kg (or 档位) | 次数 | 完成. 上次 is the last valid result with the same comparison key and is
  only a suggestion (复制上次 fills the inputs, never ticks them). Ticking a set saves it and starts the
  rest timer (±15 s, pause, skip). Per set (tap the set number): RIR, warm-up, pain/form flags, notes,
  skip, delete. Per exercise (⋯): move, skip, notes, replace. 结束 asks before advancing the plan when the
  workout is partial.
- **Drafts:** every input is stored in this browser (IndexedDB) first, then synced; the status line shows
  本机已保存 / 同步中 / 已同步 / 离线 / 冲突. One draft at a time; the home page offers 恢复 or 放弃.
  If another device changed the draft, saving pauses and you choose 保留服务器版本 or 用本机版本覆盖.
  Finishing needs the network. Logging out warns when this device holds unsynced edits, then clears them.
- **Plan advance:** only finishing the due day (live, at least one completed set) moves 下一次 forward,
  once. Backfills (补录), free workouts (自由训练), another day (改练其他训练日) and history edits never move
  it. 计划 can set the next day explicitly, edit sets/reps/rest, enable, replace, reorder, or switch to
  the light version (2–3 sets per exercise). Template edits never change past workouts.
- **Plans (S05, 计划 tab):** the current plan is on top (edit in place); below it 其他计划 (compact list:
  切换 / 归档, tap a name to open and edit it) and 计划模板: 推拉腿三分化 (default), 全身 A/B, 上下肢四分化,
  五分化 and 快速训练 25–30 分钟. 详情 shows frequency, exercise count, time per session, sets per cycle,
  equipment and every day; 复制 makes your own editable plan (never switched automatically). Exercises that
  need unconfirmed equipment are swapped for an available alternative or disabled in the copy. 新建空白计划
  and 复制当前计划 start from scratch or from a plan. Editing: day 设置 (name, optional cardio after
  strength with minutes and type, delete), day 前移/后移, 添加一天 (training or rest day), per day 添加动作
  (any available exercise, sets and rep or second targets), per exercise 编辑 (targets, enable, replace,
  移除) and 上移/下移. 设为当前计划 switches: history is unchanged and the old plan keeps its next day; a
  workout started on a plan that is no longer current does not move any pointer. Cardio is a per-day
  setting: the default plan's 推/拉 keep 30 minutes (follows 设置 → 有氧目标), other templates have none, and
  快速推/快速拉 can 继承原日有氧 when you choose it. The cardio suggestion is stored on the workout when it
  starts, so later plan edits don't change it. A day already used by a workout can't be deleted.
- **Exercise library (S05, 动作 tab):** search by name / English name / alias, filter by muscle and
  equipment, 只看收藏, 含已归档; ★ favourites (also listed first when adding an exercise). Each exercise has a
  detail page: muscles, equipment, how it is recorded, suggested sets × reps (or seconds) and rest, 3–4
  original cues, common mistakes, substitutes and your personal records (with a link to its curve).
  Exercises needing unconfirmed equipment are shown but can't be used. 新建自定义动作: names, muscles,
  confirmed equipment only, load style, reps or timed, suggestion, cues, mistakes; custom exercises can be
  edited or archived (never deleted: history keeps its name and comparison key). Built-in exercises are
  read-only. Timed exercises (e.g. 平板支撑) record seconds per set instead of reps; the progress curve shows
  最长时长 and they never count towards volume or 1RM.
- **Teaching media (S06, 动作 → exercise detail, and 教学 next to each exercise in a workout):** a 16:9
  teaching area plus every source with its real state: 用户提供 · 未核实 (a link you added), 页面已检查 ·
  未验证视频播放与授权 (you, or the preset, looked at the page; the video itself is not verified or licensed),
  已授权素材 (a deployer-registered local file with its licence). No media → 教学待补 with the text cues and a
  general Muscle & Strength search link that is clearly *not* exercise-specific. The only preset link is the
  Muscle & Strength page for 上斜哑铃卧推. Add a link on the detail page (http/https only): YouTube and
  Bilibili video links get a privacy-mode embed that loads **only after you tap 播放**; everything else
  (Douyin included) opens the original site in a new tab. Nothing autoplays or is preloaded, no third-party
  media is cached, the server never fetches your URLs. Local videos use the native player; GIFs are shown only
  after 显示动画 and can be hidden. A missing/unplayable file shows 视频加载失败 / 教学素材缺失（待补） and never
  blocks training. Opening 教学 during a workout is a sheet over the workout: 返回训练 keeps the draft.
- **Creators (S06, 动作 → 博主收藏, `/collections`):** two preset creators 博主 A / 博主 B (the two Douyin
  share links; names, avatars and methods are not invented, edit them yourself), shown side by side at the
  same size. 添加视频链接: link, creator, your own title, tags, notes and linked exercises; 只看此博主 filters;
  links open on Douyin. 复制为计划 copies the exercises you confirm (exercises needing unconfirmed equipment
  can't be chosen) into a new **inactive** one-day plan with the library's suggested sets, then opens it for
  editing; nothing is generated automatically.
- **Local teaching files (deployer, S06):** there is no browser upload. Put a legally usable MP4/WebM/GIF on
  the machine and register it:
  `node scripts/media-register.mjs --file clip.webm --exercise incline_db_press --license "<who allows it>" [--author …] [--source <url>] [--title …] --local|--remote`
  (checks extension + magic bytes, ≤ 50 MB, never SVG/HTML; stores it in the private bucket `gym-trace-media`
  as `media/<sha256-prefix>.<ext>` and records path, sha256, size, licence). The app serves it only to the
  logged-in user with a fixed content type. **Production is blocked until R2 is enabled** on the Cloudflare
  account (dashboard → R2) and a binding is added to `wrangler.jsonc`:
  `"r2_buckets": [{ "binding": "MEDIA", "bucket_name": "gym-trace-media" }]` plus `npx wrangler r2 bucket create gym-trace-media`.
  Until then local entries show 素材存储未配置. Locally, the Playwright server binds a simulated bucket
  (`dist/gym_trace_app/wrangler.e2e.json`); `npm run dev` has no MEDIA binding. **Back up the media files
  separately** (the bucket, or your original files): the JSON backup only lists their paths and sha256; after a
  restore, missing files show 待补.
- **History:** month calendar + list, detail, explicit edit (date, sets, notes), delete with confirmation.
  The calendar marks strength with a filled dot and cardio with a ring (both = both); the list shows both.
- **Cardio (S02):** after a push or pull workout is saved, the summary offers 开始有氧 30:00 / 稍后补录 /
  跳过 (leg days and free workouts get no suggestion). Strength is saved first and never depends on cardio;
  跳过 only marks the suggestion, creates no cardio record and never moves the plan. The cardio screen does
  not start by itself: 开始计时, 暂停/继续, 结束计时. Time is computed from absolute timestamps minus pauses,
  so a 30-minute run with a 5-minute pause records 30 minutes, also after the tab was in the background or
  reloaded. Reaching the target only notifies. Record the actual time (editable), distance in km, incline
  (treadmill, may be negative) or resistance level (bike), and under 更多 heart rate, effort 1–10,
  machine number, notes (the machine-kcal field was removed 2026-12-16; older values still show in the
  cardio detail and CSV). Speed and pace are computed by the
  server: 4 km in 30 min = 8.0 km/h, 7:30 /km; no distance = unknown; 0 km = 0 km/h, no pace; bikes show
  speed only. The home page also offers 单独开始有氧 and 补录有氧 (no timer); a strength workout's detail
  page shows its linked cardio and can add more. Cardio drafts use the same local-first sync as strength;
  live cardio cannot start while a strength draft is open. Deleting strength keeps its cardio (unlinked);
  deleting cardio never touches strength. The default target (30 min) is in 设置 and applies to new
  suggestions.
- **Progress (S03, 进步 tab):** three sections 力量 / 有氧 / 总览 and a range of 30 / 90 / 180 days, 1 year
  or all (default 90 days). All numbers come from the server (`/api/v1/analytics/*`) and use only completed,
  not-deleted workouts and their completed working sets (warm-ups, pending, skipped sets/exercises and
  drafts are left out). Nothing is cached: editing or deleting history changes the numbers at once.
  - 力量: pick exercise · equipment · load style (a different machine number, scale or handle, and dumbbell
    pair / single dumbbell / left-right are separate curves). Metrics: 最大重量 (top set, with its reps),
    同次数 (only sets with exactly that rep count; missing = no point), 训练量 (Σ kg × reps × multiplier,
    a rough number; machines in levels, bodyweight and assisted have none) and 估算1RM (Epley, 1–10 reps,
    compound exercises with real kg only). Machines in levels show the level trend; unilateral exercises
    show left or right; assisted shows the assistance (less is better). Tap/hover a point for date, weight,
    reps, sets and equipment. Below: change from the first to the latest point in the range (N/A when the
    baseline is 0 or missing), personal records over all history (first value = baseline, a tie is not a
    PR) and a table of every session. 设为首页关注动作 puts that curve on the home page.
  - 有氧: this week's minutes, distance and sessions; per type and equipment a time / distance / speed /
    pace curve. Average speed = total distance of records with a distance ÷ their time (30 min 4 km + 20 min
    2 km = 7.2 km/h, also when a 10-minute walk without distance is added).
  - 总览: weekly (Monday first) or monthly bars of strength and cardio sessions with a data table, training
    days (strength and cardio dates together), sets, durations (backfills have none), rough volume,
    sets per primary muscle (secondary muscles listed separately) and completed plan days.
  - The home page shows a one-line summary of this week and the chosen focus curve below the start button.
    If statistics fail to load, training is unaffected.
- **Data and backup (S04, 设置 → 数据与备份):**
  - 下载完整备份: one JSON file with settings, equipment, plans, custom exercises, favourites, every workout and
    set, drafts, cardio and cardio suggestions (`format: replog-backup`, `schemaVersion: 6` since 2026-12-16 (archived built-in exercises), with teaching links, media registrations (path + sha256, never the video files), creators and saved videos; older
    version-1 to 5 files are upgraded on import). No password, session, key, log or
    machine path. Drafts that exist only in this browser are **not** in it: the page warns when this device
    holds unsynced edits.
  - CSV (opens in Excel, UTF-8 with BOM): 力量逐组 CSV (one row per set: date, plan day, exercise, equipment,
    machine number, load style, warm-up/working, side, kg / level / assistance, reps, seconds (timed), RIR, status, flags,
    notes) and 有氧 CSV (type, equipment, minutes, km, km/h, pace, incline, resistance, heart rate, kcal,
    RPE, linked strength date). Optional date range; only completed records. Text cells starting with
    `= + - @` are prefixed with `'` so spreadsheets never run them as formulas.
  - 从备份恢复 = replace **all** training data of the account with the file (no merging; the account and
    password stay). The file is checked first (version, size ≤ 8 MB, UUIDs, references, values, history
    snapshots, plan pointers, at most one draft of each kind); the page then shows current vs. incoming
    counts. Open drafts on the server or unsynced drafts on this device must be finished/discarded first.
    先下载当前数据 is offered, and 替换全部数据… asks for an explicit confirmation. The server also saves the
    current data as a **restore point** right before replacing (listed under 恢复点, 7 days, newest 3,
    downloadable and importable). The replacement is one atomic database transaction: any failure rolls
    everything back. Newer, unknown backup versions are refused.
  - After a restore the server's **data epoch** goes up. Every other open tab or device then gets "数据已在
    其他地方恢复备份" on its next save (HTTP 409) and must refresh; its old local drafts are removed at the
    next session check, so they can never overwrite the restored data.
  - 清除本机数据 removes this device's drafts and cached app files (the server is not touched). Logging out
    also clears this account's drafts.
- **Install and offline (PWA):** iPhone: Safari → 分享 → 添加到主屏幕. Android: Chrome menu → 安装应用 /
  添加到主屏幕. The installed app caches only its own static files (never API data). Opened without
  network, it shows 离线 with the drafts saved on this device; a draft can be continued (marked 离线, kept
  locally). Logging in, starting a new workout and finishing are not possible offline. When the network is
  back, the account is checked first, then the drafts sync (a conflict asks as usual). A new version shows
  "新版本已就绪 · 更新" on the main pages only (never during a workout) and switches only on that tap.
  Browsers may delete local data at any time: local drafts are a short-term safety net, not storage.
- **Body metrics (2026-12-14, activity kcal removed 2026-12-16):** home card 体重 (记录体重), progress tab
  身体 (7/30/90 天, weight line + 7-day average toggle, edit/delete entries), settings 个人资料 (身高,
  显示身体数据). Weight log in kg with one decimal, several per day allowed, the last one counts; the 7-day
  average shows from 2 days with data. No step counting and no activity kcal (a web app cannot read Apple
  Health; manual entry was dropped by the user). Weights are in the JSON backup and in
  `/api/v1/export/weights.csv`. Spec: [Docs/features/body-metrics.md](Docs/features/body-metrics.md),
  [Docs/features/remove-activity-kcal.md](Docs/features/remove-activity-kcal.md).
- **Load suggestions (S07, 2026-12-16):** during a workout each exercise shows one line from the last
  finished workout of the same exercise, equipment and target: 加重 (all target sets at the rep max with the
  same load and effort 轻松/正好), 先确认 (no effort check), 保持并加次数, 有不适 or 低于下限. 采用 fills the
  suggested load into the not-yet-done sets of the current draft only; 忽略 hides it. After the last set
  of an exercise a one-tap row 轻松 / 正好 / 吃力 / 有不适 records the effort. Each equipment has a 最小加重
  (defaults: 档位 +1, kg machines/cables +5 kg, dumbbells +2 kg each, others +2.5 kg; empty = no increase
  suggested). Settings switch 显示加重建议. Bodyweight, assisted and timed exercises get no load
  suggestion. Apply migration 0008 (`npm run db:migrate:local`; production: back up, then
  `npm run db:migrate:remote`). Spec: [Docs/features/progression.md](Docs/features/progression.md).

## How login works

- Single account. Username = `APP_USERNAME` (in `wrangler.jsonc`), password = secret `APP_PASSWORD`.
  There is no sign-up and no default password. To change the production password: Cloudflare
  dashboard → Workers & Pages → `gym-trace-app` → Settings → Variables and Secrets → edit
  `APP_PASSWORD`. Every existing session is then logged out automatically.
- After login the browser holds an HttpOnly session cookie (`__Host-gt_session` in production,
  `gt_session` locally). The database stores only a SHA-256 hash of it. Sessions last 30 days;
  "退出登录" revokes the session on the server.
- State-changing requests need the `X-CSRF-Token` header (returned by `GET /api/v1/auth/session`)
  and a same-origin `Origin` header, otherwise 403.
- Too many wrong passwords (5 per IP and username, or 20 per IP, within 15 minutes) → 429, try later.
- Business writes also send `X-Data-Epoch` (the restore generation from `GET /api/v1/auth/session`).
  An older epoch → 409 `stale_epoch`; while a restore runs → 409 `restore_in_progress`.
- In production the API refuses plain HTTP (GET → 308 to HTTPS, writes → 403); loopback HTTP is allowed
  for local runs.

## Configuration and secrets

| Where | What goes there | Committed? |
|---|---|---|
| `wrangler.jsonc` | Worker name, compatibility date, bindings (D1/KV/R2 IDs), non-secret vars (`APP_USERNAME`, `APP_TIMEZONE`, `APP_ENV`) | Yes |
| `.dev.vars` | Values for **local** development (`KEY=value` lines): `APP_ENV=development`, `APP_PASSWORD`, `SESSION_SECRET` | **No** (git-ignored) |
| `.dev.vars.example` | The same keys as `.dev.vars` with placeholder values | Yes |
| Cloudflare secrets | Secrets for **production**, set with `npx wrangler secret put <NAME>` | Stored by Cloudflare |

Never put real keys, tokens or passwords in `wrangler.jsonc`, the README or any committed file.

| Name | Kind | Meaning |
|---|---|---|
| `APP_USERNAME` | var | The login name (`YSG`) |
| `APP_TIMEZONE` | var | `Asia/Singapore` |
| `APP_ENV` | var | `production` in `wrangler.jsonc` (Secure cookies). Set `development` only in `.dev.vars`. Anything else counts as production. |
| `APP_PASSWORD` | secret | The login password. Missing or empty → login answers 503. |
| `SESSION_SECRET` | secret | At least 32 random characters, used for HMACs (sessions, CSRF). Generate with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. Changing it logs everyone out. |

## Deploying

Production runs on `https://gym-trace-app.<your-subdomain>.workers.dev` (HTTPS by Cloudflare; the static
app and `/api/v1` come from the same Worker, same origin). The remote D1 database `gym-trace-app` was
created in S04 and its id is in `wrangler.jsonc`.

```bash
npm run cf:whoami    # right account?
npm run deploy       # build → remove/forbid local secret files in dist → remote D1 migrations → wrangler deploy
```

`scripts/deploy.mjs` deletes the `.dev.vars` copy the Vite plugin places in `dist/gym_trace_app/` and stops
if any `.dev.vars*`/`.env*` file is left in the build output. (`wrangler deploy` never uploads `.dev.vars`
anyway; the deploy output lists every uploaded static file and every binding, so you can check that only
`DB`, `APP_USERNAME`, `APP_TIMEZONE` and `APP_ENV` are bound.) Requesting `/.dev.vars` online returns the
app's HTML, not a file.

**Secrets (once, then they survive deploys):**

```bash
# SESSION_SECRET: random, piped straight in (never printed or saved).
node -e "process.stdout.write(require('crypto').randomBytes(48).toString('base64url'))" | npx wrangler secret put SESSION_SECRET -c dist/gym_trace_app/wrangler.json
# APP_PASSWORD: typed at the prompt (or set in the dashboard → Variables and Secrets).
npx wrangler secret put APP_PASSWORD -c dist/gym_trace_app/wrangler.json
npx wrangler secret list -c dist/gym_trace_app/wrangler.json   # names only, never values
```

Until `APP_PASSWORD` is set, login answers 503 "登录暂不可用" (no default password). Changing either
secret logs every session out.

**Local data and the database id:** local D1 files in `.wrangler/state` are keyed by `database_id`. When
the placeholder id was replaced in S04, the existing local file was copied to the new key (the old file is
kept), so local data stayed. If you ever change the id again, do the same or re-run migrations on an empty
local database.

### Custom domain (recommended for users in mainland China)

`*.workers.dev` addresses are often unreachable from mainland China. To use the app there, add a
domain you own to Cloudflare (its DNS must be managed by Cloudflare), then attach it to the Worker:
dashboard → **Workers & Pages → your Worker → Settings → Domains & Routes → Add → Custom domain**.

### Automatic deploys from GitHub (optional)

Dashboard → **Workers & Pages → your Worker → Settings → Builds → Connect** to this GitHub repo.
Each push to the chosen branch then builds and deploys automatically. (Not set up; `npm run deploy` is
the supported path because it also applies migrations and checks the build output.)

## Backups (operations)

Two layers, both for the maintainer only:

1. **In the app:** 设置 → 数据与备份 → 下载完整备份 (portable JSON, restorable in the app; see
   [Using the app](#using-the-app)).
2. **Whole database dump** with `scripts/d1-backup.mjs` (uses `wrangler d1 export`, a consistent export
   of the D1 database; there is no SQLite file or WAL to copy on Cloudflare):

   ```bash
   npm run backup:d1                                   # remote D1 → ../gym-trace-backups/ (outside the repo), keeps 7
   BACKUP_DIR=E:/backups/gym node scripts/d1-backup.mjs # another disk is better
   node scripts/d1-backup.mjs --local                  # the local dev database instead
   node scripts/d1-backup.mjs --verify <dump.sql>      # load into an isolated local D1 (.wrangler/verify), print row counts + FK check
   ```

   The dump is rewritten into restore order (all tables first) because the raw export lists tables
   alphabetically and would fail on import. It contains every table, including session hashes, so keep
   it private and never commit it. The app never sends backups to third parties.
   **Daily schedule (example, not installed):** Windows Task Scheduler → action `node scripts\d1-backup.mjs`,
   start in the project folder, daily at 03:30; or cron `30 3 * * * cd /path/to/Gym-Trace-App && node
   scripts/d1-backup.mjs`. The script keeps the newest 7 dumps (`--keep N`).
   **Restore a dump** into a new, empty D1 database (then point `wrangler.jsonc` at it, or copy data back):
   `npx wrangler d1 create gym-trace-app-restore` → `npx wrangler d1 execute gym-trace-app-restore --remote --file <dump.sql>`.
3. **D1 Time Travel** (built in, last 30 days on the paid plan / 7 days on free): restore the remote
   database to a point in time with `npx wrangler d1 time-travel info gym-trace-app` and
   `npx wrangler d1 time-travel restore gym-trace-app --timestamp <ISO time>`. This overwrites the live database:
   take a dump first.

## Security checks

Verified against the production URL after the S04 deploy (commands use `curl`; replace `<url>`):

| Check | Command | Expected |
|---|---|---|
| HTTPS + health | `curl -i <url>/api/v1/health` | 200 `{"status":"ok","db":"ok"}`, `Cache-Control: no-store`, HSTS, CSP `default-src 'none'`, `X-Frame-Options: DENY`, nosniff, `Referrer-Policy` |
| App shell headers | `curl -I <url>/` | CSP `default-src 'self'` (no inline scripts), `frame-ancestors 'none'`, HSTS, COOP, Permissions-Policy |
| Plain HTTP | `curl -i http://…/api/v1/health` | 308 to HTTPS (writes: 403). `*.dev` is HSTS-preloaded, so browsers never use HTTP |
| Anonymous private API | `curl <url>/api/v1/plans/current` | 401 |
| Cross-origin write | `curl -X POST -H "Origin: https://evil.example" …/auth/login` | 403 |
| No password configured | login POST before `APP_PASSWORD` exists | 503 |
| OpenAPI | `curl <url>/api/v1/openapi.json` | 401 in production |
| Local secrets not shipped | `curl <url>/.dev.vars` | the app's HTML, no `APP_PASSWORD`/`SESSION_SECRET` text |
| Service worker | `curl -I <url>/sw.js` | 200, `Cache-Control: no-cache` |

Production cookie (`__Host-gt_session`, Secure, HttpOnly, SameSite=Lax, Path=/), CSRF, Origin, expiry,
logout, rate limit, epoch and plain-HTTP rules are covered by `npm test`. Logs record only error kinds,
never bodies, cookies or credentials. Dependency check: `npm audit --omit=dev` → 0 vulnerabilities
(2026-12-13); the dev-only tool chain (drizzle-kit) has 4 moderate advisories that are not shipped.

## Known limits

- **Real phones not tested yet:** offline/PWA/390 px/320 px flows are verified in Playwright (Chromium
  with phone viewports, offline emulation and a real service worker). iOS Safari and Android Chrome on
  real devices are still to be checked: login, 添加到主屏幕, open offline with a draft, reconnect.
- iOS has no install prompt and no custom splash images (it shows a plain screen with the icon); Android
  builds the splash from the manifest.
- `*.workers.dev` may be unreachable from mainland China; a custom domain fixes that.
- The free Workers plan allows about 10 ms CPU per request. Restoring a very large backup (thousands of
  workouts) could exceed it (the import has a hard 8 MB limit); the whole-database dump has no such limit.
- Restore replaces everything; there is no merge. Unsynced drafts on other devices are discarded by design.
- Browsers may evict local drafts; they are not a backup.
- S06 local teaching files need R2 (not enabled on the account yet): in production they show 素材存储未配置;
  links and embeds work. Embeds cannot report playback errors, so the original-site link is always shown.

## Project structure

```
Gym-Trace-App/
├── backend/
│   ├── src/              # Worker: index.ts (Hono app), routes/, auth/, training/, cardio/, analytics/, backup/ (spec = backup contract), media/ (S06 URL rules, teaching media, creators), db/schema.ts
│   ├── migrations/       # D1 SQL migrations (generated by drizzle-kit; never edit applied ones)
│   └── test/             # API tests (run inside workerd)
├── frontend/
│   ├── index.html
│   ├── public/           # static files: _headers (security headers), manifest.webmanifest, icons/
│   ├── sw-template.js    # service worker source; the build writes dist/client/sw.js with the precache list
│   └── src/              # React app: pages/, components/, lib/ (api, auth, draftStore, pwa, draft hooks), styles/
├── tests/e2e/            # Playwright tests
├── scripts/              # e2e-server.mjs (isolated Playwright server), deploy.mjs, d1-backup.mjs, make-icons.mjs, media-register.mjs (S06), wger-import.mjs + wger/zh.json (exercise reference)
├── Docs/                 # design docs (SPEC, stage plans, progress)
├── wrangler.jsonc        # Worker + D1 config, non-secret vars
├── vite.config.ts        # Vite + React + Cloudflare plugin
├── vitest.config.ts      # Worker tests config
├── playwright.config.ts
├── drizzle.config.ts
├── .dev.vars.example     # template for local secrets
├── package.json
├── README.md
└── LICENSE
```

## npm scripts

| Script | What it does |
|---|---|
| `npm run dev` | Local dev server on http://localhost:5173 (app + API) |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | TypeScript checks |
| `npm test` | API tests (Vitest in workerd) |
| `npm run test:e2e` | Playwright end-to-end tests |
| `npm run check` | typecheck + test + build |
| `npm run db:generate` | Generate a new migration from `backend/src/db/schema.ts` |
| `npm run db:migrate:local` | Apply migrations to the local D1 in `.wrangler/state` |
| `npm run db:migrate:remote` | Apply migrations to the production D1 (also part of `npm run deploy`) |
| `npm run deploy` | Build, check the output for local secret files, migrate remote D1, deploy |
| `npm run backup:d1` | Dump the production D1 to `../gym-trace-backups/` (see [Backups](#backups-operations)) |
| `node scripts/make-icons.mjs` | Re-render the PNG app icons from the favicon design |
| `node scripts/wger-import.mjs extract … / build …` | Rebuild the exercise reference (`frontend/src/data/exercise-reference.json`) from a wger checkout and `scripts/wger/zh.json`; usage in the script header |
| `npm run cf:login` | Log Wrangler in to your Cloudflare account (opens a browser) |
| `npm run cf:whoami` | Show which Cloudflare account Wrangler is using |
| `npm run cf:logout` | Log Wrangler out |

## Troubleshooting

| Problem | Fix |
|---|---|
| `wrangler login` opens the browser but the terminal never finishes | The browser redirects to `localhost:8976`. Make sure nothing else uses that port and no proxy intercepts `localhost`. Retry, or use an API token (Option B). |
| `npm install` or `wrangler login` times out | A network or proxy problem. Set `HTTPS_PROXY` for the shell, or use an npm mirror for installs. |
| `*.workers.dev` URL does not open | Often blocked in some regions; use a custom domain (see [Deploying](#deploying)). |
| Login says "登录暂不可用" (503) | `APP_PASSWORD` is missing/empty or `SESSION_SECRET` is shorter than 32 characters. Check `.dev.vars` (local) or the Worker's secrets (production), then restart `npm run dev`. |
| API answers 500 "no such table" locally | Run `npm run db:migrate:local`. |
| Workout page shows "本机存储不可用" | The browser blocks IndexedDB (e.g. some private modes). Stay online until the status says 已同步. |
| Login says "尝试次数过多" (429) | Wait the shown minutes. Locally you can reset by deleting `.wrangler/state/` and migrating again. |
| "数据已在其他地方恢复备份" | A backup was restored (here or on another device). Tap 刷新页面; drafts from before the restore are removed. |
| The app does not show a new version | Go to a main page (not the workout screen) and tap 更新 on the banner, or close all tabs of the app and reopen. |
| Restore button disabled | Finish or discard the open server draft, or sync/clear this device's unsynced drafts (the page lists what blocks). |
| `wrangler d1 execute --file` on a raw `wrangler d1 export` dump fails with "no such table" | Use dumps written by `scripts/d1-backup.mjs` (already in restore order). |
| `Authentication error [code: 10000]` on deploy | Token missing permissions or logged in to the wrong account. Run `npm run cf:whoami`. |

## License

[MIT](LICENSE)
