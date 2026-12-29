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

    def test_story_photos_and_opt_in_mp4_keep_capture_and_publication_separate(self):
        clip = {
            "uri": "media/stories/clip.MP4",
            "creation_timestamp": 1735689600,
            "title": "Café 🌻".encode().decode("latin-1"),
            "media_metadata": {"video_metadata": {"exif_data": [
                {"date_time_original": "20250109T120000.000Z"},
                {"latitude": 0, "longitude": 3.5},
            ]}},
        }
        still = {
            "uri": "media/stories/still.jpg", "title": "Café",
            "media_metadata": {"photo_metadata": {"exif_data": [
                {"latitude": 4, "longitude": 0},
                {"date_time_original": "2025:01:09 12:00:00"},
            ]}},
        }
        source = self.root / "stories.zip"
        with ZipFile(source, "w") as archive:
            archive.writestr(
                "export/your_instagram_activity/media/stories.json",
                json.dumps({"ig_stories": [clip, still]}),
            )
            archive.writestr("export/" + clip["uri"], b"clip")
            archive.writestr("export/" + still["uri"], b"still")

        skipped, photo = instagram_items(source)
        self.assertTrue(skipped.skipped)
        self.assertIsNone(skipped.open_file)
        self.assertEqual(photo.captured_on, date(2025, 1, 9))
        self.assertIsNone(photo.captured_at)
        self.assertIsNone(photo.published_at)
        self.assertEqual((photo.latitude, photo.longitude), (4, 0))
        self.assertEqual(photo.caption, "Café")
        self.assertFalse(photo.is_video)

        items = instagram_items(source, include_videos=True)
        video = next(items)
        self.assertTrue(video.is_video)
        self.assertFalse(video.skipped)
        self.assertEqual(video.caption, "Café 🌻")
        self.assertEqual(video.capture_text, "20250109T120000.000Z")
        self.assertEqual(video.captured_at, datetime(2025, 1, 9, 12, tzinfo=timezone.utc))
        self.assertEqual(video.published_at, datetime(2025, 1, 1, tzinfo=timezone.utc))
        self.assertEqual((video.latitude, video.longitude), (0, 3.5))
        with video.open_file() as file:
            self.assertEqual(file.read(), b"clip")
        self.assertEqual([item.name for item in items], ["still.jpg"])

    def test_video_placeholders_keep_raw_time_and_leave_capture_and_gps_unknown(self):
        epoch = "19040101T000000.000Z"
        placeholder = {"date_time_original": epoch, "latitude": 0, "longitude": 0}
        stories = []
        for uri, rows in (
            ("empty.mp4", [placeholder]),
            ("dated.mp4", [placeholder, {"date_time_original": "19040101T000001.000Z", "latitude": -1, "longitude": 0}]),
            ("photo.jpg", [placeholder]),
        ):
            key = "video_metadata" if uri.endswith(".mp4") else "photo_metadata"
            stories.append({
                "uri": uri, "creation_timestamp": 1735689600,
                "media_metadata": {key: {"exif_data": rows}},
            })
            (self.root / uri).touch()
        (self.root / "stories.json").write_text(json.dumps({"ig_stories": stories}), encoding="utf-8")

        empty, dated, photo = instagram_items(self.root, include_videos=True)
        self.assertEqual(empty.capture_text, epoch)
        self.assertIsNone(empty.captured_at)
        self.assertIsNone(empty.captured_on)
        self.assertEqual((empty.latitude, empty.longitude), (None, None))
        self.assertEqual(empty.published_at, datetime(2025, 1, 1, tzinfo=timezone.utc))
        self.assertEqual(dated.captured_at, datetime(1904, 1, 1, 0, 0, 1, tzinfo=timezone.utc))
        self.assertEqual((dated.latitude, dated.longitude), (-1, 0))
        self.assertEqual(photo.captured_on, date(1904, 1, 1))
        self.assertEqual((photo.latitude, photo.longitude), (0, 0))

    def test_reels_are_limited_to_supported_media_and_approved_manifests(self):
        folder = self.root / "your_instagram_activity" / "content"
        folder.mkdir(parents=True)
        reel = {"title": "A walk", "media": [{"uri": "reel.mp4"}, {"uri": "other.mov"}]}
        (folder / "reels.json").write_text(json.dumps({"ig_reels_media": [reel]}), encoding="utf-8")
        (self.root / "reel.mp4").write_bytes(b"reel")
        for name in ("profile", "reposts", "messages", "liked_posts", "story_highlights"):
            (folder / (name + ".json")).write_text(
                json.dumps([{"media": [{"uri": name + ".jpg"}]}]), encoding="utf-8"
            )

        video, other = instagram_items(self.root, include_videos=True)
        self.assertTrue(video.is_video)
        self.assertEqual(video.caption, "A walk")
        self.assertIsNone(video.captured_on)
        self.assertIsNone(video.published_at)
        with video.open_file() as file:
            self.assertEqual(file.read(), b"reel")
        self.assertTrue(other.skipped)
        self.assertIsNone(other.open_file)

    def test_carousel_slides_replace_the_cover_and_numbered_posts_take_priority(self):
        def field(uri):
            return {"label": "Media", "media": [{"uri": uri}]}

        posts = [
            {"timestamp": 1735689600, "media": [], "label_values": [
                field("cover.jpg"),
                {"label": "Caption", "value": "Carousel caption"},
                {"dict": [{"dict": [field("first.jpg")]}, {"dict": [field("second.mp4")]}]},
            ]},
            {"media": [], "label_values": [field("single.jpg")]},
        ]
        numbered = [{"title": "Numbered caption", "media": [
            {"uri": "first.jpg", "creation_timestamp": 1735776000}, {"uri": "single.jpg"},
        ]}]
        (self.root / "posts.json").write_text(json.dumps(posts), encoding="utf-8")
        (self.root / "posts_1.json").write_text(json.dumps(numbered), encoding="utf-8")
        for name in ("cover.jpg", "first.jpg", "second.mp4", "single.jpg"):
            (self.root / name).touch()
        items = list(instagram_items(self.root, include_videos=True))
        self.assertEqual([item.name for item in items], ["first.jpg", "second.mp4", "single.jpg"])
        first, second, single = items
        self.assertEqual(first.caption, "Numbered caption")
        self.assertEqual(first.published_at, datetime(2025, 1, 2, tzinfo=timezone.utc))
        self.assertEqual(second.caption, "Carousel caption")
        self.assertEqual(second.published_at, datetime(2025, 1, 1, tzinfo=timezone.utc))
        self.assertTrue(second.is_video)
        self.assertEqual(single.caption, "Numbered caption")

    def test_invalid_story_paths_and_missing_clips_do_not_stop_valid_media(self):
        stories = [{"uri": "../escape.mp4"}, {"uri": "missing.mp4"}, {"uri": "local.jpg"}]
        (self.root / "stories.json").write_text(json.dumps({"ig_stories": stories}), encoding="utf-8")
        (self.root / "local.jpg").touch()
        invalid, missing, valid = instagram_items(self.root, include_videos=True)
        self.assertIn("invalid", invalid.issue)
        self.assertIsNone(invalid.open_file)
        self.assertIn("missing", missing.issue)
        self.assertIsNone(missing.open_file)
        self.assertIsNotNone(valid.open_file)

    def test_duplicate_reel_and_post_keep_caption_and_capture_metadata(self):
        reel = {
            "uri": "clip.mp4", "title": "From the pier",
            "media_metadata": {"video_metadata": {"exif_data": {"date_time_original": "2025:01:02 01:00:00"}}},
        }
        post = {"creation_timestamp": 1735689600, "media": [{"uri": "clip.mp4"}]}
        (self.root / "posts_1.json").write_text(json.dumps([post]), encoding="utf-8")
        (self.root / "reels.json").write_text(
            json.dumps({"ig_reels_media": [{"media": [reel]}]}), encoding="utf-8"
        )
        (self.root / "clip.mp4").touch()
        (item,) = instagram_items(self.root, include_videos=True)
        self.assertEqual(item.caption, "From the pier")
        self.assertEqual(item.captured_on, date(2025, 1, 2))
        self.assertIsNone(item.captured_at)
        self.assertEqual(item.published_at, datetime(2025, 1, 1, tzinfo=timezone.utc))

    def test_oversize_story_manifest_does_not_block_posts(self):
        (self.root / "stories.json").write_text(" " * 101, encoding="utf-8")
        (self.root / "posts.json").write_text('[{"media":[{"uri":"sample.jpg"}]}]', encoding="utf-8")
        (self.root / "sample.jpg").touch()
        with patch("imports.instagram.MAX_MANIFEST_BYTES", 100):
            items = {item.name: item for item in instagram_items(self.root)}
        self.assertIn("exceeds", items["stories.json"].issue)
        self.assertIsNotNone(items["sample.jpg"].open_file)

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
