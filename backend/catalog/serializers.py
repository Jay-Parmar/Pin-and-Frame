from collections.abc import Mapping
from math import isfinite

from django.urls import reverse
from rest_framework import serializers
from rest_framework.exceptions import APIException

from catalog.models import Photo, Place, Trip, Visit


class StaleEdit(APIException):
    status_code = 409
    default_detail = "This record changed. Reload before saving your edits."


class VersionedSerializer(serializers.ModelSerializer):
    def to_internal_value(self, data):
        # Check even on PATCH, where DRF normally skips missing fields.
        if self.instance is not None and isinstance(data, Mapping):
            if not data.get("version"):
                raise serializers.ValidationError({"version": "Reload to get the current version."})
            if data["version"] != self.instance.version:
                raise StaleEdit()
        return super().to_internal_value(data)


class TripSerializer(VersionedSerializer):
    class Meta:
        model = Trip
        fields = ["id", "title", "start_date", "end_date", "version"]

    def validate(self, attrs):
        if self.instance:
            start = attrs.get("start_date", self.instance.start_date)
            end = attrs.get("end_date", self.instance.end_date)
        else:
            start, end = attrs["start_date"], attrs["end_date"]

        if end < start:
            raise serializers.ValidationError(
                {"end_date": "Use a date on or after the start."}
            )
        if (
            self.instance
            and self.instance.visits.exclude(visited_on__range=(start, end)).exists()
        ):
            raise serializers.ValidationError("Trip dates must include its visits.")
        return attrs


class CoverURL(serializers.Field):
    def to_representation(self, photo_id):
        return reverse("photo-media", args=[photo_id, "thumbnail"])


class TimelineSerializer(TripSerializer):
    cover = CoverURL(source="cover_id", read_only=True)
    photo_count = serializers.IntegerField(read_only=True)
    video_count = serializers.IntegerField(read_only=True)
    stop_count = serializers.IntegerField(read_only=True)

    class Meta(TripSerializer.Meta):
        fields = [*TripSerializer.Meta.fields, "cover", "photo_count", "video_count", "stop_count"]


class PlaceSerializer(VersionedSerializer):
    class Meta:
        model = Place
        fields = ["id", "name", "latitude", "longitude", "version"]

    def validate(self, attrs):
        for field in ("latitude", "longitude"):
            if field in attrs and not isfinite(attrs[field]):
                raise serializers.ValidationError({field: "Enter a finite coordinate."})
        return attrs


class VisitSerializer(VersionedSerializer):
    new_place = serializers.DictField(write_only=True, required=False)

    class Meta:
        model = Visit
        fields = [
            "id", "trip", "place", "new_place", "visited_on", "position", "version", "assignment_version",
        ]
        extra_kwargs = {"place": {"required": False}}
        validators = []

    def validate_new_place(self, value):
        # A new place needs all its fields even on a partial visit update.
        place = PlaceSerializer(data=value)
        place.is_valid(raise_exception=True)
        return place.validated_data

    def validate(self, attrs):
        if "new_place" in attrs and "place" in attrs:
            raise serializers.ValidationError("Choose a saved place or add a new one.")
        if not self.partial and "new_place" not in attrs and "place" not in attrs:
            raise serializers.ValidationError({"place": "Choose or add a place."})

        if self.instance:
            trip_id = self.instance.trip_id
            if "trip" in attrs and attrs["trip"].pk != trip_id:
                raise serializers.ValidationError({"trip": "A stop must stay on its original trip."})
            day = attrs.get("visited_on", self.instance.visited_on)
            position = attrs.get("position", self.instance.position)
        else:
            trip_id = attrs["trip"].pk
            day, position = attrs["visited_on"], attrs["position"]

        trip = Trip.objects.select_for_update().filter(pk=trip_id).first()
        if trip is None:
            raise serializers.ValidationError({"trip": "Choose an existing trip."})

        if not trip.start_date <= day <= trip.end_date:
            raise serializers.ValidationError(
                {"visited_on": "Use a date within the trip."}
            )
        matching = Visit.objects.filter(trip=trip, position=position)
        if self.instance:
            matching = matching.exclude(pk=self.instance.pk)
        if matching.exists():
            raise serializers.ValidationError(
                {"position": "This position is already in use."}
            )
        return attrs

    def save(self, **kwargs):
        if "new_place" in self.validated_data:
            kwargs["place"] = Place.objects.create(**self.validated_data.pop("new_place"))
        return super().save(**kwargs)


class VisitDetailSerializer(VisitSerializer):
    place = PlaceSerializer(read_only=True)

    class Meta(VisitSerializer.Meta):
        fields = ["id", "place", "visited_on", "position", "version", "assignment_version"]


class TripDetailSerializer(TripSerializer):
    visits = VisitDetailSerializer(many=True, read_only=True)

    class Meta(TripSerializer.Meta):
        fields = [*TripSerializer.Meta.fields, "visits"]


class ReorderStopsSerializer(serializers.Serializer):
    earlier = serializers.UUIDField()
    later = serializers.UUIDField()
    earlier_position = serializers.IntegerField(min_value=1)
    later_position = serializers.IntegerField(min_value=1)

    def validate(self, attrs):
        if attrs["earlier"] == attrs["later"]:
            raise serializers.ValidationError("Choose two different stops.")
        return attrs


class PhotoSerializer(serializers.ModelSerializer):
    thumbnail_url = serializers.SerializerMethodField()
    display_url = serializers.SerializerMethodField()
    video_url = serializers.SerializerMethodField()

    class Meta:
        model = Photo
        fields = [
            "id",
            "caption",
            "captured_on",
            "captured_at",
            "width",
            "height",
            "thumbnail_url",
            "display_url",
            "video_url",
            "visit",
        ]
        read_only_fields = fields

    def get_thumbnail_url(self, photo):
        return reverse("photo-media", args=[photo.id, "thumbnail"])

    def get_display_url(self, photo):
        return reverse("photo-media", args=[photo.id, "display"])

    def get_video_url(self, photo):
        if photo.video_key:
            return reverse("photo-media", args=[photo.id, "video"])
        return None


class MapFilters(serializers.Serializer):
    trip = serializers.UUIDField(required=False)
    year = serializers.IntegerField(required=False, min_value=1, max_value=9999)


class GalleryFilters(MapFilters):
    visit = serializers.UUIDField(required=False)


class VisitFilters(MapFilters):
    place = serializers.UUIDField(required=False)


class MapPlaceSerializer(serializers.Serializer):
    id = serializers.UUIDField(source="place_id")
    name = serializers.CharField(source="place__name")
    latitude = serializers.FloatField(source="place__latitude")
    longitude = serializers.FloatField(source="place__longitude")
    photo_count = serializers.IntegerField()
    cover = CoverURL(source="cover_id", read_only=True)
