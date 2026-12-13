<p align="center"><img src="ui/src-tauri/icons/128x128@2x.png" width="128" alt="Mimir"></p>

<h1 align="center">Mimir</h1>

<p align="center">Ren'Py 游戏的剧情流程图和攻略工具</p>

<p align="center">
  <a href="../../releases/latest"><img src="https://img.shields.io/github/v/release/kyoro1123/mimir?label=%E4%B8%8B%E8%BD%BD" alt="下载"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-blue" alt="Windows 10 | 11">
  <img src="https://img.shields.io/badge/Ren'Py-8-ff7ea7" alt="Ren'Py 8">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/kyoro1123/mimir" alt="MIT"></a>
</p>

<p align="center"><img src="docs/images/overview.png" alt="Mimir 主界面"></p>

Mimir 从已发布的 Ren'Py 游戏里读出剧情结构，画成流程图。游戏运行时，它显示你当前在哪个场景，可以把游戏跳到任意场景，也可以查看和修改变量。适合想看完所有分支的玩家。不需要游戏源代码。

[下载](../../releases/latest)：Windows 便携版，解压即用。

## 功能

### 流程图

一个场景是一张卡片，标着台词数和选择数。同一段剧情的场景框在一起。选项、条件、界面按钮各用不同的线；玩过的场景会标出来，以前玩过的也算。点一条线，线上会写出走这条路要做的选择或要满足的条件。

大游戏的地图会很大：右下角的小地图标出你在看的位置（蓝）和游戏所在的位置（琥珀）。

<p align="center"><img src="docs/images/map.png" alt="流程图"></p>

<p align="center"><img src="docs/images/edge.png" alt="点一条线"></p>

### 局部图和跳转

局部图只显示一个场景前后 1–3 层，线上写着走这条路要做的选择或要满足的条件。

游戏推进时，Mimir 跟着游戏走：右侧详情换成当前场景，流程图在它跑出画面时才移过去。点开别的场景就停下跟随，免得看着看着被拉走；点「当前」按钮回到游戏所在的位置，继续跟随。

在右侧详情里点 ▶，游戏就跳到这个场景（在流程图上双击场景也可以）。跳转前请看下面的[跳转须知](#跳转须知)。

### 场景详情和变量

场景详情列出能去哪些场景、要选什么、需要什么条件，条件现在是否满足（绿 / 红）。剧情菜单里每个选项改了哪些变量，这些变量在哪些场景被用到，也会列出来。

<p align="center"><img src="docs/images/details.png" alt="场景详情"></p>

变量面板可以查看和修改游戏变量，字典和对象可以展开。可以按名字过滤，也可以搜索变量里的内容（能搜游戏里的中文）。常看的变量可以收藏在顶部。

<p align="center"><img src="docs/images/variables.png" alt="变量面板"></p>

### 场景面板

地图太大、靠眼睛找不到时，打开左边的场景面板：所有场景排成一列大图卡片，可以一个一个往下翻。收藏的场景在最上面。

流程图左上角的工具条可以换排序，流程图和场景面板一起变：

- 故事顺序（默认）：按玩的先后，像文字攻略：一个场景排在通向它的场景后面；每个选项一行，下面接着它的支线，几条支线汇合处有一条细线，然后回到主线；走不到后面剧情的支线（坏结局等）标红。流程图上主线拉成一条直线。
- 按名字：名字开头相同的场景放在一起，流程图上也按名字分组。只在作者命名有规律的游戏里出现。
- 剧本顺序：作者在脚本里写的先后，流程图上同一个文件里相邻又相关的场景框在一起。

点一张卡片，右侧显示详情，流程图移过去；游戏往下走时，面板也会滚到当前场景。

<p align="center"><img src="docs/images/scenes.png" alt="场景面板"></p>

### 其他

- 解锁选项（顶栏的锁）：剧情菜单里条件不满足、被锁住的选项也可以选。每个游戏单独记住开关，不会写进存档。
- 按标题或 label 搜索场景；← → 或鼠标侧键在看过的场景之间前进后退。
- 界面有英文和中文，默认英文，顶栏右侧的按钮切换。

## 使用

1. 从 [Releases](../../releases/latest) 下载 `Mimir-<版本>-windows-x64.zip` 并解压。
2. 运行 `Mimir.exe`，添加游戏文件夹（包含 `game/` 的那一层）。
3. 点「启动游戏」。第一次连接时会读取剧情结构，之后不开游戏也能看流程图。

系统要求：Windows 10 / 11，需要 WebView2 运行时（Windows 11 自带，缺少时 Mimir 会提示下载）。目前在 Ren'Py 8 的游戏上测试过。

游戏库和缓存保存在 `Mimir.exe` 旁边的 `data/` 文件夹里，整个文件夹可以直接移动。如果删掉了 `data/`，会改用 `%LOCALAPPDATA%\Mimir\`。

### 跳转须知

跳转是强制的：游戏直接从目标场景的开头开始，变量保持跳转前的样子，前面本该运行的剧情和代码都被跳过了。所以有时会出问题，做成 RPG 的游戏（比如 Neon Sins）尤其常见：

- Ren'Py 报 Exception：换一种进入方式，先跳到它前面临近的场景，再正常往下玩（快进或做选择）进入。
- 游戏卡住不动：重启游戏，同样从临近的场景进入。
- 场景内容不对（比如依赖之前的好感或标记）：先在变量面板里把变量改好，再跳转。

### Mimir 会在游戏文件夹里放什么

Mimir 和游戏之间通过一个小程序（Agent）通信。添加游戏后，Mimir 会在游戏的 `game/` 文件夹里放入 `zz_mimir.rpy` 和 `mimir_agent.py`；游戏运行时还会生成 `mimir_agent.json` 和 Ren'Py 的编译文件。

- Agent 在游戏进程里开一个本地 HTTP 服务，只监听 `127.0.0.1`，每次启动生成新的访问令牌，其他电脑访问不到。
- Agent 不写存档，也不往存档目录里放东西。跳转和改变量只影响正在运行的游戏，想保留改过的变量需要自己存档。
- 从 Mimir 的游戏库移除游戏时，这些文件会全部删除。

### 已知限制

- 条件里如果调用了游戏自己写的函数（RPG 类游戏常见），只能显示函数名，看不到具体规则。
- 用数据生成按钮的自定义界面（地图、自由探索等），Mimir 分析不出它们通往哪些场景。这些场景会作为单独的入口显示，仍然可以跳转。

## 常见问题

**怎么知道一个游戏是不是 Ren'Py 做的？**
打开游戏文件夹，如果有一个 `game` 文件夹，里面有 `.rpa` 或 `.rpyc` 结尾的文件，就是 Ren'Py 游戏，通常旁边还有一个 `renpy` 文件夹。RPG Maker、Unity 等引擎做的游戏不能用。

**第一次打开时 Windows 提示"Windows 已保护你的电脑"，或者杀毒软件报警？**
Mimir 没有购买数字签名，Windows 不认识它，所以会弹出这个提示。点"更多信息"→"仍要运行"即可。源码都在这个仓库里，不放心可以自己检查或编译。

**状态一直显示"等待游戏启动"，连不上？**
先在 Mimir 里添加游戏，再启动游戏。如果添加游戏时游戏已经开着，关掉重新启动一次。从 Mimir 的「启动游戏」按钮、Steam 或游戏自己的 exe 启动都可以。

**Windows 10 上提示需要 WebView2？**
按提示打开下载页面，安装 WebView2 运行时后再打开 Mimir。

**跳转或改变量之后可以存档吗？**
可以，但这个存档带着跳转后的状态，后面的剧情可能和正常游玩不一样。建议存到新的存档位，不要覆盖原来的进度。

**流程图里的场景名看不懂，怎么找想看的画面？**
场景是按游戏作者自己起的 label 名划分的，名字往往是随手起的英文缩写。打开左边的场景面板，按故事顺序看主线和各个选项的支线，看图一个一个往下翻；在流程图上放大也能看到缩略图。

**游戏报错了怎么办？**
先看上面的[跳转须知](#跳转须知)。如果想反馈问题，Ren'Py 报错时会在游戏文件夹里生成 `traceback.txt`，把它和游戏名、版本号一起发到 [Issues](../../issues) 就好。有些加密过或改过引擎的游戏，Mimir 可能读不出来，也欢迎反馈。

**怎么完全卸载？**
先在 Mimir 顶栏左边的游戏名下拉菜单里移除游戏，这会删掉放进游戏文件夹的文件；然后删掉 Mimir 的整个文件夹。如果直接删了 Mimir，游戏文件夹里留下的几个文件不影响游戏，也可以手动删掉：`game` 里的 `zz_mimir.rpy`、`zz_mimir.rpyc`、`mimir_agent.py`、`mimir_agent.json`。

## 从源码构建

需要 Node.js、Rust（MSVC 工具链）和 WebView2。

```sh
cd ui
npm install
npm run tauri dev      # 开发模式，界面改动会热更新
npm test               # 测试（vitest）
npm run build          # 类型检查和前端构建
npm run release        # 打包到 ui/release/Mimir-<版本>-windows-x64.zip
```

开发版和发布版不能同时运行：两者共用 WebView2 的数据目录，后启动的那个会直接退出。

## 项目结构

```
agent/          游戏内的 Agent（兼容 Python 2.7 / 3，只用标准库）：导出剧情结构、上报位置、跳转、读写变量
ui/             Mimir 应用（Tauri 2、React、xyflow、ELK.js）
  src/          界面
  src/core/     游戏库、剧情图构建、和 Agent 通信、缩略图
  src-tauri/    Rust 外壳：数据目录、启动游戏、窗口效果
docs/           设计文档和 README 截图
```

剧情图怎么生成、场景怎么分组、Agent 怎么工作，见 [docs/system-design.md](docs/system-design.md)。

提交代码时请不要包含游戏的导出、脚本或素材；截图只用可以公开展示的画面。本地测试用的游戏可以放在 `testgames/`，这个目录已被忽略。

## 许可证

[MIT](LICENSE)
