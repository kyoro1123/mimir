# M0 验证记录

## 测试环境

- 测试游戏：ECHOES OF 2990 v0.3
- 引擎：Ren'Py 8.5.3（Python 3.12.7），Windows 11
- 日期：2026-12-11

## 1. Agent 实现要点

- **放在独立模块里**：逻辑写在普通模块 `mimir_agent.py` 中，`zz_mimir.rpy` 只负责 import 它。这样 Agent 的状态（队列、锁）完全在 store 之外，不会被写进存档，也不受回滚影响。
- **主线程执行**：命令在 `config.periodic_callbacks` 中执行（20Hz，主线程）。
  - 查过引擎源码：这个回调直接在交互的事件循环里被调用，外面没有包 try，所以在这里 raise JumpException 和 screen action 触发跳转走的是同一条路径；
  - Ren'Py 6/7/8 都有这个回调列表，因此 v1 不再需要 overlay screen 定时器，也不依赖 `invoke_in_main_thread`。
- **位置跟踪**：同一个回调里读取 `renpy.game.contexts[0].current`，也就是主上下文当前执行的语句。

## 2. 结果

| # | 验证项 | 结果 |
|---|---|---|
| 1 | 遍历 namemap 导出控制流 | ✅ 21,267 条语句、400 个 label、4,679 张图片。耗时 0.54 秒，gzip 后 0.6 MB |
| 2 | 跳转到 label（level 0） | ✅ 约 30ms 后推送出新位置 |
| 3 | 按未命名语句名跳转（菜单选项块内部） | ✅ 准确落在 `v01_day2_beach.rpy:82` |
| 4 | 隐藏槽位 `renpy.save` / `renpy.load` | ✅ 跳走后再读档，回到同一条语句。每个快照约 200 KB |
| 5 | 在后台线程读取 AST 和资源 | ✅ 导出在 HTTP 线程中完成，游戏没有报错也没有卡死 |
| 6 | `persistent._seen_ever` | ✅ 可读，3,155 条已读语句 |
| 7 | 在游戏菜单（level 1）中跳转 | ✅ 菜单自动关闭，跳到 `v01_eve1_dinner`，画面和音乐正常（人工确认） |
| 8 | 从主菜单跳转 | ✅ 跳出菜单上下文，进入 `v02_freeroam`。主菜单下不存撤回档 |
| 9 | `_mimir-*` 槽位不出现在读档界面 | ✅ 人工确认 |

## 3. 这个游戏的数据特征（对聚合算法有影响）

- **分支规模**：375 个 Menu，927 个选项；416 个 If。
- **跳转目标**：静态跳转和调用的目标全部能解析到 label。只有 2 处 `jump expression`，都在自由探索部分。
- **自由探索**：靠 `call screen freeroam_cards(...)` 返回 `_return`，再由后续的 If 分流，控制流里能直接体现出来。
  - screen 中**没有**直接写 Jump action，所以扫描 screen 是可选项，不是必需。
- **label 分类**：400 个 label 里有约 80 个 `gallery__*`（画廊回放）和若干 `*_test`。聚合时要把它们归为非剧情节点。
- **场景图片解析**：Scene 和 Show 语句共 3,334 条，按解析结果分：

  | 解析结果 | 条数 |
  |---|---|
  | 静态图片 | 2,855 |
  | 视频 | 99 |
  | 未能解析 | 362 |
  | 表达式形式 | 18 |

  未能解析的部分主要是 `Position(...)` 包装（141 张）和 MultiBox。M1 需要在 `_resolve_image` 中补充对这两类的处理。
- **自定义语句**：UserStatement 主要是 `play`、`pause`、`stop`、`window`、`call screen`。

## 4. 修复

- screen 扫描误收了引擎自带的 `_console` 等界面，已改为跳过 `_` 开头的 screen。

## 5. 待确认 / 风险

- 快照每个约 200 KB，几百个节点约几十 MB，可以接受。但会占用游戏的存档目录，也会被 Steam 云同步。
- 对跳转后状态的预期需要写进 UI 文案：直接跳转不会修正变量；只有读取快照才能得到准确的状态。
