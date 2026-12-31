# CHANGELOG

本文件记录每个已发布版本的实际改动。发版说明由 `.github/workflows/release.yml` 按版本号从本文件抽取，
不再手工另写一份，避免说明与代码脱节。

## v2.20.6

**主题：最后一道没人守的门——schema.sql 漂移。**

v2.20.5 把发布门禁补齐后，我把「还有哪件事改错了现在不会被发现」过了一遍，剩这一条：

- 空库首启靠 `prisma/schema.sql` 建表（standalone 里没有 prisma CLI，见 v2.20.1）。
  这份 DDL 是 `schema.prisma` 的生成副本。**改了模型忘了重新生成**，CI 全绿、发版成功，
  但用户拿到的新库会少表/少列——只有真实部署那一步才炸。

### 新增门禁

- CI 的 `类型检查 + Lint` job 与 Release 的打包 job 都加了「`schema.sql` 必须与 `schema.prisma` 一致」：
  现场跑 `prisma migrate diff --from-empty --to-schema-datamodel` 再 `diff -u`，不一致直接红，
  并提示运行 `bun run db:schema` 重新生成。当前实测两份逐字节一致（10595 B）。

### 验证

- 本地复现：生成结果与仓库内 `prisma/schema.sql` 逐字节相同（`diff -q` IDENTICAL）。
- 发布后由 `verify-artifact` job 自动复验产物（下载 → sha256 → 解压 → 空库起服务 → 真浏览器）。

## v2.20.5

**主题：把「门禁」本身当产品做了一遍——旧门禁只拦了一部分，剩下的都是发版踩过的坑。**

v2.20.4 之后我回头逐条查了四个 workflow，发现门禁还漏了六处，全部补齐。

### 补上的门禁

- **版本一致性（发布硬门禁）**：新加 `preflight` job，要求 tag 必须等于 `package.json` 版本。
  旧流程用 `package.json` 推出的 tag 名去 `gh release create`，tag 打错时会替别的 tag 发版；
  而且 `workflow_dispatch` 定义的 `inputs.tag` **从来没被引用过**（手动触发必错）。
- **CHANGELOG 硬门禁**：本版本条目必须存在且非空行数 ≥ 5。旧流程缺条目只写「见 CHANGELOG.md」就放行，
  发版说明可以整段空白。
- **发布产物实测（新 job `verify-artifact`）**：发完之后把 tar.gz 从 Release 下载回来 → `sha256sum -c` →
  解压到干净目录 → 用**两层都不存在的库目录**启动 → 真浏览器走完注册/新建/刷新恢复/保存/阅读，
  并核对 `/api/version` 就是本版。旧流程只生成 sha256 从不校验，`verify-artifact` 脚本也从没进过流水线。
- **打包后自检指纹**：`tar` 完立刻 `sha256sum -c`，对不上就不上传。
- **Lint warning 棘轮**：`eslint . --max-warnings 232`，把现有 232 条冻结住，新增一条即红
  （以前只有 error 拦人，warning 可以无限加）。
- **镜像冒烟进 PR**：`docker.yml` 增加 `pull_request`（仅当 Dockerfile / 入口脚本 / 依赖变动），
  只跑镜像构建+登录冒烟、不推镜像；以前 Dockerfile 改坏要到发版那一刻才知道。

### 新增本地入口

- `bun run verify:all`：类型 → Lint → 单测 → 构建 → 集成 → E2E 一条命令跑完全门禁
  （原来 `bun run verify` 只含前三项，容易误以为过了全门禁）。
- `scripts/verify-artifact.mjs` 支持 `CHROMIUM_PATH`（CI 用 Playwright 自带浏览器）与
  `EXPECT_VERSION`（版本不符直接失败）。

### 验证

- 本地 `bun run lint`（带 232 预算）通过；`bun run test` 110 passed；集成 24 passed；E2E 4 passed。
- 发布后由 `verify-artifact` job 自动复验（结果见该次 Release 的 workflow 运行记录）。

## v2.20.4

**主题：拿发布出去的包，用真浏览器点一遍——又揪出三个「看着好了其实没好」的缺陷。**

v2.20.3 发布后我做的不是再跑一遍单测，而是把 tar.gz 解压到别处、起服务、用 Chromium 走
「注册 → 新建 → 刷新 → 保存 → 首页 → 阅读」。结果第一版脚本就卡在保存上，暴露出三个问题：

### 修复

- **恢复出来的草稿存不进去**：草稿恢复只调了 `setBlocks`，没同步 `blocksRef`。编辑器里所有
  「读当前内容」的动作（完成/复制/导出/AI 标记）都从 `blocksRef` 取，所以画面里明明有字，
  一点「完成」就报「内容为空，无法保存」。现在恢复时同步写 ref。
- **恢复后标题变「未命名卡片」**：父级保存读的是自己的 `editorTitle`，草稿恢复只 setTitle 没回传，
  于是正文在、标题空。现在恢复时把标题同步回父级。
- **草稿阶段的上报 400**：新卡草稿的占位 id（`__draft__`）被当成真卡片去 POST `/api/format-history`，
  每次手动保存都在控制台留一条红色 400。现在草稿阶段直接跳过。

### 新增

- `scripts/verify-artifact.mjs`（`bun run verify:artifact`）：对发布产物跑真实浏览器主链路，
  顺带产出四张截图。这条脚本就是本轮缺陷的发现者，留着当发布后的例行体检。
- E2E 用例「新卡草稿在刷新后不丢」补强：不只断言正文恢复，还要真的点「完成」并确认卡片带着正确标题
  出现在首页——上一版正是只测了「看得见」而漏掉「存得住」。

### 验证

- 产物级：解压 tar.gz → 空目录启动 → 浏览器全链路 `ALL_OK`（注册 / 新建 / 刷新恢复 / 保存带标题 /
  首页可见 / 点开阅读）。
- `bun run test:e2e` 4 passed；`bun run test` 110 passed；`bun run test:integration` 24 passed；
  `tsc` 0 error；`eslint` 0 error / 232 warning。

## v2.20.3

**主题：把「解压到干净机器上跑不起来」的最后一类场景干掉。**

发完 v2.20.2 我按发布产物做空库复验时，故意把库指到一个还不存在的目录
（`DATABASE_URL=file:/…/store/fresh.db`），结果又撞回老朋友：

```
[instrumentation] 数据库初始化失败：PrismaClientInitializationError:
Error querying the database: Error code 14: Unable to open the database file
```

页面能打开、`/api/version` 正常，注册/建卡全 500。这不是测试环境的毛病——把库放到
`/data/db/app.db`、`./store/app.db` 这类还没建出来的目录是极常见的部署写法。

### 修复

- 首启初始化前先按 `DATABASE_URL` 把库文件的父目录补出来（`mkdir -p` 语义，只处理本地 `file:`，
  内存库与远端连接跳过；建不出来只告警不阻断）。这样「目录没建」不再伪装成「数据库坏了」。

### 新增回归

- `tests/integration/missing-db-dir.test.ts`：只给路径、两层目录都不创建，断言①服务把目录建出来、
  ②库文件落在指定路径、③这种路径下还能真的写库（注册 201）。集成测试 22 → 24 例。

### 验证

- `bun run test` 110 passed；`bun run test:integration` 24 passed；`bun run test:e2e` 4 passed；
  `tsc` 0 error；`eslint` 0 error / 230 warning。

## v2.20.2

**主题：真浏览器里跑一遍，然后把它跑出来的问题修掉。**

上一版我写过「浏览器交互没有自动化」这条已知边界。这一版把它补上：用 Playwright 驱动真实 Chromium
跑构建产物（`.next/standalone`），并把跑出来的两个真问题修了。

### 新增

- `playwright.config.ts` + `tests/e2e/`：4 条真实浏览器用例（Pixel 5 视口）——
  登录页可服务并完成首个账号初始化、新建卡片→写标题正文→完成→刷新后仍在列表→点开能读、
  新卡草稿刷新不丢、错误口令给中文提示且页面不含 `prisma` / 堆栈 / 绝对路径。
- 每次运行用独立库文件（`e2e-<pid>-<时间戳>.db`），不依赖 globalSetup 与 webServer 的启动顺序，
  也不会被上一次跑的账号带进「只能登录」的模式。
- 就绪探针改用 `/api/auth/me`（会读库）而不是 `/api/version`（不碰库），避免建表没完成就开跑。
- CI 新增「浏览器 E2E（Playwright）」job，失败时上传 trace 与截图；发版流程在打包前也跑一遍。

### 修复（都是这次浏览器跑出来的）

- **新卡草稿刷新即丢**：新建卡片点「完成」之前服务端没有任何记录，手机上切后台被回收、
  误触刷新、手滑返回都会把整篇内容抹掉（实测：粘贴课文→跳过 AI 标记→编辑器里已有正文，
  库里 `Card` 仍是 0 行）。现在编辑器把草稿按 800ms 防抖写进 localStorage，刷新后自动回到
  这个编辑器并恢复正文，保存成功后清除；同时记住「编辑器是开着的」，刷新不会被弹回首页。
- **首启误报「数据库坏了」**：全新库启动时建表要一两秒，这一瞬间 `/api/auth/me` 会 500，
  登录页直接把「无法确认账号状态（服务端错误，数据库可能未就绪）」的告警糊在用户脸上。
  现在探测失败先静默重试一次再报错。
- 修正登录页与 SPA 的交互测试写法：`router.replace` 换页不触发 `load` 事件，
  `waitForURL` 会干等到超时，改为轮询 `location` 并断言页面元素。
- **E2E 自身的两个时序坑（CI 首跑就炸，值得记下来）**：
  ① 首启建表那一两秒里页面还没有表单，用「按钮个数是否为 0」判断注册/登录会误判，现在等两种表单
  之一出现再分支；② SSR 表单在 hydrate 之前就能被 `fill` 填上，但按钮的 `onClick` 还没挂，
  点「注册」毫无反应——现在先等登录页挂载后自己发的那次 `/api/auth/me` 返回，再操作。
- **删库时机写错会伪造出「按钮点了没反应」**：把「清空测试库」写在 `playwright.config.ts` 顶层，
  Playwright 会在主进程与 worker 进程各加载一次配置，worker 那次会把服务正在用的库文件从磁盘抹掉，
  服务随后写库就报 `attempt to write a readonly database`（经浏览器请求日志定位到
  `POST /api/auth/register` 500）。现在改由 `scripts/e2e-server.mjs` 在服务启动前清一次库。

### 验证

- `bun run test:e2e`：4 passed（21.9s / 22.7s 连跑两遍，真实 Chromium 146 + 构建产物）。
- `bun run test`：110 passed；`bun run test:integration`：22 passed；`tsc` 0 error；`eslint` 0 error。

## v2.20.1

**主题：让发布的产物「解压即可用」。**

### 修复

- **空库启动不再 500**：以前把 standalone 产物解压到一台干净机器上，没有 `prisma db push`，
  页面能打开但注册/登录/建卡全部 500（`The table main.Account does not exist` 被统一错误出口
  收敛成「服务暂时不可用」，用户完全看不出该干什么）。现在新增 `src/instrumentation.ts` +
  `src/lib/db-bootstrap.ts`：服务启动时探一次 `Account` 表，缺失就按 `prisma/schema.sql` 建表。
  已初始化的库只多一条 `SELECT 1`；需要外部负责迁移时设 `DB_AUTOINIT=0` 关闭。
- `prisma/schema.sql` 由 `bun run db:schema`（`prisma migrate diff --from-empty --to-schema-datamodel`）
  从 `schema.prisma` 生成，随构建进入 `.next/standalone/prisma/`，不手写、不漂移。
- `no-console` 放行 `info`：启动期运维日志（首启建库）用 `info` 更贴切，`log/debug` 仍只给警告。

### 验证

- 把构建产物复制到临时目录，用全新空 SQLite（`DATABASE_URL=file:<tmp>/fresh.db`）直接
  `node server.js`：日志出现 `[db-bootstrap] 首次启动，按 30 条语句初始化数据库`，
  `POST /api/auth/register` 返回 201、`POST /api/cards` 返回 201 并带回卡片。
- 新增 `tests/integration/fresh-db.test.ts`：不跑 `prisma db push`，直接对空库起服务并注册+建卡，锁住自动建表行为。
- 集成测试 21 → 22 例全绿；单测 110 pass / 0 fail；`tsc --noEmit` 0 error；`eslint` 0 error。

## v2.20.0

**主题：工程加固。功能面与 v2.19.3 一致，把「能跑」补成「可交付」。**

### 安全

- 统一服务端错误出口 `src/lib/api-error.ts`：预期内的业务错误抛 `ApiError`（带 `code` 与中文文案），
  预期外的异常只在服务端 `console.error` 落日志，对外固定返回「服务暂时不可用，请稍后重试」+ `INTERNAL`。
  此前 56 处 `catch` 会把 Prisma 报错、绝对路径、上游返回原样吐给浏览器（实测曾把
  ``The table `main.Account` does not exist`` 直接显示给客户端）。
- 会话 Cookie 支持 `Secure`：`src/lib/auth.ts` 新增 `isSecureRequest()`，按 `x-forwarded-proto` 判定，
  也可用 `COOKIE_SECURE=1/0` 强制。反代终止 TLS 的部署不再下发明文可用的会话 Cookie。
- 模型服务的内部地址不再外泄：`/api/ai/models` 探测失败只回「无法连接模型服务，请检查地址与网络」。

### 构建可复现

- `@napi-rs/canvas` 补进 `package.json`（此前只在锁文件里以 musl 平台解析）。glibc 环境 `next build`
  不再崩在 `DOMMatrix is not defined`。
- `pdf-parse` 改为请求内动态导入（`import type` + `await import()`），构建期不再触发 pdfjs 的 DOM 依赖求值。
- `next` / `eslint-config-next` 升级到 `^16.5.3`：16.1.3 的 `eslint-config-next` 会去 require
  `next/dist/compiled/babel/eslint-parser`，该路径已不存在，导致干净安装下 `bun run lint` 直接崩。
  旧 CI 没有 lint 步骤，所以这个问题一直没暴露。
- 删除零引用依赖 `zod`、`next-auth`。
- `npm start` 改为 `node .next/standalone/server.js`（原脚本用 bun 跑 standalone，会整站 500）。

### 测试

- 新增接口级集成测试 `tests/integration/api.test.ts`（21 例）：在临时 SQLite 上 `prisma db push`，
  用 **node** 起真实 standalone 服务，覆盖版本探测、`/login` 页面可服务、未登录一律 401、
  注册 → 会话 Cookie 属性（HttpOnly / SameSite / https 下带 Secure）→ 重复注册 403 → 错误口令 401、
  建卡（201）→ 列表读回 → 挖空 → 到期队列限额 → FSRS 评分（含非法评分 400）→ 删除进回收站 → 恢复、
  设置读改写（含非法值回落）、KV 状态 PUT/GET/DELETE、错误体卫生（不含 `prisma` / 堆栈 / 绝对路径）、
  未知路由 404、分享创建与公开读取、16MB 上传被拒且文案可读。
- 新增 `src/lib/__tests__/api-error.test.ts`：锁定「业务错误原样透出、意外错误绝不外泄」的边界。
- 单测从 105 例增至 110 例。`bun run test` 只跑单测，`bun run test:integration` 跑接口测试，
  `bun run test:all` 全跑。

### 代码质量

- `eslint.config.mjs` 重写：原来把一个批次真规则整体 `off`（`no-explicit-any`、`no-unused-vars`、
  `exhaustive-deps`、`no-redeclare`、`no-unreachable` …），等于 lint 剧场。现在
  `no-explicit-any` / `no-unused-vars` / `no-debugger` / `no-redeclare` / `no-unreachable` 等升为 error；
  React Compiler 的建议规则（`set-state-in-effect` 等）保持 warn 并在文件头写明原因——需要逐组件改
  数据流并做 UI 回归，不用 `eslint-disable` 掩盖。同时打开 `reportUnusedDisableDirectives = error`。
- 清掉 51 处未使用变量/导入/死函数，修 `react-hooks/use-memo` 依赖、把 `window.location.href` 跳转
  改为 `router.push`。
- 新增客户端请求层 `src/lib/api.ts`：`apiFetch`（非 2xx 抛带 code 的 `ApiFetchError`、非 JSON 不当异常抛给
  调用方）、`apiSafe`（失败回落默认值）、`apiJson`、`safeFetch`（保语义的 fetch 薄封装，只把断网收敛成中文错误）。
  `src/lib/server-state.ts` 全部改走该层；53 个客户端文件里的 `await fetch(` 换成 `await safeFetch(`，
  断网时不再把 `TypeError: Failed to fetch` 抛给用户。

### 发布工程

- CI 拆成三道门禁：静态（tsc + lint）、单测、构建 + 接口集成测试；构建产物照旧上传。
- 新增 `.github/workflows/release.yml`：打 `v*` tag 自动跑全部门禁 → 打包 standalone tarball 与
  `.sha256` → 从本文件抽取发版说明 → 创建/更新 GitHub Release。
- 本文件。

### 已知未完成（如实列出，不当作已完成）

- 巨型组件尚未拆分：`media-edit-dialog.tsx`（约 5255 行）、`chat-tool.tsx`（约 4561 行）、
  `mindmap-view.tsx`（约 4403 行）、`media-svg-editor.tsx`（约 3819 行）、`material-editor.tsx`（约 3569 行）。
  拆分需要 UI 回归手段，当前无 E2E，强拆的风险高于收益，留到引入 Playwright 之后。
- `set-state-in-effect` 等 228 条 React Compiler 警告仍是 warn，未清零。
- 浏览器端真机回归（iOS Safari / 安卓 WebView 的选区、录音、相机、TTS 播放）未在本轮验证——
  CI 只覆盖服务端与构建，客户端交互没有自动化。
- Docker 镜像构建未在本轮本地验证（仓库已有 `docker.yml` 在 tag 时构建并做登录冒烟）。

## v2.19.3

基线版本，见 git tag `v2.19.3` 与对应 Release。
