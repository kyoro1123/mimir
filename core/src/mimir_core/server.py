"""Mimir Core HTTP/WebSocket server.

The UI talks only to this server. The server talks to the in-game agent,
translates statement positions into story nodes, takes snapshots, learns
transitions it observes, and serves thumbnails.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import subprocess
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .project import Project
from .thumbs import is_image, make_thumb, thumb_path

SNAPSHOT_AT = {"Say", "TranslateSay", "Menu"}  # first interactive statement in a node
JUMP_SETTLE = 1.5  # seconds after a jump during which transitions are not "natural"


class Live:
    def __init__(self) -> None:
        self.connected = False
        self.info: dict[str, Any] | None = None
        self.current: str | None = None
        self.main_menu = False
        self.visited: set[str] = set()
        self.tainted = False  # state came from a direct jump: never snapshot it
        self.prev_tainted = False
        self.pending_snapshot: str | None = None
        self.last_jump = 0.0
        self.clients: set[WebSocket] = set()
        self.status = "waiting"  # waiting | exporting | ready

    def agent_client(self, timeout: float | None = 30) -> httpx.AsyncClient:
        assert self.info is not None
        return httpx.AsyncClient(
            base_url=f"http://127.0.0.1:{self.info['port']}",
            headers={"X-Mimir-Token": self.info["token"]},
            timeout=timeout,
        )


class JumpBody(BaseModel):
    key: str
    mode: str = "auto"  # auto | direct | snapshot


def create_app(project: Project, ui_dist: Path | None = None) -> FastAPI:
    live = Live()
    thumb_sem = asyncio.Semaphore(4)

    async def broadcast(msg: dict[str, Any]) -> None:
        dead = []
        for ws in list(live.clients):
            try:
                await ws.send_text(json.dumps(msg, ensure_ascii=False))
            except Exception:
                dead.append(ws)
        for ws in dead:
            live.clients.discard(ws)

    def status_msg() -> dict[str, Any]:
        return {"type": "status", "connected": live.connected, "status": live.status,
                "current": live.current, "main_menu": live.main_menu, "tainted": live.tainted}

    async def agent_post(path: str, body: dict[str, Any]) -> dict[str, Any]:
        if not live.connected:
            raise HTTPException(409, "game not connected")
        async with live.agent_client() as c:
            r = await c.post(path, json=body)
            r.raise_for_status()
            return r.json()

    # ------------------------------------------------------------ agent loop

    async def on_event(evt: dict[str, Any]) -> None:
        g = project.graph
        kind = evt.get("evt")
        if kind == "error":
            await broadcast({"type": "toast", "level": "error", "text": evt.get("error")})
            return
        if kind != "pos" or g is None:
            return

        main_menu = bool(evt.get("main_menu"))
        if main_menu != live.main_menu:
            live.main_menu = main_menu
            await broadcast(status_msg())
        key = None if live.main_menu else g.stmt_to_node.get(evt.get("stmt") or "")
        if key not in g.nodes:
            key = None
        if key and key != live.current:
            prev = live.current
            natural = prev is not None and time.time() - live.last_jump > JUMP_SETTLE and evt.get("level") == 0
            if natural and project.add_edge(prev, key):
                await broadcast({"type": "edge", "from": prev, "to": key})
            live.current = key
            if key not in live.visited:
                live.visited.add(key)
                await broadcast({"type": "visited", "keys": [key]})
            await broadcast({"type": "pos", "key": key})
            if not live.tainted and not project.has_snapshot(key):
                live.pending_snapshot = key
        elif key is None and live.main_menu and live.current is not None:
            live.current = None
            await broadcast({"type": "pos", "key": None})

        # Snapshot once the node reaches its first interactive statement.
        if (key and live.pending_snapshot == key and evt.get("type") in SNAPSHOT_AT
                and evt.get("level") == 0 and not live.tainted):
            live.pending_snapshot = None
            try:
                await agent_post("/save", {"slot": project.snapshot_slot(key)})
                project.mark_snapshot(key)
                await broadcast({"type": "snapshot", "key": key})
            except Exception:
                pass

    async def sync_with_agent(c: httpx.AsyncClient) -> None:
        if project.graph is None or not project.has_current_export():
            live.status = "exporting"
            await broadcast(status_msg())
            r = await c.get("/export", timeout=600)
            r.raise_for_status()
            await asyncio.to_thread(project.store_export, gzip.compress(r.content))
            await broadcast({"type": "graph"})
        live.status = "ready"
        seen = set((await c.get("/seen", timeout=120)).json())
        g = project.graph
        if g is not None:
            keys = {k for sid, k in g.stmt_to_node.items() if sid in seen and k in g.nodes}
            live.visited |= keys
            await broadcast({"type": "visited", "keys": sorted(keys)})

    async def agent_loop() -> None:
        while True:
            info = project.agent_info()
            if info:
                live.info = info
                try:
                    async with live.agent_client(timeout=None) as c:
                        (await c.get("/hello", timeout=5)).raise_for_status()
                        live.connected = True
                        await broadcast(status_msg())
                        await sync_with_agent(c)
                        await broadcast(status_msg())
                        async with c.stream("GET", "/events") as resp:
                            async for line in resp.aiter_lines():
                                if line.startswith("data: "):
                                    try:
                                        await on_event(json.loads(line[6:]))
                                    except Exception as e:  # never kill the loop
                                        print("[mimir] event error:", e)
                except (httpx.HTTPError, OSError):
                    pass
                if live.connected:
                    live.connected = False
                    live.status = "waiting"
                    await broadcast(status_msg())
            await asyncio.sleep(1.5)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if project.graph is None:
            await asyncio.to_thread(project.load_cached)
        task = asyncio.create_task(agent_loop())
        yield
        task.cancel()

    app = FastAPI(title="Mimir", lifespan=lifespan)

    # ------------------------------------------------------------ API

    @app.get("/api/graph")
    async def get_graph() -> dict[str, Any]:
        g = project.graph
        if g is None:
            return {"ready": False, **status_msg()}
        game = (project.export or {}).get("game", {})
        return {
            "ready": True,
            "game": {"name": game.get("name"), "version": game.get("version"), "renpy": game.get("renpy")},
            "stats": g.stats,
            "nodes": [n.to_json() for n in g.nodes.values()],
            "groups": g.groups,
            "roots": g.roots,
            "visited": sorted(live.visited),
            "snapshots": project.meta["snapshots"],
            **status_msg(),
        }

    @app.get("/api/node/{key:path}")
    async def get_node(key: str) -> dict[str, Any]:
        g = project.graph
        if g is None or key not in g.nodes:
            raise HTTPException(404, "no such node")
        n = g.nodes[key]
        return {**n.to_json(), "beats": n.beats, "snapshot": project.has_snapshot(key),
                "visited": key in live.visited}

    @app.post("/api/jump")
    async def jump(body: JumpBody) -> dict[str, Any]:
        g = project.graph
        if g is None or body.key not in g.nodes:
            raise HTTPException(404, "no such node")
        node = g.nodes[body.key]
        use_snapshot = body.mode != "direct" and project.has_snapshot(body.key)
        if body.mode == "snapshot" and not use_snapshot:
            raise HTTPException(409, "no snapshot for this node")
        live.prev_tainted = live.tainted
        live.last_jump = time.time()
        live.pending_snapshot = None
        if use_snapshot:
            await agent_post("/load", {"slot": project.snapshot_slot(body.key)})
            live.tainted = False
        else:
            await agent_post("/jump", {"target": node.stmts[0]})
            live.tainted = True
        await broadcast(status_msg())
        return {"ok": True, "via": "snapshot" if use_snapshot else "direct"}

    @app.post("/api/undo")
    async def undo() -> dict[str, Any]:
        await agent_post("/undo", {})
        live.last_jump = time.time()
        live.tainted = live.prev_tainted
        await broadcast(status_msg())
        return {"ok": True}

    @app.post("/api/launch")
    async def launch() -> dict[str, Any]:
        exe = project.launch_target()
        if exe is None:
            raise HTTPException(404, "no game executable found")
        subprocess.Popen([str(exe)], cwd=str(project.root))
        return {"ok": True, "exe": exe.name}

    @app.get("/api/media")
    async def media(file: str, w: int = 320) -> Response:
        w = max(64, min(w, 1280))
        p = thumb_path(project.thumbs, file, w)
        if p.exists():
            return FileResponse(p, media_type="image/webp", headers={"Cache-Control": "max-age=86400"})
        if not is_image(file):
            raise HTTPException(415, "not an image")
        if not live.connected:
            raise HTTPException(404, "not cached and game not connected")
        async with thumb_sem:
            async with live.agent_client(timeout=60) as c:
                r = await c.get("/file", params={"p": file})
                if r.status_code != 200:
                    raise HTTPException(404, "file not found in game")
            data = await asyncio.to_thread(make_thumb, r.content, w)
        p.write_bytes(data)
        return Response(data, media_type="image/webp", headers={"Cache-Control": "max-age=86400"})

    @app.websocket("/api/live")
    async def live_ws(ws: WebSocket) -> None:
        await ws.accept()
        live.clients.add(ws)
        try:
            await ws.send_text(json.dumps(status_msg()))
            while True:
                await ws.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            live.clients.discard(ws)

    if ui_dist is not None and ui_dist.is_dir():
        app.mount("/", StaticFiles(directory=str(ui_dist), html=True), name="ui")

    return app
