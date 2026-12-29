import json
import re
import zlib
from contextlib import contextmanager
from dataclasses import replace
from datetime import datetime
from lzma import LZMAError
from pathlib import PurePosixPath
from zipfile import BadZipFile, ZipFile

from .sources import (
    PHOTO_EXTENSIONS,
    SourceError,
    SourceImage,
    contained_file,
    coordinates,
    member_path,
    unix_timestamp,
)


MANIFEST_NAME = re.compile(r"(posts|stories|reels)(?:_\d+)?\.json", re.I)
MANIFEST_KEYS = {
    "posts": ("posts", "ig_posts"),
    "stories": ("ig_stories",),
    "reels": ("ig_reels_media",),
}
MAX_MANIFEST_BYTES = 32 * 1024 * 1024
QUICKTIME_EPOCH = "19040101T000000.000Z"


def manifest_root(path):
    if not MANIFEST_NAME.fullmatch(path.name):
        return None
    parts = path.parent.parts
    if parts[-2:] in {("your_instagram_activity", "media"), ("your_instagram_activity", "content")}:
        return PurePosixPath(*parts[:-2])
    if parts[-1:] == ("content",):
        return PurePosixPath(*parts[:-1])
    return path.parent if not parts else None


def exif_rows(media):
    metadata = media.get("media_metadata")
    if not isinstance(metadata, dict):
        return
    for key in ("photo_metadata", "video_metadata"):
        section = metadata.get(key)
        if isinstance(section, dict):
            rows = section.get("exif_data")
            if isinstance(rows, dict):
                yield rows
            elif isinstance(rows, list):
                yield from (row for row in rows if isinstance(row, dict))


def media_metadata(media, *, is_video):
    capture_text = ""
    captured = None
    latitude = longitude = None
    for row in exif_rows(media):
        timestamp = row.get("date_time_original")
        if captured is None and isinstance(timestamp, str) and timestamp:
            # Preserve the raw QuickTime placeholder without inventing a date.
            if not is_video or timestamp != QUICKTIME_EPOCH:
                captured = original_timestamp(timestamp)
            if captured or not capture_text:
                capture_text = timestamp
        if latitude is None:
            latitude, longitude = coordinates(row.get("latitude"), row.get("longitude"))
            if is_video and (latitude, longitude) == (0, 0):
                latitude = longitude = None
    return capture_text, captured, latitude, longitude


def original_timestamp(timestamp):
    if not timestamp:
        return None
    timestamp = timestamp[:10].replace(":", "-") + timestamp[10:]
    try:
        return datetime.fromisoformat(timestamp)
    except ValueError:
        return None


def caption_text(*values):
    value = next((v for v in values if isinstance(v, str) and v.strip()), "")
    # Some exports store UTF-8 bytes as Latin-1 characters.
    try:
        return value.encode("latin-1").decode("utf-8")
    except UnicodeError:
        return value


def combine_media(primary, other):
    """Keep the preferred post and fill missing observations from its duplicate."""
    capture = primary if primary.captured_on or not other.captured_on else other
    gps = primary if primary.latitude is not None else other
    return replace(
        primary,
        caption=primary.caption or other.caption,
        published_at=primary.published_at or other.published_at,
        capture_text=capture.capture_text or other.capture_text,
        captured_on=capture.captured_on,
        captured_at=capture.captured_at,
        latitude=gps.latitude,
        longitude=gps.longitude,
    )


def records(value):
    if isinstance(value, list):
        yield from (entry for entry in value if isinstance(entry, dict))


def post_media(post, kind):
    if kind == "stories" and "uri" in post:
        return [post]
    direct = post.get("media")
    if kind != "posts" or not post.get("label_values"):
        return direct

    # A carousel can list a separate cover above the individual slides.
    covers, slides = [], []
    for field in records(post.get("label_values")):
        if field.get("label") == "Media":
            covers.extend(records(field.get("media")))
        for group in records(field.get("dict")):
            for child in records(group.get("dict")):
                if child.get("label") == "Media":
                    slides.extend(records(child.get("media")))
    return slides or direct or covers


def media_items(post, kind, root, lookup, include_videos):
    entries = post_media(post, kind) if isinstance(post, dict) else None
    if not isinstance(entries, list):
        yield None, SourceImage("Instagram post", issue="The post has no valid media list.")
        return
    caption = next((
        field.get("value") for field in records(post.get("label_values"))
        if field.get("label") == "Caption"
    ), None)
    for media in entries:
        if not isinstance(media, dict):
            yield None, SourceImage("Instagram media", issue="The media entry is malformed.")
            continue
        path = member_path(media.get("uri"))
        if path is None:
            yield None, SourceImage("Instagram media", issue="The media path is invalid.")
            continue

        published_at = (
            unix_timestamp(media.get("creation_timestamp"))
            or unix_timestamp(post.get("creation_timestamp"))
            or unix_timestamp(post.get("timestamp"))
        )
        is_video = path.suffix.lower() == ".mp4"
        if path.suffix.lower() not in PHOTO_EXTENSIONS and not (include_videos and is_video):
            yield root / path, SourceImage(
                path.name,
                published_at=published_at,
                issue="MP4 import is disabled." if is_video else "Unsupported Instagram media.",
                skipped=True,
            )
            continue
        key = root / path
        open_file = lookup(key)
        if open_file is None and root.parts:
            key = path
            open_file = lookup(path)
        timestamp, captured, latitude, longitude = media_metadata(media, is_video=is_video)
        yield key, SourceImage(
            name=path.name,
            open_file=open_file,
            caption=caption_text(media.get("title"), post.get("title"), caption),
            captured_on=captured.date() if captured else None,
            captured_at=captured if captured and captured.tzinfo is not None else None,
            capture_text=timestamp,
            published_at=published_at,
            latitude=latitude,
            longitude=longitude,
            issue="" if open_file is not None else "Instagram media is missing from the export.",
            is_video=is_video,
        )


def manifest_items(paths, lookup, include_videos):
    manifests = [(path, manifest_root(path)) for path in paths]
    manifests = [(path, root) for path, root in manifests if root is not None]
    if not manifests:
        raise SourceError("No Instagram posts JSON, stories JSON or reels JSON was found in the export.")

    items = {}
    numbered = set()
    for path, root in sorted(manifests):
        kind = MANIFEST_NAME.fullmatch(path.name)[1].lower()
        try:
            open_file = lookup(path)
            if open_file is None:
                raise SourceError("The Instagram JSON file is unavailable.")
            with open_file() as file:
                content = file.read(MAX_MANIFEST_BYTES + 1)
            if len(content) > MAX_MANIFEST_BYTES:
                raise SourceError("The Instagram JSON file exceeds the 32 MB limit.")
            payload = json.loads(content.decode("utf-8-sig"))
            if isinstance(payload, dict):
                payload = next((payload[k] for k in MANIFEST_KEYS[kind] if k in payload), None)
            if not isinstance(payload, list):
                raise SourceError("The Instagram JSON file has an unsupported format.")
        except SourceError as error:
            yield SourceImage(path.name, issue=str(error))
            continue
        except (OSError, ValueError, BadZipFile, NotImplementedError, RecursionError):
            yield SourceImage(path.name, issue="The Instagram JSON file could not be read.")
            continue

        for post in payload:
            for key, item in media_items(post, kind, root, lookup, include_videos):
                if key is None:
                    yield item
                    continue
                previous = items.get(key)
                prefer = kind == "posts" and "_" in path.stem and key not in numbered
                if prefer:
                    numbered.add(key)
                if previous:
                    item = combine_media(item, previous) if prefer else combine_media(previous, item)
                items[key] = item
    yield from items.values()


@contextmanager
def open_member(archive, info):
    try:
        with archive.open(info) as member:
            yield member
    except (EOFError, LZMAError, zlib.error):
        raise SourceError("Instagram ZIP entry could not be read.") from None


def instagram_items(source, *, include_videos=False):
    if source.is_dir():
        paths = (
            PurePosixPath(*path.relative_to(source).parts)
            for path in source.rglob("*.json")
            if MANIFEST_NAME.fullmatch(path.name)
        )

        def lookup(path):
            resolved = contained_file(source, source.joinpath(*path.parts))
            return (lambda: resolved.open("rb")) if resolved else None

        yield from manifest_items(paths, lookup, include_videos)
        return

    try:
        with ZipFile(source) as archive:
            members = {}
            for info in archive.infolist():
                path = member_path(info.filename)
                if path and not info.is_dir() and not info.flag_bits & 1:
                    members[path] = None if path in members else info

            def lookup(path):
                info = members.get(path)
                return (lambda: open_member(archive, info)) if info else None

            yield from manifest_items(members, lookup, include_videos)
    except (OSError, BadZipFile, ValueError):
        raise SourceError("Instagram ZIP could not be read.") from None
