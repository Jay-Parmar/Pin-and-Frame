import json
from datetime import date, timedelta
from io import StringIO
from uuid import uuid4

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase

from catalog.models import Photo, Place, Trip, Visit
from imports.models import ImportRun


class JournalStatusTests(TestCase):
    def status(self, *args):
        output = StringIO()
        call_command("journal_status", *args, stdout=output)
        self.assertEqual(len(output.getvalue().splitlines()), 1)
        return json.loads(output.getvalue())

    def trip(self):
        day = date(2025, 5, 3)
        return Trip.objects.create(title="Sample trip", start_date=day, end_date=day)

    def photo(self):
        return Photo.objects.create(
            sha256="a" * 64, width=400, height=300, caption="Sample caption",
            thumbnail_key="thumbnail.webp", display_key="display.webp",
        )

    def test_default_output_contains_only_counts_and_a_tag(self):
        trip = self.trip()
        run = ImportRun.objects.create(trip=trip, source="device")
        run.items.create(name="sample.jpg", result="imported", photo=self.photo())
        run.items.create(name="other.jpg", result="failed", issue="Sample error")
        run.items.create(name="video.mp4", result="skipped")
        ImportRun.objects.create(trip=trip, source="takeout", status="interrupted")

        result = self.status()
        self.assertRegex(result.pop("tag"), r"^[0-9a-f]{16}$")
        self.assertEqual(result, {
            "trips": 1, "visits": 0, "approved": 0, "pending": 1,
            "failed": 1, "skipped": 1, "running": 1, "interrupted": 1,
        })

    def test_reimports_count_once_and_links_target_the_relevant_batches(self):
        trip = self.trip()
        photo = self.photo()
        first = ImportRun.objects.create(trip=trip, source="device", status="completed")
        first.items.create(name="sample.jpg", result="imported", photo=photo)
        first.items.create(name="other.jpg", result="failed")
        second = ImportRun.objects.create(trip=trip, source="takeout", status="completed")
        ImportRun.objects.filter(pk=first.pk).update(created_at=second.created_at - timedelta(days=1))
        second.items.create(name="copy.jpg", result="reused", photo=photo)

        result = self.status("--links")
        self.assertEqual(result["pending"], 1)
        self.assertEqual(result["links"], {
            "pending": f"/?view=imports&run={second.pk}&status=pending",
            "failed": f"/?view=imports&run={first.pk}&status=failed",
        })
        self.assertEqual(self.status("--links", "--since", result["tag"]), {})
        photo.state = Photo.State.IGNORED
        photo.save(update_fields=["state"])
        changed = self.status("--links", "--since", result["tag"])
        self.assertEqual(changed["pending"], 0)
        self.assertNotIn("pending", changed["links"])

    def test_trip_scope_uses_current_assignment_and_own_imports(self):
        original, destination = self.trip(), self.trip()
        place = Place.objects.create(name="Sample place", latitude=0, longitude=1)
        visit = Visit.objects.create(
            trip=destination, place=place, visited_on=destination.start_date, position=1,
        )
        run = ImportRun.objects.create(trip=original, source="device")
        photo = self.photo()
        run.items.create(name="sample.jpg", result="imported", photo=photo)
        run.items.create(name="other.jpg", result="failed")
        self.assertEqual(self.status("--trip", str(original.pk))["pending"], 1)
        self.assertEqual(self.status("--trip", str(destination.pk))["pending"], 0)

        photo.visit = visit
        photo.state = Photo.State.APPROVED
        photo.save(update_fields=["visit", "state"])
        self.assertEqual(self.status("--trip", str(original.pk))["approved"], 0)
        result = self.status("--trip", str(destination.pk), "--links")
        self.assertEqual(result["approved"], 1)
        self.assertEqual(result["visits"], 1)
        self.assertEqual(result["failed"], 0)
        self.assertEqual(result["links"], {})

    def test_tag_is_scoped_even_when_two_trips_have_equal_counts(self):
        first, second = self.trip(), self.trip()
        tag = self.status("--trip", str(first.pk))["tag"]
        result = self.status("--trip", str(second.pk), "--since", tag)
        self.assertNotEqual(result["tag"], tag)

    def test_unknown_trip_is_an_error(self):
        with self.assertRaisesMessage(CommandError, "The trip does not exist."):
            self.status("--trip", str(uuid4()))
