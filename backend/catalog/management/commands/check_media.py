from django.core.management.base import BaseCommand, CommandError

from catalog.media import DISPLAY_MAX_EDGE, THUMBNAIL_MAX_EDGE, copy_issue, video_issue
from catalog.models import Photo


class Command(BaseCommand):
    help = "Check the catalog's thumbnail, display and video copies."

    def handle(self, *args, **options):
        photos = Photo.objects.order_by("pk").only(
            "width", "height", "thumbnail_key", "display_key", "video_key", "sha256"
        )
        checked = issues = 0
        label = "photo"
        for photo in photos.iterator():
            size = (photo.width, photo.height)
            checks = {
                "thumbnail": copy_issue(photo.thumbnail_key, size, THUMBNAIL_MAX_EDGE),
                "display": copy_issue(photo.display_key, size, DISPLAY_MAX_EDGE),
            }
            if photo.video_key:
                label = "media"
                checks["video"] = video_issue(photo.video_key, photo.sha256)
            for variant, issue in checks.items():
                checked += 1
                if issue:
                    issues += 1
                    self.stderr.write(f"Photo {photo.pk} {variant}: {issue}")

        if issues:
            raise CommandError(f"{issues} of {checked} {label} copies need attention.")
        self.stdout.write(f"Checked {checked} {label} copies.")
