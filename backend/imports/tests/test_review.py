from datetime import date, datetime, timezone
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework.test import APITestCase

from catalog.models import Photo, Place, Trip, Visit
from imports.models import ImportItem, ImportRun
from imports.review import review_summary


class ImportReviewTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_superuser(username="owner")

    def setUp(self):
        self.client.force_authenticate(user=self.owner)
        self.day = date(2025, 5, 3)
        self.trip = Trip.objects.create(title="Sample trip", start_date=self.day, end_date=self.day)
        self.place = Place.objects.create(name="Sample stop", latitude=0, longitude=1)
        self.visit = Visit.objects.create(
            trip=self.trip, place=self.place, visited_on=self.day, position=1
        )
        self.photo = Photo.objects.create(
            sha256="a" * 64, width=800, height=400,
            thumbnail_key="thumb.webp", display_key="display.webp"
        )
        self.run = ImportRun.objects.create(
            trip=self.trip, source=ImportRun.Source.INSTAGRAM, status=ImportRun.Status.COMPLETED
        )
        ImportItem.objects.create(
            run=self.run, result=ImportItem.Result.IMPORTED, name="sample.jpg",
            photo=self.photo, published_at=datetime(2025, 5, 3, tzinfo=timezone.utc),
        )
        self.items_url = reverse("import-items", args=[self.run.pk])
        self.review_url = reverse("photo-review")

    def test_lists_source_metadata_and_pending_assignment(self):
        response = self.client.get(self.items_url, {"status": "pending"})
        self.assertEqual(response.status_code, 200)
        item = response.data["results"][0]
        self.assertEqual(item["suggested_visit"], str(self.visit.pk))
        self.assertEqual(item["suggested_visit_version"], self.visit.assignment_version)
        self.assertEqual(item["suggestion_reason"], "Instagram publication date")
        self.assertIsNone(item["photo"]["captured_on"])
        self.assertEqual(item["photo"]["state"], "pending")

        response = self.client.get(reverse("import-list"))
        self.assertEqual(response.data["results"][0]["counts"]["imported"], 1)

    def test_media_and_gps_filters_precede_pagination_and_deduplication(self):
        video = Photo.objects.create(
            sha256="b" * 64, width=800, height=400, video_key="video.mp4",
            thumbnail_key="video-thumb.webp", display_key="video-display.webp",
        )
        ImportItem.objects.bulk_create([
            ImportItem(run=self.run, result="reused", photo=self.photo, name=f"copy-{i}.jpg")
            for i in range(31)
        ])
        ImportItem.objects.create(run=self.run, result="imported", photo=video, name="first.mp4")
        self.run.items.create(
            result="reused", photo=video, name="located.mp4", latitude=0, longitude=1,
        )
        self.run.items.create(result="failed", name="broken.mp4", latitude=1, longitude=1)
        self.run.items.create(result="skipped", name="later.jpg", latitude=1, longitude=1)

        def items(**params):
            return self.client.get(self.items_url, params).json()

        self.assertEqual(items(media_type="photo")["count"], 32)
        self.assertEqual(items(media_type="video")["count"], 2)
        self.assertEqual(items(gps=1)["count"], 1)
        self.assertEqual(items(gps=0)["count"], 33)
        self.assertEqual(items(gps=0, media_type="video")["count"], 1)
        unlocated = items(status="pending", unique=1, gps=0)
        self.assertEqual(unlocated["count"], 1)
        self.assertEqual(unlocated["results"][0]["name"], "sample.jpg")
        self.assertEqual(items(gps=1, media_type="photo")["count"], 0)
        self.assertEqual(items(status="approved", media_type="video")["count"], 0)
        matched = items(status="pending", unique=1, media_type="video", gps=1)
        self.assertEqual(matched["count"], 1)
        self.assertEqual(matched["results"][0]["name"], "located.mp4")
        self.assertIsNone(matched["next"])
        summary = self.client.get(reverse("import-list")).json()["results"][0]
        self.assertEqual(summary["review_counts"]["pending"], 2)
        self.assertEqual(summary["counts"]["failed"], 1)
        self.assertEqual(summary["counts"]["skipped"], 1)

    def test_incomplete_coordinates_and_other_batches_do_not_hide_an_unlocated_item(self):
        self.run.items.update(latitude=0)
        other = ImportRun.objects.create(trip=self.trip, source=ImportRun.Source.DEVICE)
        other.items.create(
            photo=self.photo, result="reused", name="other.jpg", latitude=0, longitude=0,
        )
        params = {"status": "pending", "unique": 1, "gps": 0}
        self.assertEqual(self.client.get(self.items_url, params).data["count"], 1)
        self.assertEqual(self.client.get(self.items_url, params | {"gps": 1}).data["count"], 0)

    def test_invalid_media_and_gps_filters_are_rejected(self):
        for key, value in (("media_type", "audio"), ("media_type", ""), ("gps", "2"), ("gps", "")):
            with self.subTest(key=key, value=value):
                response = self.client.get(self.items_url, {key: value})
                self.assertEqual(response.status_code, 400)
                self.assertIn(key, response.data)

    def test_assigns_photo_and_can_undo_assignment(self):
        response = self.client.post(
            self.review_url,
            self.review_payload() | {"captured_on": self.day.isoformat()},
            format="json",
        )
        self.assertEqual(response.data, {"updated": 1})
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.visit, self.visit)
        self.assertEqual(self.photo.captured_on, self.day)
        pending = self.client.get(self.items_url, {"status": "pending"})
        self.assertEqual(pending.data["count"], 0)

        response = self.client.post(
            self.review_url, self.review_payload("approved", "ignored"), format="json"
        )
        self.assertEqual(response.data, {"updated": 1})
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.state, Photo.State.IGNORED)
        self.assertIsNone(self.photo.visit)

    def test_unknown_photo_rejects_atomic_batch(self):
        payload = self.review_payload(state="ignored")
        missing = str(uuid4())
        payload["photo_ids"].append(missing)
        payload["review_tokens"][missing] = "missing"
        response = self.client.post(self.review_url, payload, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("photo_ids", response.data)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.state, Photo.State.PENDING)

    def test_scoped_review_requires_confirmation_to_change_another_trip(self):
        other_trip = Trip.objects.create(title="Earlier trip", start_date=self.day, end_date=self.day)
        other_visit = Visit.objects.create(trip=other_trip, place=self.place, visited_on=self.day, position=1)
        existing = Photo.objects.create(
            sha256="b" * 64, width=800, height=400, thumbnail_key="old/thumb.webp",
            display_key="old/display.webp", state=Photo.State.APPROVED, visit=other_visit,
        )
        for name in ("first-copy.jpg", "second-copy.jpg"):
            ImportItem.objects.create(run=self.run, result=ImportItem.Result.REUSED, name=name, photo=existing)
        request = self.review_payload("all")

        response = self.client.post(self.review_url, request, format="json")
        self.assertEqual(response.status_code, 409)
        self.photo.refresh_from_db()
        existing.refresh_from_db()
        self.assertEqual(self.photo.state, Photo.State.PENDING)
        self.assertEqual(existing.visit, other_visit)

        response = self.client.post(self.review_url, {**request, "confirm_other_trip": True}, format="json")
        self.assertEqual(response.data, {"updated": 2})
        existing.refresh_from_db()
        self.assertEqual(existing.visit, self.visit)

    def test_explicit_destination_approves_without_rewriting_the_source_batch(self):
        trip = Trip.objects.create(title="Second trip", start_date=self.day, end_date=self.day)
        stop = Visit.objects.create(trip=trip, place=self.place, visited_on=self.day, position=1)
        item_id = self.run.items.get().pk
        request = self.review_payload() | {"visit": str(stop.pk), "visit_version": stop.assignment_version}
        for override in ({}, {"destination_trip": str(self.trip.pk)}, {"destination_trip": "invalid"}):
            with self.subTest(override=override):
                response = self.client.post(self.review_url, request | override, format="json")
                self.assertEqual(response.status_code, 400)

        request["destination_trip"] = str(trip.pk)
        empty = ImportRun.objects.create(trip=trip, source="device")
        for override, expected in (
            ({"run": str(empty.pk)}, 400),
            ({"visit_version": "old"}, 409),
            ({"review_tokens": {str(self.photo.pk): "old"}}, 409),
        ):
            with self.subTest(override=override):
                response = self.client.post(self.review_url, request | override, format="json")
                self.assertEqual(response.status_code, expected)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.state, Photo.State.PENDING)

        response = self.client.post(self.review_url, request, format="json")
        self.assertEqual(response.data, {"updated": 1})
        self.run.refresh_from_db()
        self.assertEqual(self.run.trip_id, self.trip.pk)
        self.assertEqual(self.run.items.get().pk, item_id)
        self.assertFalse(empty.items.exists())
        item = self.client.get(self.items_url, {"status": "approved"}).json()["results"][0]
        self.assertEqual(item["photo"]["assigned_trip"], str(trip.pk))
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.visit, stop)

    def test_explicit_destination_requires_confirmation_to_move_an_approved_photo(self):
        self.photo.state = Photo.State.APPROVED
        self.photo.visit = self.visit
        self.photo.save()
        trip = Trip.objects.create(title="Second trip", start_date=self.day, end_date=self.day)
        stop = Visit.objects.create(trip=trip, place=self.place, visited_on=self.day, position=1)
        request = self.review_payload("approved") | {
            "destination_trip": str(trip.pk), "visit": str(stop.pk), "visit_version": stop.assignment_version,
        }
        self.assertEqual(self.client.post(self.review_url, request, format="json").status_code, 409)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.visit, self.visit)

        confirmed = request | {"confirm_other_trip": True}
        self.assertEqual(self.client.post(self.review_url, confirmed, format="json").data, {"updated": 1})
        self.assertEqual(self.client.post(self.review_url, confirmed, format="json").status_code, 409)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.visit, stop)

        # Moving between stops on the same destination trip does not change trips.
        next_stop = Visit.objects.create(trip=trip, place=self.place, visited_on=self.day, position=2)
        same_trip = self.review_payload("approved") | {
            "destination_trip": str(trip.pk), "visit": str(next_stop.pk), "visit_version": next_stop.assignment_version,
        }
        self.assertEqual(self.client.post(self.review_url, same_trip, format="json").data, {"updated": 1})
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.visit, next_stop)

    def test_destination_is_only_valid_for_approval(self):
        for state in ("ignored", "pending"):
            with self.subTest(state=state):
                payload = self.review_payload(state=state) | {"destination_trip": str(self.trip.pk)}
                response = self.client.post(self.review_url, payload, format="json")
                self.assertEqual(response.status_code, 400)
                self.assertIn("destination_trip", response.data)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.state, Photo.State.PENDING)

    def test_cross_trip_confirmation_cannot_override_a_stale_selection(self):
        request = self.review_payload()
        other_trip = Trip.objects.create(title="Other", start_date=self.day, end_date=self.day)
        other_visit = Visit.objects.create(trip=other_trip, place=self.place, visited_on=self.day, position=1)
        self.photo.visit = other_visit
        self.photo.state = Photo.State.APPROVED
        self.photo.save()

        request["confirm_other_trip"] = True
        response = self.client.post(self.review_url, request, format="json")
        self.assertEqual(response.status_code, 409)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.visit, other_visit)

        item = self.client.get(self.items_url, {"status": "approved", "unique": 1}).data["results"][0]
        request["review_tokens"] = {str(self.photo.pk): item["photo"]["review_token"]}
        request["confirm_other_trip"] = False
        self.assertEqual(self.client.post(self.review_url, request, format="json").status_code, 409)
        request["confirm_other_trip"] = True
        self.assertEqual(self.client.post(self.review_url, request, format="json").data, {"updated": 1})

    def test_scoped_review_rejects_a_photo_outside_the_batch(self):
        other_run = ImportRun.objects.create(trip=self.trip, source=ImportRun.Source.DEVICE)
        payload = self.review_payload(state="ignored") | {"run": str(other_run.pk)}
        response = self.client.post(self.review_url, payload, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("photo_ids", response.data)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.state, Photo.State.PENDING)

    def test_import_details_require_owner_session(self):
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(self.items_url).status_code, 403)
        self.assertEqual(self.client.get(reverse("import-summary")).status_code, 403)

    def test_summary_counts_each_photo_once_and_links_to_latest_pending_run(self):
        other_trip = Trip.objects.create(title="Another trip", start_date=self.day, end_date=self.day)
        repeat = ImportRun.objects.create(trip=other_trip, source="takeout")
        ImportItem.objects.create(run=repeat, result="reused", photo=self.photo, name="copy.jpg")
        empty = ImportRun.objects.create(trip=self.trip, source="device")
        ImportItem.objects.create(run=empty, result="failed", name="failed.jpg")

        with self.assertNumQueries(2):
            summary = self.client.get(reverse("import-summary")).json()
        self.assertEqual(summary, {"pending_count": 1, "run": str(repeat.pk)})
        self.assertEqual(review_summary(self.trip.pk), {"pending_count": 1, "run": self.run.pk})

        self.photo.state = Photo.State.IGNORED
        self.photo.save()
        self.assertEqual(review_summary(), {"pending_count": 0, "run": None})

    def test_counts_and_pagination_match_unique_photos(self):
        ImportItem.objects.bulk_create([
            ImportItem(run=self.run, result="reused", photo=self.photo, name=f"copy-{i}.jpg")
            for i in range(31)
        ])
        run = self.client.get(reverse("import-list")).data["results"][0]
        self.assertEqual(run["counts"]["reused"], 31)
        self.assertEqual(run["review_counts"], {"pending": 1, "approved": 0, "ignored": 0})

        all_items = self.client.get(self.items_url, {"status": "pending"}).data
        self.assertEqual(all_items["count"], 32)
        with self.assertNumQueries(5):
            unique = self.client.get(self.items_url, {"status": "pending", "unique": 1}).data
        self.assertEqual(unique["count"], 1)
        self.assertIsNone(unique["next"])
        self.assertEqual(unique["results"][0]["name"], "sample.jpg")

    def test_conflicting_gps_in_one_run_suppresses_batch_suggestion(self):
        other = Place.objects.create(name="Another stop", latitude=0, longitude=0)
        Visit.objects.create(trip=self.trip, place=other, visited_on=self.day, position=2)
        self.run.items.update(latitude=0, longitude=1)
        ImportItem.objects.create(
            run=self.run, result="reused", photo=self.photo, name="other.jpg",
            latitude=0, longitude=0,
        )
        all_items = self.client.get(self.items_url).data["results"]
        self.assertEqual(all_items[0]["suggested_visit"], str(self.visit.pk))
        self.assertNotEqual(all_items[1]["suggested_visit"], all_items[0]["suggested_visit"])
        unique = self.client.get(self.items_url, {"status": "pending", "unique": 1}).data
        self.assertIsNone(unique["results"][0]["suggested_visit"])

    def test_photo_date_takes_priority_over_later_post_and_conflicts_need_review(self):
        next_day = date(2025, 5, 4)
        self.trip.end_date = next_day
        self.trip.save()
        place = Place.objects.create(name="Later stop", latitude=0, longitude=0)
        Visit.objects.create(trip=self.trip, place=place, visited_on=next_day, position=2)
        self.photo.captured_on = self.day
        self.photo.save()
        self.run.items.update(published_at=datetime(2025, 5, 4, tzinfo=timezone.utc))

        def suggestion():
            return self.client.get(self.items_url).data["results"][0]["suggested_visit"]

        self.assertEqual(suggestion(), str(self.visit.pk))
        self.run.items.update(captured_on=next_day)
        self.assertIsNone(suggestion())
        self.run.items.update(captured_on=self.day, latitude=0, longitude=0)
        self.assertIsNone(suggestion())

    def review_payload(self, status="pending", state="approved"):
        items = self.client.get(self.items_url, {"status": status, "unique": 1}).data
        tokens = {
            item["photo"]["id"]: item["photo"]["review_token"]
            for item in items["results"]
        }
        payload = {
            "run": str(self.run.pk), "review_tokens": tokens, "photo_ids": list(tokens),
            "state": state,
        }
        if state == "approved":
            trip = self.client.get(f"/api/v1/trips/{self.trip.pk}/").json()
            target = next(stop for stop in trip["visits"] if stop["id"] == str(self.visit.pk))
            payload.update(visit=target["id"], visit_version=target["assignment_version"])
        return payload

    def test_missing_review_context_rejects_all_writes(self):
        for state in Photo.State.values:
            payload = self.review_payload(state=state)
            for field in {"run", "review_tokens", "visit_version"} & payload.keys():
                with self.subTest(state=state, field=field):
                    incomplete = {key: value for key, value in payload.items() if key != field}
                    response = self.client.post(self.review_url, incomplete, format="json")
                    self.assertEqual(response.status_code, 400)
                    self.assertIn(field, response.data)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.state, Photo.State.PENDING)

    def test_approval_rechecks_the_destination_stop_and_shared_place(self):
        replacement = Place.objects.create(name="Harbour", latitude=0, longitude=1)
        changes = [
            (self.visit, {"place": replacement}),
            (replacement, {"name": "New harbour"}),
            (replacement, {"latitude": 0.01}),
            (replacement, {"longitude": 2.0}),
            (self.visit, {"position": 2}),
        ]
        for record, fields in changes:
            with self.subTest(change=fields):
                stale = self.review_payload()
                type(record).objects.filter(pk=record.pk).update(**fields)
                response = self.client.post(self.review_url, stale, format="json")
                self.assertEqual(response.status_code, 409)
                self.photo.refresh_from_db()
                self.assertEqual(self.photo.state, Photo.State.PENDING)
        current = self.review_payload()
        self.assertEqual(self.client.post(self.review_url, current, format="json").data, {"updated": 1})

    def test_deleted_destination_rejects_approval(self):
        payload = self.review_payload()
        self.visit.delete()
        self.assertEqual(self.client.post(self.review_url, payload, format="json").status_code, 409)
        self.photo.refresh_from_db()
        self.assertIsNone(self.photo.visit_id)

    def test_stale_selection_rejects_entire_batch_until_refreshed(self):
        second = Photo.objects.create(
            sha256="b" * 64, width=800, height=400,
            thumbnail_key="thumb2.webp", display_key="display2.webp",
        )
        ImportItem.objects.create(run=self.run, result="imported", photo=second, name="second.jpg")
        stale = self.review_payload()
        second.captured_on = self.day
        second.save()
        response = self.client.post(self.review_url, stale, format="json")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(Photo.objects.filter(state="pending").count(), 2)

        current = self.review_payload()
        response = self.client.post(self.review_url, current, format="json")
        self.assertEqual(response.data, {"updated": 2})
        self.assertEqual(self.client.post(self.review_url, current, format="json").status_code, 409)
        approved = self.client.get(self.items_url, {"status": "approved", "unique": 1}).data
        self.assertEqual(approved["results"][0]["photo"]["assigned_trip"], str(self.trip.pk))
        run = self.client.get(reverse("import-list")).data["results"][0]
        self.assertEqual(run["review_counts"], {"pending": 0, "approved": 2, "ignored": 0})

    def test_scoped_review_requires_complete_versions_and_matching_run_and_trip(self):
        other_trip = Trip.objects.create(title="Another trip", start_date=self.day, end_date=self.day)
        visit = Visit.objects.create(trip=other_trip, place=self.place, visited_on=self.day, position=1)
        empty = ImportRun.objects.create(trip=self.trip, source="device")
        payload = self.review_payload()
        for override in ({"review_tokens": {}}, {"run": str(empty.pk)}, {"visit": str(visit.pk)}):
            with self.subTest(override=override):
                response = self.client.post(self.review_url, payload | override, format="json")
                self.assertEqual(response.status_code, 400)
        self.photo.refresh_from_db()
        self.assertEqual(self.photo.state, Photo.State.PENDING)

    def test_clear_capture_date_removes_exact_timestamp_even_without_local_day(self):
        self.photo.captured_at = datetime(2025, 5, 3, tzinfo=timezone.utc)
        self.photo.save()
        payload = self.review_payload() | {"captured_on": None}
        response = self.client.post(self.review_url, payload, format="json")
        self.assertEqual(response.status_code, 200)
        self.photo.refresh_from_db()
        self.assertIsNone(self.photo.captured_at)
