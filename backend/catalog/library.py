from django.db.models import F, Q
from rest_framework import serializers
from rest_framework.generics import ListAPIView

from .models import Photo
from .serializers import GalleryFilters, PhotoSerializer


class LibraryFilters(GalleryFilters):
    place = serializers.UUIDField(required=False)
    media_type = serializers.ChoiceField(choices=["photo", "video"], required=False)
    q = serializers.CharField(max_length=120, required=False, allow_blank=True)
    favorite = serializers.BooleanField(required=False)
    sort = serializers.ChoiceField(choices=["newest", "oldest"], default="newest")


class LibraryPhotoSerializer(PhotoSerializer):
    trip = serializers.UUIDField(source="visit.trip_id")
    trip_title = serializers.CharField(source="visit.trip.title")
    visited_on = serializers.DateField(source="visit.visited_on")
    place = serializers.UUIDField(source="visit.place_id")
    place_name = serializers.CharField(source="visit.place.name")

    class Meta(PhotoSerializer.Meta):
        fields = [
            *PhotoSerializer.Meta.fields, "favorite", "trip", "trip_title", "visited_on", "place", "place_name",
        ]
        read_only_fields = fields


def approved_photos():
    return Photo.objects.filter(state=Photo.State.APPROVED).select_related(
        "visit__trip", "visit__place"
    )


class PhotoLibrary(ListAPIView):
    serializer_class = LibraryPhotoSerializer

    def get_queryset(self):
        # Omitted filters are not unchecked form inputs.
        filters = LibraryFilters(data=self.request.query_params.dict())
        filters.is_valid(raise_exception=True)
        values = filters.validated_data
        photos = approved_photos()
        if values.get("media_type") == "video":
            photos = photos.exclude(video_key="")
        elif values.get("media_type") == "photo":
            photos = photos.filter(video_key="")
        for key, field in (
            ("place", "visit__place_id"),
            ("visit", "visit_id"),
            ("year", "visit__visited_on__year"),
            ("trip", "visit__trip_id"),
            ("favorite", "favorite"),
        ):
            if key in values:
                photos = photos.filter(**{field: values[key]})
        for word in values.get("q", "").split():
            photos = photos.filter(
                Q(caption__icontains=word)
                | Q(visit__place__name__icontains=word)
                | Q(visit__trip__title__icontains=word)
            )
        if values["sort"] == "newest":
            photos = photos.order_by(F("captured_on").desc(nulls_last=True), "id")
        return photos

    def get_paginated_response(self, data):
        response = super().get_paginated_response(data)
        response.data["offset"] = self.paginator.page.start_index() - 1 if data else 0
        return response
