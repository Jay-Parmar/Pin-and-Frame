import json
from datetime import date
from hashlib import sha256
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase
from PIL import Image

from catalog.models import Photo, Trip
from imports.models import ImportItem, ImportRun
from imports.sources import SourceError


class VideoImportTests(TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.storage = root / "copies"
        self.enterContext(self.settings(MEDIA_ROOT=self.storage))
        self.source = root / "export"
        self.source.mkdir()
        self.trip = Trip.objects.create(
            title="Test trip", start_date=date(2025, 1, 1), end_date=date(2025, 1, 2)
        )
        self.data = b"\x00\x00\x00\x18ftypmp42" + bytes(20)
        (self.source / "trip.mp4").write_bytes(self.data)
        self.stories("trip.mp4")

    def stories(self, *names):
        rows = [{"uri": name, "title": "Sunset", "creation_timestamp": 1735689600} for name in names]
        (self.source / "stories.json").write_text(json.dumps({"ig_stories": rows}), encoding="utf8")

    def ingest(self, **options):
        with patch("imports.management.commands.import_photos.ffmpeg_path"):
            call_command(
                "import_photos", str(self.source), source="instagram", trip=self.trip.id,
                include_videos=True, stdout=StringIO(), **options,
            )
        return ImportRun.objects.first()

    @patch("imports.video.poster_frame", side_effect=lambda _: Image.new("RGB", (480, 640), "blue"))
    def test_import_reuse_and_repair_keep_the_original_and_owner_edits(self, poster):
        run = self.ingest()
        photo = Photo.objects.get()
        self.assertEqual(run.items.get().photo, photo)
        self.assertEqual(photo.sha256, sha256(self.data).hexdigest())
        self.assertEqual(photo.state, "pending")
        self.assertEqual((photo.width, photo.height), (480, 640))
        self.assertEqual(photo.caption, "Sunset")
        path = self.storage / photo.video_key
        self.assertEqual(path.read_bytes(), self.data)
        photo.caption = "Changed"
        photo.favorite = True
        photo.save()
        self.assertEqual(self.ingest().items.get().result, ImportItem.Result.REUSED)
        poster.assert_called_once()
        path.write_bytes(b"damaged")
        self.ingest(repair_media=True)
        self.assertEqual(path.read_bytes(), self.data)
        self.assertEqual((self.source / "trip.mp4").read_bytes(), self.data)
        path.unlink()
        self.ingest()
        self.assertEqual(path.read_bytes(), self.data)
        self.assertEqual(Photo.objects.count(), 1)
        photo.refresh_from_db()
        self.assertEqual(photo.caption, "Changed")
        self.assertTrue(photo.favorite)
        call_command("check_media", stdout=StringIO())

    @patch("imports.video.poster_frame", side_effect=SourceError("Cannot decode video."))
    def test_failed_video_cleans_up_and_does_not_hide_next_photo(self, poster):
        with Image.new("RGB", (80, 60), "yellow") as image:
            image.save(self.source / "next.jpg")
        self.stories("trip.mp4", "next.jpg")
        run = self.ingest()
        self.assertEqual(list(run.items.values_list("result", flat=True)), ["failed", "imported"])
        self.assertFalse(Photo.objects.get().video_key)
        self.assertFalse(list(self.storage.rglob("*.mp4")))

    @patch("imports.video.poster_frame")
    def test_date_filter_precedes_video_decode(self, poster):
        run = self.ingest(from_date=date(2025, 1, 2))
        self.assertEqual(run.items.get().result, "skipped")
        poster.assert_not_called()

    @patch("imports.video.shutil.which", return_value=None)
    def test_missing_decoder_stops_before_creating_a_batch(self, which):
        with self.assertRaisesRegex(CommandError, "FFmpeg"):
            call_command(
                "import_photos", str(self.source), source="instagram", trip=self.trip.id,
                include_videos=True, stdout=StringIO(),
            )
        self.assertFalse(ImportRun.objects.exists())
