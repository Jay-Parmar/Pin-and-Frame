from datetime import date

from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

from catalog.models import Photo, Place, Trip, Visit


def media(index, stop, *, video=False, day=None):
    return Photo(
        sha256=f"{index:064x}", visit=stop, state=Photo.State.APPROVED,
        captured_on=day, width=16, height=12,
        thumbnail_key="thumbnail.webp", display_key="display.webp",
        video_key="video.mp4" if video else "",
    )


def thumbnail(photo):
    return f"/api/v1/photos/{photo.pk}/thumbnail/"


class ArchiveTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_superuser("owner")
        first, last = date(2025, 12, 31), date(2026, 1, 1)
        cls.trip = Trip.objects.create(title="New Year", start_date=first, end_date=last)
        cls.other = Trip.objects.create(title="Return", start_date=last, end_date=last)
        cls.place = Place.objects.create(name="Pier", latitude=0, longitude=1)
        empty = Place.objects.create(name="Tower", latitude=0, longitude=2)
        cls.first = Visit.objects.create(trip=cls.trip, place=cls.place, position=1, visited_on=first)
        cls.last = Visit.objects.create(trip=cls.trip, place=cls.place, position=2, visited_on=last)
        Visit.objects.create(trip=cls.trip, place=empty, position=3, visited_on=last)
        other = Visit.objects.create(trip=cls.other, place=cls.place, position=1, visited_on=last)
        cls.still = media(1, cls.first, day=first)
        cls.video = media(2, cls.last, video=True, day=last)
        cls.return_photo = media(3, other)
        Photo.objects.bulk_create([cls.still, cls.video, cls.return_photo, media(4, cls.first, video=True)])

    def setUp(self):
        self.client.force_authenticate(self.owner)

    def test_pin_covers_follow_trip_year_and_approval(self):
        path = "/api/v1/places/map/"
        self.assertNotIn("cover", self.client.get(path).json()[0])
        params = {"trip": self.trip.pk, "covers": 1}
        pier = self.client.get(path, params).json()[0]
        self.assertEqual((pier["cover"], pier["photo_count"]), (thumbnail(self.still), 3))
        pier, tower = self.client.get(path, params | {"year": 2026}).json()
        self.assertEqual((pier["cover"], pier["photo_count"]), (thumbnail(self.video), 1))
        self.assertIsNone(tower["cover"])
        Photo.objects.filter(pk=self.video.pk).update(visit=None, state=Photo.State.IGNORED)
        pier = self.client.get(path, params | {"year": 2026}).json()[0]
        self.assertEqual((pier["cover"], pier["photo_count"]), (None, 0))
        pier = self.client.get(path, {"covers": 1, "year": 2026}).json()[0]
        self.assertEqual(pier["cover"], thumbnail(self.return_photo))

    def test_timeline_counts_repeated_and_empty_stops_once(self):
        path = "/api/v1/trips/"
        plain = self.client.get(path).json()["results"][0]
        self.assertTrue({"cover", "stop_count", "photo_count", "video_count"}.isdisjoint(plain))
        for year, expected in (
            (None, (3, 3, 2, thumbnail(self.still))),
            (2025, (1, 2, 1, thumbnail(self.still))),
            (2026, (2, 1, 1, thumbnail(self.video))),
        ):
            with self.subTest(year=year):
                params = {"covers": 1}
                if year:
                    params["year"] = year
                trips = self.client.get(path, params).json()["results"]
                result = next(t for t in trips if t["id"] == str(self.trip.pk))
                actual = tuple(result[key] for key in ("stop_count", "photo_count", "video_count", "cover"))
                self.assertEqual(actual, expected)

    def test_library_filters_use_the_visit_date_even_for_undated_media(self):
        path = "/api/v1/photos/"
        scope = {"trip": self.trip.pk, "year": 2025}
        stills = self.client.get(path, scope | {"media_type": "photo"}).json()
        self.assertEqual([p["id"] for p in stills["results"]], [str(self.still.pk)])
        clips = self.client.get(path, scope | {"media_type": "video"}).json()
        self.assertEqual(clips["count"], 1)
        self.assertIsNone(clips["results"][0]["captured_on"])
        self.assertEqual(clips["results"][0]["visited_on"], "2025-12-31")
        self.assertEqual(self.client.get(path, {"media_type": "audio"}).status_code, 400)

    def test_many_trips_keep_stable_pages_and_a_fixed_number_of_queries(self):
        day = date(2027, 1, 1)
        trips = Trip.objects.bulk_create([
            Trip(title="Coast", start_date=day, end_date=day) for _ in range(32)
        ])
        stops = Visit.objects.bulk_create([
            Visit(trip=trip, place=self.place, visited_on=day, position=1) for trip in trips
        ])
        Photo.objects.bulk_create([
            media(100 + i, stops[i // 5], video=i % 5 == 0) for i in range(160)
        ])
        params = {"covers": 1, "year": 2027}
        rows = []
        for page in (1, 2):
            with self.assertNumQueries(2):
                result = self.client.get("/api/v1/trips/", params | {"page": page}).json()
            rows.extend(result["results"])
        self.assertEqual([r["id"] for r in rows], sorted(str(t.pk) for t in trips))
        self.assertTrue(all(r["video_count"] == 1 and r["photo_count"] == 5 for r in rows))
        with self.assertNumQueries(1):
            pins = self.client.get("/api/v1/places/map/", params).json()
        self.assertEqual(pins[0]["photo_count"], 160)
        with self.assertNumQueries(2):
            videos = self.client.get("/api/v1/photos/", {"year": 2027, "media_type": "video", "page": 2}).json()
        self.assertEqual((videos["count"], videos["offset"], len(videos["results"])), (32, 30, 2))
