# 吾家 · FamilyHub - 家庭内网协作平台

> 基于 Vue 3 + Node.js + SQLite 的家庭内网私有化协作平台

## 项目结构

```
个人博客/
├── server/          # 后端服务 (Node.js + Express + SQLite)
│   ├── src/
│   │   ├── app.js              # 入口文件
│   │   ├── database.js         # 数据库初始化脚本
│   │   ├── middleware/auth.js  # JWT鉴权中间件
│   │   ├── utils/helpers.js    # 工具函数（消息、成年校验等）
│   │   └── routes/             # API路由
│   ├── data/                   # SQLite数据库文件
│   └── uploads/                # 上传文件存储
├── web/             # 前端应用 (Vue 3 + Vite + Element Plus)
│   └── src/
│       ├── api/                # API请求封装
│       ├── stores/             # Pinia状态管理
│       ├── router/             # 路由与权限控制
│       ├── layouts/            # 布局组件
│       └── views/              # 页面组件
└── 项目策划书.doc
```

## 快速开始

### 1. 启动后端

```bash
cd server
npm install
npm run init-db    # 初始化数据库（首次运行）
npm start          # 启动服务，运行在 http://localhost:3001
```

### 2. 启动前端

```bash
cd web
npm install
npm run dev        # 启动开发服务器，运行在 http://localhost:5173
```

### 3. 访问系统

- 打开浏览器访问：http://localhost:5173
- 初始管理员账号：`admin`
- 初始密码：`Family@2026`
- 首次登录后系统会提示修改密码

## 技术栈

### 前端
- Vue 3 + Vite 5
- Element Plus UI组件库
- Pinia 状态管理
- Vue Router 4 (路由权限拦截)
- Axios 网络请求
- ECharts 图表可视化
- WangEditor 富文本编辑器
- SCSS 样式

### 后端
- Node.js + Express
- better-sqlite3 (SQLite数据库)
- JWT 鉴权
- bcryptjs 密码加密
- multer 文件上传

## 核心功能模块

| 模块 | 说明 |
|------|------|
| 家庭公告 | 家庭规则、通知发布，支持富文本、分级可见、置顶 |
| 政策投票 | 重大决策投票，支持单选/多选，成年权限控制 |
| 购买征集 | 采购申请提交、审核、购买、完成全流程 |
| 任务中心 | 任务发布、领取、提交、审核全流程 |
| 家庭相册 | 相册管理、照片上传、预览 |
| 家庭日程 | 月历视图、日程分类、重复提醒 |
| 家务分工 | 周度排班、打卡、完成率统计 |
| 家庭记账 | 收支记录、分类统计、月度汇总 |
| 消息通知 | 系统通知、操作提醒、已读管理 |
| 用户管理 | 角色分配、账号禁用、密码重置、生日修改 |
| 系统设置 | 站点配置、注册开关、云盘配额 |
| 家庭云盘 | 私有/家庭云盘、文件夹分层、上传下载预览、影视自动分集 |
| 软件下载 | 管理员上传安卓/Windows 安装包，家庭成员下载最新版 |

## 账号与权限体系

| 角色 | 等级 | 权限说明 |
|------|------|----------|
| 主管理员 | Lv.4 | 系统最高权限，用户管理、系统设置 |
| 父母账号 | Lv.3 | 发布公告/任务/投票，审核采购/任务 |
| 孩子账号(成年) | Lv.2 | 参与任务、政策投票 |
| 孩子账号(未成年) | Lv.2 | 参与任务，无投票权 |
| 普通账号 | Lv.1 | 仅查看公开政策 |

## 数据库

使用 SQLite 轻量数据库，数据文件位于 `server/data/familyhub.db`，无需额外安装数据库软件。

## 内网部署

1. 前端打包：`cd web && npm run build`
2. 将 `web/dist` 目录和 `server/` 目录部署到内网服务器
3. 使用 Nginx 托管静态资源并反向代理 API
4. 配置内网 DNS 实现域名访问（如 `family.home`）

## 注意事项

- 本系统仅供家庭内网使用，不建议暴露到公网
- 定期备份 `server/data/familyhub.db` 数据库文件
- 所有用户密码使用 BCrypt 加密存储

---

## Ubuntu / Linux 部署（当前推荐方式）

本项目已完成跨平台改造：**所有 Windows 计划任务自启脚本已删除，全项目只保留一个一次性启动脚本 `start.sh`**，不注册任何开机自启。

### 环境要求

| 项目 | 要求 |
|------|------|
| 系统 | Ubuntu 20.04 / 22.04 / 24.04（其他 Linux 发行版亦可） |
| Node.js | >= 18，推荐 22 LTS（需自带 npm） |
| 编译工具 | `build-essential`、`python3`、`pkg-config`（better-sqlite3 无预编译包时需要） |
| 网络 | 首次运行需联网执行 `npm install` |

```bash
sudo apt-get update
sudo apt-get install -y build-essential python3 pkg-config
```

### 一键启动

```bash
tar -xzf FamilyHub-Ubuntu.tar.gz
cd proj_20261129_011651_abb1       # 换成实际解压后的目录名
chmod +x start.sh                  # 若解压后可执行位丢失
./start.sh
```

首次运行会自动完成：生成 `server/.env`（随机 JWT_SECRET）→ 安装 `server` / `web` / `cinema` 三个子项目依赖 → 构建两个前端 → 初始化 SQLite → 后台启动三个服务。之后每次运行只做检查，不会重复安装和构建。

| 命令 | 作用 |
|------|------|
| `./start.sh` | 后台启动（默认，推荐） |
| `./start.sh --foreground` | 前台启动，Ctrl+C 停止，便于排错 |
| `./start.sh stop` | 停止全部服务并清理残留端口 |
| `./start.sh restart` | 重启 |
| `./start.sh status` | 查看进程与 8765 / 8766 / 8767 端口 |
| `./start.sh logs` | 查看最近 50 行守护日志 |
| `./start.sh help` | 显示帮助 |

### 端口与访问

| 服务 | 端口 | 地址 |
|------|------|------|
| Web 前端 | 8765 | `http://<主机IP>:8765/` |
| 后端 API | 8766 | `/api`、`/uploads` |
| 影院站 | 8767 | `http://<主机IP>:8767/` |

启用了 ufw 时需要放行端口：

```bash
sudo ufw allow 8765/tcp && sudo ufw allow 8766/tcp && sudo ufw allow 8767/tcp
```

### 跨平台改造明细

| 原 Windows 写法 | 现在 |
|------|------|
| `netstat -ano \| findstr` + `taskkill /F` | `server/src/utils/portTools.cjs`：Windows 保留原命令，Linux 用 `ss` / `lsof` / `fuser` + `SIGTERM/SIGKILL` |
| `PATH=C:\Users\chenl\nodejs;...`（写死用户目录与分号） | 继承当前环境；需要追加时设 `FAMILYHUB_EXTRA_PATH`，分隔符用 `path.delimiter` |
| `shutdown /s /t N`（关机 / 重启接口） | Linux 用 `shutdown -h/-r +分钟`、`-c` 取消；需要 root 权限，错误信息会明确提示 |
| CORS 白名单写死 `192.168.10.3` | 运行时枚举本机 IPv4；可用 `FH_LAN_IP` 补充额外 origin |
| `fs.watch({ recursive: true })` | Linux 不支持，自动降级为 2 秒内容哈希轮询 |
| `taskkill /F /T /PID` 杀进程树 | POSIX 下 `detached` 进程组 + 负 PID 信号，一次终止整棵进程树 |
| `start.bat` / `install-autostart.ps1` / 计划任务自启 | 已全部删除，仅保留 `start.sh`，不含任何开机自启 |

### 关于桌面端 `desktop-app/`

`desktop-app` 是 **.NET 8 WPF + WebView2（`net8.0-windows`）**，二者均为 Windows 专有技术，无法在 Ubuntu 上编译或运行。Linux 下直接用浏览器访问 `http://<主机IP>:8765/`（影院站 `8767`）即可，Web 端功能一致。若确实需要 Linux 桌面客户端，需另外迁移到 Electron / Tauri。

> 交付包已排除 `node_modules/`、`dist/`、`server/.env`、数据库 WAL/SHM、`desktop-app` 的二进制与发布产物、测试运行副本与日志 —— 这些要么平台相关（`better-sqlite3` 原生模块在 Windows 编译的不能用于 Linux），要么应在目标机重新生成。如需迁移现有数据，手动复制 `server/data/familyhub.db`（不要带 `-wal` / `-shm`）和 `server/.env`（保持 JWT_SECRET 一致，否则旧登录态会失效）。
