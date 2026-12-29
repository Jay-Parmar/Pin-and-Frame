import json
import zlib
from datetime import date, datetime, timezone
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipExtFile, ZipFile

from django.core.management import CommandError, call_command
from django.test import TestCase
from PIL import ExifTags, Image

from catalog.models import Photo, Place, Trip, Visit
from imports.media import write_variant
from imports.models import ImportItem, ImportRun


class DeviceImportTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.source = root / "source"
        self.source.mkdir()
        self.media = root / "media"
        self.enterContext(self.settings(MEDIA_ROOT=self.media))
        self.trip = Trip.objects.create(
            title="Sample trip", start_date=date(2025, 5, 2), end_date=date(2025, 5, 4)
        )

    def import_source(self, source="device", **options):
        call_command(
            "import_photos",
            str(self.source),
            source=source,
            trip=self.trip.pk,
            stdout=StringIO(),
            **options,
        )
        return ImportRun.objects.first()

    def write_photo(self, name="sample.jpg"):
        exif = Image.Exif()
        exif[274] = 6
        exif[36867] = "2025:05:03 11:00:00"
        with Image.new("RGB", (800, 400), "orange") as image:
            image.save(self.source / name, exif=exif)

    def test_reimport_preserves_review_and_strips_exif(self):
        self.write_photo()
        run = self.import_source()
        photo = Photo.objects.get()
        self.assertEqual(run.items.get().result, ImportItem.Result.IMPORTED)
        self.assertEqual(photo.captured_on, date(2025, 5, 3))
        self.assertIsNone(photo.captured_at)
        self.assertEqual((photo.width, photo.height), (400, 800))
        with Image.open(self.media / photo.thumbnail_key) as thumbnail:
            self.assertEqual(thumbnail.size, (200, 400))
            self.assertFalse(thumbnail.getexif())

        place = Place.objects.create(name="Sample stop", latitude=0, longitude=1)
        visit = Visit.objects.create(
            trip=self.trip, place=place, visited_on=date(2025, 5, 3), position=1
        )
        photo.visit = visit
        photo.state = Photo.State.APPROVED
        photo.captured_on = date(2025, 5, 2)
        photo.caption = "Edited after import"
        photo.favorite = True
        photo.save(update_fields=["visit", "state", "captured_on", "caption", "favorite"])
        rerun = self.import_source()
        photo.refresh_from_db()
        self.assertEqual(rerun.items.get().result, ImportItem.Result.REUSED)
        self.assertEqual(photo.visit, visit)
        self.assertEqual(photo.captured_on, date(2025, 5, 2))
        self.assertEqual(photo.caption, "Edited after import")
        self.assertTrue(photo.favorite)
        self.assertEqual(Photo.objects.count(), 1)

    def test_source_cannot_include_generated_copies(self):
        self.write_photo()
        self.import_source()
        for source in (self.media.parent, self.media, (self.media / Photo.objects.get().thumbnail_key).parent):
            with self.subTest(source=source), self.assertRaisesMessage(CommandError, "generated photo folder"):
                call_command("import_photos", str(source), source="device", trip=self.trip.pk)
        self.assertEqual(ImportRun.objects.count(), 1)

    def test_repair_rebuilds_only_damaged_variants_and_preserves_review(self):
        self.write_photo()
        original = (self.source / "sample.jpg").read_bytes()
        photo = self.import_source().items.get().photo
        photo.caption = "Owner correction"
        photo.favorite = True
        photo.captured_on = self.trip.start_date
        photo.visit = Visit.objects.create(
            trip=self.trip, place=Place.objects.create(name="Stop", latitude=0, longitude=1),
            visited_on=self.trip.start_date, position=1,
        )
        photo.state = Photo.State.APPROVED
        photo.save()
        thumbnail = self.media / photo.thumbnail_key
        display = self.media / photo.display_key
        thumbnail.write_bytes(b"broken")
        self.assertEqual(self.import_source().items.get().result, ImportItem.Result.REUSED)
        self.assertEqual(thumbnail.read_bytes(), b"broken")
        excluded = self.import_source(repair_media=True, from_date=self.trip.end_date)
        self.assertEqual(excluded.items.get().result, ImportItem.Result.SKIPPED)
        self.assertEqual(thumbnail.read_bytes(), b"broken")

        with patch("imports.media.write_variant", wraps=write_variant) as write:
            call_command(
                "import_photos", "--source", "device", "--trip", str(self.trip.pk),
                "--repair-media", str(self.source), stdout=StringIO(),
            )
            self.assertEqual([call.args[1] for call in write.call_args_list], [photo.thumbnail_key])
        item = ImportRun.objects.first().items.get()
        self.assertEqual(item.result, ImportItem.Result.REUSED)
        restored = item.photo
        self.assertEqual(restored.pk, photo.pk)
        self.assertEqual(restored.visit_id, photo.visit_id)
        self.assertEqual(restored.state, Photo.State.APPROVED)
        self.assertEqual(restored.captured_on, self.trip.start_date)
        self.assertEqual(restored.caption, photo.caption)
        self.assertTrue(restored.favorite)
        call_command("check_media", stdout=StringIO())

        with Image.new("RGB", (300, 800), "red") as image:
            image.save(display)
        with patch("imports.media.write_variant", wraps=write_variant) as write:
            self.import_source(repair_media=True)
            self.import_source(repair_media=True)
            self.assertEqual([call.args[1] for call in write.call_args_list], [photo.display_key])
        call_command("check_media", stdout=StringIO())
        self.assertEqual((self.source / "sample.jpg").read_bytes(), original)
        self.assertEqual(Photo.objects.count(), 1)

    def test_default_reimport_restores_missing_copy_without_rewriting_the_other(self):
        self.write_photo()
        photo = self.import_source().items.get().photo
        (self.media / photo.thumbnail_key).unlink()
        with patch("imports.media.write_variant", wraps=write_variant) as write:
            item = self.import_source().items.get()
            self.assertEqual([call.args[1] for call in write.call_args_list], [photo.thumbnail_key])
        self.assertEqual(item.result, ImportItem.Result.REUSED)
        self.assertEqual(item.photo, photo)
        call_command("check_media", stdout=StringIO())

    def test_repair_failure_leaves_previous_file_in_place_and_can_be_retried(self):
        self.write_photo()
        photo = self.import_source().items.get().photo
        display = self.media / photo.display_key
        display.write_bytes(b"corrupt")
        files = set(display.parent.iterdir())
        with patch("imports.media.os.replace", side_effect=OSError("Interrupted")):
            item = self.import_source(repair_media=True).items.get()
        self.assertEqual(item.result, ImportItem.Result.FAILED)
        self.assertEqual(display.read_bytes(), b"corrupt")
        self.assertEqual(set(display.parent.iterdir()), files)
        self.assertEqual(self.import_source(repair_media=True).items.get().photo, photo)
        call_command("check_media", stdout=StringIO())

    def test_repair_will_not_overwrite_an_unrelated_storage_key(self):
        self.write_photo()
        photo = self.import_source().items.get().photo
        photo.display_key = "other.webp"
        photo.save(update_fields=["display_key"])
        other = self.media / photo.display_key
        other.write_bytes(b"unrelated")
        item = self.import_source(repair_media=True).items.get()
        self.assertEqual(item.result, ImportItem.Result.FAILED)
        self.assertEqual(other.read_bytes(), b"unrelated")

    def test_device_counts_videos_as_skipped_without_reading_them(self):
        self.write_photo()
        (self.source / "clip.MP4").touch()
        (self.source / "notes.txt").touch()
        (self.source / "folder.mov").mkdir()
        run = self.import_source()
        self.assertEqual(run.items.count(), 2)
        clip = run.items.get(name="clip.MP4")
        self.assertEqual(clip.result, ImportItem.Result.SKIPPED)
        self.assertIsNone(clip.photo_id)

    def test_malformed_image_does_not_stop_batch(self):
        self.write_photo()
        (self.source / "invalid.jpg").write_bytes(b"invalid")
        run = self.import_source()
        self.assertEqual(run.status, ImportRun.Status.COMPLETED)
        self.assertEqual(
            set(run.items.values_list("result", flat=True)),
            {ImportItem.Result.IMPORTED, ImportItem.Result.FAILED},
        )

    def test_invalid_caption_characters_do_not_abort_the_batch(self):
        self.write_photo()
        manifest = [{"media": [{"uri": "sample.jpg", "title": "café\x00\ud800"}]}]
        (self.source / "posts.json").write_text(json.dumps(manifest), encoding="utf-8")

        run = self.import_source(source="instagram")
        item = run.items.get()
        self.assertEqual(item.result, ImportItem.Result.IMPORTED)
        self.assertEqual(item.caption, "café?")
        self.assertEqual(item.photo.caption, "café?")

    def test_damaged_zip_entries_do_not_interrupt_remaining_photos(self):
        self.write_photo()
        source = self.source / "export.zip"
        manifest = [{"media": [{"uri": "bad.jpg"}, {"uri": "sample.jpg"}]}]
        with ZipFile(source, "w") as archive:
            archive.writestr("posts.json", "[]")
            archive.writestr("posts_1.json", json.dumps(manifest))
            archive.writestr("bad.jpg", b"invalid")
            archive.write(self.source / "sample.jpg", "sample.jpg")
        self.source = source
        read = ZipExtFile.read

        def read_member(member, size=-1):
            if member.name in {"posts.json", "bad.jpg"}:
                raise zlib.error("Corrupt compressed data")
            return read(member, size)

        with patch.object(ZipExtFile, "read", read_member):
            run = self.import_source(source="instagram")
        self.assertEqual(run.status, ImportRun.Status.COMPLETED)
        self.assertEqual(run.items.filter(result=ImportItem.Result.FAILED).count(), 2)
        self.assertEqual(run.items.get(name="sample.jpg").result, ImportItem.Result.IMPORTED)

    def test_imports_a_heic_original(self):
        exif = Image.Exif()
        exif[36867] = "2025:05:03 11:00:00"
        with Image.new("RGB", (320, 240), "green") as image:
            image.save(self.source / "sample.heic", format="HEIF", exif=exif)

        run = self.import_source()
        item = run.items.get()
        self.assertEqual(item.result, ImportItem.Result.IMPORTED)
        self.assertEqual(item.photo.captured_on, date(2025, 5, 3))
        with Image.open(self.media / item.photo.display_key) as display:
            self.assertEqual(display.format, "WEBP")
            self.assertEqual(display.size, (320, 240))
            self.assertFalse(display.getexif())

    def test_date_window_skips_known_dates_and_keeps_missing_dates_for_review(self):
        self.write_photo()
        with Image.new("RGB", (200, 100), "blue") as image:
            image.save(self.source / "undated.jpg")
        run = self.import_source(from_date=date(2025, 5, 4))
        self.assertEqual(run.items.get(name="sample.jpg").result, ImportItem.Result.SKIPPED)
        undated = run.items.get(name="undated.jpg")
        self.assertEqual(undated.result, ImportItem.Result.IMPORTED)
        self.assertIn("No date", undated.issue)

    def test_bad_gps_does_not_discard_capture_date_or_bypass_date_window(self):
        for name, gps in (
            ("broken.jpg", {1: "N", 2: 1, 3: "E", 4: (2, 0, 0)}),
            ("swapped.jpg", {1: "E", 2: (1, 0, 0), 3: "S", 4: (2, 0, 0)}),
        ):
            exif = Image.Exif()
            exif[ExifTags.Base.DateTimeOriginal] = "2025:05:03 11:00:00"
            exif[ExifTags.IFD.GPSInfo] = gps
            with Image.new("RGB", (40, 30), "yellow") as image:
                image.save(self.source / name, exif=exif)
        run = self.import_source(from_date=date(2025, 5, 4))
        self.assertEqual(run.items.count(), 2)
        for item in run.items.all():
            self.assertEqual(item.result, ImportItem.Result.SKIPPED)
            self.assertEqual(item.captured_on, date(2025, 5, 3))
            self.assertIsNone(item.latitude)
            self.assertIsNone(item.longitude)

    def test_digitized_time_uses_its_own_offset_and_preserves_near_zero_gps(self):
        exif = Image.Exif()
        exif[ExifTags.Base.DateTimeDigitized] = "2025:05:03 01:00:00"
        exif[ExifTags.Base.OffsetTimeOriginal] = "-03:00"
        exif[ExifTags.Base.OffsetTimeDigitized] = "+05:30"
        exif[ExifTags.IFD.GPSInfo] = {1: "S", 2: (0, 1, 0), 3: "E", 4: (0, 0, 0)}
        with Image.new("RGB", (40, 30), "yellow") as image:
            image.save(self.source / "sample.jpg", exif=exif)
        item = self.import_source().items.get()
        self.assertEqual(item.captured_on, date(2025, 5, 3))
        self.assertEqual(item.captured_at, datetime(2025, 5, 2, 19, 30, tzinfo=timezone.utc))
        self.assertAlmostEqual(item.latitude, -1 / 60)
        self.assertEqual(item.longitude, 0)

    def test_invalid_original_time_falls_back_to_digitized_date_before_filtering(self):
        exif = Image.Exif()
        exif[ExifTags.Base.DateTimeOriginal] = "0000:00:00 00:00:00"
        exif[ExifTags.Base.OffsetTimeOriginal] = "-03:00"
        exif[ExifTags.Base.DateTimeDigitized] = "2025:05:03 01:00:00"
        exif[ExifTags.Base.OffsetTimeDigitized] = "+05:30"
        with Image.new("RGB", (40, 30), "purple") as image:
            image.save(self.source / "sample.jpg", exif=exif)
        item = self.import_source(from_date=date(2025, 5, 4)).items.get()
        self.assertEqual(item.result, ImportItem.Result.SKIPPED)
        self.assertEqual(item.captured_on, date(2025, 5, 3))
        self.assertEqual(item.captured_at, datetime(2025, 5, 2, 19, 30, tzinfo=timezone.utc))
        self.assertEqual(item.capture_text, "2025:05:03 01:00:00")

    def test_rerun_recovers_partial_media_write(self):
        self.write_photo()
        previous = ImportRun.objects.create(source="device", trip=self.trip)

        def fail_display(image, key, max_size, quality):
            if key.endswith("/display.webp"):
                raise OSError("Write interrupted")
            write_variant(image, key, max_size, quality)

        with patch("imports.media.write_variant", side_effect=fail_display):
            run = self.import_source()
        self.assertEqual(run.items.get().result, ImportItem.Result.FAILED)
        self.assertFalse(Photo.objects.exists())
        previous.refresh_from_db()
        self.assertEqual(previous.status, ImportRun.Status.INTERRUPTED)

        self.import_source()
        photo = Photo.objects.get()
        self.assertTrue((self.media / photo.display_key).is_file())
        self.assertTrue((self.media / photo.thumbnail_key).is_file())

    def test_takeout_window_uses_local_date_when_exif_matches_the_sidecar_instant(self):
        local_day = date(2025, 5, 3)
        captured = datetime(2025, 5, 2, 19, 30, tzinfo=timezone.utc)
        exif = Image.Exif()
        exif[36867] = "2025:05:03 01:00:00"
        exif[36881] = "+05:30"
        with Image.new("RGB", (200, 100), "purple") as image:
            image.save(self.source / "local.jpg", exif=exif)
        sidecar = self.source / "local.jpg.supplemental-metadata.json"
        sidecar.write_text(
            json.dumps({"title": "local.jpg", "photoTakenTime": {"timestamp": str(captured.timestamp())}}),
            encoding="utf-8",
        )

        run = self.import_source(source="takeout", from_date=local_day, to_date=local_day)
        photo = run.items.get().photo
        self.assertEqual(photo.captured_on, local_day)
        self.assertEqual(photo.captured_at, captured)

        captured = captured.replace(day=1)
        sidecar.write_text(
            json.dumps({"title": "local.jpg", "photoTakenTime": {"timestamp": str(captured.timestamp())}}),
            encoding="utf-8",
        )
        corrected = self.import_source(source="takeout", from_date=local_day)
        self.assertEqual(corrected.items.get().result, ImportItem.Result.SKIPPED)
