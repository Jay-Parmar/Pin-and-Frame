from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import Client, TestCase
from rest_framework.test import APIClient

from catalog.models import Photo, Place, Trip, Visit


class SessionTests(TestCase):
    def test_owner_login_and_logout_require_csrf(self):
        get_user_model().objects.create_superuser(
            "owner", password="test-only-password"
        )
        client = Client(enforce_csrf_checks=True)
        login_path = "/api/v1/session/login/"
        credentials = {"username": "owner", "password": "test-only-password"}

        self.assertEqual(
            client.get("/api/v1/session/").json(),
            {
                "authenticated": False,
                "username": None,
            },
        )
        self.assertEqual(
            client.post(
                login_path, credentials, content_type="application/json"
            ).status_code,
            403,
        )
        response = client.post(
            login_path,
            credentials,
            content_type="application/json",
            HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
        )
        self.assertEqual(response.json(), {"authenticated": True, "username": "owner"})
        self.assertEqual(client.post("/api/v1/trips/", {}).status_code, 403)
        self.assertEqual(client.post("/api/v1/session/logout/").status_code, 403)
        response = client.post(
            "/api/v1/session/logout/",
            HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
        )
        self.assertEqual(response.json(), {"authenticated": False, "username": None})

    def test_other_accounts_cannot_sign_in(self):
        get_user_model().objects.create_user("visitor", password="test-only-password")
        response = self.client.post(
            "/api/v1/session/login/",
            {"username": "visitor", "password": "test-only-password"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 401)


class CatalogTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_superuser("owner")
        cls.trip = Trip.objects.create(
            title="Spring walk", start_date=date(2025, 4, 7), end_date=date(2025, 4, 9)
        )
        cls.other_trip = Trip.objects.create(
            title="Return walk",
            start_date=date(2026, 4, 17),
            end_date=date(2026, 4, 19),
        )
        cls.place = Place.objects.create(name="Garden", latitude=12.5, longitude=0)
        cls.visit = Visit.objects.create(
            trip=cls.trip, place=cls.place, visited_on=cls.trip.start_date, position=1
        )
        cls.other_visit = Visit.objects.create(
            trip=cls.other_trip,
            place=cls.place,
            visited_on=cls.other_trip.start_date,
            position=1,
        )
        cls.photo = Photo.objects.create(
            sha256="a" * 64,
            caption="First visit",
            captured_on=cls.trip.start_date,
            visit=cls.visit,
            state=Photo.State.APPROVED,
            width=40,
            height=20,
            thumbnail_key="sample/thumbnail.webp",
            display_key="sample/display.webp",
        )
        Photo.objects.create(
            sha256="b" * 64,
            visit=cls.other_visit,
            state=Photo.State.APPROVED,
            width=40,
            height=20,
            thumbnail_key="second/thumbnail.webp",
            display_key="second/display.webp",
        )
        Photo.objects.create(
            sha256="c" * 64,
            width=40,
            height=20,
            thumbnail_key="pending/thumbnail.webp",
            display_key="pending/display.webp",
        )

    def setUp(self):
        self.api = APIClient()
        self.api.force_authenticate(self.owner)

    def test_library_search_combines_trip_place_and_caption(self):
        endpoint = "/api/v1/photos/"
        self.assertEqual(self.client.get(endpoint).status_code, 403)
        result = self.api.get(endpoint, {"q": "SPRING garden first"}).json()
        self.assertEqual(result["count"], 1)
        photo = result["results"][0]
        self.assertEqual(photo["id"], str(self.photo.id))
        self.assertEqual(photo["place_name"], "Garden")
        self.assertEqual(photo["trip_title"], "Spring walk")
        self.assertNotIn("sha256", photo)
        self.assertNotIn("latitude", photo)
        self.assertEqual(self.api.get(endpoint, {"year": 2026, "q": "First"}).json()["count"], 0)
        self.assertEqual(self.api.get(endpoint, {"place": "missing"}).status_code, 400)
        self.assertEqual(self.api.get(endpoint, {"sort": "random"}).status_code, 400)

    def test_timeline_covers_follow_approval(self):
        def covers():
            return self.api.get("/api/v1/trips/", {"covers": 1, "year": 2025}).json()["results"]

        self.assertEqual(covers()[0]["cover"], f"/api/v1/photos/{self.photo.id}/thumbnail/")
        Photo.objects.filter(pk=self.photo.id).update(visit=None, state=Photo.State.PENDING)
        self.assertIsNone(covers()[0]["cover"])
        self.assertNotIn("cover", self.api.get("/api/v1/trips/").json()["results"][0])

    def test_library_pages_stay_ordered_and_hide_unapproved_photos(self):
        endpoint = "/api/v1/photos/"
        copies = [
            Photo(
                sha256=str(i).zfill(64), visit=self.visit, state=Photo.State.APPROVED,
                captured_on=self.trip.end_date, width=1, height=1,
                thumbnail_key="copy.webp", display_key="full.webp",
            )
            for i in range(31)
        ]
        Photo.objects.bulk_create(copies)
        photos = self.api.get(endpoint).json()
        page_two = self.api.get(endpoint, {"page": 2}).json()
        self.assertEqual(photos["count"], 33)
        self.assertEqual(page_two["offset"], 30)
        ids = [p["id"] for p in photos["results"] + page_two["results"]]
        self.assertEqual(ids[:31], sorted(str(p.id) for p in copies))
        self.assertEqual(ids[31], str(self.photo.id))
        self.assertEqual(self.api.get(endpoint, {"sort": "oldest"}).json()["results"][0]["id"], ids[31])

    def test_edit_caption_and_favorite_without_changing_assignment(self):
        url = f"/api/v1/photos/{self.photo.pk}/favorite/"
        update = {"favorite": True}
        self.assertEqual(self.api.patch(url, update, format="json").json(), update)
        self.assertEqual(self.api.patch(url, {"visit": None}, format="json").status_code, 400)
        caption_url = f"/api/v1/photos/{self.photo.pk}/caption/"
        edit = {"caption": "Leaves", "previous_caption": "First visit"}
        self.assertEqual(self.api.patch(caption_url, edit, format="json").json(), {"caption": "Leaves"})
        self.assertEqual(self.api.patch(caption_url, edit, format="json").status_code, 409)
        found = self.api.get("/api/v1/photos/", {"favorite": "true", "q": "Leaves"}).json()
        self.assertEqual(found["count"], 1)
        self.assertEqual(found["results"][0]["visit"], str(self.visit.id))
        self.assertEqual(self.api.get("/api/v1/photos/").json()["count"], 2)
        self.assertEqual(self.api.get("/api/v1/photos/", {"favorite": "false"}).json()["count"], 1)
        self.assertEqual(self.client.patch(url, update, content_type="application/json").status_code, 403)
        for state in [Photo.State.PENDING, Photo.State.IGNORED]:
            Photo.objects.filter(pk=self.photo.pk).update(visit=None, state=state)
            self.assertEqual(self.api.patch(url, update, format="json").status_code, 404)
            self.assertEqual(self.api.get("/api/v1/photos/", {"favorite": "true"}).json()["count"], 0)

    def test_map_and_gallery_count_repeat_visits(self):
        map_path = "/api/v1/places/map/"
        result = self.api.get(map_path).json()
        self.assertEqual(
            result,
            [
                {
                    "id": str(self.place.id),
                    "name": "Garden",
                    "latitude": 12.5,
                    "longitude": 0,
                    "photo_count": 2,
                }
            ],
        )
        self.assertEqual(
            self.api.get(map_path, {"year": 2025}).json()[0]["photo_count"], 1
        )
        self.assertEqual(
            self.api.get(map_path, {"trip": self.trip.id}).json()[0]["photo_count"], 1
        )
        self.assertEqual(self.api.get(map_path, {"year": 2024}).json(), [])

        gallery_path = f"/api/v1/places/{self.place.id}/photos/"
        self.assertEqual(self.api.get(gallery_path).json()["count"], 2)
        for filters in ({"year": 2025}, {"trip": self.trip.id}):
            with self.subTest(filters=filters):
                scoped = self.api.get(gallery_path, filters).json()
                self.assertEqual([item["id"] for item in scoped["results"]], [str(self.photo.id)])
        excluded = self.api.get(gallery_path, {"year": 2026, "visit": self.visit.id}).json()
        self.assertEqual(excluded["count"], 0)
        gallery = self.api.get(gallery_path, {"visit": self.visit.id}).json()
        self.assertEqual(gallery["count"], 1)
        photo = gallery["results"][0]
        self.assertEqual(photo["id"], str(self.photo.id))
        self.assertEqual(
            photo["thumbnail_url"], f"/api/v1/photos/{self.photo.id}/thumbnail/"
        )
        self.assertNotIn("thumbnail_key", photo)

    def test_place_visit_list_limits_the_gallery_to_one_trip(self):
        other = Place.objects.create(name="Other", latitude=1, longitude=2)
        Visit.objects.create(trip=self.trip, place=other, position=2, visited_on=self.trip.end_date)
        url = "/api/v1/visits/"
        visits = self.api.get(url, {"place": self.place.pk}).json()["results"]
        self.assertEqual([v["id"] for v in visits], [str(self.other_visit.pk), str(self.visit.pk)])
        self.assertEqual(self.api.get(url, {"place": self.place.pk, "year": 2025}).json()["count"], 1)
        photos = self.api.get("/api/v1/photos/", {"place": self.place.pk, "visit": visits[1]["id"]}).json()
        self.assertEqual([p["id"] for p in photos["results"]], [str(self.photo.pk)])
        self.assertEqual(self.api.get(url, {"place": "unknown"}).status_code, 400)

    def test_trip_detail_orders_visits_and_year_filters_trips(self):
        new_place = Place.objects.create(name="Lake", latitude=0, longitude=0)
        later = Visit.objects.create(
            trip=self.trip, place=new_place, visited_on=self.trip.end_date, position=2
        )
        trip = self.api.get(f"/api/v1/trips/{self.trip.id}/").json()
        self.assertEqual(
            [stop["id"] for stop in trip["visits"]], [str(self.visit.id), str(later.id)]
        )
        self.assertEqual(trip["visits"][1]["place"]["name"], "Lake")
        results = self.api.get("/api/v1/trips/", {"year": 2025}).json()
        self.assertEqual(
            [entry["id"] for entry in results["results"]], [str(self.trip.id)]
        )

    def test_invalid_dates_coordinates_and_duplicate_positions(self):
        response = self.api.post(
            "/api/v1/trips/",
            {
                "title": "Invalid",
                "start_date": "2026-06-01",
                "end_date": "2026-05-31",
            },
        )
        self.assertEqual(response.status_code, 400)
        response = self.api.post(
            "/api/v1/places/", {"name": "Invalid", "latitude": "NaN", "longitude": 0}
        )
        self.assertEqual(response.status_code, 400)
        response = self.api.post(
            "/api/v1/visits/",
            {
                "trip": self.trip.id,
                "place": self.place.id,
                "visited_on": self.trip.start_date,
                "position": 1,
            },
        )
        self.assertEqual(response.status_code, 400)
        response = self.api.post(
            "/api/v1/visits/",
            {
                "trip": self.trip.id,
                "place": self.place.id,
                "visited_on": self.other_trip.start_date,
                "position": 2,
            },
        )
        self.assertEqual(response.status_code, 400)

    def test_reorder_swaps_neighboring_stops_with_gaps_and_keeps_their_photos(self):
        middle = Visit.objects.create(
            trip=self.trip, place=self.place, visited_on=self.trip.end_date, position=7
        )
        last = Visit.objects.create(
            trip=self.trip, place=self.place, visited_on=self.trip.end_date, position=2_147_483_647
        )
        url = f"/api/v1/trips/{self.trip.id}/reorder-stops/"
        pair = {"earlier": self.visit.id, "later": middle.id, "earlier_position": 1, "later_position": 7}

        self.assertEqual(self.api.post(url, pair).status_code, 204)
        self.assertEqual(self.api.post(url, pair).status_code, 409)
        self.assertEqual(
            list(self.trip.visits.values_list("id", "position")),
            [(middle.id, 1), (self.visit.id, 7), (last.id, 2_147_483_647)],
        )
        self.photo.refresh_from_db()
        self.visit.refresh_from_db()
        self.assertEqual(self.photo.visit_id, self.visit.id)
        self.assertEqual(self.visit.visited_on, self.trip.start_date)

    def test_reorder_rejects_cross_trip_non_neighbor_and_duplicate_stops(self):
        middle = Visit.objects.create(
            trip=self.trip, place=self.place, visited_on=self.trip.start_date, position=3
        )
        last = Visit.objects.create(
            trip=self.trip, place=self.place, visited_on=self.trip.end_date, position=5
        )
        url = f"/api/v1/trips/{self.trip.id}/reorder-stops/"
        for later, expected_status in [
            (self.other_visit, 404),
            (last, 409),
            (self.visit, 400),
        ]:
            with self.subTest(later=later.id):
                response = self.api.post(url, {
                    "earlier": self.visit.id,
                    "later": later.id,
                    "earlier_position": self.visit.position,
                    "later_position": later.position,
                })
                self.assertEqual(response.status_code, expected_status)
        self.assertEqual(
            list(self.trip.visits.values_list("id", "position")),
            [(self.visit.id, 1), (middle.id, 3), (last.id, 5)],
        )

    def test_existing_photo_protects_visits_from_deletion(self):
        response = self.api.delete(f"/api/v1/visits/{self.visit.id}/")
        self.assertEqual(response.status_code, 409)
        self.assertTrue(Visit.objects.filter(pk=self.visit.pk).exists())

    def test_media_checks_the_owner_and_never_exposes_source_keys(self):
        media_url = f"/api/v1/photos/{self.photo.id}/thumbnail/"
        self.assertEqual(self.client.get(media_url).status_code, 403)
        self.assertEqual(self.client.get("/api/v1/trips/").status_code, 403)
        with TemporaryDirectory() as media_root, self.settings(MEDIA_ROOT=media_root):
            photo_path = Path(media_root) / self.photo.thumbnail_key
            photo_path.parent.mkdir()
            photo_path.write_bytes(b"test image")
            response = self.api.get(media_url)
            self.assertEqual(b"".join(response.streaming_content), b"test image")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response["Content-Type"], "image/webp")
            self.assertIn("no-store", response["Cache-Control"])
            self.assertEqual(response["Cross-Origin-Resource-Policy"], "same-origin")
            self.assertEqual(
                self.api.get(f"/api/v1/photos/{self.photo.id}/display/").status_code,
                404,
            )

    def test_media_rejects_resolved_paths_outside_the_media_folder(self):
        with TemporaryDirectory() as media_root, TemporaryDirectory() as other_root:
            media_root = Path(media_root).resolve()
            photo_path = media_root / self.photo.thumbnail_key
            other_path = Path(other_root).resolve() / "thumbnail.webp"
            other_path.write_bytes(b"fixture outside the media folder")
            resolve = Path.resolve

            def resolve_photo(path, *args, **kwargs):
                if path == photo_path:
                    return other_path
                return resolve(path, *args, **kwargs)

            with self.settings(MEDIA_ROOT=media_root), patch.object(Path, "resolve", resolve_photo):
                response = self.api.get(f"/api/v1/photos/{self.photo.id}/thumbnail/")
            self.assertEqual(response.status_code, 404)
            self.assertEqual(response.json(), {"detail": "This photo copy is missing."})
