from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory

from django.core.management import CommandError, call_command
from django.test import TestCase
from PIL import Image

from catalog.media import copy_size
from catalog.models import Photo


class CheckMediaTests(TestCase):
    def setUp(self):
        temporary = self.enterContext(TemporaryDirectory())
        self.root = Path(temporary)
        self.enterContext(self.settings(MEDIA_ROOT=self.root))
        self.photo = Photo.objects.create(
            sha256="a" * 64,
            width=16,
            height=12,
            thumbnail_key="thumbnail.webp",
            display_key="display.webp",
        )

    def test_valid_copies_pass(self):
        with Image.new("RGB", (16, 12), "green") as image:
            image.save(self.root / self.photo.thumbnail_key)
            image.save(self.root / self.photo.display_key)

        output = StringIO()
        call_command("check_media", stdout=output)

        self.assertIn("Checked 2 photo copies.", output.getvalue())

    def test_reports_corrupt_and_missing_copies(self):
        (self.root / self.photo.thumbnail_key).write_bytes(b"incomplete image")
        errors = StringIO()

        with self.assertRaisesMessage(CommandError, "2 of 2 photo copies need attention."):
            call_command("check_media", stderr=errors)

        self.assertIn(f"Photo {self.photo.pk} thumbnail: Unreadable WebP.", errors.getvalue())
        self.assertIn(f"Photo {self.photo.pk} display: Missing file.", errors.getvalue())

    def test_rejects_wrong_aspect_ratio_even_with_the_correct_long_edge(self):
        with Image.new("RGB", (16, 12), "green") as image:
            image.save(self.root / self.photo.display_key)
        with Image.new("RGB", (16, 9), "green") as image:
            image.save(self.root / self.photo.thumbnail_key)
        errors = StringIO()
        with self.assertRaisesMessage(CommandError, "1 of 2 photo copies need attention."):
            call_command("check_media", stderr=errors)
        self.assertIn("thumbnail: Invalid photo dimensions.", errors.getvalue())

    def test_expected_dimensions_follow_pillow_for_odd_and_narrow_images(self):
        for size in ((801, 401), (401, 801), (800, 401), (401, 800), (1, 1024), (1024, 1)):
            with self.subTest(size=size), Image.new("RGB", size) as image:
                image.thumbnail((400, 400), Image.Resampling.LANCZOS)
                self.assertEqual(copy_size(size, 400), image.size)

    def test_reports_a_thumbnail_in_the_display_slot(self):
        self.photo.width = 800
        self.photo.height = 400
        self.photo.save(update_fields=["width", "height"])
        with Image.new("RGB", (400, 200), "green") as image:
            image.save(self.root / self.photo.thumbnail_key)
            image.save(self.root / self.photo.display_key)
        errors = StringIO()

        with self.assertRaisesMessage(CommandError, "1 of 2 photo copies need attention."):
            call_command("check_media", stderr=errors)

        self.assertIn(f"Photo {self.photo.pk} display: Invalid photo dimensions.", errors.getvalue())

    def test_reports_invalid_paths_without_printing_them(self):
        self.photo.thumbnail_key = "../outside.webp"
        self.photo.save(update_fields=["thumbnail_key"])
        errors = StringIO()

        with self.assertRaises(CommandError):
            call_command("check_media", stderr=errors)

        self.assertIn("thumbnail: Invalid storage path.", errors.getvalue())
        self.assertNotIn("outside.webp", errors.getvalue())
