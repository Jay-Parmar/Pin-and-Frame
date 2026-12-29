import os
import shutil
import subprocess
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile

from PIL import Image

from catalog.media import (
    DISPLAY_MAX_EDGE, THUMBNAIL_MAX_EDGE, copy_issue, photo_path, video_issue, video_key,
)

from .media import write_media
from .sources import SourceError


def ffmpeg_path():
    configured = os.environ.get("PINFRAME_FFMPEG") or "ffmpeg"
    executable = shutil.which(configured)
    if not executable:
        raise SourceError("Install FFmpeg or set PINFRAME_FFMPEG to its executable to include videos.")
    return executable


def poster_frame(path):
    """Decode one local MP4 frame without using the source filename or network."""
    try:
        result = subprocess.run(
            [
                ffmpeg_path(), "-nostdin", "-v", "error", "-protocol_whitelist", "file",
                "-f", "mov", "-threads", "2", "-max_pixels", "40000000", "-i", str(path),
                "-map", "0:V:0", "-an", "-sn", "-dn", "-frames:v", "1",
                "-c:v", "ppm", "-f", "image2pipe", "pipe:1",
            ],
            capture_output=True, check=True, timeout=30,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return Image.open(BytesIO(result.stdout), formats=["PPM"])
    except (OSError, subprocess.SubprocessError) as error:
        raise SourceError("Could not read the MP4 video frame with FFmpeg.") from error


def write_video(content, checksum, thumbnail, display, *, existing_size=None, repair=False):
    """Store an exact copy and generate two WebP posters for the gallery."""
    key = video_key(checksum)
    target = photo_path(key)
    needs_copy = existing_size is None or not target.is_file() or (repair and bool(video_issue(key, checksum)))
    if not needs_copy:
        variants = ((thumbnail, THUMBNAIL_MAX_EDGE), (display, DISPLAY_MAX_EDGE))
        if not any(
            copy_issue(k, existing_size, edge) if repair else not photo_path(k).is_file()
            for k, edge in variants
        ):
            return existing_size

    if content.read(8)[4:8] != b"ftyp":
        raise SourceError("The file is not a supported MP4 video.")
    content.seek(0)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with NamedTemporaryFile(dir=target.parent, suffix=".mp4", delete=False) as stage:
            temporary = Path(stage.name)
            shutil.copyfileobj(content, stage)
        with poster_frame(temporary) as image:
            size = write_media(
                image, thumbnail, display, existing_size=existing_size, repair=repair,
            )
        if needs_copy:
            os.replace(temporary, target)
        return size
    finally:
        if temporary:
            temporary.unlink(missing_ok=True)
