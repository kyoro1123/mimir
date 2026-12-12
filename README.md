<p align="center"><img src="ui/src-tauri/icons/128x128@2x.png" width="128" alt="Mimir"></p>

<h1 align="center">Mimir</h1>

<p align="center">Ren'Py 游戏的剧情地图：看清整个故事的分支，玩到哪里一目了然，想去哪里一键直达。</p>

<p align="center">
  <a href="../../releases/latest"><img src="https://img.shields.io/github/v/release/kyoro1123/mimir?label=%E4%B8%8B%E8%BD%BD" alt="下载"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-blue" alt="Windows 10 | 11">
  <img src="https://img.shields.io/badge/Ren'Py-8-ff7ea7" alt="Ren'Py 8">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/kyoro1123/mimir" alt="MIT"></a>
</p>

<p align="center"><img src="docs/images/overview.png" alt="Mimir：流程图、变量面板和场景详情"></p>

想把一个故事的所有分支都看完，却不想反复存读档、刷数值、猜选项？Mimir 读取已发布的 Ren'Py 游戏，把全部剧情画成一张可交互的流程图：实时显示你在哪，告诉你每条路要怎么走，双击就能让游戏跳过去。不需要游戏源代码，也不改动游戏原有的任何文件。

**[下载最新版](../../releases/latest)** · 解压即用，3.5 MB

## 功能

### 整个故事，一张图

每个场景是一张卡片，写着它的台词数和选择数；同一段剧情的场景框在一起，各有颜色。选项、条件、界面按钮、共享场景各有不同的线，看过的场景会被标出，包括你以前玩过的部分。

<p align="center"><img src="docs/images/map.png" alt="全局流程图"></p>

### 跟着你走，想去哪就去哪

游戏推进时，流程图自动跟到当前场景。局部图以一个场景为中心，展开前后 1–3 层：从哪里来、能去哪里，线上写着要做的选择或要满足的条件。**双击任意场景，游戏就跳过去。**

<p align="center"><img src="docs/images/local.png" alt="局部图"></p>

### 每一步怎么走，每个选择改了什么

<table>
  <tr>
    <td width="50%" valign="top">
      <p><b>场景详情</b>：能去哪里、要做什么选择、需要什么条件，每个条件此刻是否成立（绿 / 红）。剧情菜单的每个选项改了哪些变量，这些变量又在哪些场景被判断（「用在」）。</p>
      <img src="docs/images/details.png" alt="场景详情">
    </td>
    <td width="50%" valign="top">
      <p><b>变量面板</b>：查看和修改游戏变量，字典、对象就地展开；按名字过滤，或在存档数据里搜索（支持游戏的中文翻译）。常用的变量可以固定在顶部。</p>
      <img src="docs/images/variables.png" alt="变量面板">
    </td>
  </tr>
</table>

### 还有

- **解锁选项**：剧情菜单里因条件不满足而锁住的选项也能选。只在本次运行生效，不写进存档。
- **收藏**：给想回来的场景加星标。
- **搜索和历史**：按标题或 label 搜索场景；← → 在看过的场景之间前进后退。

## 使用

1. 从 [Releases](../../releases/latest) 下载 `Mimir-<版本>-windows-x64.zip`，解压。
2. 运行 `Mimir.exe`，选择游戏所在的文件夹（包含 `game/` 的那一层）。
3. 点「启动游戏」。第一次连接时 Mimir 会读取剧情结构，之后不启动游戏也能浏览流程图。

**系统要求**：Windows 10 / 11，需要 WebView2 运行时（Windows 11 自带；没有时 Mimir 会提示下载）。在 Ren'Py 8 上测试过；Agent 也兼容 Ren'Py 7 使用的 Python 2.7。

**便携**：游戏库、缓存和缩略图都放在 `Mimir.exe` 旁边的 `data/` 文件夹里，整个文件夹可以随意移动。删掉 `data/` 时改用 `%LOCALAPPDATA%\Mimir\`。

### 跳转须知

跳转是强制的：游戏直接跳到目标场景的开头，带着此刻的变量，跳过了本该在它之前运行的剧情和代码。所以有时会出问题，尤其是 Neon Sins 这类做成 RPG 的游戏：

- **Ren'Py 报 Exception**：不要直接跳到这个场景。跳到它前面临近的场景，再正常推进（快进或做选择）进入。
- **游戏卡死、没有反应**：重启游戏，然后同样从临近的场景进入。
- **场景内容不对**（目标场景依赖之前的好感、标记等）：先在变量面板里把变量改好，再跳。

### 它对游戏做了什么

为了读取剧情和实时位置，Mimir 会往游戏的 `game/` 文件夹里放两个文件：`zz_mimir.rpy` 和 `mimir_agent.py`（Agent）。游戏运行时还会生成 `mimir_agent.json`（端口和令牌）和 Ren'Py 的编译文件。

- Agent 只在本机 `127.0.0.1` 上监听，每次启动都生成新的访问令牌，外部无法访问。
- Agent 不写存档，不往游戏的存档目录里放任何东西。跳转和改变量只影响当前运行的游戏，改过的变量要你自己存档才会保留。
- 在 Mimir 里把游戏从游戏库移除时，这些文件会全部删掉。

### 局限

- 只能读出"直接读变量"的条件。写在游戏自定义函数里的条件（常见于 RPG 类游戏）只显示函数名。
- 按数据生成按钮的自定义界面（地图、自由探索）里的去向，静态分析找不到，这些场景会显示为孤立的入口，仍然可以直接跳转。

## 从源码构建

需要 Node.js、Rust（MSVC 工具链）和 WebView2。

```sh
cd ui
npm install
npm run tauri dev      # 开发：打开 Mimir 窗口，界面改动热更新
npm test               # 测试（vitest）
npm run build          # 类型检查 + 前端构建
npm run release        # 发布：ui/release/Mimir-<版本>-windows-x64.zip
```

开发版和发布版不能同时运行：它们共用 WebView2 的数据目录，后启动的会直接退出。

## 项目结构

```
agent/          游戏内 Agent（Python 2.7 / 3 兼容，只用标准库）：导出剧情结构、上报位置、执行跳转、读写变量
ui/             Mimir 应用：Tauri 2 · React · xyflow · ELK.js
  src/          界面
  src/core/     游戏库、剧情图构建、与 Agent 通信、缩略图（TypeScript）
  src-tauri/    Rust 外壳：数据目录、启动游戏、窗口效果
docs/           设计文档（system-design.md）和 README 截图
```

设计细节（剧情图怎么聚合、场景怎么分组、Agent 怎么工作）见 [docs/system-design.md](docs/system-design.md)。

**贡献须知**：不要把游戏的导出、脚本和素材提交进仓库；README 截图只用能公开展示的画面。本地测试用的游戏可以放在 `testgames/`，它已被忽略。

## 许可证

[MIT](LICENSE)
