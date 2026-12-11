"""Game library: add / switch / remove games through the API."""

import pytest
from fastapi.testclient import TestClient

from mimir_core.library import Library, NotAGame, find_game_root
from mimir_core.project import Project
from mimir_core.server import create_app


def fake_game(tmp_path, name):
    root = tmp_path / name
    (root / "game").mkdir(parents=True)
    (root / "game" / "script.rpy").write_text("label start:\n    return\n")
    for f in (f"{name}-32.exe", f"{name}.exe", f"{name}.py"):
        (root / f).write_bytes(b"")
    return root


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "appdata"))
    return tmp_path


def test_find_game_root_accepts_game_subfolder(env):
    root = fake_game(env, "Alpha")
    assert find_game_root(root / "game") == root.resolve()
    with pytest.raises(NotAGame):
        find_game_root(env / "appdata")


def test_launcher_is_the_exe_next_to_the_py_script(env):
    assert Project(fake_game(env, "Alpha")).launch_target().name == "Alpha.exe"  # not Alpha-32.exe


def test_add_switch_remove(env):
    a, b = fake_game(env, "Alpha"), fake_game(env, "Beta")
    lib = Library(env / "library.json")
    with TestClient(create_app(lib), base_url="http://127.0.0.1") as client:
        assert client.get("/api/games").json() == {"current": None, "games": []}
        assert client.get("/api/graph").json()["ready"] is False

        r = client.post("/api/games", json={"root": str(a / "game")}).json()
        assert r["current"] == str(a.resolve())
        assert (a / "game" / "mimir_agent.py").exists()  # agent installed on open

        r = client.post("/api/games", json={"root": str(b)}).json()
        assert r["current"] == str(b.resolve())
        assert [g["current"] for g in r["games"]] == [True, False]  # most recently opened first

        r = client.post("/api/games/open", json={"root": str(a.resolve())}).json()
        assert r["current"] == str(a.resolve())

        assert client.post("/api/games", json={"root": str(env)}).status_code == 400

        r = client.delete("/api/games", params={"root": str(a.resolve())}).json()
        assert r["current"] is None and [g["name"] for g in r["games"]] == ["Beta"]
        assert "mimir_agent.py" in r["uninstalled"]
        assert not (a / "game" / "mimir_agent.py").exists()

    # The library persists, and the last opened game reopens on start.
    lib2 = Library(env / "library.json")
    assert [g["name"] for g in lib2.games] == ["Beta"]


def test_rejects_requests_from_other_sites(env):
    with TestClient(create_app(Library(env / "library.json")), base_url="http://127.0.0.1") as client:
        assert client.get("/api/games").status_code == 200
        assert client.get("/api/games", headers={"Origin": "http://localhost:5173"}).status_code == 200
        assert client.post("/api/launch", headers={"Origin": "https://evil.example"}).status_code == 403
        assert client.get("/api/games", headers={"Host": "rebind.evil.example"}).status_code == 403
