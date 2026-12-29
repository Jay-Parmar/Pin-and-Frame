from datetime import date

from django.core.exceptions import SuspiciousFileOperation
from django.db import transaction
from django.db.models import Count, OuterRef, Prefetch, Q
from django.db.models.deletion import ProtectedError
from django.http import FileResponse
from django.shortcuts import get_object_or_404
from rest_framework import status, viewsets
from rest_framework.decorators import action, api_view, content_negotiation_class
from rest_framework.exceptions import NotFound
from rest_framework.negotiation import DefaultContentNegotiation
from rest_framework.response import Response

from catalog.media import photo_path, video_path
from catalog.models import Photo, Place, Trip, Visit
from catalog.serializers import (
    GalleryFilters,
    MapFilters,
    MapPlaceSerializer,
    PhotoSerializer,
    PlaceSerializer,
    ReorderStopsSerializer,
    TimelineSerializer,
    TripDetailSerializer,
    TripSerializer,
    VisitFilters,
    VisitSerializer,
)
from catalog.video import video_response


def scoped_visits(filters):
    visits = Visit.objects.all()
    if "trip" in filters:
        visits = visits.filter(trip_id=filters["trip"])
    if "year" in filters:
        visits = visits.filter(visited_on__year=filters["year"])
    if "visit" in filters:
        visits = visits.filter(pk=filters["visit"])
    return visits


def cover_photo(*, trip=None, place=None, year=None):
    photos = Photo.objects.filter(state=Photo.State.APPROVED)
    if trip is not None:
        photos = photos.filter(visit__trip_id=trip)
    if place is not None:
        photos = photos.filter(visit__place_id=place)
    if year is not None:
        photos = photos.filter(visit__visited_on__year=year)
    return photos.values("pk")[:1]


class CatalogViewSet(viewsets.ModelViewSet):
    lookup_value_converter = "uuid"

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action in {"update", "partial_update"}:
            return queryset.select_for_update()
        return queryset

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        return super().update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response(
                {"detail": "Remove or move the linked records first."},
                status=status.HTTP_409_CONFLICT,
            )


class TripViewSet(CatalogViewSet):
    serializer_class = TripSerializer
    queryset = Trip.objects.all()

    def show_covers(self):
        return self.action == "list" and self.request.query_params.get("covers") == "1"

    def get_serializer_class(self):
        if self.show_covers():
            return TimelineSerializer
        if self.action == "retrieve":
            return TripDetailSerializer
        return super().get_serializer_class()

    def get_queryset(self):
        trips = super().get_queryset()
        if self.action == "reorder_stops":
            return trips.select_for_update()
        if self.action == "retrieve":
            return trips.prefetch_related(
                Prefetch("visits", queryset=Visit.objects.select_related("place"))
            )
        if self.action == "list":
            filters = MapFilters(data=self.request.query_params)
            filters.is_valid(raise_exception=True)
            year = filters.validated_data.get("year")
            if self.show_covers():
                stops = Q(visits__visited_on__year=year) if year else Q()
                approved = stops & Q(visits__photos__state=Photo.State.APPROVED)
                # Grouping can suppress the model's default pagination order.
                trips = trips.annotate(
                    cover_id=cover_photo(trip=OuterRef("pk"), year=year),
                    stop_count=Count("visits", distinct=True, filter=stops),
                    photo_count=Count("visits__photos", filter=approved),
                    video_count=Count("visits__photos", filter=approved & ~Q(visits__photos__video_key="")),
                ).order_by(*Trip._meta.ordering)
            if year:
                trips = trips.filter(
                    start_date__lte=date(year, 12, 31), end_date__gte=date(year, 1, 1)
                )
        return trips

    @action(
        detail=True,
        methods=["post"],
        url_path="reorder-stops",
        serializer_class=ReorderStopsSerializer,
    )
    @transaction.atomic
    def reorder_stops(self, request, pk):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data

        # Match visit edits by locking the stops before the trip.
        stops = {
            stop.pk: stop
            for stop in Visit.objects.filter(trip_id=pk, pk__in=[values["earlier"], values["later"]])
            .order_by("pk")
            .select_for_update()
        }
        trip = self.get_object()
        if len(stops) != 2:
            raise NotFound("Both stops must belong to this trip.")

        earlier = stops[values["earlier"]]
        later = stops[values["later"]]
        positions = list(trip.visits.order_by("position").values_list("position", flat=True))
        following_index = positions.index(earlier.position) + 1
        if (
            positions[following_index : following_index + 1] != [later.position]
            or values["earlier_position"] != earlier.position
            or values["later_position"] != later.position
        ):
            return Response(
                {"detail": "The stop order changed. Try the move again."},
                status=status.HTTP_409_CONFLICT,
            )

        # Use a free positive position so all three writes satisfy the unique constraint.
        spare = next(
            (index for index, position in enumerate(positions, 1) if index < position),
            len(positions) + 1,
        )
        earlier_position, later_position = earlier.position, later.position
        earlier.position = spare
        earlier.save(update_fields=["position"])
        later.position = earlier_position
        later.save(update_fields=["position"])
        earlier.position = later_position
        earlier.save(update_fields=["position"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlaceViewSet(CatalogViewSet):
    serializer_class = PlaceSerializer
    queryset = Place.objects.all()

    @action(detail=False, url_path="map")
    def map_places(self, request):
        filters = MapFilters(data=request.query_params)
        filters.is_valid(raise_exception=True)
        visits = scoped_visits(filters.validated_data)
        places = (
            visits.order_by("place__name", "place_id")
            .values("place_id", "place__name", "place__latitude", "place__longitude")
            .annotate(
                photo_count=Count(
                    "photos", filter=Q(photos__state=Photo.State.APPROVED)
                )
            )
        )
        if request.query_params.get("covers") == "1":
            places = places.annotate(
                cover_id=cover_photo(place=OuterRef("place_id"), **filters.validated_data)
            )
        return Response(MapPlaceSerializer(places, many=True).data)

    @action(detail=True)
    def photos(self, request, pk):
        place = self.get_object()
        filters = GalleryFilters(data=request.query_params)
        filters.is_valid(raise_exception=True)
        visits = scoped_visits(filters.validated_data).filter(place=place)
        photos = Photo.objects.filter(visit__in=visits, state=Photo.State.APPROVED)
        page = self.paginate_queryset(photos)
        return self.get_paginated_response(PhotoSerializer(page, many=True).data)


class VisitViewSet(CatalogViewSet):
    serializer_class = VisitSerializer
    queryset = Visit.objects.all()

    def get_queryset(self):
        visits = super().get_queryset()
        if self.action == "list":
            filters = VisitFilters(data=self.request.query_params)
            filters.is_valid(raise_exception=True)
            values = filters.validated_data
            visits = scoped_visits(values)
            if "place" in values:
                visits = visits.filter(place_id=values["place"]).order_by("-visited_on", "position", "pk")
        if self.action in {"list", "retrieve"}:
            return visits.select_related("place")
        return visits

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        return super().create(request, *args, **kwargs)


class MediaNegotiation(DefaultContentNegotiation):
    def select_renderer(self, request, renderers, format_suffix=None):
        # Media responses supply their own type. Only errors need a JSON renderer.
        return renderers[0], renderers[0].media_type


@api_view(["GET", "HEAD"])
@content_negotiation_class(MediaNegotiation)
def photo_media(request, photo_id, variant):
    keys = {"thumbnail": "thumbnail_key", "display": "display_key"}
    if variant != "video" and variant not in keys:
        raise NotFound()

    photo = get_object_or_404(Photo, pk=photo_id)
    try:
        if variant == "video":
            if not photo.video_key:
                raise NotFound()
            return video_response(request, video_path(photo.video_key, photo.sha256))
        file = photo_path(getattr(photo, keys[variant])).open("rb")
    except (OSError, RuntimeError, SuspiciousFileOperation, ValueError):
        raise NotFound("This photo copy is missing.") from None

    return FileResponse(file, content_type="image/webp", filename=f"{variant}.webp")
