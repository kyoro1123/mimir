# Mimir

已发布 Ren'Py 游戏的攻略助手：把整个游戏的剧情画成一张可交互的流程图，实时显示你玩到了哪里，双击任意节点就能让游戏跳过去。

```
agent/   游戏内 Agent（py2.7 / py3 兼容，只用标准库）：导出剧情结构、上报位置、执行跳转
core/    Mimir Core（Python 3.12 · FastAPI）：游戏库、剧情图构建、与 Agent 通信、提供 UI
ui/      流程图界面（React · xyflow · ELK）
docs/    设计文档（system-design.md）与 M0 验证记录
tools/   m0.py：不经过 Core、直接调试 Agent 的命令行工具
```

## 运行

需要 [uv](https://docs.astral.sh/uv/) 和 Node.js。

```sh
cd ui && npm install && npm run build   # 构建界面
cd ../core && uv run mimir serve        # 启动 Core，浏览器打开 http://127.0.0.1:47900/
```

在界面里添加游戏文件夹（含 `game/` 的那一层），然后点「启动游戏」。第一次连接时 Agent 会导出剧情结构，之后不启动游戏也能浏览流程图。从游戏库移除游戏时，会把 Agent 文件一并清理掉。

开发界面时运行 `cd ui && npm run dev`：Vite 会把 `/api` 代理到 Core。

## 检查

```sh
cd core && uv run pytest && uv run ruff check
cd ui && npm run build        # 包含 tsc 类型检查
```

## 数据

缓存（导出、封面、快照记录）和游戏库都放在 `%LOCALAPPDATA%/Mimir/`。不要把游戏内容提交进仓库：`testgames/` 和 `.mimir-cache/` 已加入忽略列表。
