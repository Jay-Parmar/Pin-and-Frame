from hashlib import blake2s
from math import asin, cos, radians, sin, sqrt

from django.db.models import Count, Exists, OuterRef

from catalog.models import Photo

from .models import ImportItem, ImportRun


def review_summary(trip_id=None):
    """Count each pending photo once, including across repeat imports."""
    pending = ImportItem.objects.filter(photo__state=Photo.State.PENDING)
    if trip_id is not None:
        pending = pending.filter(run__trip_id=trip_id)
    count = pending.aggregate(count=Count("photo_id", distinct=True))["count"]
    run_id = None
    if count:
        run_id = (
            ImportRun.objects.filter(Exists(pending.filter(run_id=OuterRef("pk"))))
            .values_list("pk", flat=True)
            .first()
        )
    return {"pending_count": count, "run": run_id}


def review_token(photo):
    """Identify the version the owner saw before editing."""
    values = (photo.pk, photo.state, photo.visit_id, photo.captured_on, photo.captured_at)
    return blake2s("|".join(map(str, values)).encode(), digest_size=16).hexdigest()


def distance_km(lat_a, lon_a, lat_b, lon_b):
    lat_a, lon_a, lat_b, lon_b = map(radians, (lat_a, lon_a, lat_b, lon_b))
    value = sin((lat_b - lat_a) / 2) ** 2 + cos(lat_a) * cos(lat_b) * sin((lon_b - lon_a) / 2) ** 2
    return 12742 * asin(min(1, sqrt(value)))


def suggest_visit(item, visits, photo_day):
    if photo_day and item.captured_on and item.captured_on != photo_day:
        return None, None
    day = photo_day or item.captured_on
    if item.latitude is not None and item.longitude is not None:
        matches = [
            visit for visit in visits
            if (day is None or visit.visited_on == day) and distance_km(
                item.latitude, item.longitude, visit.place.latitude, visit.place.longitude
            ) <= 5
        ]
        reason = "Nearby GPS and capture date" if day else "Nearby GPS"
    else:
        reason = "Capture date"
        if day is None and item.published_at is not None:
            day = item.published_at.date()
            reason = "Instagram publication date"
        matches = [visit for visit in visits if visit.visited_on == day]
    if len(matches) == 1:
        return matches[0].pk, reason
    return None, None
