import json
from datetime import date
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from PIL import Image
from rest_framework.test import APIClient

from catalog.models import Photo, Place, Trip, Visit
from imports.models import ImportItem


class PhotoCaptionTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_superuser("owner")
        day = date(2026, 4, 6)
        trip = Trip.objects.create(title="Sample trip", start_date=day, end_date=day)
        place = Place.objects.create(name="Old quay", latitude=51.5, longitude=0)
        cls.visit = Visit.objects.create(trip=trip, place=place, visited_on=day, position=1)
        cls.photo = Photo.objects.create(
            sha256="a" * 64,
            caption="Original caption",
            visit=cls.visit,
            state=Photo.State.APPROVED,
            width=24,
            height=24,
            thumbnail_key="sample/thumbnail.webp",
            display_key="sample/display.webp",
        )

    def setUp(self):
        self.api = APIClient(enforce_csrf_checks=True)
        self.url = f"/api/v1/photos/{self.photo.id}/caption/"

    def sign_in(self, user):
        self.api.force_login(user)
        self.api.get("/api/v1/session/")
        return self.api.cookies["csrftoken"].value

    def save_caption(self, caption, token, url=None, previous="Original caption"):
        return self.api.patch(
            url or self.url,
            {"caption": caption, "previous_caption": previous},
            format="json",
            HTTP_X_CSRFTOKEN=token,
        )

    def test_caption_requires_the_owner_and_csrf(self):
        self.assertEqual(self.api.patch(self.url, {"caption": "Edit"}, format="json").status_code, 403)
        viewer = get_user_model().objects.create_user("viewer")
        self.assertEqual(self.save_caption("Edit", self.sign_in(viewer)).status_code, 403)
        token = self.sign_in(self.owner)
        self.assertEqual(self.api.patch(self.url, {"caption": "Edit"}, format="json").status_code, 403)
        self.assertEqual(self.save_caption("Edit", token).status_code, 200)

    def test_edits_and_clears_the_caption_without_changing_the_gallery(self):
        token = self.sign_in(self.owner)
        gallery_url = f"/api/v1/places/{self.visit.place_id}/photos/"
        before = self.api.get(gallery_url).json()
        text = "Still water\nEarly morning"
        response = self.save_caption(f"  {text}  ", token)
        self.assertEqual(response.json(), {"caption": text})
        before["results"][0]["caption"] = text
        self.assertEqual(self.api.get(gallery_url).json(), before)
        self.assertEqual(self.save_caption("", token, previous=text).json(), {"caption": ""})
        self.assertEqual(self.save_caption("Late", token, previous=text).status_code, 409)
        unversioned = self.api.patch(
            self.url, {"caption": "Late"}, format="json", HTTP_X_CSRFTOKEN=token
        )
        self.assertEqual(unversioned.status_code, 400)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.caption, "")

    def test_rejects_invalid_captions_and_unapproved_photos(self):
        token = self.sign_in(self.owner)
        for caption in ("x" * 2_201, "bad\x00text", ["not text"], 12, None):
            with self.subTest(caption=repr(caption)[:60]):
                self.assertEqual(self.save_caption(caption, token).status_code, 400)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.caption, "Original caption")
        for state in (Photo.State.PENDING, Photo.State.IGNORED):
            with self.subTest(state=state):
                Photo.objects.filter(pk=self.photo.pk).update(state=state, visit=None)
                self.assertEqual(self.save_caption("Edit", token).status_code, 404)

    def test_reimport_keeps_the_owner_caption_and_source_observation(self):
        token = self.sign_in(self.owner)
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "source"
            source.mkdir()
            (source / "posts.json").write_text(
                json.dumps([{"media": [{"uri": "sample.jpg", "title": "Imported caption"}]}]),
                encoding="utf-8",
            )
            with Image.new("RGB", (24, 24), "green") as image:
                image.save(source / "sample.jpg")

            with self.settings(MEDIA_ROOT=root / "media"):
                options = {"source": "instagram", "trip": self.visit.trip_id, "stdout": StringIO()}
                call_command("import_photos", str(source), **options)
                photo = Photo.objects.get(caption="Imported caption")
                Photo.objects.filter(pk=photo.pk).update(state=Photo.State.APPROVED, visit=self.visit)
                url = f"/api/v1/photos/{photo.id}/caption/"
                response = self.save_caption("Owner caption", token, url, previous="Imported caption")
                self.assertEqual(response.status_code, 200)
                call_command("import_photos", str(source), **options)

        photo.refresh_from_db()
        self.assertEqual(photo.caption, "Owner caption")
        reused = ImportItem.objects.get(photo=photo, result=ImportItem.Result.REUSED)
        self.assertEqual(reused.caption, "Imported caption")
