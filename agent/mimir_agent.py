# Mimir Agent: the in-game half of Mimir.
#
# Loaded by zz_mimir.rpy at `init 999`. It:
#   * starts a localhost-only, token-protected HTTP server in a daemon thread;
#   * registers a periodic callback (main thread, ~20 Hz) that executes queued
#     commands (jump / save / load / undo) and tracks the current statement;
#   * writes its port and token to game/mimir_agent.json for Mimir Core.
#
# The agent only exports raw data; all story-graph logic lives in Mimir Core.
#
# Compatibility goal: Ren'Py 7 (Python 2.7) and Ren'Py 8 (Python 3).
# Keep this file free of f-strings, type hints and other py3-only syntax.

from __future__ import print_function

import ast
import copy
import gzip
import inspect
import io
import json
import os
import random
import re
import sys
import threading
import time
import traceback

try:
    from http.server import BaseHTTPRequestHandler, HTTPServer
    from socketserver import ThreadingMixIn
    import queue as _queue
    from urllib.parse import urlparse, parse_qs
except ImportError:  # Python 2
    from BaseHTTPServer import BaseHTTPRequestHandler, HTTPServer
    from SocketServer import ThreadingMixIn
    import Queue as _queue
    from urlparse import urlparse, parse_qs

import renpy

R = renpy.exports

AGENT_VERSION = "0.1.1"  # bump when the export changes: Core re-exports
PROTOCOL = 1
DEFAULT_PORT = 47800
UNDO_SLOT = "_mimir-undo"

try:
    text_type = unicode  # noqa: F821  (py2)
except NameError:
    text_type = str

string_types = (str, text_type)


def _log(msg):
    try:
        sys.stderr.write("[mimir] %s\n" % (msg,))
    except Exception:
        pass


# ----------------------------------------------------------------------
# Statement ids
# ----------------------------------------------------------------------
# Ren'Py node names are a label string or a tuple (filename, version, serial).
# They are exposed as strings; a reverse map turns an id back into a name.

_id_to_name = {}


def sid(name):
    if name is None:
        return None
    if isinstance(name, tuple):
        s = "|".join([text_type(x) for x in name])
    else:
        s = text_type(name)
    _id_to_name[s] = name
    return s


def name_of(stmt_id):
    if stmt_id in _id_to_name:
        return _id_to_name[stmt_id]
    # Not exported in this session (e.g. Core used a cached export): parse
    # "filename|version|serial" back into Ren'Py's tuple name.
    parts = stmt_id.rsplit("|", 2)
    if len(parts) == 3 and parts[1].isdigit() and parts[2].isdigit():
        return (parts[0], int(parts[1]), int(parts[2]))
    return stmt_id


def nid(node):
    if node is None:
        return None
    return sid(node.name)


# ----------------------------------------------------------------------
# Export
# ----------------------------------------------------------------------

def _is_engine_file(fn):
    fn = (fn or "").replace("\\", "/")
    return fn.startswith("renpy/") or "/renpy/common/" in fn or fn.startswith("common/")


def _block_first(block):
    if block:
        return nid(block[0])
    return None


def _imspec(imspec):
    if not imspec:
        return None
    name = imspec[0]
    rv = {"name": " ".join(name) if isinstance(name, (tuple, list)) else text_type(name)}
    if len(imspec) > 1 and imspec[1]:
        rv["expr"] = text_type(imspec[1])
    return rv


def _export_node(node):
    ast = renpy.ast
    d = {
        "t": type(node).__name__,
        "f": getattr(node, "filename", None),
        "l": getattr(node, "linenumber", None),
        "n": nid(getattr(node, "next", None)),
    }

    if isinstance(node, ast.Say):
        d["who"] = node.who
        d["what"] = node.what
        ident = getattr(node, "identifier", None)
        if ident:
            d["tlid"] = ident
    elif isinstance(node, ast.Menu):
        items = []
        for item in node.items:
            text, cond, block = item[0], item[1], item[2]
            items.append({
                "text": text,
                "cond": cond if cond != "True" else None,
                "b": _block_first(block) if block is not None else None,
                "caption": block is None,
            })
        d["items"] = items
        if getattr(node, "set", None):
            d["set"] = node.set
    elif isinstance(node, ast.If):
        d["entries"] = [{"cond": c, "b": _block_first(b)} for (c, b) in node.entries]
    elif isinstance(node, ast.While):
        d["cond"] = node.condition
        d["b"] = _block_first(node.block)
    elif isinstance(node, ast.Jump):
        d["target"] = node.target
        d["expr"] = bool(getattr(node, "expression", False))
    elif isinstance(node, ast.Call):
        d["target"] = node.label
        d["expr"] = bool(getattr(node, "expression", False))
    elif isinstance(node, ast.Scene):
        d["img"] = _imspec(node.imspec)
        d["layer"] = getattr(node, "layer", None)
    elif isinstance(node, ast.Show):
        d["img"] = _imspec(node.imspec)
    elif isinstance(node, ast.Python):
        try:
            d["code"] = node.code.source[:2000]
        except Exception:
            pass
    elif isinstance(node, ast.UserStatement):
        d["line"] = node.line
    return d


def _is_init(node):
    """Does this statement run at init time (outside the story flow)?"""
    if isinstance(node, renpy.ast.UserStatement):
        # get_init() returns a value for every user statement (play, pause,
        # call screen, ...) in some Ren'Py versions; only statements
        # registered with init=True really run at init.
        try:
            return bool(renpy.statements.get("init", node.parsed))
        except Exception:
            return False
    try:
        return node.get_init() is not None
    except Exception:
        return False


def _collect_excluded(namemap):
    """Nodes outside the story flow (init-time code, per-language translation
    blocks), the init statements themselves, and the `default` statements we
    keep as metadata."""
    ast = renpy.ast
    excluded = set()
    inits = []
    defaults = []
    Default = getattr(ast, "Default", None)

    def add(n):
        excluded.add(id(n))

    for node in list(namemap.values()):
        if Default is not None and isinstance(node, Default) and not _is_engine_file(node.filename):
            defaults.append({
                "store": getattr(node, "store", "store"),
                "var": getattr(node, "varname", None),
                "expr": getattr(getattr(node, "code", None), "source", None),
            })
        if id(node) in excluded:
            continue
        if _is_init(node):
            inits.append(node)
            node.get_children(add)
        elif isinstance(node, ast.Translate) and node.language is not None:
            node.get_children(add)
    return excluded, inits, defaults


def _resolve_image(d, depth=0):
    """Best-effort: find the file behind a displayable."""
    if d is None or depth > 5:
        return None
    play = getattr(d, "_play", None)
    if isinstance(play, string_types):
        return {"kind": "movie", "file": play}
    fn = getattr(d, "filename", None)
    if isinstance(fn, string_types):
        return {"kind": "image", "file": fn}
    name = getattr(d, "name", None)
    if isinstance(name, tuple) and type(d).__name__ == "ImageReference":
        return _resolve_image(renpy.display.image.images.get(name), depth + 1)
    try:
        children = d.visit() or []
    except Exception:
        children = []
    for c in children:
        r = _resolve_image(c, depth + 1)
        if r and r.get("file"):
            if len(children) > 1:
                r = dict(r, composite=True)
            return r
    return {"kind": "unknown", "type": type(d).__name__}


_SCREEN_ACTION_RE = re.compile(r"""\b(Jump|Call|Start|Replay)\(\s*['"]([^'"]+)['"]""")


def _screen_targets():
    """Jump/Call/Start/Replay targets found in each screen's SL2 AST, by
    scanning every string reachable from it (version-agnostic)."""
    rv = {}
    try:
        screens = renpy.display.screen.screens
    except Exception:
        return rv
    for key, scr in list(screens.items()):
        name = key[0] if isinstance(key, tuple) else key
        root = getattr(scr, "ast", None)
        if root is None or text_type(name).startswith("_") or _is_engine_file(getattr(root, "filename", "") or ""):
            continue
        found = set()
        visited = set()
        stack = [root]
        while stack and len(visited) < 50000:
            o = stack.pop()
            if id(o) in visited:
                continue
            visited.add(id(o))
            if isinstance(o, string_types):
                for m in _SCREEN_ACTION_RE.finditer(o):
                    found.add((m.group(1), m.group(2)))
            elif isinstance(o, (list, tuple)):
                stack.extend(o)
            elif isinstance(o, dict):
                stack.extend(o.values())
            elif hasattr(o, "__dict__") and type(o).__module__.startswith("renpy.sl2"):
                stack.extend(o.__dict__.values())
        if found:
            lst = rv.setdefault(name, [])
            for kind, target in sorted(found):
                lst.append({"action": kind, "target": target})
    return rv


def build_export():
    t0 = time.time()
    namemap = renpy.game.script.namemap
    excluded, inits, defaults = _collect_excluded(namemap)

    stmts = {}
    labels = {}
    for node in list(namemap.values()):
        if id(node) in excluded or _is_engine_file(getattr(node, "filename", "")):
            continue
        s = nid(node)
        if s is None:
            continue
        stmts[s] = _export_node(node)
        if isinstance(node, renpy.ast.Label):
            labels[text_type(node.name)] = s

    # An init statement written inside the story (a `define` or `default`
    # between two lines of dialogue) is chained into the flow; at run time it
    # does nothing and continues. Export it as a step, or the chain breaks.
    chained = set(id(getattr(n, "next", None)) for n in namemap.values())
    for node in inits:
        if id(node) in chained and not _is_engine_file(getattr(node, "filename", "")):
            stmts[nid(node)] = {
                "t": type(node).__name__, "init": True,
                "f": getattr(node, "filename", None), "l": getattr(node, "linenumber", None),
                "n": nid(getattr(node, "next", None)),
            }

    images = {}
    for key, disp in list(renpy.display.image.images.items()):
        k = " ".join(key)
        try:
            images[k] = _resolve_image(disp)
        except Exception as e:
            images[k] = {"kind": "error", "error": text_type(e)}

    screens = _screen_targets()
    return {
        "schema": 1,
        "agent": AGENT_VERSION,
        "game": {
            "name": getattr(renpy.config, "name", None),
            "version": getattr(renpy.config, "version", None),
            "renpy": R.version(),
            "python": sys.version.split()[0],
            "gamedir": renpy.config.gamedir,
            "savedir": getattr(renpy.config, "savedir", None),
        },
        "stats": {
            "stmts": len(stmts),
            "labels": len(labels),
            "images": len(images),
            "screens_with_jumps": len(screens),
            "seconds": round(time.time() - t0, 3),
        },
        "labels": labels,
        "stmts": stmts,
        "images": images,
        "screens": screens,
        "defaults": defaults,
    }


_export = {"gz": None}  # built once per game run
_export_lock = threading.Lock()


def export_gz():
    with _export_lock:
        if _export["gz"] is None:
            data = build_export()
            buf = io.BytesIO()
            with gzip.GzipFile(fileobj=buf, mode="wb") as f:
                f.write(json.dumps(data, ensure_ascii=False).encode("utf-8"))
            _export["gz"] = buf.getvalue()
            _log("export built: %r" % (data["stats"],))
        return _export["gz"]


def seen_ids():
    """Ids of exported statements the player has ever seen (any session)."""
    seen = renpy.game.persistent._seen_ever
    hash64 = getattr(getattr(renpy, "astsupport", None), "hash64", None)
    rv = []
    for s, name in list(_id_to_name.items()):
        try:
            if name in seen or (hash64 is not None and hash64(name) in seen):
                rv.append(s)
        except Exception:
            pass
    return rv


# ----------------------------------------------------------------------
# Events (SSE fan-out)
# ----------------------------------------------------------------------

_subscribers = []
_sub_lock = threading.Lock()


def publish(evt):
    evt["ts"] = time.time()
    with _sub_lock:
        subs = list(_subscribers)
    for q in subs:
        try:
            q.put_nowait(evt)
        except Exception:
            pass


# ----------------------------------------------------------------------
# Main-thread command execution (periodic callback)
# ----------------------------------------------------------------------

_commands = _queue.Queue()
_state = {"pos": None, "level": None}


def _in_game():
    return not getattr(renpy.store, "main_menu", False)


def _save(slot):
    try:
        R.take_screenshot()
    except Exception:
        pass
    R.save(slot)


# Variables, addressed by Python access paths from the store: `kim.love`,
# `inventory[2]`, `flags['met']`. Paths are walked step by step, never eval'd.

_PATH_STEP = re.compile(r"\s*(?:\.?\s*([A-Za-z_]\w*)|\[([^\]]+)\])")


def _steps(path):
    steps, pos = [], 0
    while pos < len(path):
        m = _PATH_STEP.match(path, pos)
        if not m or m.end() == pos:
            raise Exception("bad variable path: %s" % path)
        steps.append(("attr", m.group(1)) if m.group(1) else ("item", ast.literal_eval(m.group(2))))
        pos = m.end()
    return steps


def _step(obj, step):
    kind, key = step
    return getattr(obj, key) if kind == "attr" else obj[key]


def _resolve(path):
    """The object holding the variable, and the last step to it."""
    steps = _steps(path)
    owner = renpy.store
    for st in steps[:-1]:
        owner = _step(owner, st)
    return owner, steps[-1]


def var_get(path):
    owner, last = _resolve(path)
    return _step(owner, last)


def var_set(path, value):
    owner, (kind, key) = _resolve(path)
    if kind == "attr":
        setattr(owner, key, value)
    else:
        owner[key] = value


def _children(v):
    """[(label, path suffix or None when not addressable, value)] one level down."""
    if isinstance(v, dict):
        return [(repr(k), "[%r]" % (k,), x) for k, x in v.items()]
    if isinstance(v, (list, tuple)):
        return [("[%d]" % i, "[%d]" % i, x) for i, x in enumerate(v)]
    if isinstance(v, (set, frozenset)):
        return [("-", None, x) for x in v]
    if inspect.ismodule(v) or inspect.isclass(v) or inspect.isroutine(v):
        return []
    d = getattr(v, "__dict__", None)
    if isinstance(d, dict):
        return [(k, "." + k, x) for k, x in sorted(d.items()) if not k.startswith("_")]
    return []


def _info(v):
    try:
        r = repr(v)
    except Exception:
        r = "<%s>" % type(v).__name__
    return {"repr": r if len(r) <= 200 else r[:199] + "...", "type": type(v).__name__, "size": len(_children(v))}


def var_info(path):
    try:
        return _info(var_get(path))
    except Exception:
        return None  # undefined


def var_children(path):
    return [
        dict(_info(x), label=label, path=(path + suffix) if suffix else None)
        for label, suffix, x in _children(var_get(path))[:500]
    ]


def _assigned_names(src):
    """Module-level names a python block assigns, and names its functions
    declare `global`: the store variables it defines."""
    try:
        tree = ast.parse(src)
    except Exception:
        return set()
    out = set()

    def target(t):
        if isinstance(t, ast.Name):
            out.add(t.id)
        elif isinstance(t, (ast.Tuple, ast.List)):
            for e in t.elts:
                target(e)

    def block(stmts):
        for st in stmts:
            if isinstance(st, (ast.FunctionDef, ast.ClassDef)) or type(st).__name__ == "AsyncFunctionDef":
                continue
            if isinstance(st, ast.Assign):
                for t in st.targets:
                    target(t)
            elif isinstance(st, ast.AugAssign) or type(st).__name__ == "AnnAssign":
                target(st.target)
            for field in ("body", "orelse", "finalbody", "handlers"):
                sub = getattr(st, field, None)
                if isinstance(sub, list):
                    block(sub)

    block(tree.body)
    for n in ast.walk(tree):
        if isinstance(n, ast.Global):
            out.update(n.names)
    return out


_defined = {"names": None}


def _game_defined_names():
    """Variables the game's own script defines (define, default, python blocks)."""
    if _defined["names"] is None:
        names = set()
        for node in list(renpy.game.script.namemap.values()):
            if _is_engine_file(getattr(node, "filename", None)):
                continue
            t = type(node).__name__
            store = getattr(node, "store", "store") or "store"
            prefix = "" if store == "store" else store[len("store."):] + "."
            if t in ("Define", "Default"):
                names.add(prefix + node.varname)
            elif t in ("Python", "EarlyPython"):
                code = getattr(node, "code", None)
                for n in _assigned_names(getattr(code, "source", None) or ""):
                    names.add(prefix + n)
        _defined["names"] = names
    return _defined["names"]


def var_names():
    """Every variable worth showing a player: what saves hold (store variables
    changed since the game started), everything the game's script defines,
    and persistent data. Modules, classes and functions are left out."""
    names = set(_game_defined_names())
    for sn, d in renpy.python.store_dicts.items():
        if sn.startswith("store._"):
            continue
        prefix = "" if sn == "store" else sn[len("store."):] + "."
        for vn in d.ever_been_changed:
            if not vn.startswith("_") and vn in d:
                names.add(prefix + vn)
    for k in vars(renpy.game.persistent):
        if not k.startswith("_"):
            names.add("persistent." + k)
    out = []
    for n in names:
        try:
            v = var_get(n)
        except Exception:
            continue
        if not (inspect.ismodule(v) or inspect.isclass(v) or inspect.isroutine(v)):
            out.append(n)
    return sorted(out)


# Finding a variable without knowing its name. Values a player sees in the
# game often sit deep inside objects (`registry['lucy'].skills['service'].level`),
# so the search walks into containers and the game's own objects, matching
# words against whole paths and string values, and/or a value (`=3`). Chinese
# (or any translated) words are mapped back to the game's original strings
# through its translation table, so what the player reads in the UI works too.

_SCALARS = (bool, int, float, str, text_type)


def _walk(max_nodes=300000, max_depth=7):
    """(path, value) for every variable and everything inside it."""
    count = [0]

    def visit(path, v, depth):
        count[0] += 1
        if count[0] > max_nodes:
            return
        yield path, v
        if depth >= max_depth or isinstance(v, _SCALARS):
            return
        if not isinstance(v, (dict, list, tuple, set, frozenset)):
            # Only the game's own objects: not Ren'Py displayables and the like.
            if not (getattr(type(v), "__module__", "") or "").startswith("store"):
                return
        try:
            kids = _children(v)
        except Exception:
            return
        for _label, suffix, x in kids:
            if suffix:
                for item in visit(path + suffix, x, depth + 1):
                    yield item

    for name in var_names():
        try:
            v = var_get(name)
        except Exception:
            continue
        for item in visit(name, v, 0):
            yield item


_TEXT_TAG = re.compile(r"\{[^}]*\}")


def _original_words(word):
    """Original strings whose translation appears in `word` (e.g. 侍奉 -> service)."""
    lang = getattr(renpy.game.preferences, "language", None)
    try:
        table = renpy.game.script.translator.strings[lang].translations
    except Exception:
        return set()
    out = set()
    for old, new in table.items():
        new = _TEXT_TAG.sub("", new or "").strip()
        if 2 <= len(new) <= 12 and new in word and 0 < len(old) <= 40:
            out.add(_TEXT_TAG.sub("", old).strip().lower())
    out.discard("")
    return out


def _parse_query(q):
    """-> (word groups: each a set of alternatives, one must match; value or None)."""
    groups, value, has_value = [], None, False
    for tok in q.split():
        if tok.startswith("=") and len(tok) > 1:
            try:
                value, has_value = ast.literal_eval(tok[1:]), True
            except Exception:
                value, has_value = tok[1:], True  # bare text: compare as a string
        elif all(ord(c) < 128 for c in tok):
            groups.append(set([tok.lower()]))
        else:
            alts = _original_words(tok)
            groups.append(alts or set([tok.lower()]))
    return groups, (value if has_value else _NO_VALUE)


_NO_VALUE = object()


def _same_value(v, want):
    if isinstance(v, bool) != isinstance(want, bool):
        return False  # True == 1 in Python, not for a player
    return v == want


def var_search(q, limit=200):
    groups, want = _parse_query(q)
    if not groups and want is _NO_VALUE:
        return []
    hits = []
    for path, v in _walk():
        if want is not _NO_VALUE and not (isinstance(v, _SCALARS) and _same_value(v, want)):
            continue
        hay = path.lower()
        if isinstance(v, (str, text_type)) and len(v) <= 80:
            hay += " " + v.lower()
        score = 0
        for alts in groups:
            n = sum(1 for a in alts if a in hay)
            if not n:
                break
            score += n
        else:
            # More words matched first; then the game's state before its
            # UPPER_CASE constants; then shorter paths.
            hits.append((-score, path.split(".")[0].split("[")[0].isupper(), len(path), path, v))
    hits.sort(key=lambda h: h[:3])
    return [dict(_info(v), path=path) for _s, _c, _n, path, v in hits[:limit]]


# Conditions are only evaluated when they cannot change anything: calls are
# limited to these side-effect-free builtins and methods.
_PURE_CALLS = set("int float str len bool getattr hasattr min max abs round any all sorted set list dict tuple".split())
_PURE_METHODS = set("get keys values items count index startswith endswith lower upper".split())


def _is_pure(expr):
    try:
        tree = ast.parse(expr.strip(), mode="eval")
    except Exception:
        return False
    for n in ast.walk(tree):
        if isinstance(n, ast.Call):
            f = n.func
            if not ((isinstance(f, ast.Name) and f.id in _PURE_CALLS)
                    or (isinstance(f, ast.Attribute) and f.attr in _PURE_METHODS)):
                return False
        elif isinstance(n, ast.Lambda) or type(n).__name__ in ("NamedExpr", "Yield", "Await"):
            return False
    return True


def eval_conditions(exprs):
    """{expr: True / False, or None when it cannot be evaluated safely}."""
    out = {}
    for e in exprs:
        try:
            out[e] = bool(renpy.python.py_eval(e)) if _is_pure(e) else None
        except Exception:
            out[e] = None
    return out


# Player helpers: choices whose condition fails can still be picked, and
# frozen variables keep their value (stamina, money...). Neither is saved.

_helpers = {"unlock": False, "frozen": {}}


def _menu_hook(orig):
    def menu(items, *args, **kwargs):
        if _helpers["unlock"]:
            opened = []
            for label, cond, value in items:
                if value is not None and cond not in (None, "True"):
                    try:
                        ok = renpy.python.py_eval(cond)
                    except Exception:
                        ok = False
                    if not ok:
                        label = u"\u00bb " + label  # mark the choices the game would not offer
                    cond = "True"
                opened.append((label, cond, value))
            items = opened
        return orig(items, *args, **kwargs)

    menu._mimir = True
    return menu


def _apply_frozen():
    for path, value in list(_helpers["frozen"].items()):
        try:
            if var_get(path) != value:
                var_set(path, copy.deepcopy(value))
        except Exception:
            pass


def _run_command(cmd):
    op = cmd.get("op")
    level = R.context_nesting_level()

    if op == "save":
        if not _in_game():
            raise Exception("not in game (main menu)")
        _save(cmd["slot"])
        return

    if op in ("load", "undo"):
        slot = UNDO_SLOT if op == "undo" else cmd["slot"]
        if not R.can_load(slot):
            raise Exception("no such slot: %s" % slot)
        publish({"evt": "loading", "slot": slot})
        R.load(slot)  # does not return on success
        raise Exception("load refused (save token check?)")

    if op == "unlock":
        _helpers["unlock"] = bool(cmd.get("on"))
        return

    if op == "setfrozen":
        frozen = {}
        for path, text in (cmd.get("frozen") or {}).items():
            frozen[path] = ast.literal_eval(text)
        _helpers["frozen"] = frozen
        _apply_frozen()
        return

    if op == "setvar":
        try:
            value = ast.literal_eval(cmd["value"])
        except Exception:
            raise Exception("not a Python literal (e.g. 5, True, 'kim'): %s" % cmd["value"])
        var_set(cmd["name"], value)
        R.restart_interaction()  # redraw screens showing the variable
        publish({"evt": "var", "name": cmd["name"], "value": var_info(cmd["name"])})
        return

    if op == "jump":
        target = name_of(cmd["target"])
        if not R.has_label(target):
            raise Exception("unknown target: %r" % (cmd["target"],))
        if level > 1:
            raise Exception("close menus first (context nesting level %d)" % level)

        if _in_game() and cmd.get("undo", True):
            _save(UNDO_SLOT)

        publish({"evt": "jumping", "target": cmd["target"], "level": level})
        if level == 0:
            # Start fresh at the target: forget the call stack we were in.
            R.set_return_stack([])
            R.jump(target)
        else:
            # Main menu / game menu: leave the menu context, like Start().
            R.jump_out_of_context(target)
        return

    raise Exception("unknown op: %r" % (op,))


def _track_position():
    try:
        cur = renpy.game.contexts[0].current
    except Exception:
        return
    level = len(renpy.game.contexts) - 1
    if cur == _state["pos"] and level == _state["level"]:
        return
    _state["pos"] = cur
    _state["level"] = level
    node = renpy.game.script.namemap.get(cur) if cur is not None else None
    publish({
        "evt": "pos",
        "stmt": sid(cur),
        "file": getattr(node, "filename", None),
        "line": getattr(node, "linenumber", None),
        "type": type(node).__name__ if node is not None else None,
        "level": level,
        "main_menu": not _in_game(),
    })


def _control_flow():
    g = renpy.game
    return tuple(getattr(g, n) for n in ("JumpException", "JumpOutException", "CallException") if hasattr(g, n))


def periodic():
    # Commands first. Control-flow exceptions (jump / load) must propagate out
    # of the interaction, exactly like a screen action's would. Restart
    # exceptions derive from BaseException and pass through untouched.
    try:
        cmd = _commands.get_nowait()
    except _queue.Empty:
        cmd = None
    if cmd is not None:
        try:
            _run_command(cmd)
            publish({"evt": "done", "id": cmd.get("id"), "op": cmd.get("op")})
        except _control_flow():
            raise
        except Exception as e:
            publish({"evt": "error", "id": cmd.get("id"), "op": cmd.get("op"), "error": text_type(e)})
            _log("command failed: %s" % traceback.format_exc())

    _apply_frozen()
    _track_position()


# ----------------------------------------------------------------------
# HTTP server (background thread). Only read-only work happens here; any
# state change goes through _commands and runs on the main thread.
# ----------------------------------------------------------------------

TOKEN = "%032x" % random.SystemRandom().getrandbits(128)


class Handler(BaseHTTPRequestHandler):
    server_version = "MimirAgent/" + AGENT_VERSION

    def log_message(self, fmt, *args):
        pass

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, text_type):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self):
        return self.headers.get("X-Mimir-Token") == TOKEN

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not n:
            return {}
        return json.loads(self.rfile.read(n).decode("utf-8"))

    def do_GET(self):
        if not self._authorized():
            return self._send(401, {"error": "bad token"})
        url = urlparse(self.path)
        q = parse_qs(url.query)
        try:
            if url.path == "/hello":
                return self._send(200, {
                    "agent": AGENT_VERSION, "protocol": PROTOCOL,
                    "renpy": R.version(), "python": sys.version.split()[0],
                    "game": getattr(renpy.config, "name", None),
                    "pos": sid(_state["pos"]), "level": _state["level"],
                })
            if url.path == "/export":
                return self._send(200, export_gz(), "application/json", {"Content-Encoding": "gzip"})
            if url.path == "/vars":
                info = dict((n, var_info(n)) for n in q.get("n", []))
                return self._send(200, dict((n, v) for n, v in info.items() if v is not None))
            if url.path == "/vars/search":
                return self._send(200, var_search(q.get("q", [""])[0]))
            if url.path == "/eval":
                return self._send(200, eval_conditions(q.get("e", [])))
            if url.path == "/vars/children":
                return self._send(200, var_children(q["p"][0]))
            if url.path == "/seen":
                export_gz()  # registers all ids
                return self._send(200, seen_ids())
            if url.path == "/file":
                p = q.get("p", [None])[0]
                if not p:
                    return self._send(400, {"error": "missing p"})
                f = R.file(p)
                try:
                    data = f.read()
                finally:
                    f.close()
                return self._send(200, data, "application/octet-stream")
            if url.path == "/events":
                return self._events()
            return self._send(404, {"error": "not found"})
        except Exception as e:
            _log(traceback.format_exc())
            return self._send(500, {"error": text_type(e)})

    def do_POST(self):
        if not self._authorized():
            return self._send(401, {"error": "bad token"})
        op = urlparse(self.path).path.strip("/")
        if op == "vars/values":  # a read, by POST because the path list can be long
            try:
                paths = self._body().get("paths", [])
                return self._send(200, dict((p, var_info(p)) for p in paths))
            except Exception as e:
                return self._send(400, {"error": text_type(e)})
        if op not in ("jump", "save", "load", "undo", "setvar", "unlock", "setfrozen"):
            return self._send(404, {"error": "not found"})
        try:
            body = self._body()
        except Exception as e:
            return self._send(400, {"error": text_type(e)})
        body["op"] = op
        body["id"] = "%d" % (time.time() * 1000)
        _commands.put(body)
        return self._send(202, {"queued": body["id"]})

    def _events(self):
        q = _queue.Queue(maxsize=1000)
        with _sub_lock:
            _subscribers.append(q)
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            first = {"evt": "pos", "stmt": sid(_state["pos"]), "level": _state["level"], "initial": True}
            self.wfile.write(("data: %s\n\n" % json.dumps(first)).encode("utf-8"))
            self.wfile.flush()
            while True:
                try:
                    line = "data: %s\n\n" % json.dumps(q.get(timeout=15), ensure_ascii=False)
                except _queue.Empty:
                    line = ": keepalive\n\n"
                self.wfile.write(line.encode("utf-8"))
                self.wfile.flush()
        except Exception:
            pass
        finally:
            with _sub_lock:
                if q in _subscribers:
                    _subscribers.remove(q)


class Server(ThreadingMixIn, HTTPServer):
    daemon_threads = True
    allow_reuse_address = False


def _start_server():
    # Survive Shift+R reloads: shut down a server left by a previous init.
    old = sys.modules.get("_mimir_agent_server")
    if old is not None:
        try:
            old.shutdown()
            old.server_close()
        except Exception:
            pass

    try:
        srv = Server(("127.0.0.1", DEFAULT_PORT), Handler)
    except Exception:  # taken (another game running): any free port, Core reads it from the json
        srv = Server(("127.0.0.1", 0), Handler)

    sys.modules["_mimir_agent_server"] = srv
    t = threading.Thread(target=srv.serve_forever, name="mimir-agent")
    t.daemon = True
    t.start()

    info = {"port": srv.server_address[1], "token": TOKEN, "pid": os.getpid(),
            "agent": AGENT_VERSION, "protocol": PROTOCOL}
    try:
        with open(os.path.join(renpy.config.gamedir, "mimir_agent.json"), "w") as f:
            json.dump(info, f)
    except Exception:
        _log("could not write mimir_agent.json: %s" % traceback.format_exc())
    _log("listening on 127.0.0.1:%d" % info["port"])


def start():
    cbs = renpy.config.periodic_callbacks
    for cb in list(cbs):
        if getattr(cb, "__module__", None) == __name__ and getattr(cb, "__name__", None) == "periodic":
            cbs.remove(cb)
    cbs.append(periodic)
    if not getattr(renpy.exports.menu, "_mimir", False):
        renpy.exports.menu = _menu_hook(renpy.exports.menu)
    _start_server()
