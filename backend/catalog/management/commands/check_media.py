from django.core.management.base import BaseCommand, CommandError

from catalog.media import DISPLAY_MAX_EDGE, THUMBNAIL_MAX_EDGE, copy_issue
from catalog.models import Photo


class Command(BaseCommand):
    help = "Check the catalog's thumbnail and display copies."

    def handle(self, *args, **options):
        photos = Photo.objects.order_by("pk").values_list(
            "pk", "width", "height", "thumbnail_key", "display_key"
        )
        checked = issues = 0
        for photo_id, width, height, thumbnail, display in photos.iterator():
            copies = (
                ("thumbnail", thumbnail, THUMBNAIL_MAX_EDGE),
                ("display", display, DISPLAY_MAX_EDGE),
            )
            for variant, key, max_edge in copies:
                checked += 1
                issue = copy_issue(key, (width, height), max_edge)
                if issue:
                    issues += 1
                    self.stderr.write(f"Photo {photo_id} {variant}: {issue}")

        if issues:
            raise CommandError(f"{issues} of {checked} photo copies need attention.")
        self.stdout.write(f"Checked {checked} photo copies.")
