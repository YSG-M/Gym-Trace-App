# RepLog v2｜项目总规范

## 目标与开发纪律
开发可长期自用的个人健身 Web App（不是静态原型）。健身房手机操作优先，简体中文，kg、km、Asia/Singapore。默认推/拉/腿三分化，推日和拉日力量结束后建议 30 分钟有氧，腿日无默认有氧。重量、次数、日期、历史与真实进步曲线为核心；教学、其他计划也需要交付，但分阶段做。单用户，无 AI API、无社交、无广告、无商城、无自动抓取抖音。

本文件是全局约束和唯一阶段优先级表；各阶段的细节以对应 docs/stages/Sxx.md 为准。阶段内容不重复定级。每次会话只实现指定阶段，前一阶段验收未通过先修复，不提前实现后续功能。先读现有 repo、SPEC.md、PROGRESS.md、当前阶段文档；保持现有业务数据与已通过测试，不因新阶段重构全项目。若已有其他技术栈，先报告冲突，不能擅自迁移或覆盖；新项目必须使用下述固定技术栈。小问题自行选择最简单方案并记录；安全、数据破坏或无法兼容的阻塞项必须明确报告。不要假装执行未运行的测试，不用假数据填充正式环境。

## 阶段与发布门槛（唯一优先级来源）
| 阶段 | 优先级 | 唯一职责 | 完成条件 |
|---|---|---|---|
| S00 | P0 | 工程骨架、单用户鉴权、UI 基础 | 本地可运行、迁移、鉴权测试 |
| S01 | P0 | PPL、器械、逐组力量记录、草稿、计时、历史 | 真实训练端到端通过 |
| S02 | P0 | 推拉后 30 分钟有氧、独立有氧、记录与日历联动 | 有氧与力量独立且可关联 |
| S03 | P0 | 进步图表、PR、周统计 | 指标数值验收通过 |
| S04 | P0 | 导出恢复、PWA、部署与安全发布 | 恢复测试、手机测试、HTTPS 配置完成 |
| S05 | P1 | 其他训练计划、自定义动作与动作库 | 编辑、器械匹配、历史测试通过 |
| S06 | P1 | 教学视频/动画、两位博主收藏 | 收藏、媒体降级测试通过 |
| S07 | P1 | 双进阶建议、身体数据 | 建议规则与数据验收通过 |

P0 = S00–S04；S04 本地发布门槛通过且目标环境 HTTPS/安全验收通过才允许对外部署；无公网条件仅标部署待验证，不阻塞后续本地开发。P1 = S05–S07，按序继续，属于完整产品目标，但不能阻塞前期记录功能。S01 可在本机先用；未完成阶段不显示无效入口，必要时说明尚未上线。无完整跨设备离线冲突合并、自动视频分析、暗色模式、健身照片、穿戴设备同步、精确热量模型；后续另议，不预先建表或做占位。

## 固定技术选型
- 前端：React + TypeScript + Vite，React Router，原生 CSS Modules + CSS variables（不用 Tailwind），Lucide 图标，Recharts（S03）。服务端状态走 API；仅在必要处使用 React hooks/context，不引入大型状态框架。
- 后端：Python FastAPI + Pydantic + SQLAlchemy 2 + Alembic；SQLite，foreign_keys=ON，WAL，busy_timeout，事务保护写入；单实例、单 worker。依赖锁定，迁移可重复执行但不可篡改已发布 migration。
- 部署：Docker Compose，Caddy 负责同源静态文件、/api 转发与 HTTPS；SQLite 文件持久卷。仅 Caddy 对外，API 不暴露公网。开发用 Vite 同源代理。没有域名/证书就不声称公网已部署，不擅自购买域名、配置路由器或开放端口。
- 单用户账号；不开放注册。密码 Argon2id 哈希，opaque 随机 session（数据库仅保存 token hash），HttpOnly、SameSite=Lax、生产 Secure cookie，过期、注销撤销、状态变更 CSRF token 和 Origin 校验，登录限速。账号初始化通过 CLI/安全输入；无默认密码、无明文密钥。每条私有 API 校验会话，不允许任意 URL 服务端抓取。S00 本地开发允许 loopback HTTP，生产必须 TLS。
- 目录：backend/、frontend/、docs/stages/、tests/、compose.yaml、SPEC.md、PROGRESS.md、README.md。API /api/v1。OpenAPI 为实际接口合同；schema、API、UI 与计算分层。测试 pytest、Vitest、Playwright；真实数据库用独立临时文件测试。

## 全局数据约束
- 稳定 UUID（内置动作/模板可用固定 UUID），服务端 SQLite 为最终事实来源，客户端生成请求 UUID 用于幂等。模板、设备和动作元数据与历史快照分离；训练开始复制动作/名称/目标组次/设备配置/负重口径/计划日信息。历史编辑只能显式修改历史；模板编辑不回写历史。归档而非删除被引用实体。
- 存储 UTC 时间戳，local_date 独立按 Asia/Singapore 保存，可补录/改日期；跨午夜归属开始时本地日期，周一为周首。同日允许多个训练。历史筛选按 local_date；同日期按实际时间和 UUID 稳定排序。重量用整数克，距离整数米，时长整数秒；API 输入 kg/km 可转换并校验。null 不是 0；拒绝负值、NaN/Infinity、非法枚举和不存在的外键。数据迁移、seed 幂等，用户编辑不被覆盖。
- 同一训练只允许一个活动力量草稿（同一账号可跨设备继续已同步部分）；本地未同步草稿不等于云端已保存。S01 实现最小 IndexedDB 草稿 + revision 冲突检测，不做自动跨设备合并；网络异常不静默覆盖；S04 才提供离线打开 app shell。仅在线确认正式完成，离线清楚显示待保存；不能承诺永久保留浏览器数据。已完成力量与有氧独立，不因有氧失败丢失力量数据。
- 统计和 PR 从有效记录计算，不独立缓存成绩当事实；热身、未完成、删除、废弃排除。训练量/1RM 的精确规则见 S03。历史变化须重新计算。备份合同见 S04；以后每新增持久实体就更新备份 schema 和测试。

## UI / UX（所有阶段共同遵循）
> **2026-12-14 维护者决定（覆盖本节视觉条款）**：视觉风格改为参考一款热量追踪 App 的风格（暖橙→绿渐变头部、大圆角白卡片、环形指标、深色圆形主按钮），只借鉴风格，不照搬布局与素材。本节的颜色值、「无渐变」「圆角 10–12px」等视觉条款作废，改由 Codex 在 `Docs/ui-handoff.md` 与 `frontend/src/styles/global.css` 中定义。本节的可访问性（WCAG AA、focus-visible、44px 触控区、减少动画）、导航、布局宽度、状态（加载/空态/错误）和真实数据原则继续有效。

视觉：成熟的运动日志工具，简洁、温和、有秩序。暖白底 #F6F7F4，表面 #FFFFFF，正文 #202722，次级 #606B63，边界 #E1E6E0，主色 #285A43，成功 #26734D，错误 #B5473A，图表次色 #557B93。无渐变球、玻璃拟态、巨大 hero、emoji 装饰、彩虹卡片、过度阴影和满屏胶囊。以列表、留白、分割线、清晰排版为主。8px 间距体系（4/8/12/16/24/32）；圆角 10–12px；系统字体 + PingFang SC / Noto Sans SC / Microsoft YaHei；标题 24px、区块 16–18px、正文 14–16px、辅助 12–13px；数字 tabular-nums。WCAG AA 对比度，状态不只靠颜色，focus-visible、表单标签、减少动画；关键触控区至少 44px。

移动端底部导航「训练 / 计划 / 历史 / 进步 / 动作」，按阶段逐步启用，只显示真实页面。首页右上设置。桌面侧栏，内容最大 1100px、训练输入最大 720px；移动端单列 16px 边距，支持 safe-area，键盘弹出时输入区可滚动到可见位置。训练中收起主导航，突出固定底部计时/结束操作。不要把表格每格变成卡片。所有交互有 loading、空态、错误与可重试状态；图表和媒体故障不得阻塞训练。宽度 320/375/390/430/768/1280 验收。

首页重点：今天日期、下一次训练、恢复草稿、开始按钮；完成后有氧建议仅 S02 起可见。计划详情列出动作与组次；历史与进步各自独立，不用首页塞满指标。页面逐阶段补齐，不能为了视觉效果伪造记录。图表用真实日期、轴和单位，不无意义平滑、不画 3D、不画假数据。教学媒体默认不自动播放。

## 每次 Claude Code 会话工作协议
1. 读 SPEC.md、PROGRESS.md、当前阶段文件和相关代码；确认前序 gate，检查 git status，不覆盖无关用户更改。
2. 列简短本阶段实施方案，然后实际修改代码、迁移、测试、运行；只完成当前阶段。测试覆盖正常、异常、权限、边界以及上一阶段核心回归。
3. 在 PROGRESS.md 写实际实现、文件/迁移、运行命令与真实结果、未完成/限制、决策、下一阶段建议。未完成标 PARTIAL/BLOCKED，不可标 PASS。README 同步必要启动/操作方法。未经授权不推送、不公开服务、不清空生产数据库。
4. 当前阶段通过即停止；回复简洁列出完成项、测试、阻塞、下一阶段。下一次新会话由用户发指令进入下一阶段；不要一口气读取所有阶段全文或实现全部。

## Cloudflare 适配（2026-12-13 维护者决定，覆盖上文冲突条款）
维护者要求部署到 Cloudflare，选择「TS 版 Workers」与「密码放 Cloudflare Secret」。以下条款**取代**上文「固定技术选型」「目录」中与之冲突的部分；其余 SPEC 规则（数据约束、UI/UX、阶段纪律、测试要求）不变。各阶段文档里提到 FastAPI/Pydantic/SQLAlchemy/Alembic/pytest/Docker/Caddy/sqlite backup API 的地方，按本节映射执行，并在 PROGRESS.md 记录映射。

### 技术栈映射
| SPEC 原文 | 本项目实际 |
|---|---|
| React + TS + Vite、React Router、CSS Modules、Lucide、Recharts | 不变 |
| FastAPI + Pydantic | Cloudflare Worker + Hono + Zod；OpenAPI 由 `@hono/zod-openapi` 生成，作为接口合同（`GET /api/v1/openapi.json` 需登录或仅开发环境） |
| SQLAlchemy 2 + Alembic + SQLite 文件 | Drizzle ORM + D1（SQLite）；迁移为 `backend/migrations/*.sql`，用 drizzle-kit 生成，`wrangler d1 migrations apply` 执行；已发布迁移不可修改。D1 默认 foreign_keys 开启，不用 WAL/busy_timeout；写入用 `db.batch()`（原子）代替事务 |
| pytest + 临时 SQLite 文件 | Vitest + `@cloudflare/vitest-pool-workers`（每个测试独立 D1 存储，自动应用迁移）；前端 Vitest；Playwright 端到端用独立持久化目录 `.wrangler/e2e`，与个人本地数据 `.wrangler/state` 分开 |
| Docker Compose + Caddy + HTTPS | 一个 Worker 同时服务静态资源（Workers Static Assets，SPA fallback）和 `/api/v1`，同源；HTTPS 由 Cloudflare 提供（`*.workers.dev`）。开发用 `@cloudflare/vite-plugin`（`npm run dev`，同源，跑在 workerd） |
| sqlite backup API 运维备份、cron | `wrangler d1 export` 脚本（存到 repo 外的目录）+ D1 Time Travel 时间点恢复；不擅自建定时任务 |
| 本地私有媒体目录 + CLI 登记（S06） | 私有 R2 bucket + CLI 登记；**账号当前未启用 R2**，S06 只做外链/嵌入/待补，本地素材路径标 BLOCKED（等维护者在控制台启用 R2），不阻塞其他功能 |
| Argon2id 密码哈希、CLI 改密码 | 见下「鉴权」 |

### 目录
`frontend/`（React 应用）、`backend/`（Worker 源码 `backend/src`、`backend/migrations`）、`tests/`（e2e 等跨层测试；单元测试可就近放）、根目录 `package.json`、`vite.config.ts`、`wrangler.jsonc`、`README.md`。设计文档保持在 `Docs/Project Architecture Design/`（SPEC.md、PROGRESS.md、docs/stages/），不要移动。单个 npm 项目（不用 workspaces，除非确有必要）。

### Cloudflare 资源与配置
- Worker 名 `gym-trace-app`，部署到 `*.workers.dev`（维护者在新加坡、暂无域名）。开启 observability 日志，日志不记录凭据或训练私人内容。
- D1 数据库 `gym-trace-app`，binding `DB`。只在 S04 发布时创建远程库（`wrangler d1 create`）并写入 `wrangler.jsonc`；之前只用本地 D1。
- vars：`APP_USERNAME="YSG"`、`APP_TIMEZONE="Asia/Singapore"`、`APP_ENV`（`development`/`production`）。
- secrets：`APP_PASSWORD`（登录密码）、`SESSION_SECRET`（≥32 字节随机，用于 HMAC）。本地放 `.dev.vars`（git 忽略，提供 `.dev.vars.example` 占位）；生产用 `wrangler secret put`。任何密码/secret 不写进代码、文档、Wiki、日志、测试快照。
- 免费版 Workers 每请求 CPU 约 10ms：不做重 CPU 计算（无 Argon2/大量 PBKDF2）；统计查询注意索引与分页。

### 鉴权（取代 Argon2id/CLI 条款）
- 单账号：用户名 = `APP_USERNAME`，密码 = secret `APP_PASSWORD`。维护者在 Cloudflare 控制台（Worker → Settings → Variables and Secrets）修改密码。secret 缺失或为空时登录返回 503，不存在默认密码。
- 校验：分别对输入和 `APP_PASSWORD` 计算 HMAC-SHA256(key=`SESSION_SECRET`) 后常量时间比较；用户名同理；错误统一提示「账号或密码错误」。
- `users` 表仍保留（单行，按 `APP_USERNAME` 幂等创建，`password_hash` 列可空、现阶段不用），为将来多用户留位；业务表都带 `user_id`。
- session：32 字节随机 opaque token 放 HttpOnly cookie（生产 `__Host-` 前缀 + Secure + SameSite=Lax + Path=/；本地 loopback HTTP 可无 Secure）；D1 `auth_sessions` 只存 SHA-256(token)、过期时间、撤销时间、`credential_fp`（= HMAC(SESSION_SECRET, APP_PASSWORD) 的前缀/全值）。每次请求核对 `credential_fp` 与当前 secret 推导值，不一致即视为失效（改密码 → 所有旧 session 失效）。注销撤销。
- CSRF：session 绑定的随机 CSRF token，经 `GET /api/v1/auth/session` 返回给前端（JS 可读 CSRF token，但读不到 session token），状态变更请求须带 `X-CSRF-Token`，并校验 `Origin`（同源）；缺失/错误 → 403。失效 session → 401。
- 登录限速：D1 表按 IP（`CF-Connecting-IP`）+ 用户名计数的滑动窗口，超限 429。
- 私有 API 一律 `Cache-Control: no-store`；安全响应头（CSP、X-Frame-Options/frame-ancestors、nosniff、Referrer-Policy）由 Worker 统一加，S00 先加基础版，S04 收紧并验证。

### 工作方式
- 每个阶段由一个独立会话完成（主会话按顺序派发、验收）。阶段会话不 `git commit`/`push`（由维护者提交），只做本阶段；完成后更新 PROGRESS.md、`Docs/PROGRESS-zh.html`（progress skill）、`.agent-wiki/summaries/<阶段>.md`，然后停止。
- S04 获得维护者授权：通过本地发布门槛后，可创建远程 D1、设置生产 secrets、`wrangler deploy` 到 workers.dev，并做线上 HTTPS/安全验收。生产密码由主会话生成并交给维护者，阶段会话不得打印或记录。
