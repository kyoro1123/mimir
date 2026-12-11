"""Loading the raw agent export (the single source of truth)."""

from __future__ import annotations

import gzip
import json
from pathlib import Path
from typing import Any

Export = dict[str, Any]


def loads_export(gz_bytes: bytes) -> Export:
    data = json.loads(gzip.decompress(gz_bytes).decode("utf-8"))
    if data.get("schema") != 1:
        raise ValueError(f"unsupported export schema: {data.get('schema')!r}")
    return data


def load_export(path: str | Path) -> Export:
    return loads_export(Path(path).read_bytes())
