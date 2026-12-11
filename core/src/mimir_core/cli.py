"""Command line entry point: `mimir <command> ...`."""

from __future__ import annotations

import argparse
import json
import sys

from .export import load_export
from .graph import build_graph
from .project import build_story


def cmd_graph(args: argparse.Namespace) -> None:
    ex = load_export(args.export)
    g = build_graph(ex) if args.raw else build_story(ex)
    print(json.dumps(g.stats, indent=2, ensure_ascii=False))
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(g.to_json(), f, ensure_ascii=False)
        print("wrote", args.out)


def cmd_serve(args: argparse.Namespace) -> None:
    import threading
    import webbrowser

    import uvicorn

    from .library import Library
    from .project import repo_agent_dir
    from .server import create_app

    library = Library()
    open_root = None
    if args.game:
        try:
            open_root = library.add(args.game)["root"]
        except ValueError as e:
            raise SystemExit(str(e)) from e
    ui_dist = repo_agent_dir().parent / "ui" / "dist"
    app = create_app(library, ui_dist if ui_dist.is_dir() else None, open_root)
    url = f"http://127.0.0.1:{args.port}/"
    print("Mimir:", url, "| library:", library.path)
    if not args.no_browser and ui_dist.is_dir():
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")


def cmd_uninstall(args: argparse.Namespace) -> None:
    from .project import Project

    for p in Project(args.game).uninstall_agent():
        print("removed", p)


def main(argv: list[str] | None = None) -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(prog="mimir")
    sub = p.add_subparsers(dest="cmd", required=True)

    g = sub.add_parser("graph", help="build the story graph from an export and print stats")
    g.add_argument("export")
    g.add_argument("--out", help="write the graph as JSON")
    g.add_argument("--raw", action="store_true", help="skip the passes after building")
    g.set_defaults(func=cmd_graph)

    s = sub.add_parser("serve", help="serve the UI; games are added and switched from it")
    s.add_argument("game", nargs="?", help="optional: add this game folder to the library and open it")
    s.add_argument("--port", type=int, default=47900)
    s.add_argument("--no-browser", action="store_true")
    s.set_defaults(func=cmd_serve)

    u = sub.add_parser("uninstall", help="remove the agent from a game")
    u.add_argument("game")
    u.set_defaults(func=cmd_uninstall)

    args = p.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
