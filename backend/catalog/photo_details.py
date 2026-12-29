from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import NotFound
from rest_framework.response import Response

from catalog.models import Photo


class CaptionField(serializers.CharField):
    def to_internal_value(self, data):
        if not isinstance(data, str):
            self.fail("invalid")
        return super().to_internal_value(data)


class PhotoCaptionSerializer(serializers.Serializer):
    caption = CaptionField(allow_blank=True, max_length=2_200)
    previous_caption = CaptionField(allow_blank=True, trim_whitespace=False, required=False)


class PhotoFavoriteSerializer(serializers.Serializer):
    favorite = serializers.BooleanField()


@api_view(["PATCH"])
def photo_caption(request, photo_id):
    payload = PhotoCaptionSerializer(data=request.data)
    payload.is_valid(raise_exception=True)
    values = payload.validated_data
    approved = Photo.objects.filter(pk=photo_id, state=Photo.State.APPROVED)
    target = approved
    if "previous_caption" in values:
        target = target.filter(caption=values["previous_caption"])
    if not target.update(caption=values["caption"]):
        if approved.exists():
            return Response({"detail": "The caption has changed. Reload before editing."}, status=409)
        raise NotFound()
    return Response({"caption": values["caption"]})


@api_view(["PATCH"])
def photo_favorite(request, photo_id):
    payload = PhotoFavoriteSerializer(data=request.data, partial=True)
    payload.is_valid(raise_exception=True)
    if "favorite" not in payload.validated_data:
        raise serializers.ValidationError({"favorite": "Choose a favorite setting."})
    updated = Photo.objects.filter(pk=photo_id, state=Photo.State.APPROVED).update(
        favorite=payload.validated_data["favorite"]
    )
    if not updated:
        raise NotFound()
    return Response(payload.validated_data)
