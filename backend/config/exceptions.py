from rest_framework.exceptions import NotAuthenticated, PermissionDenied
from rest_framework.views import exception_handler

from config.auth import OWNER_SESSION_REQUIRED


def api_exception_handler(error, context):
    response = exception_handler(error, context)
    if isinstance(error, NotAuthenticated) or (
        isinstance(error, PermissionDenied) and error.get_codes() == OWNER_SESSION_REQUIRED
    ):
        response.data["code"] = OWNER_SESSION_REQUIRED
    return response
