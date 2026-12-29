from concurrent.futures import ThreadPoolExecutor
from datetime import date
from threading import Event

from django.contrib.auth import get_user_model
from django.db import connection, transaction
from django.test import TransactionTestCase, skipUnlessDBFeature
from rest_framework.test import APIClient

from catalog.models import Photo, Place, Trip, Visit
from imports.models import ImportItem, ImportRun
from imports.review import review_token


@skipUnlessDBFeature("has_select_for_update")
class TripVisitConcurrencyTests(TransactionTestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_superuser("owner")
        self.trip = Trip.objects.create(
            title="Sample trip", start_date=date(2025, 5, 1), end_date=date(2025, 5, 2)
        )
        self.place = Place.objects.create(name="Garden", latitude=0, longitude=12)

    def request_after_write(self, record, write, request):
        waiting = Event()
        model = type(record)

        def observe_lock(execute, sql, params, many, context):
            if model._meta.db_table in sql and "FOR UPDATE" in sql:
                waiting.set()
            return execute(sql, params, many, context)

        def send_request():
            client = APIClient()
            client.force_authenticate(self.owner)
            try:
                with connection.execute_wrapper(observe_lock):
                    return request(client)
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=1) as executor:
            with transaction.atomic():
                locked = model.objects.select_for_update().get(pk=record.pk)
                write(locked)
                future = executor.submit(send_request)
                self.assertTrue(
                    waiting.wait(timeout=5), f"Request did not lock {model.__name__}."
                )
            return future.result(timeout=5)

    def test_visit_checks_dates_after_trip_changes(self):
        def shorten(trip):
            trip.end_date = trip.start_date
            trip.save(update_fields=["end_date"])

        response = self.request_after_write(
            self.trip,
            shorten,
            lambda client: client.post(
                "/api/v1/visits/",
                {
                    "trip": self.trip.pk,
                    "place": self.place.pk,
                    "visited_on": self.trip.end_date,
                    "position": 1,
                },
            ),
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("visited_on", response.data)
        self.assertFalse(Visit.objects.exists())

    def test_trip_checks_visits_added_by_another_transaction(self):
        def add_visit(trip):
            Visit.objects.create(
                trip=trip, place=self.place, visited_on=trip.end_date, position=1
            )

        response = self.request_after_write(
            self.trip,
            add_visit,
            lambda client: client.patch(
                f"/api/v1/trips/{self.trip.pk}/",
                {"end_date": self.trip.start_date, "version": self.trip.version},
            ),
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Trip.objects.get(pk=self.trip.pk).end_date, self.trip.end_date)

    def test_reorder_checks_neighbors_after_waiting_for_trip_lock(self):
        earlier = Visit.objects.create(
            trip=self.trip, place=self.place, visited_on=self.trip.start_date, position=1
        )
        later = Visit.objects.create(
            trip=self.trip, place=self.place, visited_on=self.trip.end_date, position=3
        )

        def add_middle_stop(trip):
            Visit.objects.create(
                trip=trip, place=self.place, visited_on=trip.start_date, position=2
            )

        response = self.request_after_write(
            self.trip,
            add_middle_stop,
            lambda client: client.post(
                f"/api/v1/trips/{self.trip.pk}/reorder-stops/",
                {"earlier": earlier.pk, "later": later.pk, "earlier_position": 1, "later_position": 3},
            ),
        )
        self.assertEqual(response.status_code, 409)
        earlier.refresh_from_db()
        later.refresh_from_db()
        self.assertEqual((earlier.position, later.position), (1, 3))

    def test_stop_edit_checks_version_after_waiting_on_a_writer(self):
        visit = Visit.objects.create(
            trip=self.trip, place=self.place, visited_on=self.trip.start_date, position=1
        )

        def move(stop):
            stop.position = 3
            stop.save(update_fields=["position"])

        response = self.request_after_write(
            visit,
            move,
            lambda client: client.patch(
                f"/api/v1/visits/{visit.pk}/", {"position": 2, "version": visit.version}
            ),
        )
        self.assertEqual(response.status_code, 409)
        visit.refresh_from_db()
        self.assertEqual(visit.position, 3)

    def test_approval_checks_place_after_waiting_on_a_writer(self):
        visit = Visit.objects.create(
            trip=self.trip, place=self.place, visited_on=self.trip.start_date, position=1
        )
        photo = Photo.objects.create(
            sha256="a" * 64, width=1, height=1, thumbnail_key="thumb.webp", display_key="full.webp"
        )
        run = ImportRun.objects.create(trip=self.trip, source="device")
        ImportItem.objects.create(run=run, photo=photo, result="imported", name="sample.jpg")
        payload = {
            "run": run.pk, "state": "approved", "photo_ids": [photo.pk],
            "visit": visit.pk, "visit_version": visit.assignment_version,
            "review_tokens": {str(photo.pk): review_token(photo)},
        }

        def rename(place):
            place.name = "Pier"
            place.save(update_fields=["name"])

        response = self.request_after_write(
            self.place,
            rename,
            lambda client: client.post("/api/v1/imports/review/", payload, format="json"),
        )
        self.assertEqual(response.status_code, 409)
        photo.refresh_from_db()
        self.assertEqual(photo.state, Photo.State.PENDING)
