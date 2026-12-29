from pathlib import Path

from django.urls import include, path
from django.views.static import serve

from config import auth

BUILD = Path(__file__).resolve().parents[2] / "frontend" / "dist"

urlpatterns = [
    path("", serve, {"document_root": BUILD, "path": "index.html"}),
    path("assets/<str:path>", serve, {"document_root": BUILD / "assets"}),
    path("api/v1/session/", auth.session, name="session"),
    path("api/v1/session/login/", auth.sign_in, name="sign-in"),
    path("api/v1/session/logout/", auth.sign_out, name="sign-out"),
    path("api/v1/imports/", include("imports.urls")),
    path("api/v1/", include("catalog.urls")),
]
