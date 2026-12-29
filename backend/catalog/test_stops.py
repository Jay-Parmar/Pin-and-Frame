from datetime import date

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from catalog.models import Place, Trip, Visit


class StopTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_superuser("owner")
        cls.trip = Trip.objects.create(
            title="Coast", start_date=date(2026, 1, 1), end_date=date(2026, 1, 2)
        )
        beach = Place.objects.create(name="Beach", latitude=12, longitude=29)
        cls.first = Visit.objects.create(
            trip=cls.trip, place=beach, visited_on=cls.trip.start_date, position=1
        )
        cls.second = Visit.objects.create(
            trip=cls.trip, place=beach, visited_on=cls.trip.end_date, position=4
        )
        cls.harbour = {"name": "Harbour", "latitude": 0, "longitude": 30}

    def setUp(self):
        self.api = APIClient()
        self.api.force_authenticate(self.owner)
        self.stop_url = f"/api/v1/visits/{self.first.id}/"

    def test_new_place_and_visit_saved_together(self):
        payload = {
            "trip": self.trip.id,
            "new_place": self.harbour,
            "visited_on": self.trip.end_date,
            "position": 1,
        }
        response = self.api.post("/api/v1/visits/", payload, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertFalse(Place.objects.filter(name="Harbour").exists())

        payload["position"] = 5
        response = self.api.post("/api/v1/visits/", payload, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertNotIn("new_place", response.data)
        stop = Visit.objects.get(pk=response.data["id"])
        self.assertEqual(stop.place.name, "Harbour")
        self.assertEqual(stop.place.latitude, 0)

    def test_switching_to_new_place_does_not_change_shared_place(self):
        response = self.api.patch(
            self.stop_url, {"new_place": self.harbour, "version": self.first.version}, format="json"
        )
        self.assertEqual(response.status_code, 200)
        trip = self.api.get(f"/api/v1/trips/{self.trip.id}/").json()
        self.assertEqual([v["place"]["name"] for v in trip["visits"]], ["Harbour", "Beach"])

    def test_partial_visits_still_require_valid_new_places(self):
        for payload in (
            {"new_place": {"latitude": 0}},
            {"new_place": {**self.harbour, "latitude": 100}},
            {"new_place": self.harbour, "place": self.first.place_id},
        ):
            with self.subTest(payload=payload):
                response = self.api.patch(self.stop_url, payload | {"version": self.first.version}, format="json")
                self.assertEqual(response.status_code, 400)
        self.assertEqual(Place.objects.count(), 1)

    def test_trip_place_and_stop_updates_require_the_version_read(self):
        trip_url = f"/api/v1/trips/{self.trip.id}/"
        place_url = f"/api/v1/places/{self.first.place_id}/"
        trip = self.api.get(trip_url).json()
        stop = trip["visits"][0]
        for path, initial, changes in (
            (trip_url, trip, {"title": "Another coast"}),
            (place_url, stop["place"], {"latitude": 12.5}),
            (self.stop_url, stop, {"position": 3}),
        ):
            with self.subTest(path=path):
                old = initial["version"]
                self.assertEqual(self.api.get(path).json()["version"], old)
                missing = self.api.patch(path, changes, format="json")
                self.assertEqual(missing.status_code, 400)
                self.assertIn("version", missing.data)
                saved = self.api.patch(path, changes | {"version": old}, format="json")
                self.assertEqual(saved.status_code, 200)
                self.assertNotEqual(saved.data["version"], old)
                stale = self.api.patch(path, {"version": old}, format="json")
                self.assertEqual(stale.status_code, 409)
                self.assertEqual(self.api.get(path).json()["version"], saved.data["version"])

    def test_stale_date_edit_cannot_undo_a_place_change(self):
        draft = self.api.get(self.stop_url).json()
        first = self.api.patch(
            self.stop_url, {"version": draft["version"], "new_place": self.harbour}, format="json"
        )
        self.assertEqual(first.status_code, 200)
        draft["visited_on"] = self.trip.end_date.isoformat()
        for write in (self.api.patch, self.api.put):
            response = write(self.stop_url, draft, format="json")
            self.assertEqual(response.status_code, 409)
        self.first.refresh_from_db()
        self.assertEqual(self.first.place.name, "Harbour")
        self.assertEqual(self.first.visited_on, self.trip.start_date)
        self.assertEqual(self.first.assignment_version, first.data["assignment_version"])

    def test_stop_cannot_move_to_a_different_trip(self):
        other = Trip.objects.create(
            title="Another coast", start_date=self.trip.start_date, end_date=self.trip.end_date
        )
        response = self.api.patch(
            self.stop_url, {"version": self.first.version, "trip": other.pk}, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("trip", response.data)
        self.first.refresh_from_db()
        self.assertEqual(self.first.trip, self.trip)

    def test_reorder_checks_expected_positions_even_for_adjacent_stops(self):
        url = f"/api/v1/trips/{self.trip.pk}/reorder-stops/"
        payload = {
            "earlier": self.first.id,
            "later": self.second.id,
            "earlier_position": self.first.position,
            "later_position": self.second.position,
        }
        self.assertEqual(self.client.post(url, payload).status_code, 403)
        for field in ("earlier_position", "later_position"):
            missing = {key: value for key, value in payload.items() if key != field}
            self.assertEqual(self.api.post(url, missing, format="json").status_code, 400)
            response = self.api.post(url, payload | {field: 2}, format="json")
            self.assertEqual(response.status_code, 409)
        self.assertEqual(self.api.post(url, payload, format="json").status_code, 204)
        self.first.refresh_from_db()
        self.second.refresh_from_db()
        self.assertEqual((self.first.position, self.second.position), (4, 1))
        self.assertEqual(self.first.visited_on, self.trip.start_date)
        self.assertEqual(self.second.visited_on, self.trip.end_date)
