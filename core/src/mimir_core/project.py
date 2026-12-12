"""A game project: its cache directory, export, graph and persistent metadata.

Layout (per game):
    %LOCALAPPDATA%/Mimir/games/<game_id>/
        meta.json          fingerprint, snapshots, learned edges, the player's lists and helpers
        export.json.gz     raw agent export (single source of truth)
        thumbs/            thumbnail cache
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
from pathlib import Path
from typing import Any

from .export import Export, load_export, loads_export
from .graph import StoryGraph, build_graph
from .groups import assign_groups
from .impact import annotate_impact
from .simplify import simplify

AGENT_FILES = ("zz_mimir.rpy", "mimir_agent.py")
# Files the agent and Ren'Py leave behind: removed on uninstall.
AGENT_LEFTOVERS = AGENT_FILES + ("zz_mimir.rpyc", "zz_mimir.rpyc.bak", "mimir_agent.json")
SKIP_DIRS = {"saves", "cache", "__pycache__", "tl"}


def build_story(ex: Export) -> StoryGraph:
    """Export -> story graph: build, simplify, mark choices that matter, group scenes."""
    g = build_graph(ex)
    simplify(g)
    annotate_impact(g, ex)
    assign_groups(g)
    return g


def data_root() -> Path:
    base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~/.local/share")
    return Path(base) / "Mimir"


def repo_agent_dir() -> Path:
    # core/src/mimir_core/project.py -> <repo>/agent
    return Path(__file__).resolve().parents[3] / "agent"


class Project:
    def __init__(self, game_root: str | Path):
        self.root = Path(game_root).resolve()
        self.gamedir = self.root / "game"
        if not self.gamedir.is_dir():
            raise ValueError(f"not a Ren'Py game (no game/ folder): {self.root}")
        gid = hashlib.sha1(str(self.root).lower().encode()).hexdigest()[:12]
        self.dir = data_root() / "games" / f"{self.root.name[:40]}-{gid}"
        self.thumbs = self.dir / "thumbs"  # created on first use
        self.meta_path = self.dir / "meta.json"
        self.export_path = self.dir / "export.json.gz"
        self.meta: dict[str, Any] = self._load_meta()
        self.export: Export | None = None
        self.graph: StoryGraph | None = None

    # ------------------------------------------------------------ meta

    def _load_meta(self) -> dict[str, Any]:
        meta = json.loads(self.meta_path.read_text("utf-8")) if self.meta_path.exists() else {}
        meta.setdefault("fingerprint", None)
        meta.setdefault("snapshots", [])
        meta.setdefault("learned", [])  # [[from_key, to_key], ...]
        meta.setdefault("favorites", [])  # node keys, in the order the player added them
        meta.setdefault("watch", [])  # variable paths the player watches
        meta.setdefault("unlock", False)  # offer every menu choice, whatever its condition
        meta.setdefault("frozen", {})  # variable path -> value (a Python literal) kept in place
        return meta

    def save_meta(self) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self.meta_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.meta, ensure_ascii=False, indent=1), "utf-8")
        tmp.replace(self.meta_path)

    # ------------------------------------------------------------ agent install

    def install_agent(self) -> bool:
        """Copy the agent into game/. Returns True if anything changed."""
        changed = False
        src = repo_agent_dir()
        for fn in AGENT_FILES:
            s, d = src / fn, self.gamedir / fn
            if not d.exists() or d.read_bytes() != s.read_bytes():
                shutil.copy2(s, d)
                changed = True
        return changed

    def uninstall_agent(self) -> list[Path]:
        """Remove every file the agent added to the game. Returns what was removed."""
        removed = [self.gamedir / fn for fn in AGENT_LEFTOVERS if (self.gamedir / fn).exists()]
        removed += list((self.gamedir / "__pycache__").glob("mimir_agent.*"))
        for p in removed:
            p.unlink()
        return removed

    @property
    def name(self) -> str:
        """The game's own name once exported, else its folder name."""
        game = (self.export or {}).get("game") or {}
        return game.get("name") or self.root.name

    def agent_info(self) -> dict[str, Any] | None:
        p = self.gamedir / "mimir_agent.json"
        try:
            return json.loads(p.read_text("utf-8"))
        except (OSError, ValueError):
            return None

    def launch_target(self) -> Path | None:
        """The game's launcher: Ren'Py ships `<name>.exe` next to `<name>.py`
        (older builds add `<name>-32.exe`)."""
        for py in sorted(self.root.glob("*.py")):
            exe = py.with_suffix(".exe")
            if exe.is_file():
                return exe
        exes = sorted(p for p in self.root.glob("*.exe") if "python" not in p.name.lower())
        return min(exes, key=lambda p: (p.stem.endswith("-32"), len(p.name)), default=None)

    # ------------------------------------------------------------ export / graph

    def fingerprint(self) -> str:
        h = hashlib.sha1()
        for dirpath, dirnames, filenames in os.walk(self.gamedir):
            dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
            for fn in sorted(filenames):
                if not fn.endswith((".rpa", ".rpyc")) or fn.startswith("zz_mimir"):
                    continue
                st = os.stat(os.path.join(dirpath, fn))
                rel = os.path.relpath(os.path.join(dirpath, fn), self.gamedir)
                h.update(f"{rel}|{st.st_size}|{int(st.st_mtime)}\n".encode())
        return h.hexdigest()

    def has_current_export(self) -> bool:
        return self.export_path.exists() and self.meta.get("fingerprint") == self.fingerprint()

    def load_cached(self) -> bool:
        if not self.export_path.exists():
            return False
        self.export = load_export(self.export_path)
        self.rebuild()
        return True

    def store_export(self, gz_bytes: bytes) -> None:
        self.export = loads_export(gz_bytes)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.export_path.write_bytes(gz_bytes)
        fp = self.fingerprint()
        if self.meta.get("fingerprint") != fp:
            # The game changed: snapshots and learned edges may no longer apply.
            self.meta.update(fingerprint=fp, snapshots=[], learned=[])
        self.save_meta()
        self.rebuild()

    def rebuild(self) -> None:
        assert self.export is not None
        self.graph = build_story(self.export)
        self._apply_learned()

    def _apply_learned(self) -> None:
        g = self.graph
        if g is None:
            return
        for a, b in self.meta["learned"]:
            self.add_edge(a, b, persist=False)

    def add_edge(self, a: str, b: str, persist: bool = True) -> bool:
        """Record an observed transition a -> b. Returns True if it was new."""
        g = self.graph
        if g is None or a not in g.nodes or b not in g.nodes or a == b:
            return False
        node = g.nodes[a]
        if any(e["to"] == b for e in node.out):
            return False
        # b -> a already exists: this is a return from a call (shared scene back to
        # its caller) or a loop back, not new information.
        if any(e["to"] == a for e in g.nodes[b].out):
            return False
        node.out.append({"to": b, "kind": "learned", "text": None, "cond": None})
        if persist:
            self.meta["learned"].append([a, b])
            self.save_meta()
        return True

    def set_list(self, name: str, items: list[str]) -> None:
        """Replace one of the player's lists (favorites, watch)."""
        self.meta[name] = items
        self.save_meta()

    # ------------------------------------------------------------ snapshots

    @staticmethod
    def snapshot_slot(key: str) -> str:
        return "_mimir-n-" + hashlib.sha1(key.encode("utf-8")).hexdigest()[:12]

    def has_snapshot(self, key: str) -> bool:
        return key in self.meta["snapshots"]

    def mark_snapshot(self, key: str) -> None:
        if key not in self.meta["snapshots"]:
            self.meta["snapshots"].append(key)
            self.save_meta()
