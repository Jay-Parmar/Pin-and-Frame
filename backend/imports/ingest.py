from collections import Counter
from contextlib import contextmanager
from dataclasses import replace
from zipfile import BadZipFile

from django.core.exceptions import SuspiciousFileOperation
from django.db import connection, transaction
from django.utils import timezone
from PIL import Image

from catalog.media import video_key
from catalog.models import Photo

from .media import copy_source, media_keys, open_image, with_file_metadata, write_media
from .models import ImportItem, ImportRun
from .sources import SourceError
from .video import write_video


IMPORT_LOCK = 0x50494E46


@contextmanager
def import_lock():
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_try_advisory_lock(%s)", [IMPORT_LOCK])
        if not cursor.fetchone()[0]:
            raise SourceError("Another import is running.")
    try:
        yield
    finally:
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_unlock(%s)", [IMPORT_LOCK])


def imported_text(value):
    return value.replace("\x00", "").encode("utf-8", "replace").decode("utf-8")


def record(run, item, result, issue="", photo=None):
    ImportItem.objects.create(
        run=run,
        name=imported_text(item.name)[:255],
        result=result,
        issue=imported_text(issue)[:240],
        photo=photo,
        caption=imported_text(item.caption),
        captured_on=item.captured_on,
        captured_at=item.captured_at,
        capture_text=imported_text(item.capture_text)[:64],
        published_at=item.published_at,
        latitude=item.latitude,
        longitude=item.longitude,
    )
    return result


def outside_window(day, start, end):
    return day is not None and (
        (start is not None and day < start) or (end is not None and day > end)
    )


def source_day(run, item):
    if run.source == ImportRun.Source.INSTAGRAM:
        return item.published_at.date() if item.published_at else None
    return item.captured_on


def ingest_item(run, item, start, end, *, repair_media=False):
    if item.skipped:
        return record(run, item, ImportItem.Result.SKIPPED, item.issue)
    if item.open_file is None:
        return record(run, item, ImportItem.Result.FAILED, item.issue)
    if run.source == ImportRun.Source.INSTAGRAM and outside_window(source_day(run, item), start, end):
        return record(run, item, ImportItem.Result.SKIPPED, "Outside the date window.")

    try:
        content, checksum = copy_source(item.open_file)
        with content:
            photo = Photo.objects.filter(sha256=checksum).first()
            thumbnail_key, display_key = media_keys(checksum)
            clip_key = video_key(checksum) if item.is_video else ""
            if photo and (photo.thumbnail_key, photo.display_key, photo.video_key) != (
                thumbnail_key, display_key, clip_key,
            ):
                raise SourceError("The photo storage keys do not match the original.")
            existing = (photo.width, photo.height) if photo else None
            if item.is_video:
                width, height = write_video(
                    content, checksum, thumbnail_key, display_key,
                    existing_size=existing, repair=repair_media,
                )
            else:
                with open_image(content) as image:
                    item = with_file_metadata(
                        item, image, use_matching_local_date=run.source == ImportRun.Source.TAKEOUT
                    )
                    if outside_window(source_day(run, item), start, end):
                        return record(run, item, ImportItem.Result.SKIPPED, "Outside the date window.")
                    width, height = write_media(
                        image, thumbnail_key, display_key,
                        existing_size=existing, repair=repair_media,
                    )
            if source_day(run, item) is None and (start is not None or end is not None):
                item = replace(item, issue=item.issue or "No date to check against the window.")
    except SourceError as error:
        return record(run, item, ImportItem.Result.FAILED, str(error))
    except (
        OSError,
        RuntimeError,
        SuspiciousFileOperation,
        ValueError,
        SyntaxError,
        BadZipFile,
        NotImplementedError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ):
        kind = "Video" if item.is_video else "Photo"
        return record(run, item, ImportItem.Result.FAILED, f"{kind} could not be read or saved.")

    with transaction.atomic():
        if photo is not None:
            issue = item.issue
            if photo.visit_id and photo.visit.trip_id != run.trip_id:
                issue = "This photo is already assigned to another trip."
            return record(run, item, ImportItem.Result.REUSED, issue, photo)
        photo = Photo.objects.create(
            sha256=checksum,
            caption=imported_text(item.caption),
            captured_on=item.captured_on,
            captured_at=item.captured_at,
            width=width,
            height=height,
            thumbnail_key=thumbnail_key,
            display_key=display_key,
            video_key=clip_key,
        )
        return record(run, item, ImportItem.Result.IMPORTED, item.issue, photo)


def import_photos(source, trip, items, start=None, end=None, *, repair_media=False):
    with import_lock():
        ImportRun.objects.filter(status=ImportRun.Status.RUNNING).update(
            status=ImportRun.Status.INTERRUPTED, finished_at=timezone.now()
        )
        run = ImportRun.objects.create(source=source, trip=trip)
        status = ImportRun.Status.INTERRUPTED
        try:
            counts = Counter(
                ingest_item(run, item, start, end, repair_media=repair_media) for item in items
            )
            status = ImportRun.Status.COMPLETED
        finally:
            run.status = status
            run.finished_at = timezone.now()
            run.save(update_fields=["status", "finished_at"])
        return run, counts
