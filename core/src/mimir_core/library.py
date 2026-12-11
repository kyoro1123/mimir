"""The game library: Ren'Py games the user has added, persisted across runs.

    %LOCALAPPDATA%/Mimir/library.json
        {"games": [{"root", "name", "added", "opened"}], "last": root}
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

from .project import data_root


class NotAGame(ValueError):
    pass


def find_game_root(path: str | Path) -> Path:
    """Accept the game folder itself, its game/ subfolder, or a file inside it."""
    p = Path(path).expanduser()
    if p.is_file():
        p = p.parent
    p = p.resolve()
    for cand in (p, p.parent):
        game = cand / "game"
        if game.is_dir() and ((cand / "renpy").is_dir() or any(game.glob("*.rp[ay]*")) or any(cand.glob("*.exe"))):
            return cand
    raise NotAGame(f"不是 Ren'Py 游戏文件夹（找不到 game/ 目录）：{p}")


class Library:
    def __init__(self, path: Path | None = None):
        self.path = path or data_root() / "library.json"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            self.data: dict[str, Any] = json.loads(self.path.read_text("utf-8"))
        except (OSError, ValueError):
            self.data = {}
        self.data.setdefault("games", [])
        self.data.setdefault("last", None)

    def _save(self) -> None:
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, ensure_ascii=False, indent=1), "utf-8")
        tmp.replace(self.path)

    @property
    def games(self) -> list[dict[str, Any]]:
        return sorted(self.data["games"], key=lambda g: -g.get("opened", 0))

    @property
    def last(self) -> str | None:
        return self.data["last"]

    def get(self, root: str) -> dict[str, Any] | None:
        return next((g for g in self.data["games"] if g["root"] == root), None)

    def add(self, path: str | Path) -> dict[str, Any]:
        root = str(find_game_root(path))
        entry = self.get(root)
        if entry is None:
            entry = {"root": root, "name": Path(root).name, "added": time.time(), "opened": 0}
            self.data["games"].append(entry)
            self._save()
        return entry

    def opened(self, root: str, name: str | None = None) -> None:
        entry = self.get(root)
        if entry is not None:
            entry["opened"] = time.time()
            if name:
                entry["name"] = name
            self.data["last"] = root
            self._save()

    def remove(self, root: str) -> None:
        self.data["games"] = [g for g in self.data["games"] if g["root"] != root]
        if self.data["last"] == root:
            self.data["last"] = None
        self._save()
