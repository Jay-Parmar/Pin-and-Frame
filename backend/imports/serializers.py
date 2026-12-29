from rest_framework import serializers

from catalog.models import Photo
from catalog.serializers import PhotoSerializer

from .models import ImportItem, ImportRun
from .review import review_token, suggest_visit


class ImportRunSerializer(serializers.ModelSerializer):
    counts = serializers.SerializerMethodField()
    review_counts = serializers.SerializerMethodField()

    class Meta:
        model = ImportRun
        fields = [
            "id", "source", "trip", "status", "created_at", "finished_at", "counts", "review_counts",
        ]

    def get_counts(self, run):
        return {result: getattr(run, result) for result in ImportItem.Result.values}

    def get_review_counts(self, run):
        return {state: getattr(run, state) for state in Photo.State.values}


class ReviewPhotoSerializer(PhotoSerializer):
    review_token = serializers.SerializerMethodField()
    assigned_trip = serializers.UUIDField(source="visit.trip_id", read_only=True, allow_null=True)

    class Meta(PhotoSerializer.Meta):
        fields = [*PhotoSerializer.Meta.fields, "state", "review_token", "assigned_trip"]

    def get_review_token(self, photo):
        return review_token(photo)


class ImportItemFilters(serializers.Serializer):
    media_type = serializers.ChoiceField(choices=["photo", "video"], required=False)
    gps = serializers.ChoiceField(choices=["0", "1"], required=False)


class ImportItemSerializer(serializers.ModelSerializer):
    photo = ReviewPhotoSerializer(read_only=True)
    suggested_visit = serializers.UUIDField(read_only=True, allow_null=True)
    suggested_visit_version = serializers.CharField(read_only=True, allow_null=True)
    suggestion_reason = serializers.CharField(read_only=True, allow_null=True)

    class Meta:
        model = ImportItem
        fields = [
            "id", "name", "result", "issue", "captured_on", "captured_at", "published_at",
            "latitude", "longitude", "photo", "suggested_visit", "suggested_visit_version", "suggestion_reason",
        ]

    def to_representation(self, item):
        match, item.suggestion_reason = self.suggest_visit(item)
        item.suggested_visit = match.pk if match else None
        item.suggested_visit_version = match.assignment_version if match else None
        return super().to_representation(item)

    def suggest_visit(self, item):
        if item.photo is None or item.photo.state != Photo.State.PENDING:
            return None, None
        visits = self.context["candidate_visits"]
        match, reason = suggest_visit(item, visits, item.photo.captured_on)
        if match and any(
            suggest_visit(other, visits, item.photo.captured_on)[0] != match
            for other in getattr(item.photo, "observations", [])
            if other.pk != item.pk
        ):
            return None, None
        return match, reason


class ReviewSerializer(serializers.Serializer):
    photo_ids = serializers.ListField(
        child=serializers.UUIDField(), min_length=1, max_length=200
    )
    state = serializers.ChoiceField(choices=Photo.State.choices)
    run = serializers.PrimaryKeyRelatedField(
        queryset=ImportRun.objects.all(), pk_field=serializers.UUIDField()
    )
    review_tokens = serializers.DictField(child=serializers.CharField(max_length=32))
    confirm_other_trip = serializers.BooleanField(required=False, default=False)
    destination_trip = serializers.UUIDField(required=False)
    visit = serializers.UUIDField(allow_null=True, required=False)
    visit_version = serializers.CharField(max_length=32, required=False)
    captured_on = serializers.DateField(allow_null=True, required=False)

    def validate(self, values):
        approved = values["state"] == Photo.State.APPROVED
        assigned = values.get("visit") is not None
        if not approved and "destination_trip" in values:
            raise serializers.ValidationError({"destination_trip": "Choose a destination only when approving photos."})
        if approved != assigned:
            message = "Choose a visit to approve photos." if approved else "Clear the visit before changing the state."
            raise serializers.ValidationError({"visit": message})
        if approved and "visit_version" not in values:
            raise serializers.ValidationError({"visit_version": "Refresh the batch and choose a stop again."})
        if set(values["review_tokens"]) != set(map(str, values["photo_ids"])):
            raise serializers.ValidationError({"review_tokens": "Include a version for each selected photo."})
        return values
