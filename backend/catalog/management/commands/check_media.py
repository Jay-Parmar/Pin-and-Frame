from stat import S_ISREG

from django.core.exceptions import SuspiciousFileOperation
from django.core.management.base import BaseCommand, CommandError
from PIL import Image

from catalog.media import DISPLAY_MAX_EDGE, THUMBNAIL_MAX_EDGE, photo_path
from catalog.models import Photo


MAX_COPY_BYTES = 32 * 1024 * 1024


def copy_issue(key, expected_edge):
    try:
        path = photo_path(key)
    except (SuspiciousFileOperation, OSError, RuntimeError):
        return "Invalid storage path."

    try:
        info = path.stat()
        if not S_ISREG(info.st_mode) or info.st_size > MAX_COPY_BYTES:
            return "Invalid photo copy."
        with Image.open(path, formats=["WEBP"]) as image:
            if max(image.size) != expected_edge:
                return "Invalid photo dimensions."
            image.load()
    except FileNotFoundError:
        return "Missing file."
    except (OSError, ValueError, Image.DecompressionBombError):
        return "Unreadable WebP."
    return None


class Command(BaseCommand):
    help = "Check the catalog's thumbnail and display copies."

    def handle(self, *args, **options):
        photos = Photo.objects.order_by("pk").values_list(
            "pk", "width", "height", "thumbnail_key", "display_key"
        )
        checked = issues = 0
        for photo_id, width, height, thumbnail, display in photos.iterator():
            original_edge = max(width, height)
            copies = (
                ("thumbnail", thumbnail, THUMBNAIL_MAX_EDGE),
                ("display", display, DISPLAY_MAX_EDGE),
            )
            for variant, key, max_edge in copies:
                checked += 1
                issue = copy_issue(key, min(original_edge, max_edge))
                if issue:
                    issues += 1
                    self.stderr.write(f"Photo {photo_id} {variant}: {issue}")

        if issues:
            raise CommandError(f"{issues} of {checked} photo copies need attention.")
        self.stdout.write(f"Checked {checked} photo copies.")
