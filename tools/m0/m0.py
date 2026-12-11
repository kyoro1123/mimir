"""M0 validation harness for the Mimir agent. Standard library only.

Usage (any Python 3.8+, e.g. the game's own lib/py3-windows-x86_64/python.exe -I):

    m0.py install   <game_root>      copy agent files into <game_root>/game
    m0.py uninstall <game_root>      remove agent files (+ compiled .rpyc, port file)
    m0.py hello     <game_root>
    m0.py export    <game_root> [out.json.gz]
    m0.py analyze   <export.json.gz>
    m0.py find      <export.json.gz> <text>     find statements by dialogue / label text
    m0.py events    <game_root> [seconds]       stream position events
    m0.py jump      <game_root> <stmt_id|label> [--no-undo]
    m0.py save|load <game_root> <slot>
    m0.py undo      <game_root>
    m0.py seen      <game_root>
"""

import collections
import gzip
import json
import os
import shutil
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
AGENT_DIR = os.path.normpath(os.path.join(HERE, "..", "..", "agent"))
AGENT_FILES = ["zz_mimir.rpy", "mimir_agent.py"]
ARTIFACTS = ["zz_mimir.rpyc", "zz_mimir.rpyc.bak", "mimir_agent.json"]


def gamedir(root):
    g = os.path.join(root, "game")
    if not os.path.isdir(g):
        sys.exit("not a Ren'Py game root (no game/ dir): %s" % root)
    return g


def agent_info(root):
    p = os.path.join(gamedir(root), "mimir_agent.json")
    if not os.path.exists(p):
        sys.exit("agent not running (no mimir_agent.json). Start the game first.")
    with open(p) as f:
        return json.load(f)


def request(root, method, path, body=None, raw=False, timeout=60):
    info = agent_info(root)
    url = "http://127.0.0.1:%d%s" % (info["port"], path)
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("X-Mimir-Token", info["token"])
    if data is not None:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        payload = r.read()
        if r.headers.get("Content-Encoding") == "gzip" and not raw:
            payload = gzip.decompress(payload)
        return payload if raw else json.loads(payload.decode("utf-8"))


def out(obj):
    print(json.dumps(obj, ensure_ascii=False, indent=2))


# ----------------------------------------------------------------------

def cmd_install(root):
    g = gamedir(root)
    for fn in AGENT_FILES:
        shutil.copy2(os.path.join(AGENT_DIR, fn), os.path.join(g, fn))
        print("copied", fn, "->", g)


def cmd_uninstall(root):
    g = gamedir(root)
    for fn in AGENT_FILES + ARTIFACTS:
        p = os.path.join(g, fn)
        if os.path.exists(p):
            os.remove(p)
            print("removed", p)
    pyc = os.path.join(g, "__pycache__")
    if os.path.isdir(pyc):
        for fn in os.listdir(pyc):
            if fn.startswith("mimir_agent."):
                os.remove(os.path.join(pyc, fn))
                print("removed", os.path.join(pyc, fn))


def cmd_export(root, dest=None):
    t0 = time.time()
    gz = request(root, "GET", "/export", raw=True, timeout=600)
    dest = dest or os.path.join(os.getcwd(), "export.json.gz")
    with open(dest, "wb") as f:
        f.write(gz)
    print("saved %s (%.1f MB gz) in %.1fs" % (dest, len(gz) / 1e6, time.time() - t0))
    out(request(root, "GET", "/export/stats"))


def load_export(path):
    with gzip.open(path, "rb") as f:
        return json.loads(f.read().decode("utf-8"))


def image_lookup(images, name):
    if name in images:
        return images[name]
    parts = name.split()
    if not parts:
        return None
    tag, attrs = parts[0], set(parts[1:])
    best = None
    for k, v in images.items():
        kp = k.split()
        if kp[0] == tag and attrs <= set(kp[1:]):
            if best is None or len(kp) < len(best[0].split()):
                best = (k, v)
    return best[1] if best else None


def cmd_analyze(path):
    ex = load_export(path)
    stmts = ex["stmts"]
    types = collections.Counter(s["t"] for s in stmts.values())
    files = collections.Counter(s["f"] for s in stmts.values())

    menus = [s for s in stmts.values() if s["t"] == "Menu"]
    choices = sum(len([i for i in m["items"] if not i["caption"]]) for m in menus)
    jumps = [s for s in stmts.values() if s["t"] == "Jump"]
    calls = [s for s in stmts.values() if s["t"] == "Call"]
    dyn = [s for s in jumps + calls if s.get("expr")]
    missing = [s for s in jumps + calls if not s.get("expr") and s["target"] not in ex["labels"]]

    scenes = [s for s in stmts.values() if s["t"] in ("Scene", "Show") and s.get("img")]
    resolved = collections.Counter()
    for s in scenes:
        img = s["img"]
        if img.get("expr"):
            resolved["expression"] += 1
            continue
        r = image_lookup(ex["images"], img["name"])
        resolved[(r or {}).get("kind", "unregistered")] += 1

    img_kinds = collections.Counter((v or {}).get("kind") for v in ex["images"].values())

    report = {
        "game": ex["game"],
        "stats": ex["stats"],
        "has_start_label": "start" in ex["labels"],
        "statement_types": dict(types.most_common()),
        "top_files": dict(files.most_common(15)),
        "menus": len(menus),
        "menu_choices": choices,
        "jumps": len(jumps),
        "calls": len(calls),
        "dynamic_jump_or_call": len(dyn),
        "static_targets_missing": [m["target"] for m in missing][:20],
        "scene_show_resolution": dict(resolved),
        "image_registry_kinds": dict(img_kinds),
        "screens_with_jumps": {k: v[:5] for k, v in list(ex["screens"].items())[:10]},
        "defaults": len(ex["defaults"]),
        "sample_labels": sorted(ex["labels"])[:40],
    }
    out(report)


def cmd_find(path, text):
    ex = load_export(path)
    text_l = text.lower()
    hits = 0
    for label, sid in sorted(ex["labels"].items()):
        if text_l in label.lower():
            print("LABEL %-40s id=%s" % (label, sid))
            hits += 1
    for sid, s in ex["stmts"].items():
        if s["t"].endswith("Say") and text_l in (s.get("what") or "").lower():
            print("SAY   %s:%s  id=%s\n      %s: %s" % (s["f"], s["l"], sid, s.get("who"), s["what"][:120]))
            hits += 1
            if hits > 30:
                break
    print("%d hit(s)" % hits)


def cmd_events(root, seconds=60):
    info = agent_info(root)
    req = urllib.request.Request("http://127.0.0.1:%d/events" % info["port"])
    req.add_header("X-Mimir-Token", info["token"])
    end = time.time() + float(seconds)
    with urllib.request.urlopen(req, timeout=30) as r:
        for line in r:
            line = line.decode("utf-8").strip()
            if line.startswith("data: "):
                evt = json.loads(line[6:])
                print(time.strftime("%H:%M:%S"), json.dumps(evt, ensure_ascii=False))
                sys.stdout.flush()
            if time.time() > end:
                break


def main(argv):
    if len(argv) < 2:
        sys.exit(__doc__)
    cmd, args = argv[1], argv[2:]
    if cmd == "install":
        cmd_install(args[0])
    elif cmd == "uninstall":
        cmd_uninstall(args[0])
    elif cmd == "hello":
        out(request(args[0], "GET", "/hello"))
    elif cmd == "export":
        cmd_export(args[0], args[1] if len(args) > 1 else None)
    elif cmd == "analyze":
        cmd_analyze(args[0])
    elif cmd == "find":
        cmd_find(args[0], " ".join(args[1:]))
    elif cmd == "events":
        cmd_events(args[0], args[1] if len(args) > 1 else 60)
    elif cmd == "jump":
        out(request(args[0], "POST", "/jump", {"target": args[1], "undo": "--no-undo" not in args}))
    elif cmd in ("save", "load"):
        out(request(args[0], "POST", "/" + cmd, {"slot": args[1]}))
    elif cmd == "undo":
        out(request(args[0], "POST", "/undo", {}))
    elif cmd == "seen":
        ids = request(args[0], "GET", "/seen")
        print("%d seen statement(s)" % len(ids))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv)
