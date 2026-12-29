from math import ceil, floor
from pathlib import Path
from stat import S_ISREG

from django.conf import settings
from django.core.exceptions import SuspiciousFileOperation
from django.core.files.storage import default_storage
from PIL import Image


THUMBNAIL_MAX_EDGE = 400
DISPLAY_MAX_EDGE = 2048
MAX_COPY_BYTES = 32 * 1024 * 1024


def photo_path(key):
    path = Path(default_storage.path(key))
    resolved = path.resolve()
    root = Path(settings.MEDIA_ROOT).resolve()
    if path.is_symlink() or not resolved.parent.is_relative_to(root):
        raise SuspiciousFileOperation("Photo storage is outside the media folder.")
    return resolved


def copy_size(original, max_edge):
    """Match Pillow's thumbnail rounding without loading the original."""
    width, height = original
    if max(original) <= max_edge:
        return original
    aspect = width / height
    if width > height:
        sizes = [(max_edge, max(1, rounding(max_edge / aspect))) for rounding in (floor, ceil)]
    else:
        sizes = [(max(1, rounding(max_edge * aspect)), max_edge) for rounding in (floor, ceil)]
    return min(sizes, key=lambda size: abs(aspect - size[0] / size[1]))


def copy_issue(key, original, max_edge):
    try:
        path = photo_path(key)
    except (SuspiciousFileOperation, OSError, RuntimeError, ValueError):
        return "Invalid storage path."

    try:
        info = path.stat()
        if not S_ISREG(info.st_mode) or info.st_size > MAX_COPY_BYTES:
            return "Invalid photo copy."
        with Image.open(path, formats=["WEBP"]) as image:
            if image.size != copy_size(original, max_edge):
                return "Invalid photo dimensions."
            image.load()
    except FileNotFoundError:
        return "Missing file."
    except (OSError, ValueError, Image.DecompressionBombError):
        return "Unreadable WebP."
    return None
