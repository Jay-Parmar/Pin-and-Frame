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


@api_view(["PATCH"])
def photo_caption(request, photo_id):
    payload = PhotoCaptionSerializer(data=request.data)
    payload.is_valid(raise_exception=True)
    updated = Photo.objects.filter(pk=photo_id, state=Photo.State.APPROVED).update(
        caption=payload.validated_data["caption"]
    )
    if not updated:
        raise NotFound()
    return Response(payload.validated_data)
