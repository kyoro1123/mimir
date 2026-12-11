# Mimir：Ren'Py 故事探索器（系统设计 v0.2）

> 2026-12-11 · v0.2 是在 v0.1 基础上的精简版。第一版只做核心闭环。

**核心闭环**：打开游戏 → 自动得到一张按"分支"聚合的全局流程图 → 流程图始终跟随并居中当前所在节点 → 点击任意节点，游戏立即跳过去。

---

## 0. 范围

| v1 做 | v1 不做（进 backlog） |
|---|---|
| 游戏内 Agent：导出、跳转、回报当前位置 | 静态反编译（unrpyc / rpycdec） |
| 分支感知的节点聚合（§3） | SQLite / 全文搜索 |
| 全局流程图，跟随并聚焦当前节点（§5） | 翻译、AI 摘要、内容管理组件 |
| 节点详情：代表图、图片条、台词、去向选项 | 变量面板、路径推演 |
| 原生存档快照：精确跳转 + 跳转可撤回 | 多视图、左侧树、过滤器、版本差异 |
| 已访问标记（复用 Ren'Py 自带记录） | 桌面壳（pywebview / Tauri）、视频预览播放 |

---

## 1. 调研结论（摘要）

- **没有可以直接复用的同类产品。**
  - URM（Universal Ren'Py Mod）闭源，在游戏内运行，主要做变量修改和选项提示，没有流程图。
  - renpy-graphviz 只读 `.rpy` 源码，输出静态图，面向开发者。
  - 社区里没有把"流程图 + 运行时双向联动"放在一起的项目。
- **复用的轮子**：
  - Ren'Py 自身的 AST、图片注册表、资源加载器、存档系统，以及记录"玩过哪些语句"的 `persistent._seen_ever`；
  - React Flow（`@xyflow/react`）和 ELK.js；
  - Pillow，以及 FFmpeg（仅用于生成视频封面）。
- **自己造的部分**：Agent、节点聚合算法、流程图交互。
- **UX 参考**：
  - VN 流程图的交互范式由 Zero Escape 系列普及，后来被 Detroit: Become Human 等游戏沿用：时间纵向流动，分支横向展开，标出当前位置，可以从图上跳转。
  - 大图探索采用 Degree-of-Interest 思路（van Ham & Perer, 2009），即只突出兴趣点周围的上下文。

---

## 2. 架构

```
浏览器 UI（React + xyflow）
   │ HTTP + WebSocket（同源）
Core（Python 3.12 · FastAPI，本地常驻）
   │ HTTP（127.0.0.1 + token；Core 作为客户端）
Agent（game/zz_mimir.rpy · py2.7/py3 兼容 · 只用标准库）
   └ Ren'Py 游戏进程
```

- **三者分工**：
  - Agent 只做游戏进程里非做不可的事，越薄越好；
  - 业务逻辑（聚合、缩略图、状态映射）全部放在 Core。这样 Agent 用的是 py2/3 兼容写法，Core 则可以自由使用现代 Python 生态。
  - v1 不做桌面壳。用户运行 `mimir <游戏目录>` 后，Core 安装 Agent 并打开浏览器。
- **为什么 UI 不直接由 Agent 提供**：
  - 不启动游戏也要能浏览流程图；
  - 图片处理不应该占用游戏进程；
  - 后续的内容管理组件需要放在 Core。

### 2.1 Agent 接口

| 接口 | 作用 |
|---|---|
| `GET /hello` | 协议版本、Ren'Py 版本、游戏标题、存档目录 |
| `GET /export` | 原始导出（gzip JSON） |
| `GET /file?p=` | 通过 `renpy.loader` 读取资源，覆盖 RPA 归档内的文件，无需解包 |
| `POST /jump` | `{target, mode: snapshot\|direct}` |
| `POST /undo` | 回到最近一次跳转之前 |
| `GET /events` | SSE 推送：`pos`（当前语句）、`seen`（已访问集合的增量） |

### 2.2 Agent 内部机制

- **线程模型**：
  - HTTP 服务跑在后台线程，只负责读数据和往命令队列里放命令，绝不直接操作 Ren'Py。
  - 一个注册在 `config.overlay_screens` 里的隐藏 screen 带有 `timer 0.1 repeat True`，在主线程上完成两件事：
    1. 消费命令队列（跳转、读档）；
    2. 读取 `renpy.game.context().current`。当前语句变化时，节流推送 `pos`，最多每秒 4 次。

  一个 timer 同时解决了"执行跳转"和"跟踪位置"两件事，不依赖 `label_callbacks`，未命名的语句也能追踪到。
- **导出内容**：
  - 遍历 `renpy.game.script.namemap`，导出语句级的控制流：Say、Menu、If、Jump、Call、Return、Scene、Show、movie、Python 赋值片段、`call screen`；
  - 导出图片注册表中"名字 → 文件"的映射；
  - 从 screen 的 SL2 AST 中用正则提取 `Jump`、`Call` action。

  Agent 只导出原始数据，**不做任何聚合**。
- **不改动游戏文件**：Agent 只有一个文件。所有 screen、存档槽位、store 变量都使用 `mimir_` 前缀，卸载时删除这个文件即可。

---

## 3. 节点聚合：核心算法

**原则**：**一个有内容的剧情 label 就是一个节点**。label 是作者自己划分的场景：规则可预测、key 跨版本稳定、label 开头也是安全的跳转入口。分支分析只决定"选项显示在节点内部，还是显示为节点之间的边"，不用来决定节点怎么切。

> 曾尝试过"按分支自动合并 / 拆分 label"（v0.2）。在测试游戏上它得到 173 个节点，而有内容的 label 本来就是约 170 个；但它需要 80 句、100 句两个经验阈值，节点边界也不稳定。因此改回以 label 为单位（2026-12）。

### 3.1 判定分支

每个 Menu / If / While 都是一个决策点。

- **装饰性决策**：每个分支的**每条路径**都汇合到同一条语句，且中途不经过别的剧情 label。路径回到决策点本身、它的引导语句或它所在的 label，也算汇合，例如"好感不够，重新选"或"把问题都问一遍"式的菜单。典型情况：
  - 内联回答，几句不同台词后汇合；
  - 只修改变量，比如 `$ love_a += 1`。

  装饰性决策整体折叠为一条"超级语句"，作为节点内容展示，包括选项文本、台词数和变量效果。如果效果变量在别处的条件里被判断，就标为 ★"影响后续剧情"，并列出判断它的节点。
- **结构性决策**：其余情况。它在节点内部分开，各分支离开节点时形成出边，边上带着导致它的选项文本或条件。

### 3.2 切分节点

- 每个剧情 label（以及每个根）开始一个节点。节点拥有从它的 label 出发、到下一个剧情 label 之前能走到的所有语句。
- 技术性 label 和只有一处调用的子程序不算边界，内容并入调用方。
- 没有台词也没有画面的 label（`*_end`、纯条件分发）会被"穿透"：边直接连到它的后继，条件合并到边上。
- 没有内容的孤立入口（章节结束标记、小游戏掷骰子等）会被删除。

### 3.2.1 场景分组

同一个 `.rpy` 文件里的 label 归为一个**场景组**。作者通常一个文件写一个场景，例如小游戏的多个结局、一段对话的各个分支。布局时每个组是一个复合节点（ELK `hierarchyHandling: INCLUDE_CHILDREN`），组内节点排在一个框里，组与组之间保持间距。

### 3.3 特殊情况

| 情况 | 处理 |
|---|---|
| `call X`，X 只有一处调用 | 直接内联 |
| `call X`，X 有多处调用 | 作为共享节点挂在旁边（虚线），不打断调用方的主流程 |
| `jump expression` | 生成一条"?"出口边 |
| 技术性 label（`_*`、`splashscreen`、`main_menu`、`after_load` 等） | 隐藏 |
| 从 `start` 不可达的 label（多为画廊回放） | 隐藏，UI 中只显示数量 |

### 3.4 节点数据

聚合按节点进行：

```text
Node {
  key,        # 稳定键：label 名
  title,      # label 名的美化形式
  group,      # 源文件：场景组
  beats[],    # 有序内容：台词 / 场景切换 / 视频 / 装饰性选项（含效果）
  media[],    # 去重后的场景与视频序列，作为详情页图片条
  cover,      # media[0]；节点内没有任何视觉时，继承唯一前驱的最后一张
  out[]: { to, kind: seq|jump|choice|condition|call|dynamic|shared|ref|learned, text?, cond? }
}
```

稳定键是给以后的内容管理组件准备的：摘要、翻译、笔记都按 key 挂载，重新导出后不会丢。

---

## 4. 跳转与位置跟踪

- **当前位置**：
  - Core 维护"语句 → 节点"的索引，收到 `pos` 时换算出当前节点；
  - 装饰性分支里的语句归属于它所在的节点；
  - 只有节点发生变化时才推给 UI，快进时不会刷屏。
- **跳转目标**：节点的 label，调用 `renpy.jump(label)`。
- **状态快照**：用 Ren'Py **原生存档**实现，不自己序列化。
  - 第一次进入某个节点并出现交互时，Agent 写入隐藏槽位 `mimir_<key>`，只保留最新一次；
  - 如果该节点已有快照，跳转时读档，得到与当时完全一致的变量、场景和音乐；
  - 如果没有快照，带着当前状态直接跳转，UI 上标注"未走过此节点，状态可能不一致"。
- **可撤回**：每次跳转前，先自动存到 `mimir_undo`，UI 提供"撤回跳转"。
- **已访问**：读取 `persistent._seen_ever`。节点内任意一条语句被看过，就算已访问。这个记录跨会话保存，玩家以前玩过的部分也算在内。

---

## 5. 流程图交互

1. **全局布局，只计算一次，保持稳定**：
   - 用 ELK layered 自上而下布局：时间纵向流动，分支横向展开；
   - 聚合后通常只剩几百个节点，在 Web Worker 中计算不到一秒；
   - **聚焦时绝不重新布局**，位置保持稳定，用户的心理地图才不会被打乱。
2. **聚焦当前节点**：
   - 每次节点切换（手动跳转或游戏自然推进）时，用 `setCenter` 做约 400ms 的平滑居中，保持用户当前的缩放级别；
   - 当前节点有脉冲高亮；
   - **跟随模式**默认开启。用户手动拖动画布后自动暂停，点击右上角"定位当前"恢复。
3. **场景组**：同一文件的 label 画在一个带标题的框里；当前节点所在的框高亮；远景时框标题放大，作为地图上的地名。
4. **兴趣度分层（DOI）**：降低透明度而不隐藏，节点位置保持不变。

   | 范围 | 显示方式 |
   |---|---|
   | 当前节点和它的出边 | 完整显示，选项文本突出，因为这正是"看分支"的核心诉求 |
   | 前后 2 跳以内的节点 | 正常显示 |
   | 更远的节点 | 淡化，边上不显示文字 |

5. **语义缩放**：
   - 缩放比例 ≥ 0.5：节点显示为卡片（封面 + 标题 + 台词数）；
   - 缩放比例 < 0.5：节点退化为标题条，只显示已访问状态的颜色；
   - 同时开启 `onlyRenderVisibleElements`。
6. **边的样式**：

   | 边类型 | 样式 |
   |---|---|
   | 选项边 | 实线，带选项文本 |
   | 条件边 | 虚线，带条件表达式 |
   | `?` 动态边 | 点线 |
   | 共享节点连线 | 细虚线 |

7. **缩略地图**：使用 xyflow 自带的 MiniMap，提供全局方位感。

---

## 6. UI 布局

```
┌ Mimir · <游戏名>                         ● 已连接   ◎ 定位当前   ↶ 撤回跳转 ┐
│                                                         │ ▌节点详情（点击打开）│
│                                                         │  封面大图            │
│                 全局流程图（占满全屏）                    │  图片条（点击放大）  │
│                                                         │  去向：选项 → 节点   │
│                                                         │  节点内选项与效果    │
│                                              [MiniMap]  │  台词（可折叠）      │
│                                                         │  [ ▶ 跳转 ]  快照：✓ │
└─────────────────────────────────────────────────────────┴──────────────────────┘
```

- **单击节点**：打开右侧抽屉。
- **双击节点**：直接跳转。
- **抽屉中的"去向"**：点击后画布平移到对应节点。
- **视频节点**：只显示封面，并提供"在游戏中观看"按钮，触发跳转。v1 不做媒体播放器，游戏本身就是播放器。

---

## 7. 持久化

问题是"SQLite 是不是用来持久化第一次动态解析的结果"。答案是：持久化确实需要，目的是以后不启动游戏也能秒开流程图，但 v1 用普通文件就够了：

```
%LOCALAPPDATA%/Mimir/games/<game_id>/
  meta.json            # 指纹、Ren'Py 版本、导出时间
  export.json.gz       # Agent 原始导出 —— 唯一事实来源
  thumbs/<hash>.webp   # 封面缓存（Core 按需通过 /file 拉取原图并生成，连接期间后台预取）
```

- **图在内存中构建**：Core 启动时读取 `export.json.gz`，现场计算聚合，耗时在秒级。因为保存的是原始导出，以后改进聚合算法时**不需要重新运行游戏**。
- **重新导出的时机**：指纹由 `game/` 下全部 `.rpyc`、`.rpa` 的路径、大小、修改时间哈希得到，Core 不启动游戏就能计算。指纹变化（游戏更新）后，下次游戏连上时自动重新导出。
- **快照不由 Mimir 存储**：快照就是游戏自己的存档文件，放在游戏存档目录里。
- **何时引入 SQLite**：等内容管理组件需要可写、可查询的数据（摘要、笔记、翻译）时再引入，按节点 key 关联。

---

## 8. 技术栈

| 层 | 选型 |
|---|---|
| Agent | Python，单个 `.rpy` 文件，兼容 py2.7 和 py3，只用标准库（`threading`、`http.server` / `BaseHTTPServer`、`json`、`gzip`） |
| Core | Python 3.12、FastAPI + uvicorn、Pillow、imageio-ffmpeg（仅用于视频封面）、httpx |
| UI | Vite + React + TypeScript、`@xyflow/react`、ELK.js（Web Worker 中运行）、Zustand（xyflow 推荐的状态管理） |

---

## 9. 里程碑

### M0：技术验证（1–2 周）

在一个 Ren'Py 7.x 游戏和一个 8.5 游戏上逐项确认：

1. 能遍历 namemap 导出控制流，在 py2 和 py3 下都能运行；
2. overlay timer 能在各种 context 下（游戏菜单、`call screen` 期间）执行跳转。必要时改用 `jump_out_of_context`；
3. 能按未命名的内部语句名跳转；
4. `renpy.save` / `renpy.load` 在 timer action 中调用时没有副作用，隐藏槽位不会出现在读档界面；
5. 在后台线程中调用 `renpy.loader` 读取资源是安全的；
6. `persistent._seen_ever` 可以读取。

### M1：MVP

完成 §3–§6 的全部内容。

**验收标准**：用一款 500 个 label 以上的游戏，流程图打开后节点数明显少于 label 数；游戏推进时画布自动居中当前节点；点击节点能完成精确跳转和撤回。

### Backlog

内容管理组件（摘要、翻译）、文本搜索、变量面板、静态解析、桌面壳。

---

## 参考

- unrpyc https://github.com/CensoredUsername/unrpyc · rpycdec https://pypi.org/project/rpycdec/
- renpy-graphviz https://github.com/EwenQuim/renpy-graphviz · URM https://thebumguide.netlify.app/docs/guide/urm
- van Ham & Perer, *Search, Show Context, Expand on Demand*, IEEE TVCG 2009 https://dig.cmu.edu/publications/2009-doigraphs.html
- VN 流程图（Zero Escape 普及） https://tech.yahoo.com/gaming/articles/why-best-visual-novel-feature-160015782.html
- React Flow 视口动画 https://reactflow.dev/examples/smooth-transition
