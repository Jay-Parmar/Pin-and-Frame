from datetime import date
from hashlib import sha256
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import CommandError, call_command
from django.test import TestCase
from PIL import Image
from rest_framework.test import APIClient

from catalog.media import video_key
from catalog.models import Photo, Place, Trip, Visit
from imports.models import ImportItem, ImportRun


class VideoTests(TestCase):
    # Synthetic binary data spanning several streaming chunks.
    data = bytes(range(256)) * 600

    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_superuser("owner")
        checksum = sha256(cls.data).hexdigest()
        cls.photo = Photo.objects.create(
            sha256=checksum, width=16, height=12,
            thumbnail_key="thumbnail.webp", display_key="display.webp",
            video_key=video_key(checksum),
        )
        cls.url = f"/api/v1/photos/{cls.photo.id}/video/"

    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(self.settings(MEDIA_ROOT=self.root))
        self.video = self.root / self.photo.video_key
        self.video.parent.mkdir(parents=True)
        self.video.write_bytes(self.data)
        self.api = APIClient()
        self.api.force_authenticate(self.owner)

    def test_only_owner_can_read_or_seek_pending_video(self):
        self.assertEqual(self.client.get(self.url, HTTP_ACCEPT="video/mp4").status_code, 403)
        self.assertEqual(self.client.head(self.url).status_code, 403)
        self.api.force_authenticate(get_user_model().objects.create_user("visitor"))
        self.assertEqual(self.api.get(self.url, HTTP_RANGE="bytes=0-1").status_code, 403)
        self.api.force_authenticate(self.owner)
        response = self.api.get(self.url, HTTP_ACCEPT="video/mp4")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "video/mp4")
        self.assertEqual(response["Content-Length"], str(len(self.data)))
        self.assertEqual(response["Accept-Ranges"], "bytes")
        self.assertIn("no-store", response["Cache-Control"])
        self.assertIn("private", response["Cache-Control"])
        self.assertEqual(response["Cross-Origin-Resource-Policy"], "same-origin")
        self.assertEqual(b"".join(response.streaming_content), self.data)

        head = self.api.head(self.url)
        self.assertEqual(head.status_code, 200)
        self.assertEqual(head["Content-Length"], str(len(self.data)))
        self.assertEqual(head["Accept-Ranges"], "bytes")
        self.assertEqual(head.content, b"")

    def test_video_ranges_include_only_the_requested_bytes(self):
        size = len(self.data)
        for header, start, end in (
            ("bytes=0-0", 0, 0),
            ("bytes=100-131200", 100, 131200),
            ("bytes=100000-", 100000, size - 1),
            ("bytes=143000-999999", 143000, size - 1),
            ("bytes=-43", size - 43, size - 1),
            ("bytes=-999999", 0, size - 1),
        ):
            with self.subTest(header=header):
                response = self.api.get(self.url, HTTP_RANGE=header)
                self.assertEqual(response.status_code, 206)
                self.assertEqual(response["Content-Range"], f"bytes {start}-{end}/{size}")
                self.assertEqual(response["Content-Length"], str(end - start + 1))
                self.assertEqual(response["Content-Type"], "video/mp4")
                self.assertIn("no-store", response["Cache-Control"])
                self.assertEqual(b"".join(response.streaming_content), self.data[start:end + 1])

    def test_invalid_or_unsatisfiable_ranges_return_the_length(self):
        size = len(self.data)
        for header in (f"bytes={size}-", "bytes=-0", "bytes=3-2", "bytes=-", "bytes=0-1,3-4"):
            with self.subTest(header=header):
                response = self.api.get(self.url, HTTP_RANGE=header)
                self.assertEqual(response.status_code, 416)
                self.assertEqual(response["Content-Range"], f"bytes */{size}")
                self.assertEqual(response.content, b"")

    def test_missing_misdirected_or_outside_video_is_not_served(self):
        with patch.object(Path, "is_symlink", return_value=True):
            self.assertEqual(self.api.get(self.url).status_code, 404)
        self.video.unlink()
        self.assertEqual(self.api.head(self.url).status_code, 404)
        (self.root / "other.mp4").write_bytes(b"unrelated")
        for key in ("", "other.mp4", "../outside.mp4"):
            with self.subTest(key=key):
                Photo.objects.filter(pk=self.photo.pk).update(video_key=key)
                self.assertEqual(self.api.get(self.url).status_code, 404)

    def test_review_and_approved_gallery_receive_only_public_media_urls(self):
        day = date(2026, 1, 2)
        trip = Trip.objects.create(title="Coast", start_date=day, end_date=day)
        place = Place.objects.create(name="Bay", latitude=1, longitude=2)
        stop = Visit.objects.create(trip=trip, place=place, position=1, visited_on=day)
        run = ImportRun.objects.create(trip=trip, source="instagram")
        ImportItem.objects.create(run=run, photo=self.photo, name="clip.mp4", result="imported")
        review = self.api.get(f"/api/v1/imports/{run.pk}/items/").json()["results"][0]["photo"]
        self.assertEqual(review["video_url"], self.url)
        self.assertNotIn("video_key", review)
        self.assertEqual(self.api.get("/api/v1/photos/").json()["count"], 0)
        Photo.objects.filter(pk=self.photo.pk).update(visit=stop, state="approved")
        for path in ("/api/v1/photos/", f"/api/v1/places/{place.pk}/photos/"):
            photo = self.api.get(path).json()["results"][0]
            self.assertEqual(photo["video_url"], self.url)
            self.assertNotIn("video_key", photo)
            self.assertNotIn("sha256", photo)
        Photo.objects.filter(pk=self.photo.pk).update(video_key="")
        self.assertIsNone(self.api.get("/api/v1/photos/").json()["results"][0]["video_url"])

    def test_check_media_verifies_both_posters_and_the_video_digest(self):
        with Image.new("RGB", (16, 12), "green") as image:
            image.save(self.root / self.photo.thumbnail_key)
            image.save(self.root / self.photo.display_key)
        output = StringIO()
        call_command("check_media", stdout=output)
        self.assertIn("Checked 3 media copies.", output.getvalue())
        self.video.write_bytes(self.data[::-1])
        errors = StringIO()
        with self.assertRaisesMessage(CommandError, "1 of 3"):
            call_command("check_media", stderr=errors)
        self.assertIn("video: Video checksum mismatch.", errors.getvalue())
        self.assertNotIn(self.photo.video_key, errors.getvalue())
        self.video.unlink()
        (self.root / self.photo.display_key).unlink()
        errors = StringIO()
        with self.assertRaisesMessage(CommandError, "2 of 3"):
            call_command("check_media", stderr=errors)
        self.assertIn("video: Missing file.", errors.getvalue())
        self.assertIn("display: Missing file.", errors.getvalue())
