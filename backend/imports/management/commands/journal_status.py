import json
from hashlib import blake2s
from uuid import UUID

from django.core.management.base import BaseCommand, CommandError
from django.db.models import Count, Q

from catalog.models import Photo, Trip, Visit
from imports.models import ImportItem, ImportRun
from imports.review import review_summary


def journal_status(trip_id, links):
    trips = Trip.objects.all()
    visits = Visit.objects.all()
    approved = Photo.objects.filter(state=Photo.State.APPROVED)
    runs = ImportRun.objects.all()
    items = ImportItem.objects.all()
    if trip_id:
        trips = trips.filter(pk=trip_id)
        visits = visits.filter(trip_id=trip_id)
        approved = approved.filter(visit__trip_id=trip_id)
        runs = runs.filter(trip_id=trip_id)
        items = items.filter(run__trip_id=trip_id)

    count = trips.count()
    if trip_id and not count:
        raise CommandError("The trip does not exist.")

    review = review_summary(trip_id)
    result = {
        "trips": count,
        "visits": visits.count(),
        "approved": approved.count(),
        "pending": review["pending_count"],
    }
    result.update(items.aggregate(
        failed=Count("id", filter=Q(result=ImportItem.Result.FAILED)),
        skipped=Count("id", filter=Q(result=ImportItem.Result.SKIPPED)),
    ))
    result.update(runs.aggregate(
        running=Count("id", filter=Q(status=ImportRun.Status.RUNNING)),
        interrupted=Count("id", filter=Q(status=ImportRun.Status.INTERRUPTED)),
    ))

    if links:
        batch = {"pending": review["run"]}
        if result["failed"]:
            batch["failed"] = (
                runs.filter(items__result=ImportItem.Result.FAILED)
                .values_list("id", flat=True)
                .first()
            )
        result["links"] = {
            status: f"/?view=imports&run={run_id}&status={status}"
            for status, run_id in batch.items() if run_id
        }
    return result


class Command(BaseCommand):
    help = "Print a read-only JSON summary of the archive and import queue."

    def add_arguments(self, parser):
        parser.add_argument("--trip", type=UUID, help="Limit the summary to one trip ID.")
        parser.add_argument("--links", action="store_true", help="Include local review links.")
        parser.add_argument("--since", metavar="TAG", help="Print {} if the summary is unchanged.")

    def handle(self, trip, links, since, **options):
        result = journal_status(trip, links)
        summary = json.dumps([str(trip), result], sort_keys=True)
        tag = blake2s(summary.encode(), digest_size=8).hexdigest()
        if since == tag:
            return "{}"
        return json.dumps({**result, "tag": tag}, separators=(",", ":"))
