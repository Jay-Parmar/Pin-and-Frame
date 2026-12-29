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
        response = self.api.patch(self.stop_url, {"new_place": self.harbour}, format="json")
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
                response = self.api.patch(self.stop_url, payload, format="json")
                self.assertEqual(response.status_code, 400)
        self.assertEqual(Place.objects.count(), 1)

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
            response = self.api.post(url, payload | {field: 2}, format="json")
            self.assertEqual(response.status_code, 409)
        self.assertEqual(self.api.post(url, payload, format="json").status_code, 204)
        self.first.refresh_from_db()
        self.second.refresh_from_db()
        self.assertEqual((self.first.position, self.second.position), (4, 1))
        self.assertEqual(self.first.visited_on, self.trip.start_date)
        self.assertEqual(self.second.visited_on, self.trip.end_date)
