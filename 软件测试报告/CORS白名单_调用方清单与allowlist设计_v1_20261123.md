# CORS 白名单：调用方清单与 allowlist 设计（v1.2.1，措辞收紧）

日期：2026-11-23（v1） / 2026-11-24 00:32（v1.1） / 2026-11-24 00:44（v1.2 口径定稿） / 2026-11-24（v1.2.1 措辞收紧）
状态：**已实施（v1.2.1）**。设计三轮均未改代码；2026-11-24 按 3.4 草案落地到 `server/src/middleware/cors.js`
      与 `app.js:43`，隔离实例实测 report/enforce 均 204/187/17、`test:regression` 27/27。
      证据：`软件测试报告/回归证据/回归结果_CORS_20261124.txt`。
对应缺陷：`SEC-04 CORS来源限制`（改造前 `ACAO: *` 失败；实施后 report / enforce 均 PASS，见第六节口径更正）。

> v1.1 修正：① report 改为「只记录、放行」；② `Origin: null` 显式拒；③ allowlist 10→12；
> ④ `FH_CORS_ALLOWLIST` 显式 `undefined` 判断；⑤ `FH_CORS_MODE` `trim + lowercase`、只认 report/enforce。
>
> v1.2 修正（4 处口径，测试组第三轮复核）：① 日志字段与实现对齐，记录移到 cors 之后的 middleware，
> 用 `req.path` 而非 `originalUrl`（防 SSE 的 `?token=` 进日志）；② report **只记未命中**，观察口径相应改写；
> ③ enforce 措辞改为「不返回 ACAO」，验证命令精确 grep ACAO；④ 空 allowlist 的说明限定在 enforce 下。
> ⑤ v1.2.1 措辞收紧：第 149/177 行「说明现有端确实全同源」改为「结合第二节代理配置可判断现有端全同源」——无未命中只能说明没有未知来源。

---

## 一、现状

- **改造前（设计稿第一~三轮期间）** `server/src/app.js:43` 为 `app.use(cors());` —— 默认配置，任意来源均可跨源读取响应（`ACAO: *`）；已于 2026-11-24 替换为白名单中间件（见第七节）。
- `web` / `cinema` 的 dev（3000 / 3001）与 preview（8765 / 8767）**都配置了 `/api`、`/uploads` 代理**到 `127.0.0.1:8766`，`changeOrigin: true`。
- 前端 API 基址均为相对路径（`web/src/api/request.js` → `baseURL: '/api'`；`cinema/src/api.js` → `fetch('/api...')`）。
- 因此浏览器视角下，**所有页面的 API 请求都是同源**，CORS 检查不参与；**改造前**全局 `cors()` 的 `*` 只对「第三方页面/脚本直连 8766」生效，正是需要收紧的部分（代码已替换，见第七节）。
- 测试组已核实 `192.168.10.3` 为 **Manual / DHCP Disabled**（固定 IP）。

## 二、调用方清单（现状实测，非推测）

| # | 调用方 | 页面/入口地址 | API 请求路径 | 浏览器是否跨源 | 依赖 CORS |
| --- | --- | --- | --- | --- | --- |
| 1 | Web 开发 | `http://localhost:3000` / `http://192.168.10.3:3000` | `/api/*` → vite 代理 → 8766 | 否（同源代理） | 否 |
| 2 | 影院开发 | `http://localhost:3001` / `http://192.168.10.3:3001` | `/api/*` → vite 代理 → 8766 | 否 | 否 |
| 3 | Web 生产 | `http://192.168.10.3:8765`、`http://localhost:8765`、`http://127.0.0.1:8765` | `/api/*` → preview 代理 → 8766 | 否 | 否 |
| 4 | 影院生产 | `http://192.168.10.3:8767`、`http://localhost:8767`、`http://127.0.0.1:8767` | `/api/*` → preview 代理 → 8766 | 否 | 否 |
| 5 | 影院 APK（Android WebView） | `HOME_URL = http://192.168.10.3:8767` | 页面内 `/api/*` → 8767 代理 | 否 | 否 |
| 6 | WV 吾家 App（WebView 壳） | 默认 `http://192.168.10.3:8765`（`utils/store.js` 可改） | 页面内 `/api/*` → 8765 代理 | 否 | 否 |
| 7 | WV 吾家 App 原生推送（`familyhub-push`） | 原生侧 HTTP，直连 `serverUrl`（默认 8765） | 原生请求，无浏览器 | 不适用（非浏览器） | 否 |
| 8 | 电脑端 WV 壳（WebView2） | 默认 `http://192.168.10.3:8767/`（`server-url.txt` 可覆盖） | 页面内 `/api/*` → 8767 代理 | 否 | 否 |
| 9 | 页面内 SSE | `new EventSource('/api/realtime/events?token=...')` | 同源代理 | 否 | 否 |
| 10 | 运维/调试（curl、Postman、脚本） | 无页面 | 直连 `http://127.0.0.1:8766/api/*` | 无 Origin | 按「无 Origin」放行 |
| 11 | 第三方站点 / 未知页面 | 任意 | 直连 8766 | 是 | **应拒绝** |

**关键结论**：现有 1–9 号链路**全部同源代理**，收紧 CORS 不会破坏任何现有端；`allowlist` 的作用是给「开发直连 / 未来新端」留可控入口，同时挡住 11 号。

## 三、allowlist 设计

### 3.1 默认集合（12 个，精确匹配 origin，不做通配）

```
http://localhost:3000      http://127.0.0.1:3000      http://192.168.10.3:3000
http://localhost:3001      http://127.0.0.1:3001      http://192.168.10.3:3001
http://localhost:8765      http://127.0.0.1:8765      http://192.168.10.3:8765
http://localhost:8767      http://127.0.0.1:8767      http://192.168.10.3:8767
```

- 与第二节调用方表一致：**dev LAN 页面也入表**（`192.168.10.3:3000` / `:3001`）。
- 只列 **scheme + host + port**，不做 `*`、不做子域通配、不匹配路径；**不开 `192.168.10.*` 网段**（测试组已确认 IP 固定）。
- 8766 自身为 API 源，同源请求不需要 ACAO，不入表。
- 若家里 IP 变动，用 `FH_CORS_ALLOWLIST` 覆盖，不改代码。

### 3.2 可配置项

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `FH_CORS_ALLOWLIST` | 上述 12 个 origin，逗号分隔 | **显式 `undefined` 判断**：未设置才用默认；设置为空字符串 = 空集合、**不回落默认**。空集合的含义分模式：**enforce 下仅无 Origin 放行**；**report 下仍记录并放行所有（非 null）Origin**，与 3.3 的 report 语义一致 |
| `FH_CORS_MODE` | `report` | 读值先 `trim().toLowerCase()`，只认 `report` / `enforce`；非法值回退 `report` 并打一条日志（避免 `report ` 被当成 enforce） |

### 3.3 行为约定

- **`Origin === 'null'`：显式拒，report 与 enforce 都拒**（回调最前面判断）。理由：等于对任意本地 HTML 开放；当前架构不需要（App 走 WebView 加载 8765）。
- **无 Origin 请求**：放行（`curl`、原生 App、服务端调用、同源导航）。这是必要的，否则运维脚本与 App 原生推送全挂。
- **命中 allowlist**：回显该 Origin（`Access-Control-Allow-Origin: <origin>`），cors 包自动加 `Vary: Origin` 防缓存串源。
- **未命中（v1.1 修正重点）**：
  - **report 模式**：只记日志、然后 **`cb(null, true)` 放行**，绝不阻断。cors 包此时会回显请求 Origin。
    **实测更正（2026-11-24）**：SEC-04 断言只排除 `ACAO: *`，回显具体 Origin 即判 PASS，因此 report 阶段 SEC-04 **已转绿**；原「仍应失败、不当回归信号」的预期不成立，见证据第六节。
  - **enforce 模式**：`cb(null, false)`，**不返回 ACAO（`Access-Control-Allow-Origin`）**，由浏览器阻断；同样只记日志不抛错（避免 500 噪音）。
    **实测更正（2026-11-24）**：enforce 未命中时 `cors` 包装层直接 `next()`，**不应用任何 CORS 响应头**（包括 `Access-Control-Expose-Headers`、`Allow-Methods`、`Allow-Headers`、`Vary`）；header 实测返回空对象。
  - v1 草案在 origin 回调里直接把「是否命中」交给 cb（未命中即返回 false），名为 report 实为阻断，会让 SEC-04 提前变绿、观察失真 —— 已废弃。
- **日志字段（v1.2 修正）**：`origin` 回调本身拿不到 `req`，因此**只做放行/拒绝决策**；记录放在 cors 之后的 middleware 里，记 `origin + method + path`。
  **必须用 `req.path`，绝不用 `req.originalUrl`** —— SSE 是 `/api/realtime/events?token=...`，用 originalUrl 会把 token 写进日志。
  当前只记**未命中**的 Origin；命中的不记（见第五节观察口径）。
- **凭据**：`credentials: false`。前端用 `Authorization: Bearer` 与 `x-privacy-token`，不用 Cookie。
- **方法**：`GET, POST, PUT, DELETE, PATCH, OPTIONS`。
- **允许请求头**：`Authorization, Content-Type, x-privacy-token`（隐私云盘自定义头，漏了会让隐私盘在直连场景失效）。
- **暴露响应头**：`Content-Disposition`（购物车/记账导出 xlsx 需要读文件名）。
- **预检缓存**：`maxAge: 600`，`optionsSuccessStatus: 204`。
- **未来项（本轮不影响）**：若将来允许新端**跨源直连视频**，需把 `Range` 加入 `allowedHeaders`、确认 `Accept-Ranges` 可被读取；不在本轮范围。

### 3.4 代码草案（实施时替换 `app.js:43`，中间件顺序不变）

```js
const DEFAULT_ORIGINS = [
  'http://localhost:3000', 'http://127.0.0.1:3000', 'http://192.168.10.3:3000',
  'http://localhost:3001', 'http://127.0.0.1:3001', 'http://192.168.10.3:3001',
  'http://localhost:8765', 'http://127.0.0.1:8765', 'http://192.168.10.3:8765',
  'http://localhost:8767', 'http://127.0.0.1:8767', 'http://192.168.10.3:8767'
];

// 显式 undefined 判断：未设置才用默认；设成 '' 表示空集合，不回落默认。
const rawAllow = process.env.FH_CORS_ALLOWLIST;
const CORS_ALLOWLIST = new Set(
  (rawAllow === undefined ? DEFAULT_ORIGINS.join(',') : rawAllow)
    .split(',').map((s) => s.trim()).filter(Boolean)
);

const rawMode = String(process.env.FH_CORS_MODE ?? 'report').trim().toLowerCase();
const CORS_MODE = rawMode === 'enforce' ? 'enforce' : 'report';
if (rawMode !== 'report' && rawMode !== 'enforce') {
  console.warn('[CORS] FH_CORS_MODE 非法值，回退 report：', rawMode);
}

app.use(cors({
  origin(origin, cb) {
    // 1. null 显式拒：report 与 enforce 都不放行
    if (origin === 'null') return cb(null, false);
    // 2. 无 Origin：curl / 原生 App / 同源导航
    if (!origin) return cb(null, true);
    // 3. 命中：回显该 Origin
    if (CORS_ALLOWLIST.has(origin)) return cb(null, true);
    // 4. 未命中：report 放行、enforce 拒绝；日志交给下面的 middleware（这里没有 req）
    return cb(null, CORS_MODE === 'report');
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'Content-Type', 'x-privacy-token'],
  exposedHeaders: ['Content-Disposition'],
  credentials: false,
  maxAge: 600,
  optionsSuccessStatus: 204
}));

// 只记未命中的 Origin + method + path。
// 只用 req.path：SSE 的 token 在 query 里，originalUrl 会把它写进日志。
// 注：允许的预检（origin 回调返回 true）由 cors 直接短路，不经过此 middleware；
//     enforce 未命中的预检（回调返回 false，cors 走 next()）会到达这里并被记录。
//     若要记录允许的预检，需 preflightContinue:true，同时自行补 OPTIONS 的 204 响应。
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && origin !== 'null' && !CORS_ALLOWLIST.has(origin)) {
    console.warn(`[CORS][${CORS_MODE}] 未命中 origin=${origin} method=${req.method} path=${req.path}`);
  }
  next();
});
```

## 四、SSE 专项（`/api/realtime/events`）

- 页面侧用 `EventSource`，只能 GET、不能带自定义头，token 走 query（现状）。
- 同源代理下 CORS 不参与；若未来出现跨源 SSE，需要 allowlist 精确匹配（不能用 `*`，否则将来加 credentials 会失效）。
- 后台代理已工作正常（长连接不缓冲），本次不改代理配置。
- **SSE 来自 8765 / 8767，本来就在 allowlist 内**，report 模式**不会**为它产生「未命中」日志；SSE 用功能冒烟（断线重连）确认，不要指望在日志里看到它（v1.2 修正）。

## 五、两阶段实施与观察口径

1. **阶段 1（report）**：只记录、放行，不阻断。**按覆盖收尾，不按天数拍**：web dev/prod、cinema dev/prod、影院 APK、WV App、WV 电脑壳、SSE、导出、隐私盘 —— 各至少一次真实请求；电视 / APK 若没实际使用，延到 3–5 天。
   - 当前日志**只记未命中 allowlist 的 Origin**。因此准确说法是：**若 24h 内没有任何「未命中 allowlist」的 Origin**，只能说明没有未知来源；**结合第二节代理配置可判断现有端全同源**、enforce 风险低，但**仍要手动过一遍设备**（v1.2 修正；v1.2.1 收紧措辞）。
   - 各端各一次真实请求靠**功能冒烟**确认，不靠日志。若将来想采集命中 Origin，可在 middleware 里另加去重/采样，本轮不做。
2. **阶段 2（enforce）**：切 `FH_CORS_MODE=enforce`，实测仍为 **204/187/17**。注意 SEC-04 在阶段 1 已 PASS（断言只排除 `*`，report 回显具体 Origin 即通过），因此「由 204/186/18 变为 204/187/17」实际发生在 report 阶段；README 与证据已按实测同步，不伪造。

**SEC-04 口径实测更正（2026-11-24）**：原口径为「report 阶段仍失败，只有 enforce 才过」；实测表明用例断言只排除 `ACAO: *`，report 回显 `http://evil.com` 即判 PASS，故 report 与 enforce 均 204/187/17。两模式的真实差异在 header 层（report 回显具体 Origin、enforce 无 ACAO），见证据第四节。

**验证命令（实施后）** —— 只 grep ACAO，避免把 Expose-Headers / Allow-Methods / Allow-Headers 一起打出来：

```bash
# 命中：应回显 origin
curl -s -D - -o /dev/null -H "Origin: http://192.168.10.3:8767" http://127.0.0.1:8766/api/health | grep -i 'access-control-allow-origin'
# 未命中（enforce）：应无 ACAO
curl -s -D - -o /dev/null -H "Origin: http://evil.com" http://127.0.0.1:8766/api/health | grep -i 'access-control-allow-origin'
# Origin: null（两种模式都应拒，无 ACAO）
curl -s -D - -o /dev/null -H "Origin: null" http://127.0.0.1:8766/api/health | grep -i 'access-control-allow-origin'
# 预检：看 ACAO 与 Allow-Methods / Allow-Headers
curl -s -D - -o /dev/null -X OPTIONS -H "Origin: http://192.168.10.3:8765" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: authorization,content-type,x-privacy-token" http://127.0.0.1:8766/api/policy | grep -i 'access-control'
```

**冒烟范围**：web dev 3000 / cinema dev 3001（登录、发公告、上传、导出 xlsx、隐私盘解锁）；prod 8765 / 8767（同上）；影院 APK（播放 + 全屏）；WV 壳（加载 + 播放）；SSE 断线重连。

## 六、测试组已确认（2026-11-24 00:32）

| # | 结论 |
| --- | --- |
| 1 | `192.168.10.3` 固定（Manual / DHCP Disabled）→ 用精确 IP，**不开** `192.168.10.*`；以后变了用 `FH_CORS_ALLOWLIST` 覆盖 |
| 2 | **不允许 `Origin: null`**，report 模式也要拒 |
| 3 | `/uploads` **不加** ACAO；现在全同源，跨源 `<img>` 也不需要 CORS，保持最小面 |
| 4 | 观察按覆盖、不按天数（见第五节）；日志只记未命中 Origin；电视/APK 没实际用延到 3–5 天；**24h 无未命中 Origin** 只能说明没有未知来源，**结合第二节代理配置可判断现有端全同源**、enforce 风险低，但仍要手动过设备（v1.2.1 收紧措辞） |
| 5 | **实测更正（2026-11-24，合并复核口径）**：report / enforce **均 204/187/17、SEC-04 均 PASS**；report 因断言只排除 `*` 而 PASS，安全效果只看 enforce。另列 P1 加强断言（`SEC-04b`），已由测试组复核 **10/10 PASS**；SEC-04 状态写「实现与强化用例已验收，生产 enforce 待切换」，**不写「已关闭」** |

另外确认保留：`credentials: false`、`x-privacy-token`、`Content-Disposition`、`maxAge`；`Range` 属未来项，本轮不影响。

## 七、声明

- 本文档设计阶段为 v1.2 定稿，三轮均未修改代码；2026-11-24 按 3.4 草案实施后升 v1.2.1（措辞收紧 + 状态与口径同步）。
- 实施只改 CORS 中间件：`server/src/middleware/cors.js`（新增）+ `server/src/app.js:43`（替换全局 `app.use(cors())`）；不触碰 auth / SSE / 业务路由。
- 实测：report / enforce 均 **204/187/17**、SEC-04 PASS、`test:regression` **27/27**；SEC-04 在 report 阶段即 PASS，与原观察口径不同，详见证据第六节。
- 证据：`软件测试报告/回归证据/回归结果_CORS_20261124.txt`。
