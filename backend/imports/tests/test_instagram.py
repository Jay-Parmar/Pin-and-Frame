import json
from datetime import date, datetime, timedelta, timezone
from io import BytesIO, StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from zipfile import ZipFile

from django.core.management import call_command
from django.test import TestCase as DatabaseTestCase
from django.utils import timezone as django_timezone
from PIL import Image

from catalog.models import Photo, Trip
from imports.instagram import instagram_items
from imports.models import ImportItem, ImportRun
from imports.sources import SourceError


class InstagramTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()

    def test_reads_both_manifest_names_and_streams_media(self):
        source = self.root / "sample.zip"
        with ZipFile(source, "w") as archive:
            archive.writestr(
                "your_instagram_activity/media/posts.json",
                json.dumps([{
                    "creation_timestamp": 1735689600,
                    "title": "Synthetic caption",
                    "media": [
                        {
                            "uri": "media/posts/sample.webp",
                            "media_metadata": {
                                "photo_metadata": {
                                    "exif_data": [{
                                        "latitude": 0,
                                        "longitude": 1,
                                        "date_time_original": "2024:10:01 11:00:00",
                                    }],
                                },
                            },
                        },
                        {"uri": "media/posts/sample.mp4"},
                    ],
                }]),
            )
            archive.writestr(
                "your_instagram_activity/media/posts_1.json",
                json.dumps([{"media": [{"uri": "media/posts/other.heic"}]}]),
            )
            archive.writestr("media/posts/sample.webp", b"first")
            archive.writestr("media/posts/other.heic", b"second")

        items = instagram_items(source)
        first = next(items)
        self.assertEqual(first.name, "sample.webp")
        self.assertEqual(first.caption, "Synthetic caption")
        self.assertEqual(first.published_at, datetime(2025, 1, 1, tzinfo=timezone.utc))
        self.assertEqual(first.captured_on, date(2024, 10, 1))
        self.assertIsNone(first.captured_at)
        self.assertEqual((first.latitude, first.longitude), (0, 1))
        with first.open_file() as file:
            self.assertEqual(file.read(), b"first")
        self.assertTrue(next(items).skipped)
        other = next(items)
        with other.open_file() as file:
            self.assertEqual(file.read(), b"second")
        self.assertIsNone(other.captured_on)
        self.assertEqual(list(items), [])

    def test_rejects_media_paths_outside_the_export(self):
        source = self.root / "sample.zip"
        with ZipFile(source, "w") as archive:
            archive.writestr(
                "posts.json",
                json.dumps([{"media": [{"uri": "../sample.jpg"}, {"uri": "C:/sample.jpg"}]}]),
            )
        items = list(instagram_items(source))
        self.assertEqual(len(items), 2)
        self.assertTrue(all(item.open_file is None for item in items))

    def test_imports_an_extracted_folder(self):
        path = self.root / "posts.json"
        path.write_text(json.dumps([{"media": [{"uri": "sample.jpg"}]}]), encoding="utf-8")
        (self.root / "sample.jpg").write_bytes(b"sample")
        (item,) = instagram_items(self.root)
        with item.open_file() as file:
            self.assertEqual(file.read(), b"sample")

    def test_malformed_post_keeps_valid_posts_and_rejects_boolean_metadata(self):
        (self.root / "sample.jpg").touch()
        media = {
            "uri": "sample.jpg",
            "creation_timestamp": False,
            "media_metadata": {
                "photo_metadata": {"exif_data": [{"latitude": True, "longitude": 4}]},
            },
        }
        posts = [{"media": "invalid"}, {"media": [media]}]
        (self.root / "posts.json").write_text(json.dumps(posts), encoding="utf-8")

        broken, photo = instagram_items(self.root)
        self.assertIsNone(broken.open_file)
        self.assertIn("media list", broken.issue)
        self.assertIsNotNone(photo.open_file)
        self.assertIsNone(photo.published_at)
        self.assertIsNone(photo.latitude)
        self.assertIsNone(photo.longitude)

    def test_reports_missing_posts_manifest(self):
        with self.assertRaisesRegex(SourceError, "No Instagram posts JSON"):
            list(instagram_items(self.root))

    def test_unreadable_manifest_does_not_interrupt_other_batches(self):
        for name in ("posts.json", "posts_1.json"):
            (self.root / name).write_text("[]", encoding="utf-8")
        (self.root / "sample.jpg").touch()
        next_manifest = [{"media": [{"uri": "sample.jpg"}]}]

        with patch("imports.instagram.json.loads", side_effect=[RecursionError(), next_manifest]):
            broken, photo = instagram_items(self.root)
        self.assertIn("could not be read", broken.issue)
        self.assertIsNone(broken.open_file)
        self.assertEqual(photo.name, "sample.jpg")


class InstagramImportTests(DatabaseTestCase):
    def test_cli_start_date_uses_utc_publication_day_and_keeps_undated_photos(self):
        midnight = datetime(2025, 1, 1, tzinfo=timezone.utc)
        day = midnight.date()
        trip = Trip.objects.create(title="Sample trip", start_date=day, end_date=day)
        photos = [
            ("before.jpg", midnight - timedelta(seconds=1), "red"),
            ("midnight.jpg", midnight, "green"),
            ("undated.jpg", None, "blue"),
        ]
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "Instagram export.zip"
            posts = []
            with ZipFile(source, "w") as archive:
                for name, published_at, color in photos:
                    post = {"media": [{"uri": name}]}
                    if published_at is not None:
                        post["creation_timestamp"] = int(published_at.timestamp())
                    posts.append(post)
                    exif = Image.Exif()
                    if name == "midnight.jpg":
                        exif[36867] = "2024:12:30 12:00:00"
                    with Image.new("RGB", (24, 24), color) as image, BytesIO() as content:
                        image.save(content, format="JPEG", exif=exif)
                        archive.writestr(name, content.getvalue())
                archive.writestr("posts.json", json.dumps(posts))

            local_timezone = timezone(timedelta(hours=5, minutes=30))
            with self.settings(MEDIA_ROOT=root / "media"), django_timezone.override(local_timezone):
                call_command(
                    "import_photos", "--source", "instagram", "--trip", str(trip.pk),
                    "--from-date", day.isoformat(), str(source), stdout=StringIO(),
                )

        run = ImportRun.objects.get(trip=trip)
        items = {item.name: item for item in run.items.select_related("photo")}
        self.assertEqual(
            {name: item.result for name, item in items.items()},
            {
                "before.jpg": ImportItem.Result.SKIPPED,
                "midnight.jpg": ImportItem.Result.IMPORTED,
                "undated.jpg": ImportItem.Result.IMPORTED,
            },
        )
        self.assertIsNone(items["before.jpg"].photo_id)
        self.assertEqual(items["midnight.jpg"].photo.captured_on, date(2024, 12, 30))
        self.assertEqual(items["undated.jpg"].photo.state, Photo.State.PENDING)
        self.assertIn("No date", items["undated.jpg"].issue)
