<p align="center"><img src="ui/src-tauri/icons/128x128@2x.png" width="128" alt="Mimir"></p>

<h1 align="center">Mimir</h1>

<p align="center"><b>Ren'Py 游戏的剧情地图，每条线都看得见。</b></p>

<p align="center">
  <a href="../../releases/latest"><img src="https://img.shields.io/github/v/release/kyoro1123/mimir?label=%E4%B8%8B%E8%BD%BD" alt="下载"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-blue" alt="Windows 10 | 11">
  <img src="https://img.shields.io/badge/Ren'Py-8-ff7ea7" alt="Ren'Py 8">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/kyoro1123/mimir" alt="MIT"></a>
</p>

<p align="center"><a href="README.md">English</a> · <b>中文</b></p>

<p align="center"><img src="docs/images/hero.png" alt="Mimir"></p>

这个选项会通到哪？那条线为什么死活进不去？还有哪些剧情没看过？

Mimir 把一款 Ren'Py 游戏的剧情整个摊开，画成一张地图：每个场景、每个选项、每条路通向哪里，一目了然。边玩边开着它，随时知道自己走到了哪，哪条线卡在什么条件上，想看哪段剧情点一下就过去。已经发布的游戏直接能用，不需要源码。

<p align="center"><a href="../../releases/latest"><b>下载 Windows 版</b></a></p>

## 像看攻略一样看完整个故事

<p align="center"><img src="docs/images/walkthrough.png" alt="故事顺序"></p>

场景按玩的先后排好：每个选项下面紧跟着它分出去的支线，支线在哪里汇合也标得清清楚楚，坏结局一眼就能认出来。地图上，主线从上到下拉成一条直线，岔路都从它身上分出去。

想按作者的脚本顺序看，或者按场景名归类？点一下就换，地图和列表一起变。

## 卡在哪个条件上，一看就知道

<p align="center"><img src="docs/images/locked.png" alt="条件"></p>

选中一个场景，Mimir 列出它能通往哪里、要选哪个选项，以及背后的条件，现在满足的、不满足的分得清清楚楚。鼠标停在变量上，能看到它现在的值。找到了漏掉的剧情？点跳转按钮，游戏直接带你过去。

## 好感差一点？直接改

<p align="center"><img src="docs/images/vars.png" alt="变量"></p>

游戏运行时，好感、金钱、各种标记都能直接看、直接改。常盯着的几个可以收藏到最上面。

## 还有这些

<p align="center"><img src="docs/images/more.png" alt="更多功能"></p>

玩的时候自动跟着你走；条件没达到的选项也能解锁来选；场景可以搜索、收藏；界面有中文和英文。

## 开始使用

1. [下载](../../releases/latest)压缩包，解压到任意位置。
2. 打开 `Mimir.exe`，添加游戏文件夹（里面有 `game` 文件夹的那一层）。
3. 启动游戏。第一次连上时 Mimir 会读一遍剧情，之后不开游戏也能看地图。

支持 Windows 10 / 11，已在 Ren'Py 8 的游戏上测试过。

<details>
<summary><b>跳转之前先看一眼</b></summary>

跳转会让游戏直接从目标场景开始，变量还是你现在的样子，前面的剧情都跳过了。大多数场景没问题，但有些场景依赖前面发生过的事，做成 RPG 的游戏更容易出状况：

- Ren'Py 报错了：先跳到前面一点的场景，再正常玩过去。
- 游戏卡住了：重启游戏，从附近的场景进去。
- 场景内容不对劲：先把它要用的变量改好，再跳。

跳转后记得存到新的存档位，别把原来的进度覆盖了。
</details>

<details>
<summary><b>会不会弄坏游戏和存档？</b></summary>

不会。Mimir 靠一个放在游戏 `game` 文件夹里的小程序（`zz_mimir.rpy`、`mimir_agent.py`）和游戏通信。它只在你自己的电脑上（`127.0.0.1`）监听，每次启动换一把新钥匙，不写存档，也不碰存档文件夹。在 Mimir 里移除游戏，这些文件就一起删掉了。
</details>

<details>
<summary><b>常见问题</b></summary>

**怎么知道游戏是不是 Ren'Py 做的？** 游戏文件夹里有 `game` 文件夹，里面有 `.rpa` 或 `.rpyc` 文件，就是 Ren'Py。RPG Maker、Unity 等引擎做的游戏用不了。

**Windows 提示"已保护你的电脑"？** Mimir 还没有数字签名，点"更多信息"→"仍要运行"就行。源码都在这里，不放心可以自己看、自己编译。

**一直显示在等游戏启动？** 先在 Mimir 里添加游戏，再启动游戏。如果添加时游戏已经开着，重启一次游戏。

**Win10 提示要装 WebView2？** 按提示去下载安装，装好再打开 Mimir。

**游戏报错了？** 先看上面的"跳转之前先看一眼"。想反馈的话，把游戏名、版本号和游戏文件夹里的 `traceback.txt` 发到 [Issues](../../issues)。

**有什么是 Mimir 看不到的？** 条件如果写在游戏自己的函数里，只能看到函数名。通过地图、自由探索这类界面进入的场景，会单独列出来，照样可以跳转。

**怎么卸载？** 先在 Mimir 的游戏菜单里移除游戏，再删掉 Mimir 的文件夹。
</details>

## 开发者

Mimir 是一个 Tauri 2 应用（React、xyflow、ELK.js），游戏里的 Agent 是纯 Python。需要 Node.js、Rust（MSVC）和 WebView2：

```sh
cd ui
npm install
npm run tauri dev      # 开发模式，改代码自动刷新
npm test
npm run release        # 打包到 ui/release/Mimir-<版本>-windows-x64.zip
```

剧情图怎么生成、分组和排序，见 [docs/system-design.md](docs/system-design.md)。提交代码时请不要带上游戏的导出、脚本和素材。

## 许可证

[MIT](LICENSE)
