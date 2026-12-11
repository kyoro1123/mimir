"""Thumbnails for game images, cached as WebP."""

from __future__ import annotations

import hashlib
import io
from pathlib import Path

from PIL import Image

IMAGE_EXT = (".png", ".jpg", ".jpeg", ".webp", ".avif", ".bmp", ".gif", ".tga")


def is_image(path: str) -> bool:
    return path.lower().endswith(IMAGE_EXT)


def thumb_path(cache: Path, file: str, width: int) -> Path:
    h = hashlib.sha1(file.encode("utf-8")).hexdigest()[:16]
    return cache / f"{h}-{width}.webp"


def make_thumb(data: bytes, width: int) -> bytes:
    im = Image.open(io.BytesIO(data))
    im.load()
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGBA")
    if im.width > width:
        h = max(1, round(im.height * width / im.width))
        im = im.resize((width, h), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, "WEBP", quality=82, method=4)
    return out.getvalue()
