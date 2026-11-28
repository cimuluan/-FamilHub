# FamilyHub 后端回归测试套件（DEF-21）

把原先散落在 `C:\Temp\fh\verify\` 与个人 Temp 的临时脚本迁入仓库，形成可复跑的回归基线。

## 前置

- Node.js 18+（原生 `fetch` / `FormData` / `Blob`）。
- `cd server && npm install`：需含 `jsdom`（devDependency，供回归脚本用 jsdom 加载前端净化层）。
- `cd web && npm install`：需含 `dompurify`（前端公告净化器）。
- `server/data/familyhub.db` 存在。**脚本只以 readonly 打开它做 backup 快照，不写入。**
- 端口 8799 空闲；**不要同时运行两个套件**（后端启动会清理端口占用者）。

## 命令

| 命令 | 作用 | 当前事实 |
| --- | --- | --- |
| `npm run test:regression` | 公告净化 / 云盘目录归属 / 移动越权等 27 条回归（固定 8 条旧公告 ID） | **27/27 PASS** |
| `npm run test:api` | 全站接口套件（认证、RBAC、公告、云盘、记账、系统、性能等） | **204 / 204 / 0（100%）** |
| `npm run test:cors` | SEC-04b CORS header 强化门禁（report / enforce 各 5 条） | **10/10 PASS** |
| `npm run test:mail` | 邮箱通知：本地假 SMTP + 隔离库，权限/加密/绑定/发信/幂等/降级/站内信同步 | **10/10 PASS** |
| `npm run test:mail-acceptance` | 邮箱通知验收补充：写接口权限、服务端校验、F3/F4/F5/F6 边界、前端路由落地 | **12/12 PASS** |
| `npm run test:backup` | 数据库备份/恢复 + 项目空壳备份：权限矩阵、周期、立即备份、列表、导出、路径安全、恢复主链路（真实 boot.js 换库重启）、恢复失败保护、并发 409、保留策略、项目备份（**解包断言** + 夹具重现真实根漏网条目 + 413 体积上限）、审计 | **18/18 PASS** |
| `npm run test:backup-probe` | 真实项目根打包探针：对真实仓库根做一次空壳打包（zip 产物放 OS 临时目录、零生产写入、跑完自删），输出条目/体积并检查泄漏条目 | **PASS（562 条目 / 28.8MB）** |
| `npm run test:clean` | 删除隔离运行目录 | — |

`test:api` 当前 **204/204/0**，退出码 0；`ACC-08` 已由测试侧改为“基线+5000/基线+200”的动态期望，不再写死 5000，开发组未改业务汇总逻辑。以后若快照数据变化导致汇总差异，按真实输出记录，不伪造通过。

## 环境变量（路径不硬编码个人目录）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `FAMILYHUB_TEST_HOME` | `<server>/tests/.runtime` | 隔离运行根目录，可按本机情况覆盖 |
| `FH_TEST_PORT` | `8799` | 隔离实例端口 |
| `FH_CORS_MODE` | `report` | 隔离实例继承该变量：`report` 只记未命中并放行；`enforce` 拒绝未命中（不返回 ACAO）。两种模式均需实跑，当前均 204/204/0 |
| `FH_CORS_ALLOWLIST` | 12 个默认 origin | 逗号分隔；显式空字符串 = 空集合（不回落默认） |
| `MAIL_SECRET` | 测试脚本自生成 | `test:mail` 在进程内生成 64 字符临时密钥并注入隔离实例，不打印、不读生产 `.env`；缺失场景另起无密钥隔离实例验证 503 降级 |

`BASE` 由端口派生为 `http://127.0.0.1:<port>`，**不提供外部地址覆盖**，避免误连生产 8766。干净环境直接按上表命令复跑即可，无需预先手工准备 `iso` 目录。

## 隔离机制（生产零写入）

`lib/isolated-server.mjs` 每次运行会：

1. 在 `FAMILYHUB_TEST_HOME/<suite>/` 重建 `src` / `data` / `cloud-storage` / `logs` / `uploads`；
2. 复制 `server/src` 到隔离目录；`node_modules` 用 junction 指向 `server/node_modules`；
3. 用 `better-sqlite3` 的 `backup()` 从**只读打开**的生产库生成 `data/familyhub.db` 快照；
4. 生成 96 位十六进制随机 `JWT_SECRET`，只写入隔离目录 `.env`，**不打印、不进日志、不读生产 `server/.env`**；
5. 以隔离目录为 cwd 启动 `src/app.js`（`PORT` / `JWT_SECRET` / `FH_DB_PATH` 都指向隔离环境）。

后端的 `data` / `logs` / `cloud-storage` / `uploads` 全部基于源码 `__dirname` 定位，因此所有写入都落在隔离目录内。测试数据每次运行自清（`family_policy` → `cloud_file` → `cloud_folder` → `sys_user`），隔离库本身每次重建，无需手工清理；`npm run test:clean` 可删除整个运行目录。

## 环境适配说明（不夹带业务修复）

- **管理员口令**：生产快照的 `admin` 口令与测试基线使用的 `Family@2026` 不同。`test:api` 仅在**隔离库副本**内把该账号口令重置为基线口令，保证 204 条用例可复跑；生产库零写入，哈希不打印。
- **注册开关**：生产快照 `sys_config.allow_register = 1`，setup 的注册链路无需改动。
- **DEF-02 强密钥**：回归脚本用隔离密钥按 `HS256 + issuer/audience` 签发测试 token，不依赖旧硬编码默认密钥。
- **关机用例**：`SYS-03` 只用 role=3 账号验证 `POST /api/system/shutdown` 返回 403（不实际执行），不会触发本机命令。

## 基线口径（27/27 收口后）

- `test:regression` **固定 27/27 PASS**：旧公告用例固定 8 条真实存量 ID（1/3/7/8/9/11/12/13），循环内加存在性断言，缺任一条则该条明确 FAIL，不静默跳过。
- **ID14 排除**：`id=14, title='ces', is_public=0, publisher_id=1, create_time=2026-11-23 03:02:58, content='<p><br /></p>'` 是生产测试垃圾，不属于存量公告；已登记数据工单（与 `cloud_file id=241`、`family_policy ID13` 同一张），只登记不删除，删不删由使用者确认；盘点 DOCX 不再为它改动。
- 新公告的净化覆盖由 `POL-12` 单独负责，不与旧公告显示回归混在同一个数据驱动循环。
- 较 P0-A 的 23 条新增 `POL-13`、`MOVE-04`、`MOVE-05`、`MOVE-05b` 相关断言。

## 与原始基线的差异（test:api）

- 原始基线 204/183/21（89.7%）→ DEF-21 收口 204/186/18（91.2%）→ CORS 实施 204/187/17（91.7%）→ 17 条修复批次 + ACC-08 测试侧动态期望后当前事实 **204/204/0（100%）**。
- 原始 21 条全部转通过：`POL-12`（DEF-01）、`CLD-12` / `CLD-20`（DEF-09）、`SEC-09`（DEF-02）、`SEC-04`（CORS）、A 组 11 条输入校验、B 组 5 条认证安全；新增 `ACC-08` 属数据依赖，测试侧改为“基线+5000/基线+200”动态期望，不是业务 bug。对账：21 − 21 = 0；新增 1 条数据依赖已由测试侧收口。
- **SEC-04 口径更正**：用例断言为 `!acao || acao !== '*'`，只排除通配符。report 模式回显具体 Origin（`http://evil.com`）即满足断言，因此 SEC-04 在 report 阶段就已 PASS，**不是 enforce 才转绿**；enforce 模式返回无 ACAO，同样 PASS。两种模式的真实差异见 CORS 证据的 header 级验证表。
- 逐条明细见 `软件测试报告/回归证据/回归结果_DEF-21_20261123.txt` 第四节；CORS 实施验证见 `软件测试报告/回归证据/回归结果_CORS_20261124.txt`；17 条修复批次见 `软件测试报告/回归证据/回归结果_17条修复批次_20261124.txt`。若快照数据或 schema 变化导致数字或失败集合不同，按真实输出记录并说明原因，不伪造通过。
- 测试套件本身不改业务代码；业务修复在 `server/src/routes/*` 与 `app.js`，CORS 独立在 `server/src/middleware/cors.js`。

## CORS 白名单实施验证（SEC-04）

- 代码：`server/src/middleware/cors.js`（12 个默认 origin、report/enforce 双模式、`Origin: null` 显式拒、无 Origin 放行）；`app.js` 中 `corsMiddleware()` 后紧跟 `corsLoggingMiddleware()`，位于所有路由之前。
- 实测（CORS 实施当时）：report / enforce 均 204/187/17；17 条修复批次后两套均复跑为 **204/204/0**；`test:regression` **27/27**。
- Header 级差异：report 未命中回显 `ACAO: http://evil.com`；enforce 未命中无 ACAO；`Origin: null` 两模式均无 ACAO；命中回显具体 Origin 并带 `Vary: Origin`；预检 204 且允许头齐全。
- 日志：只记未命中，字段 `origin + method + req.path`；实测确认 SSE 的 `?token=` 不进日志。
- **SEC-04b 强化门禁**：`npm run test:cors` 直接断言 header 值，report/enforce 各 5 条共 **10/10 PASS**
  （未命中回显 vs 无 ACAO、null 拒、命中回显 + Vary、预检头齐全、无 Origin 无 ACAO），
  补 SEC-04 只查 `ACAO !== '*'` 的弱断言问题；用例在 `server/tests/cors-header.mjs`。

## 17 条修复批次验证（2026-11-24）

- A 组 11 条输入校验 + B 组 5 条认证安全全部转通过；`ACC-08` 由测试侧改为动态期望后也已通过；
  report / enforce 两套 API 均 **204/204/0**，`test:regression` **27/27**，`test:cors` **10/10**。
- 验收命令按 PowerShell：`npm run test:regression` → `$env:FH_CORS_MODE='report'; npm run test:api` →
  `$env:FH_CORS_MODE='enforce'; npm run test:api` → `npm run test:cors` → `npm run test:clean`。
- 口径：登录限流按账号+IP（5min/5 次，锁 5min，进程内存）；安全头只补 `nosniff`；
  CSV 只转义字符串字段 `= + - @` 前缀，金额数字列（含负数）原样；注册校验只加在注册口（admin 登录用 `phone:'admin'`）。
- 本批次未动 CORS 中间件、未改历史数据；开发组未改弱断言；测试侧仅将 `ACC-08` 从写死 5000 改为“基线+5000/基线+200”的动态期望。详见 `软件测试报告/回归证据/回归结果_17条修复批次_20261124.txt`。

## 邮箱通知验证（2026-11-25）

- `npm run test:mail` 当前 **10/10 PASS**，隔离实例端口 8801；另起 8802 无密钥实例验证降级。
- 使用 Node `net` 实现的本地假 SMTP（端口 0 自动分配），**不连真实 QQ SMTP、不需要授权码**；生产库只读快照，测试用户与公告只写隔离库，跑完由 `test:clean` 清理。
- 覆盖：MAIL-01 仅超管可见/可进（正常账号与服务器管理员均 403）；MAIL-02 配置持久化与授权码不明文回显/不入库/不进审计；MAIL-03 测试邮件送达；MAIL-04 批量绑定与非法整批拒绝；MAIL-05 自助绑定只改自己；MAIL-06 公告发信主链路（只发给启用且已绑定成员、正文净化）；MAIL-07 `request_id` 幂等；MAIL-08 SMTP 失败隔离；MAIL-10 站内信同步外部邮件；MAIL-09 `MAIL_SECRET` 缺失时邮件 503、公告 200。
- 前端页面：`web/src/views/MailSettings.vue`（系统管理 → 邮箱管理）、个人中心邮箱、用户管理邮箱列、公告发布页邮件开关；开发验收用 `vite build --outDir .buildtmp/...`，不覆盖生产 `dist`。
- 测试组验收补充：`npm run test:mail-acceptance` 当前 **12/12 PASS**。2026-11-26 首轮发现的 DEF-MAIL-01（`GET /api/user` 对 role=3 返回 `email`）已改为仅 `role>=4` 返回；DEF-MAIL-02（绑定列表含停用成员）已加 `WHERE status = 1`。证据已更新为 12/12：`软件测试报告/回归证据/邮箱通知_验收补充_20261126.log` 与同名 JSON。

## 数据库备份与项目空壳备份验证（2026-11-27）

- `npm run test:backup` 当前 **18/18 PASS**，隔离实例端口 8802；恢复演练真的走一次 `boot.js` 重启流程（实例退出 → 测试重新拉起 → 校验换库结果）。
- 覆盖：BAK-01 权限矩阵（未登录 401 / 普通+家长 403 / 服务器管理员 403 / 超管 200）；BAK-02 周期枚举保存与非法值 400；BAK-03pre 无历史时 `next_backup_at=null`（DEF-BAK-03）；BAK-03 立即备份（manifest 记录、文件存在、integrity_check=ok）；BAK-05 列表倒序与字段；BAK-06 导出（二进制 + Content-Disposition + SQLite 头）；BAK-10 路径安全；BAK-07+11 恢复主链路（标记数据消失、pre-restore 记录存在、boot.js 换库成功）；BAK-08 恢复失败保护（篡改备份 400、当前库不受影响）；BAK-09 并发 409（直调隔离模块验证进程内互斥，确定性断言）；BAK-16 保留策略（超 1 年自动清除、1 年内保留）；BAK-17c 体积上限 413（实例以 `FH_PROJECT_BACKUP_MAX_MB=2` 启动，放 4MB 文件触发）；BAK-17a **zip 解包断言**（手写 central-directory 解析：无 `.env`/密钥/node_modules/data/logs/uploads/dist 条目，zip < 2MB）；BAK-18 项目备份权限一致性；BAK-13 审计日志。
- **测试组退回修复记录（2026-11-27）**：DEF-BAK-01 首版 `EXCLUDE_GLOBS` 漏了 `.env`/密钥文件导致 15/15 全绿仍泄密——教训：zip 类产物必须解包断言条目，不能只查文件头；DEF-BAK-02 补 `software-downloads/`、`app-updates/`、`.cdp*/` 排除与 500MB 上限（413，可用 `FH_PROJECT_BACKUP_MAX_MB` 调小做自动化）；DEF-BAK-03 无历史时 `next_backup_at` 返回 null（调度器「无历史=立即补第一次」的行为保留，只修展示层）。
- **真实根探针退回修复（2026-11-27 第二轮）**：测试组用真实项目根打包探针发现 4 类漏网条目（`cinema/.fstest_token.txt` 过期 JWT、`cinema/shots/` 36 张截图、`web/dist-new/` 变体空目录、`.uploads/` 空目录）。修复：`EXCLUDE_GLOBS` 补 `**/dist*/**`+`**/dist*`（变体全拦）、`**/shots/**`+`**/shots`、`**/.uploads/**`+`**/.uploads`、`**/.fstest*`、`**/node_modules`（junction/空目录条目本身也会被 glob append，只有 `/**` 拦不住）；BAK-17a 夹具重现这四类文件并断言条目级排除；新增 `project-root-probe.mjs` 真实根探针（562 条目 / 28.8MB，无泄漏）。
- **BAK-09（并发 409）未自动化**：备份耗时短，双请求时序不稳定易 flaky，留给隔离库手工验收。
- 实现要点：备份用 `db.backup()` 在线 API（WAL 下一致快照，绝无文件复制）；清单 `index.json` / `project-index.json` 临时文件+rename 原子写；恢复走 `restore-pending.json` marker + `server/src/boot.js` 在开库前换库（`process-manager.cjs` / `start.ps1` / `stop.bat` / `server package.json` 入口已同步改 `src/boot.js`）；备份周期独立表 `db_backup_config`（不放 `sys_config`，防服务器管理员串线）；接口全组 `auth(4)`；超 1 年备份由调度器每 60s 顺带清除；项目备份打包前预估体积、默认 500MB 上限 413。
- 前端：`SystemSettings.vue` 备份卡片（仅 `role>=4` 可见）、`MainLayout.vue` logo 旁整页刷新按钮；开发验收 build 用 `.buildtmp`，未覆盖生产 `dist`。

## AI 自动发公告验证（2026-11-28）

- `npm run test:ai-policy` 当前 **20/20 PASS**，隔离实例端口 8803 + 本地 mock AI HTTP 服务（随机端口），不消耗真实 API 额度；AI_SECRET / MAIL_SECRET 由测试进程注入子进程，不落盘。
- 覆盖：AI-01 权限矩阵（未登录 401 / 普通+服务器管理员 403 / 超管 200 / 人工生成需 role>=3）；AI-02 Key 不回显、空 Key 保留原值、非法供应商与 Base URL 400；AI-03 测试连接成功/401 映射 502 且文案不含明文 Key；AI-04 人工生成只出预览不落库（run 记录 trigger=manual，token 用量记录）；AI-13 XSS 净化（script/onclick/onerror/iframe）；AI-06 任务校验（空主题/缺时间/缺星期/坏 URL/缺素材/非法时刻 400）；AI-20 三供应商枚举；AI-08 每日 next_run_at 计算与停用置空；AI-21 auto 模式先检索再生成、ai_sources 落库；AI-22 搜索失败降级标注 degraded（未联网，请核对）且任务不判失败；AI-07 一次性任务发布后 next_run_at 置空不重复发布；AI-09 审核模式草稿→通过发布（幂等键 ai:draft:<id> 防双击发两篇）；AI-10 拒绝不发布；AI-11 send_mail=1 时仅 email_notify=1 的绑定邮箱入队；AI-12 AI 401/非法 JSON 任务失败不发布；AI-14 公开/内部可见性；AI-17 审计记录 AI 动作且详情无 Key（api_key 字段脱敏为 ***）；AI-19 邮箱推送开关只改本人；AI-15 手动运行不改周期。
- 实现要点：供应商固定豆包/小米/DeepSeek（OpenAI 兼容层）；联网搜索 doubao 走 Ark plugins、其余走 tools 声明，失败一律降级不判任务失败；指定 URL 抓取禁内网/localhost、单页 2MB、10s 超时；调度 60s 轮询、重启后 2 小时内补跑、超过跳过；失败重试 2 次（5s/15s）；发布走现有 `family_policy.request_id` 唯一索引幂等；AI 发布的公告 publisher_id=任务创建人；ai_sources 落库 `{links, degraded}`；审计新增 9 条 AI 动作，redact.js 增加 api_key/ai_secret 脱敏。
- **SSRF 加固补测（2026-11-28 甲方建议，已实现）**：`isValidBaseUrl` 的 http 白名单收紧为字面量 `127.0.0.1`/`[::1]`（去掉 localhost，数字地址不经 DNS，杜绝域名被解析到内网 IP），https 拒绝字面量私网/回环/元数据地址（含 IPv6 `::1`、`fe80`/`fc`/`fd`、IPv4-mapped `::ffff:127.0.0.1`、`::ffff:a9fe:a9fe`）与内嵌用户名密码；`fetchUrlMaterial`、`searchWeb`、`chatOnce` 三处 fetch 均改 `redirect: 'error'`。AI-02 已加断言：上述地址全部 400，字面量回环 mock 地址仍放行。加固后 20/20 复跑全绿。
