from django.urls import path
from rest_framework.routers import SimpleRouter

from catalog.library import PhotoLibrary
from catalog.photo_details import photo_caption, photo_favorite
from catalog.views import PlaceViewSet, TripViewSet, VisitViewSet, photo_media

router = SimpleRouter(use_regex_path=False)
router.register("trips", TripViewSet)
router.register("places", PlaceViewSet)
router.register("visits", VisitViewSet)

urlpatterns = [
    path("photos/", PhotoLibrary.as_view(), name="photo-library"),
    path("photos/<uuid:photo_id>/caption/", photo_caption, name="photo-caption"),
    path("photos/<uuid:photo_id>/favorite/", photo_favorite, name="photo-favorite"),
    path("photos/<uuid:photo_id>/<str:variant>/", photo_media, name="photo-media"),
    *router.urls,
]
