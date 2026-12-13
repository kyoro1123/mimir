<p align="center"><img src="ui/src-tauri/icons/128x128@2x.png" width="128" alt="Mimir"></p>

<h1 align="center">Mimir</h1>

<p align="center">A story map and walkthrough helper for Ren'Py games</p>

<p align="center">
  <a href="../../releases/latest"><img src="https://img.shields.io/github/v/release/kyoro1123/mimir?label=download" alt="Download"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-blue" alt="Windows 10 | 11">
  <img src="https://img.shields.io/badge/Ren'Py-8-ff7ea7" alt="Ren'Py 8">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/kyoro1123/mimir" alt="MIT"></a>
</p>

<p align="center"><b>English</b> · <a href="README.zh-CN.md">中文</a></p>

<p align="center"><img src="docs/images/hero.png" alt="Mimir"></p>

Mimir reads the story of a released Ren'Py game and draws it as a map: every scene, every choice, and where each one leads. While the game runs, it shows where you are, takes the game to any scene, and lets you read and change its variables. It is for players who want to see every branch. No source code needed.

[Download](../../releases/latest): a portable Windows build, unzip and run.

## Features

### The map

Each scene is a card with its picture, how many lines it has and how many choices. Scenes that belong together sit in one frame. Menu choices, conditions and screen buttons are different kinds of lines; scenes you have played are lit, including ones played before Mimir. Click a line to see the choice or the condition on it.

A big game makes a big map: the minimap in the corner shows where you are looking (blue) and where the game is (amber). The local view shows one scene with 1–3 steps of what leads to it and where it leads.

While you play, Mimir follows the game: the details show the current scene, and the map moves only when it goes off screen. Pick another scene and following pauses, so the game does not pull you away; the Locate button goes back to the game and follows again. The **?** in the top bar explains the colours, the lines and the mouse.

### Read it like a walkthrough

<p align="center"><img src="docs/images/walkthrough.png" alt="Story order"></p>

The scenes panel on the left lists every scene as a picture card. The order, set from the canvas toolbar, applies to the map and the list alike:

- **Story order** (the default): as it plays, like a written walkthrough. A scene comes after every scene that leads to it; each choice is followed by its branch, a thin rule marks where branches meet, and branches that never reach the latest story (bad endings and such) are marked red. On the map, the main line runs straight down.
- **By name**: scenes whose names start alike, together, framed by name on the map. Only offered when a game's names follow its story.
- **Script order**: the order the author wrote them in.

Starred scenes sit on top. Click a card to open the scene; when the game moves on, the list scrolls to it.

### See why a route is locked, then jump in

<p align="center"><img src="docs/images/locked.png" alt="Scene details"></p>

The details list where a scene leads, the choice to pick for each way, and the conditions behind it, with whether each one holds right now (green or red). Hover a variable for its value. For each menu choice, you also see what it changes and which scenes check it later.

Click ▶ and the game jumps to the scene (a double click on the map does the same). Read [Before you jump](#before-you-jump) first: the first time, Mimir shows it too.

### Change what the story checks

<p align="center"><img src="docs/images/vars.png" alt="Variables"></p>

The variables panel reads and edits the game's variables while it runs: click a value to change it, open lists, dicts and objects. Filter by name, or search inside the values (in any language the game uses). Star the ones you watch to keep them on top.

### And more

<p align="center"><img src="docs/images/more.png" alt="And more"></p>

- Unlock choices (the lock in the top bar): menu choices whose conditions are not met can be picked too. Remembered per game, never written to a save.
- Search scenes by title or label; back and forward (or the mouse side buttons) through the scenes you looked at.
- English and Chinese, English by default; switch in the top bar.

## Getting started

1. Download `Mimir-<version>-windows-x64.zip` from [Releases](../../releases/latest) and unzip it.
2. Run `Mimir.exe` and add the game's folder (the one with `game/` in it).
3. Click Launch game. The first connection reads the story; after that the map is there even with the game closed.

Requires Windows 10 or 11 with the WebView2 Runtime (built into Windows 11; Mimir offers the download if it is missing). Tested with Ren'Py 8 games.

The library and caches live in `data/` beside `Mimir.exe`, so the whole folder can be moved. Without `data/`, Mimir uses `%LOCALAPPDATA%\Mimir\`.

### Before you jump

A jump is forced: the game starts the scene right away, with the variables as they are, and the story and code before it are skipped. So it can go wrong, more often in games built like RPGs (Neon Sins, for one):

- Ren'Py shows an exception: jump to a scene a little earlier and play on from there (skip or make the choices).
- The game gets stuck: restart it, and again come in from a scene nearby.
- The scene is not right (it depends on earlier affection or flags): set those variables first, then jump.

After a jump, save to a new slot rather than over your progress.

### What Mimir puts in the game folder

Mimir talks to the game through a small agent. Adding a game puts `zz_mimir.rpy` and `mimir_agent.py` into its `game/` folder; while the game runs, `mimir_agent.json` and Ren'Py's compiled files appear beside them.

- The agent serves on `127.0.0.1` only, with a new access token each launch: no other computer can reach it.
- It writes no saves and puts nothing in the saves folder. Jumps and changed variables affect only the running game; save if you want to keep them.
- Removing the game from Mimir's library deletes these files.

### Known limits

- A condition that calls the game's own functions (common in RPG-like games) shows the function's name, not the rule inside it.
- Custom screens whose buttons come from data (maps, free roam) cannot be followed to their scenes. Those scenes show up as entries of their own and can still be jumped to.

## FAQ

**How do I tell whether a game is made with Ren'Py?**
Open its folder: a `game` folder holding `.rpa` or `.rpyc` files means Ren'Py, usually with a `renpy` folder beside it. Games made with RPG Maker, Unity and other engines do not work.

**Windows says "Windows protected your PC", or the antivirus warns.**
Mimir is not code-signed, so Windows does not know it. Click "More info", then "Run anyway". The source is all here, to read or build yourself.

**It keeps saying "Waiting for the game".**
Add the game in Mimir first, then start the game. If the game was already running when you added it, restart it once. Launching from Mimir, Steam or the game's own exe all work.

**Windows 10 asks for WebView2.**
Open the download page it offers, install the WebView2 Runtime, then start Mimir again.

**Can I save after a jump or a change?**
Yes, but that save carries the jumped state, and the story after it may differ from normal play. Use a new slot rather than your own progress.

**The scene names mean nothing to me. How do I find a scene?**
Scenes are cut at the labels the author wrote, often terse English. Open the scenes panel and read it in story order: the main line with each choice's branch, picture by picture. Zooming in on the map shows the pictures too.

**The game shows an error.**
See [Before you jump](#before-you-jump). To report a problem, send the `traceback.txt` Ren'Py writes into the game folder, with the game's name and version, to [Issues](../../issues). Some encrypted or modified games cannot be read; reports about those help too.

**How do I uninstall completely?**
Remove the game from the game menu in Mimir's top bar (that deletes what Mimir put in the game folder), then delete Mimir's folder. If Mimir is already gone, the few files left in the game's `game` folder do no harm and can be deleted by hand: `zz_mimir.rpy`, `zz_mimir.rpyc`, `mimir_agent.py`, `mimir_agent.json`.

## Building from source

Needs Node.js, Rust (MSVC toolchain) and WebView2.

```sh
cd ui
npm install
npm run tauri dev      # development, the interface reloads as you edit
npm test               # tests (vitest)
npm run build          # type check and front-end build
npm run release        # pack ui/release/Mimir-<version>-windows-x64.zip
```

The development and release builds cannot run at once: they share WebView2's data folder, and the second one quits.

## Project layout

```
agent/          the in-game agent (Python 2.7 and 3, standard library only): exports the story, reports where the game is, jumps, reads and writes variables
ui/             the Mimir app (Tauri 2, React, xyflow, ELK.js)
  src/          the interface; locales/ holds its English and Chinese
  src/core/     the game library, building the story graph, the agent link, thumbnails
  src-tauri/    the Rust shell: data folder, launching the game, window effects
docs/           the design document and the README's images
```

How the story graph is built, how scenes are grouped and ordered, and how the agent works: [docs/system-design.md](docs/system-design.md) (in Chinese).

Please keep game exports, scripts and assets out of commits, and use only pictures fit to show publicly. Games for local testing can go in `testgames/`, which git ignores.

## License

[MIT](LICENSE)
