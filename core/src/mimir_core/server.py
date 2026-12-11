"""Mimir Core HTTP/WebSocket server.

The UI talks only to this server. The server keeps a library of games; one of
them is open at a time as a GameSession, which talks to that game's in-game
agent, translates statement positions into story nodes, takes snapshots,
learns transitions it observes, and serves thumbnails.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import subprocess
import time
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpx
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .library import Library, NotAGame
from .project import Project
from .thumbs import is_image, make_thumb, thumb_path

SNAPSHOT_AT = {"Say", "TranslateSay", "Menu"}  # first interactive statement in a node
JUMP_SETTLE = 1.5  # seconds after a jump during which transitions are not "natural"

Broadcast = Callable[[dict[str, Any]], Awaitable[None]]
LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}


def _is_local(netloc: str) -> bool:
    return urlsplit("//" + netloc).hostname in LOCAL_HOSTS


class LocalOnly:
    """Serve only this machine's own pages. Binding to 127.0.0.1 is not enough:
    any web page could otherwise call the API through the browser (cross-site
    requests, DNS rebinding) and, say, add a folder and launch its exe."""

    def __init__(self, app: Any):
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope["type"] in ("http", "websocket"):
            headers = dict(scope["headers"])
            host = headers.get(b"host", b"").decode("latin-1")
            origin = headers.get(b"origin", b"").decode("latin-1")
            if not _is_local(host) or (origin and not _is_local(urlsplit(origin).netloc)):
                if scope["type"] == "http":
                    await PlainTextResponse("forbidden: not a local request", 403)(scope, receive, send)
                else:
                    await send({"type": "websocket.close", "code": 1008})
                return
        await self.app(scope, receive, send)


class GameSession:
    """One open game: its project plus the live link to its running agent."""

    def __init__(self, project: Project, broadcast: Broadcast):
        self.project = project
        self.broadcast = broadcast
        self.connected = False
        self.info: dict[str, Any] | None = None
        self.current: str | None = None
        self.main_menu = False
        self.visited: set[str] = set()
        self.tainted = False  # state came from a direct jump: never snapshot it
        self.prev_tainted = False
        self.pending_snapshot: str | None = None
        self.last_jump = 0.0
        self.status = "waiting"  # waiting | exporting | ready
        self.thumb_sem = asyncio.Semaphore(4)
        self.task: asyncio.Task | None = None

    # ------------------------------------------------------------ lifecycle

    async def start(self) -> None:
        if self.project.graph is None:
            await asyncio.to_thread(self.project.load_cached)
        await asyncio.to_thread(self.project.install_agent)
        self.task = asyncio.create_task(self._agent_loop())

    async def stop(self) -> None:
        if self.task:
            self.task.cancel()
            with suppress(asyncio.CancelledError):
                await self.task

    def game_info(self) -> dict[str, Any]:
        return {"root": str(self.project.root), "name": self.project.name}

    def status_msg(self) -> dict[str, Any]:
        return {"type": "status", "game": self.game_info(), "connected": self.connected,
                "status": self.status, "current": self.current, "main_menu": self.main_menu,
                "tainted": self.tainted}

    # ------------------------------------------------------------ agent link

    def agent_client(self, timeout: float | None = 30) -> httpx.AsyncClient:
        assert self.info is not None
        return httpx.AsyncClient(
            base_url=f"http://127.0.0.1:{self.info['port']}",
            headers={"X-Mimir-Token": self.info["token"]},
            timeout=timeout,
        )

    async def agent_post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        if not self.connected:
            raise HTTPException(409, "game not connected")
        async with self.agent_client() as c:
            r = await c.post(path, json=body)
            r.raise_for_status()
            return r.json()

    async def _agent_loop(self) -> None:
        while True:
            # Between game sessions: keep the agent current, so the next launch
            # loads the latest one (and re-exports if it exports more).
            await asyncio.to_thread(self.project.install_agent)
            info = self.project.agent_info()
            if info:
                self.info = info
                try:
                    async with self.agent_client(timeout=None) as c:
                        (await c.get("/hello", timeout=5)).raise_for_status()
                        self.connected = True
                        await self.broadcast(self.status_msg())
                        await self._sync(c)
                        await self.broadcast(self.status_msg())
                        async with c.stream("GET", "/events") as resp:
                            async for line in resp.aiter_lines():
                                if line.startswith("data: "):
                                    try:
                                        await self._on_event(json.loads(line[6:]))
                                    except Exception as e:  # never kill the loop
                                        print("[mimir] event error:", e)
                except (httpx.HTTPError, OSError):
                    pass
                if self.connected:
                    self.connected = False
                    self.status = "waiting"
                    await self.broadcast(self.status_msg())
            await asyncio.sleep(1.5)

    async def _sync(self, c: httpx.AsyncClient) -> None:
        p = self.project
        agent = (await c.get("/hello", timeout=5)).json().get("agent")
        stale = p.graph is None or (p.export or {}).get("agent") != agent  # a newer agent exports more
        if stale or not await asyncio.to_thread(p.has_current_export):
            self.status = "exporting"
            await self.broadcast(self.status_msg())
            r = await c.get("/export", timeout=600)
            r.raise_for_status()
            await asyncio.to_thread(p.store_export, gzip.compress(r.content))
            await self.broadcast({"type": "graph"})
        self.status = "ready"
        seen = set((await c.get("/seen", timeout=120)).json())
        g = p.graph
        if g is not None:
            keys = {k for sid, k in g.stmt_to_node.items() if sid in seen and k in g.nodes}
            self.visited |= keys
            await self.broadcast({"type": "visited", "keys": sorted(keys)})

    async def _on_event(self, evt: dict[str, Any]) -> None:
        p, g = self.project, self.project.graph
        kind = evt.get("evt")
        if kind == "error":
            await self.broadcast({"type": "toast", "level": "error", "text": evt.get("error")})
            return
        if kind != "pos" or g is None:
            return

        main_menu = bool(evt.get("main_menu"))
        if main_menu != self.main_menu:
            self.main_menu = main_menu
            await self.broadcast(self.status_msg())
        key = None if self.main_menu else g.stmt_to_node.get(evt.get("stmt") or "")
        if key not in g.nodes:
            key = None
        if key and key != self.current:
            prev = self.current
            natural = prev is not None and time.time() - self.last_jump > JUMP_SETTLE and evt.get("level") == 0
            if natural and p.add_edge(prev, key):
                await self.broadcast({"type": "edge", "from": prev, "to": key})
            self.current = key
            if key not in self.visited:
                self.visited.add(key)
                await self.broadcast({"type": "visited", "keys": [key]})
            await self.broadcast({"type": "pos", "key": key})
            if not self.tainted and not p.has_snapshot(key):
                self.pending_snapshot = key
        elif key is None and self.main_menu and self.current is not None:
            self.current = None
            await self.broadcast({"type": "pos", "key": None})

        # Snapshot once the node reaches its first interactive statement.
        if (key and self.pending_snapshot == key and evt.get("type") in SNAPSHOT_AT
                and evt.get("level") == 0 and not self.tainted):
            self.pending_snapshot = None
            try:
                await self.agent_post("/save", {"slot": p.snapshot_slot(key)})
                p.mark_snapshot(key)
                await self.broadcast({"type": "snapshot", "key": key})
            except Exception:
                pass

    # ------------------------------------------------------------ actions

    async def jump(self, key: str, mode: str) -> str:
        p, g = self.project, self.project.graph
        if g is None or key not in g.nodes:
            raise HTTPException(404, "no such node")
        use_snapshot = mode != "direct" and p.has_snapshot(key)
        if mode == "snapshot" and not use_snapshot:
            raise HTTPException(409, "no snapshot for this node")
        self.prev_tainted = self.tainted
        self.last_jump = time.time()
        self.pending_snapshot = None
        if use_snapshot:
            await self.agent_post("/load", {"slot": p.snapshot_slot(key)})
            self.tainted = False
        else:
            await self.agent_post("/jump", {"target": g.nodes[key].stmts[0]})
            self.tainted = True
        await self.broadcast(self.status_msg())
        return "snapshot" if use_snapshot else "direct"

    async def undo(self) -> None:
        await self.agent_post("/undo", {})
        self.last_jump = time.time()
        self.tainted = self.prev_tainted
        await self.broadcast(self.status_msg())

    async def thumbnail(self, file: str, w: int) -> Response:
        p = thumb_path(self.project.thumbs, file, w)
        if p.exists():
            return FileResponse(p, media_type="image/webp", headers={"Cache-Control": "max-age=86400"})
        if not is_image(file):
            raise HTTPException(415, "not an image")
        if not self.connected:
            raise HTTPException(404, "not cached and game not connected")
        async with self.thumb_sem:
            async with self.agent_client(timeout=60) as c:
                r = await c.get("/file", params={"p": file})
                if r.status_code != 200:
                    raise HTTPException(404, "file not found in game")
            data = await asyncio.to_thread(make_thumb, r.content, w)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
        return Response(data, media_type="image/webp", headers={"Cache-Control": "max-age=86400"})


class JumpBody(BaseModel):
    key: str
    mode: str = "auto"  # auto | direct | snapshot


class GameBody(BaseModel):
    root: str


def pick_folder() -> str | None:
    """Native folder picker on the machine Core runs on (it is local-only)."""
    import tkinter
    from tkinter import filedialog

    tk = tkinter.Tk()
    tk.withdraw()
    tk.attributes("-topmost", True)
    try:
        return filedialog.askdirectory(title="选择 Ren'Py 游戏文件夹", parent=tk) or None
    finally:
        tk.destroy()


def create_app(library: Library, ui_dist: Path | None = None, open_root: str | None = None) -> FastAPI:
    clients: set[WebSocket] = set()
    state: dict[str, GameSession | None] = {"session": None}
    switching = asyncio.Lock()
    picking = asyncio.Lock()

    async def broadcast(msg: dict[str, Any]) -> None:
        for ws in list(clients):
            try:
                await ws.send_text(json.dumps(msg, ensure_ascii=False))
            except Exception:
                clients.discard(ws)

    def status_msg() -> dict[str, Any]:
        s = state["session"]
        if s is None:
            return {"type": "status", "game": None, "connected": False, "status": "waiting",
                    "current": None, "main_menu": False, "tainted": False}
        return s.status_msg()

    def session() -> GameSession:
        s = state["session"]
        if s is None:
            raise HTTPException(409, "no game open")
        return s

    async def open_game(root: str) -> GameSession:
        async with switching:
            old = state["session"]
            if old is not None and str(old.project.root) == root:
                return old
            try:
                project = Project(root)
            except ValueError as e:
                raise HTTPException(400, str(e)) from e
            if old is not None:
                await old.stop()
                state["session"] = None
            new = GameSession(project, broadcast)
            try:
                await new.start()
                state["session"] = new
                library.opened(root, project.name)
            except Exception as e:  # unreadable cache, read-only game folder, ...
                await new.stop()
                raise HTTPException(500, f"无法打开游戏：{e}") from e
            finally:
                await broadcast({"type": "game"})
                await broadcast(status_msg())
            return new

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        root = open_root or library.last
        if root and library.get(root):
            try:
                await open_game(root)
            except HTTPException as e:
                print("[mimir] could not open", root, "-", e.detail)
        yield
        if state["session"] is not None:
            await state["session"].stop()

    app = FastAPI(title="Mimir", lifespan=lifespan)

    # ------------------------------------------------------------ library

    def library_json() -> dict[str, Any]:
        s = state["session"]
        cur = str(s.project.root) if s else None
        return {"current": cur, "games": [{**g, "current": g["root"] == cur} for g in library.games]}

    @app.get("/api/games")
    async def list_games() -> dict[str, Any]:
        return library_json()

    @app.post("/api/games")
    async def add_game(body: GameBody) -> dict[str, Any]:
        try:
            entry = library.add(body.root)
        except NotAGame as e:
            raise HTTPException(400, str(e)) from e
        await open_game(entry["root"])
        return library_json()

    @app.post("/api/games/open")
    async def switch_game(body: GameBody) -> dict[str, Any]:
        if library.get(body.root) is None:
            raise HTTPException(404, "not in library")
        await open_game(body.root)
        return library_json()

    @app.delete("/api/games")
    async def remove_game(root: str, uninstall: bool = True) -> dict[str, Any]:
        removed: list[str] = []
        async with switching:
            s = state["session"]
            if s is not None and str(s.project.root) == root:
                await s.stop()
                state["session"] = None
            if uninstall:
                with suppress(ValueError):  # folder gone: nothing to clean
                    removed = [p.name for p in Project(root).uninstall_agent()]
            library.remove(root)
        await broadcast({"type": "game"})
        await broadcast(status_msg())
        return {**library_json(), "uninstalled": removed}

    @app.post("/api/pick-folder")
    async def pick() -> dict[str, Any]:
        if picking.locked():
            raise HTTPException(409, "文件夹选择框已经打开了")
        async with picking:
            return {"path": await asyncio.to_thread(pick_folder)}

    # ------------------------------------------------------------ story

    @app.get("/api/graph")
    async def get_graph() -> dict[str, Any]:
        s = state["session"]
        g = s.project.graph if s else None
        if s is None or g is None:
            return {"ready": False, **status_msg()}
        game = (s.project.export or {}).get("game", {})
        return {
            "ready": True,
            "build": {"name": game.get("name"), "version": game.get("version"), "renpy": game.get("renpy")},
            "stats": g.stats,
            "nodes": [n.to_json() for n in g.nodes.values()],
            "groups": g.groups,
            "roots": g.roots,
            "visited": sorted(s.visited),
            "snapshots": s.project.meta["snapshots"],
            **status_msg(),
        }

    @app.get("/api/node/{key:path}")
    async def get_node(key: str) -> dict[str, Any]:
        s = session()
        g = s.project.graph
        if g is None or key not in g.nodes:
            raise HTTPException(404, "no such node")
        n = g.nodes[key]
        return {**n.to_json(), "beats": n.beats, "snapshot": s.project.has_snapshot(key),
                "visited": key in s.visited}

    @app.post("/api/jump")
    async def jump(body: JumpBody) -> dict[str, Any]:
        return {"ok": True, "via": await session().jump(body.key, body.mode)}

    @app.post("/api/undo")
    async def undo() -> dict[str, Any]:
        await session().undo()
        return {"ok": True}

    @app.post("/api/launch")
    async def launch() -> dict[str, Any]:
        p = session().project
        exe = p.launch_target()
        if exe is None:
            raise HTTPException(404, "no game executable found")
        subprocess.Popen([str(exe)], cwd=str(p.root))
        return {"ok": True, "exe": exe.name}

    @app.get("/api/media")
    async def media(file: str, w: int = 320) -> Response:
        return await session().thumbnail(file, max(64, min(w, 1280)))

    @app.websocket("/api/live")
    async def live_ws(ws: WebSocket) -> None:
        await ws.accept()
        clients.add(ws)
        try:
            await ws.send_text(json.dumps(status_msg(), ensure_ascii=False))
            while True:
                await ws.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            clients.discard(ws)

    if ui_dist is not None and ui_dist.is_dir():
        app.mount("/", StaticFiles(directory=str(ui_dist), html=True), name="ui")

    app.add_middleware(LocalOnly)
    return app
