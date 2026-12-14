<p align="center"><img src="ui/src-tauri/icons/128x128@2x.png" width="128" alt="Mimir"></p>

<h1 align="center">Mimir</h1>

<p align="center"><b>See every branch of a Ren'Py game.</b></p>

<p align="center">
  <a href="../../releases/latest"><img src="https://img.shields.io/github/v/release/kyoro1123/mimir?label=download" alt="Download"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-blue" alt="Windows 10 | 11">
  <img src="https://img.shields.io/badge/Ren'Py-8-ff7ea7" alt="Ren'Py 8">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/kyoro1123/mimir" alt="MIT"></a>
</p>

<p align="center"><b>English</b> · <a href="README.zh-CN.md">中文</a></p>

<p align="center"><img src="docs/images/hero.png" alt="Mimir"></p>

A visual novel worth reading, buried under minigames and grind loops. Side routes the author hid away. Cut content still sitting in the game files, with no way in. Or you just want a walkthrough.

Mimir reads a released Ren'Py game and lays out its whole story as a map: every scene, every choice and where it leads. Keep it beside the game while you play: it follows you as you go, shows why a route is locked, and takes the game straight to any scene. No source code, no unpacking.

<p align="center"><a href="../../releases/latest"><b>Download for Windows</b></a><br>Windows 10 / 11 · Ren'Py games · a 3.5 MB portable zip</p>

## Read the story like a walkthrough

<p align="center"><img src="docs/images/walkthrough.png" alt="Story order"></p>

Scenes line up in the order you play them. Each choice is followed by the branch it opens, branches meet again where the story does, and bad endings are marked. On the map, the main line runs straight down the middle, with every side road branching off it.

Rather sort by the author's script, or by scene name? One click, and the map and the list follow.

## See why a route is locked, then jump in

<p align="center"><img src="docs/images/locked.png" alt="Why a route is locked"></p>

Pick a scene and Mimir lists where it leads, the choice that takes you there, and the conditions behind it, each marked met or not met right now. Hover a variable to see its value. Found the scene you missed? Jump, and the game is there.

Scenes the story never links to (cut content, gallery replays, scenes reached only through code) are on the map too, and you can jump to them just the same.

## Change what the story checks

<p align="center"><img src="docs/images/vars.png" alt="Variables"></p>

Affection a point short? Read and change the game's variables while it runs. Star the ones you care about to keep them at the top.

## And more

<p align="center"><img src="docs/images/more.png" alt="And more"></p>

It follows the game as you play, unlocks menu choices you don't qualify for yet, lets you search and star scenes, and speaks English and Chinese. Already using URM? Mimir is the story map, URM the in-game toolbox; they work fine side by side.

## Get started

1. [Download](../../releases/latest) the zip and unzip it anywhere.
2. Run `Mimir.exe` and add your game's folder (the one with `game/` in it).
3. Launch the game, from Mimir, Steam or the game's own exe.

Good to know:

- The first connection reads the whole story: a minute or two for a big game. After that, the map is there even with the game closed.
- While a game is open, Mimir may use 500 MB to 1 GB of memory: it reads the game's images for the thumbnails.
- The interface starts in English; the button at the top right switches to Chinese. The **?** beside it explains the colours, the lines and the mouse.

Tested with Ren'Py 8 games, among them Eternum, Echoes of 2990, Boundaries of Morality and Neon Sins.

<details>
<summary><b>Before you jump</b></summary>

A jump drops the game straight into a scene, with your variables as they are; the story before it is skipped. Most scenes take it fine, but some expect what came before, more often in games built like RPGs:

- If Ren'Py shows an error, click Ignore on the error screen to carry on, or jump to a scene a little earlier and play on from there.
- If the game gets stuck, restart it and come in from a nearby scene.
- If a scene looks wrong, set the variables it depends on first, then jump.

Save to a new slot after a jump, not over your progress.
</details>

<details>
<summary><b>What the map can't do</b></summary>

Mimir only knows what is in the script, so the map is as tidy as the game's code:

- Scenes are cut at the labels the author wrote, and their names can be cryptic; the thumbnails help more.
- The map is arranged by how scenes connect, not by when you see them; story order in the list is the way to read it in sequence.
- Sandbox games, where everything goes out from one hub and back, have little story order to find; sorting by name often works better there.
- Scenes reached through custom screens (maps, free roam, phones) can't be traced to where they come from; they show up as entries of their own, and you can still jump to them.
- A condition hidden inside the game's own functions shows only the function's name.
</details>

<details>
<summary><b>Is it safe for my game and saves?</b></summary>

Mimir talks to the game through a small agent it places in the game's `game/` folder (`zz_mimir.rpy`, `mimir_agent.py`). The agent only listens on your own machine (`127.0.0.1`) with a fresh key each launch, writes no saves, and touches nothing in the saves folder. Remove the game from Mimir and those files go with it.
</details>

<details>
<summary><b>Questions</b></summary>

**Is my game made with Ren'Py?** If its folder has a `game` folder with `.rpa` or `.rpyc` files inside, yes. Games made with RPG Maker, Unity and other engines are not supported.

**Windows says "Windows protected your PC".** Mimir isn't code-signed. Click "More info", then "Run anyway". The source is all here if you'd like to check or build it yourself.

**Mimir keeps waiting for the game.** Add the game in Mimir first, then start it. If it was already running, restart it once.

**Windows 10 asks for WebView2.** Follow the link it offers to install it, then start Mimir again.

**The game shows an error.** See "Before you jump". To report a problem, open an [issue](../../issues) with the game's name, its version and the `traceback.txt` Ren'Py writes into the game folder.

**How do I uninstall?** Remove the game from Mimir's game menu, then delete Mimir's folder.
</details>

## For developers

Mimir is a Tauri 2 app (React, xyflow, ELK.js) with an in-game agent in plain Python. Build it with Node.js, Rust (MSVC) and WebView2:

```sh
cd ui
npm install
npm run tauri dev      # run with live reload
npm test
npm run release        # ui/release/Mimir-<version>-windows-x64.zip
```

How the story graph is built, grouped and ordered: [docs/system-design.md](docs/system-design.md) (in Chinese). Please keep game exports, scripts and assets out of commits.

The screenshots show *Echoes of 2990* by AADev, used only to show the tool.

## License

[MIT](LICENSE)
