import hashlib
import os
import warnings
from dataclasses import replace
from datetime import datetime
from pathlib import Path
from tempfile import NamedTemporaryFile, SpooledTemporaryFile

from PIL import ExifTags, Image, ImageOps
from pillow_heif import register_heif_opener

from catalog.media import DISPLAY_MAX_EDGE, THUMBNAIL_MAX_EDGE, copy_issue, photo_path

from .sources import SourceError, coordinates


register_heif_opener()

MAX_SOURCE_BYTES = 128 * 1024 * 1024
COPY_CHUNK_BYTES = 1024 * 1024
PHOTO_FORMATS = ("JPEG", "PNG", "WEBP", "HEIF")
EXIF_ERRORS = (OSError, TypeError, ValueError, ZeroDivisionError, OverflowError)


def copy_source(open_file):
    content = SpooledTemporaryFile(max_size=8 * COPY_CHUNK_BYTES, mode="w+b")
    checksum = hashlib.sha256()
    size = 0
    try:
        with open_file() as source:
            while chunk := source.read(COPY_CHUNK_BYTES):
                size += len(chunk)
                if size > MAX_SOURCE_BYTES:
                    raise SourceError("Photo exceeds the 128 MB source limit.")
                checksum.update(chunk)
                content.write(chunk)
        content.seek(0)
        return content, checksum.hexdigest()
    except BaseException:
        content.close()
        raise


def open_image(content):
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        return Image.open(content, formats=PHOTO_FORMATS)


def exif_date(timestamp, offset):
    if not isinstance(timestamp, str):
        return None, None
    try:
        value = datetime.strptime(timestamp, "%Y:%m:%d %H:%M:%S")
    except ValueError:
        return None, None
    captured_at = None
    if isinstance(offset, str):
        try:
            captured_at = datetime.strptime(timestamp + offset, "%Y:%m:%d %H:%M:%S%z")
        except ValueError:
            pass
    return value.date(), captured_at


def gps_degrees(values, direction, directions):
    if not isinstance(values, (tuple, list)) or len(values) != 3 or direction not in directions:
        return None
    try:
        degrees, minutes, seconds = map(float, values)
    except (TypeError, ValueError, ZeroDivisionError, OverflowError):
        return None
    if degrees < 0 or not (0 <= minutes < 60 and 0 <= seconds < 60):
        return None
    result = degrees + minutes / 60 + seconds / 3600
    return -result if direction in {"S", "W"} else result


def with_file_metadata(item, image, *, use_matching_local_date=False):
    try:
        exif = image.getexif()
    except EXIF_ERRORS:
        return item
    try:
        camera = exif.get_ifd(ExifTags.IFD.Exif)
        tags = ExifTags.Base
        timestamp = camera.get(tags.DateTimeOriginal) or exif.get(tags.DateTimeOriginal)
        offset = camera.get(tags.OffsetTimeOriginal) or exif.get(tags.OffsetTimeOriginal)
        captured_on, captured_at = exif_date(timestamp, offset)
        if captured_on is None:
            digitized = camera.get(tags.DateTimeDigitized) or exif.get(tags.DateTimeDigitized)
            offset = camera.get(tags.OffsetTimeDigitized) or exif.get(tags.OffsetTimeDigitized)
            captured_on, captured_at = exif_date(digitized, offset)
            if captured_on or not timestamp:
                timestamp = digitized
    except EXIF_ERRORS:
        timestamp = captured_on = captured_at = None
    try:
        gps = exif.get_ifd(ExifTags.IFD.GPSInfo)
        latitude, longitude = coordinates(
            gps_degrees(gps.get(2), gps.get(1), ("N", "S")),
            gps_degrees(gps.get(4), gps.get(3), ("E", "W")),
        )
    except EXIF_ERRORS:
        latitude = longitude = None

    capture_text = timestamp if isinstance(timestamp, str) else ""
    if item.captured_on is not None:
        matching_instant = item.captured_at is not None and item.captured_at == captured_at
        if not (use_matching_local_date and matching_instant):
            captured_on = item.captured_on
        captured_at = item.captured_at
    if item.latitude is not None:
        latitude, longitude = item.latitude, item.longitude
    return replace(
        item,
        captured_on=captured_on,
        captured_at=captured_at,
        capture_text=item.capture_text or capture_text,
        latitude=latitude,
        longitude=longitude,
    )


def media_keys(checksum):
    folder = f"photos/{checksum[:2]}/{checksum}"
    return f"{folder}/thumbnail.webp", f"{folder}/display.webp"


def write_variant(image, key, max_size, quality):
    resized = image.copy()
    resized.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
    out = photo_path(key)
    out.parent.mkdir(parents=True, exist_ok=True)
    temp_path = None
    try:
        with NamedTemporaryFile(dir=out.parent, delete=False) as temporary:
            temp_path = Path(temporary.name)
            resized.save(temporary, format="WEBP", quality=quality)
        os.replace(temp_path, out)
    finally:
        resized.close()
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)


def write_media(image, thumbnail_key, display_key, *, existing_size=None, repair=False):
    variants = [(thumbnail_key, THUMBNAIL_MAX_EDGE, 78), (display_key, DISPLAY_MAX_EDGE, 86)]
    if existing_size is not None:
        if repair:
            variants = [v for v in variants if copy_issue(v[0], existing_size, v[1])]
        else:
            variants = [v for v in variants if not photo_path(v[0]).is_file()]
        if not variants:
            return existing_size

    with ImageOps.exif_transpose(image) as oriented:
        if existing_size is not None and oriented.size != existing_size:
            raise SourceError("The original dimensions do not match the catalog.")
        has_alpha = "A" in oriented.getbands() or "transparency" in oriented.info
        with oriented.convert("RGBA" if has_alpha else "RGB") as pixels:
            pixels.info.clear()
            for key, max_edge, quality in variants:
                write_variant(pixels, key, max_edge, quality)
            return pixels.size
