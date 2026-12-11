"""Loading the raw agent export (the single source of truth)."""

from __future__ import annotations

import gzip
import json
from pathlib import Path
from typing import Any

Export = dict[str, Any]


def load_export(path: str | Path) -> Export:
    with gzip.open(path, "rb") as f:
        data = json.loads(f.read().decode("utf-8"))
    if data.get("schema") != 1:
        raise ValueError(f"unsupported export schema: {data.get('schema')!r}")
    return data


def loads_export(gz_bytes: bytes) -> Export:
    data = json.loads(gzip.decompress(gz_bytes).decode("utf-8"))
    if data.get("schema") != 1:
        raise ValueError(f"unsupported export schema: {data.get('schema')!r}")
    return data
