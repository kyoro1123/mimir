# 迁移计划：Python Core → Tauri 2 单文件应用

> 2026-12-12 · 目标：可分发、绿色免安装、轻量（体积个位数 MB，不需要 Python）、窗口可以风格化。
>
> **进度**：阶段 0–3 已完成（2026-12-12）。Python Core 已删除；剩下阶段 4（打包分发）。

## 0. 结论

- **外壳**：Tauri 2，界面跑在系统自带的 WebView2 里。
- **原 Core 的逻辑全部移到 TypeScript**：建图和游戏会话（事件处理、快照策略、学到的边）。
  - Rust 只写官方插件给不了的那一点，几十行。
  - 文件、对话框、启动进程、HTTP 都用 Tauri 官方插件。
- **Agent 不变**：它在游戏自己的 Python 里运行，要兼容 py2.7/py3，协议也不动。
- **删除**：`core/`（Python Core，以及 FastAPI、uvicorn、httpx、Pillow）。
- **语言收敛为两种**：TS（界面和逻辑）和 Python（Agent）。

## 1. 现状 → 目标

| 职责 | 现在（Python Core） | 迁移后 |
|---|---|---|
| 建图 | `graph.py` `simplify.py` `groups.py` `impact.py`，约 1100 行 | `ui/src/core/*.ts`，逐个移植 |
| 游戏会话：连接 Agent、事件流、快照、学到的边、已访问 | `server.py` 的 `GameSession` | `ui/src/core/session.ts` |
| 游戏库、每个游戏的 meta 和导出缓存 | `library.py` `project.py` | `ui/src/core/storage.ts`（通过 fs 插件读写） |
| 安装/卸载 Agent | 从仓库复制 `agent/mimir_agent.py` | Vite 用 `?raw` 把文件打进前端包，再写进游戏目录 |
| 启动游戏 | `subprocess.Popen` | shell 插件 |
| 选择文件夹 | tkinter | dialog 插件 |
| 请求 Agent（带 token） | httpx | http 插件，不受浏览器跨域限制，可以带自定义头 |
| 缩略图 | Pillow 生成 WebP | WebView 里用 `createImageBitmap` 解码，`OffscreenCanvas` 缩放，`convertToBlob('image/webp')` 编码，写进缓存 |
| 界面 ↔ 后端 | HTTP + WebSocket | 不需要了：逻辑和界面在同一个页面里，store 直接调用 session |
| 便携数据目录 | `%LOCALAPPDATA%/Mimir` | exe 旁边有 `data/` 就用它，否则退回 `%LOCALAPPDATA%/Mimir`。只有这件事要写 Rust：一个返回 exe 所在目录的命令 |

刷新页面会丢掉内存里的会话，这能接受。会话会自动重连 Agent，需要保留的东西本来就都存在 meta 文件里。

## 2. 目录结构

```
mimir/
├─ agent/mimir_agent.py          不变
├─ ui/                           前端，也是整个应用
│  ├─ src/core/                  新增：原 Core 的逻辑（纯 TS，不依赖 React）
│  │  ├─ graph.ts simplify.ts groups.ts impact.ts
│  │  ├─ session.ts storage.ts agent.ts thumbs.ts
│  │  └─ *.test.ts               vitest，由 core/tests 改写
│  ├─ src/…                      现有界面；api.ts 改为直接调用 core
│  └─ src-tauri/                 Tauri 壳：tauri.conf.json、capabilities、main.rs
└─ core/                         阶段 3 结束后删除
```

## 3. 阶段

每个阶段结束时程序都能正常使用，并单独提交。

### 阶段 0：环境（约半天）
- 安装 Rust（rustup，MSVC 工具链）和 VS Build Tools 里的 C++ 组件。WebView2 本机已有。
- 在 `ui/` 里执行 `npm create tauri-app` 或 `tauri init`，生成 `src-tauri/`。

### 阶段 1：先套上壳（约 1 天）
- Tauri 窗口加载现有界面，Python Core 暂时作为外部进程照常运行。界面请求它的 `http://127.0.0.1:47900`。
- 窗口风格化：
  - `decorations: false`，加自绘标题栏（`data-tauri-drag-region`，自己画最小化、最大化、关闭按钮）；
  - Windows 11 上 `windowEffects: ["mica"]`，配合透明背景；Windows 10 退回不透明。
- **验收**：双击 exe 打开窗口，功能和网页版一样。

### 阶段 2：建图移植到 TS（2–3 天）
- 按 `graph → simplify → groups → impact` 的顺序逐个移植，结构和函数名尽量照搬，方便对照。
- **比对**：写一个一次性脚本，用 Python 和 TS 各自对本机缓存的导出建图（`%LOCALAPPDATA%/Mimir/games/*/export.json.gz`），要求节点、边、分组、影响标注完全一致。这些导出来自游戏，**只在本地比对，不提交**。
- `core/tests` 的 21 个测试改写成 vitest。它们用的是手写的小样例，可以提交。
- **验收**：比对全部一致，vitest 通过。

### 阶段 3：会话、存储和系统功能接过来，删掉 Python（2–3 天）
- `storage.ts`：游戏库、meta 和导出缓存，文件格式和现在一样，已有数据直接沿用。
- `agent.ts`：通过 http 插件请求 Agent，读 `/events` 事件流。
  - 如果插件的流式读取不够稳，退回方案是写一个 Rust 命令读事件流，再用 Tauri 事件转发给界面，约 40 行。
- `session.ts`：照搬 `GameSession`，包括连接循环、`_sync`、`_on_event`、跳转、撤回、改变量和解锁。
- `thumbs.ts`：在 WebView 里生成缩略图。图片地址改用 `convertFileSrc` 指向缓存文件。
- `api.ts`：接口签名不变，内部改为调用 core。`connectLive` 改为订阅 session 的事件。界面组件基本不用动。
- 权限：游戏目录是玩家随手选的，fs 插件的访问范围在添加游戏时动态放开。
- 删除 `core/`，并更新 `docs/system-design.md`。
- **验收**：在 Neon Sins 上走通整个闭环：添加游戏、启动、导出、流程图跟随、跳转、撤回、改变量、解锁菜单选项、快照、缩略图。

### 阶段 4：打包分发（约 1 天）
- `tauri build` 生成单个 exe。发布时打成 zip：`Mimir.exe` 加一个空的 `data/`，解压即用。
- 启动时检测 WebView2：Windows 11 自带；Windows 10 上缺失就提示并给出下载链接（引导安装器约 2 MB）。不打包固定版 WebView2，那会多出 100 多 MB。
- 可选：再出一个 NSIS 安装包给习惯安装的玩家。
- 退出时按需清理游戏目录里的 Agent，沿用现在的卸载逻辑。
- **验收**：在一台没装 Python 和 Node 的干净 Windows 上，解压就能用。

## 4. 预期指标

| 指标 | 现在 | 目标 |
|---|---|---|
| 分发体积 | Python 环境 + `.venv` 76 MB | exe 约 5–10 MB |
| 后端进程内存 | python.exe 104 MB | 壳约 30–50 MB；页面本身和现在的浏览器标签页相当 |
| 安装 | 装 Python 和 uv，命令行启动 | 解压，双击 |

阶段 4 结束后，在同一个游戏、同样的操作下实测这些数字，和上表对照。

## 5. 风险

- **Rust 是新语言**：按这个方案只需要写几十行，绝大部分工作是 Tauri 配置。
- **http 插件读事件流**：阶段 3 先验证；不行就换成 Rust 转发（见上）。
- **WebP 编码**：WebView2 基于 Chromium，支持 `convertToBlob('image/webp')`；以后出 macOS 版，Safari 不支持编码 WebP，到时改用 JPEG。
- **大游戏的建图耗时**：改在页面里同步运行，如果卡界面，就挪进 Web Worker。逻辑不依赖 React，挪起来改动很小。
