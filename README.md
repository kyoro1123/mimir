# Mimir

已发布 Ren'Py 游戏的攻略助手：把整个游戏的剧情画成一张可交互的流程图，实时显示你玩到了哪里，双击任意节点就能让游戏跳过去；还能查看和修改变量、解锁剧情菜单里锁住的选项。

```
agent/   游戏内 Agent（py2.7 / py3 兼容，只用标准库）：导出剧情结构、上报位置、执行跳转、读写变量
ui/      Mimir 应用（Tauri 2 · React · xyflow · ELK）
  src/core/   游戏库、剧情图构建、与 Agent 通信、缩略图（TypeScript）
  src-tauri/  Rust 外壳
docs/    设计文档（system-design.md），含待办
```

## 运行

需要 Node.js、Rust（MSVC 工具链）和 WebView2（Windows 11 自带）。

```sh
cd ui && npm install
npm run tauri dev      # 开发：打开 Mimir 窗口，界面改动热更新
npm run release        # 发布：ui/release/Mimir-<版本>-windows-x64.zip
```

发布包是便携版：解压出 `Mimir.exe` 和一个空的 `data/`，双击就能用，不需要 Python 或 Node。Windows 10 上如果没有 WebView2，启动时会提示去下载。

在窗口里添加游戏文件夹（含 `game/` 的那一层），然后点「启动游戏」。第一次连接时 Agent 会导出剧情结构，之后不启动游戏也能浏览流程图。从游戏库移除游戏时，会把 Agent 文件一并清理掉。

## 检查

```sh
cd ui && npm test && npm run build    # vitest；build 包含 tsc 类型检查
```

## 数据

游戏库和缓存（导出、缩略图、玩到过的连线）放在 exe 旁边的 `data/`（便携版），没有这个文件夹时放在 `%LOCALAPPDATA%/Mimir/`。不要把游戏内容（导出、截图、脚本）提交进仓库：`testgames/` 和 `.mimir-cache/` 已加入忽略列表。
