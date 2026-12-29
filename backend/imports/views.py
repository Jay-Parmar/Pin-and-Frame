from django.db import transaction
from django.db.models import Count, Exists, OuterRef, Prefetch, Q, Window
from django.db.models.functions import RowNumber
from django.shortcuts import get_object_or_404
from django.utils.functional import cached_property
from rest_framework import generics, serializers, status
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework.views import APIView

from catalog.models import Photo, Place, Visit
from catalog.serializers import StaleEdit

from .models import ImportItem, ImportRun
from .review import review_summary, review_token
from .serializers import ImportItemFilters, ImportItemSerializer, ImportRunSerializer, ReviewSerializer


class ImportRunList(generics.ListAPIView):
    serializer_class = ImportRunSerializer
    queryset = ImportRun.objects.annotate(
        **{
            result: Count("items", filter=Q(items__result=result))
            for result in ImportItem.Result.values
        },
        **{
            state: Count("items__photo", filter=Q(items__photo__state=state), distinct=True)
            for state in Photo.State.values
        },
    ).order_by("-created_at", "id")


@api_view(["GET"])
def import_summary(request):
    return Response(review_summary())


class ImportItemList(generics.ListAPIView):
    serializer_class = ImportItemSerializer

    @cached_property
    def run(self):
        return get_object_or_404(ImportRun, pk=self.kwargs["run_id"])

    def get_queryset(self):
        items = self.run.items.select_related("photo__visit")
        filters = ImportItemFilters(data=self.request.query_params.dict())
        filters.is_valid(raise_exception=True)
        values = filters.validated_data
        if values:
            items = items.filter(
                result__in=[ImportItem.Result.IMPORTED, ImportItem.Result.REUSED],
                photo__isnull=False,
            )
        if values.get("media_type") == "video":
            items = items.exclude(photo__video_key="")
        elif values.get("media_type") == "photo":
            items = items.filter(photo__video_key="")
        status = self.request.query_params.get("status", "all")
        unique = status in Photo.State.values and self.request.query_params.get("unique") == "1"
        if values.get("gps") == "1":
            items = items.filter(latitude__isnull=False, longitude__isnull=False)
        elif values.get("gps") == "0":
            if unique:
                # A second copy may carry coordinates even if the first one does not.
                located = self.run.items.filter(
                    photo_id=OuterRef("photo_id"), latitude__isnull=False, longitude__isnull=False,
                )
                items = items.filter(~Exists(located))
            else:
                items = items.filter(Q(latitude__isnull=True) | Q(longitude__isnull=True))

        if status == "all":
            return items
        if status in Photo.State.values:
            items = items.filter(photo__state=status)
            if not unique:
                return items
            items = items.alias(
                occurrence=Window(
                    RowNumber(), partition_by="photo_id", order_by=["created_at", "id"]
                )
            ).filter(occurrence=1)
            if status == Photo.State.PENDING:
                observations = ImportItem.objects.filter(run=self.run).order_by().only(
                    "photo_id", "captured_on", "published_at", "latitude", "longitude"
                )
                items = items.prefetch_related(
                    Prefetch("photo__import_items", queryset=observations, to_attr="observations")
                )
            return items
        if status in {ImportItem.Result.FAILED, ImportItem.Result.SKIPPED}:
            return items.filter(result=status)
        raise serializers.ValidationError({"status": "Choose a valid import item status."})

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["candidate_visits"] = Visit.objects.filter(trip_id=self.run.trip_id).select_related("place")
        return context


class ReviewPhotos(APIView):
    @transaction.atomic
    def post(self, request):
        serializer = ReviewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        photo_ids = set(values["photo_ids"])
        run = values["run"]
        destination_trip = values.get("destination_trip", run.trip_id)
        photos = Photo.objects.filter(pk__in=photo_ids).filter(pk__in=run.items.values("photo_id"))
        visit = None
        if values.get("visit") is not None:
            visit = Visit.objects.select_for_update().filter(pk=values["visit"]).first()
            if visit is None:
                raise StaleEdit("That stop was removed. Refresh the batch and choose another stop.")
            if destination_trip != visit.trip_id:
                raise serializers.ValidationError({"visit": "Choose a stop from the selected trip."})
            # Read the destination only after locking the visit that points to it.
            visit.place = Place.objects.select_for_update().get(pk=visit.place_id)
            if visit.assignment_version != values["visit_version"]:
                raise StaleEdit("The selected stop changed. Refresh the batch and check its details.")
        locked = list(
            photos.order_by("pk")
            .select_related("visit")
            .select_for_update(of=("self",))
            .only("state", "visit__trip_id", "captured_on", "captured_at")
        )
        if len(locked) != len(photo_ids):
            raise serializers.ValidationError({"photo_ids": "One or more photos are unavailable for review."})
        tokens = values["review_tokens"]
        if any(review_token(photo) != tokens[str(photo.pk)] for photo in locked):
            return Response(
                {"detail": "A selected photo changed. Refresh the batch and review your selection again."},
                status=status.HTTP_409_CONFLICT,
            )
        if not values["confirm_other_trip"]:
            if any(photo.visit_id and photo.visit.trip_id != destination_trip for photo in locked):
                return Response(
                    {"detail": "Some photos belong to another trip. Refresh the batch and confirm the change."},
                    status=status.HTTP_409_CONFLICT,
                )

        updates = {"state": values["state"], "visit": visit}
        if "captured_on" in values:
            day = values["captured_on"]
            if day is None:
                updates["captured_at"] = None
            else:
                photos.exclude(captured_on=day).update(captured_at=None)
            updates["captured_on"] = day
        return Response({"updated": photos.update(**updates)})
