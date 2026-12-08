from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import Client, TestCase

from config.auth import (
    OWNER_SESSION_REQUIRED,
    SIGN_IN_ATTEMPT_LIMIT,
    SIGN_IN_CACHE_KEY,
    SIGN_IN_WINDOW_SECONDS,
)


class OwnerSessionTests(TestCase):
    def setUp(self):
        cache.delete(SIGN_IN_CACHE_KEY)
        self.addCleanup(cache.delete, SIGN_IN_CACHE_KEY)
        self.browser = Client(enforce_csrf_checks=True)
        self.password = "test-owner-login"
        get_user_model().objects.create_superuser(username="owner", password=self.password)

    def post(self, path, data, token=None):
        headers = {"X-CSRFToken": token} if token else {}
        return self.browser.post(path, data, content_type="application/json", headers=headers)

    def test_owner_signs_in_and_out_with_csrf(self):
        session_url = "/api/v1/session/"
        login_url = "/api/v1/session/login/"
        credentials = {"username": "owner", "password": self.password}
        self.assertEqual(self.browser.get(session_url).json(), {"authenticated": False, "username": None})
        self.assertEqual(self.post(login_url, credentials).status_code, 403)

        token = self.browser.cookies["csrftoken"].value
        response = self.post(login_url, credentials, token)
        self.assertEqual(response.json(), {"authenticated": True, "username": "owner"})
        self.assertTrue(response.cookies["sessionid"]["httponly"])
        self.assertEqual(response.cookies["sessionid"]["samesite"], "Strict")
        self.assertEqual(response.cookies["csrftoken"]["samesite"], "Strict")
        self.assertTrue(self.browser.get(session_url).json()["authenticated"])

        token = self.browser.cookies["csrftoken"].value
        response = self.post("/api/v1/session/logout/", {}, token)
        self.assertFalse(response.json()["authenticated"])
        self.assertFalse(self.browser.get(session_url).json()["authenticated"])

    def test_regular_users_cannot_sign_in(self):
        get_user_model().objects.create_user(username="viewer", password=self.password)
        self.browser.get("/api/v1/session/")
        token = self.browser.cookies["csrftoken"].value
        response = self.post(
            "/api/v1/session/login/",
            {"username": "viewer", "password": self.password},
            token,
        )
        self.assertEqual(response.status_code, 401)

    def test_sign_in_requires_the_exact_browser_origin(self):
        self.browser.get("/api/v1/session/")
        token = self.browser.cookies["csrftoken"].value
        credentials = {"username": "owner", "password": self.password}
        headers = {"Host": "127.0.0.1:5195", "X-CSRFToken": token}

        response = self.browser.post(
            "/api/v1/session/login/",
            credentials,
            content_type="application/json",
            headers={**headers, "Origin": "http://127.0.0.1:5173"},
        )
        self.assertEqual(response.status_code, 403)

        response = self.browser.post(
            "/api/v1/session/login/",
            credentials,
            content_type="application/json",
            headers={**headers, "Origin": "http://127.0.0.1:5195"},
        )
        self.assertEqual(response.status_code, 200)

    def test_sign_in_stops_checking_passwords_after_attempt_limit(self):
        self.browser.get("/api/v1/session/")
        token = self.browser.cookies["csrftoken"].value
        credentials = {"username": "owner", "password": "incorrect"}
        url = "/api/v1/session/login/"
        with patch("config.auth.authenticate", return_value=None) as authenticate:
            for _ in range(SIGN_IN_ATTEMPT_LIMIT):
                self.assertEqual(self.post(url, credentials, token).status_code, 401)
            response = self.post(url, credentials, token)
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response["Retry-After"], str(SIGN_IN_WINDOW_SECONDS))
        self.assertEqual(authenticate.call_count, SIGN_IN_ATTEMPT_LIMIT)

    def test_successful_sign_in_clears_the_attempts(self):
        cache.set(SIGN_IN_CACHE_KEY, SIGN_IN_ATTEMPT_LIMIT - 1, SIGN_IN_WINDOW_SECONDS)
        self.browser.get("/api/v1/session/")
        token = self.browser.cookies["csrftoken"].value
        response = self.post(
            "/api/v1/session/login/",
            {"username": "owner", "password": self.password},
            token,
        )
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(cache.get(SIGN_IN_CACHE_KEY))

    def test_invalid_credential_text_is_rejected_before_authentication(self):
        self.browser.get("/api/v1/session/")
        token = self.browser.cookies["csrftoken"].value
        credentials = (
            {"username": "owner\x00", "password": self.password},
            {"username": "owner\ud800", "password": self.password},
            {"username": "owner", "password": "\ud800"},
        )
        with patch("config.auth.authenticate") as authenticate:
            for payload in credentials:
                response = self.post("/api/v1/session/login/", payload, token)
                self.assertEqual(response.status_code, 400)
        authenticate.assert_not_called()


class PrivateApiTests(TestCase):
    def test_api_reports_missing_or_revoked_owner_session(self):
        response = self.client.get("/api/v1/trips/")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["code"], OWNER_SESSION_REQUIRED)

        owner = get_user_model().objects.create_superuser(username="owner")
        self.client.force_login(owner)
        owner.is_superuser = False
        owner.save(update_fields=["is_superuser"])
        response = self.client.get("/api/v1/trips/")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["code"], OWNER_SESSION_REQUIRED)

    def test_csrf_failure_does_not_report_an_expired_session(self):
        owner = get_user_model().objects.create_superuser(username="owner")
        browser = Client(enforce_csrf_checks=True)
        browser.force_login(owner)
        response = browser.post("/api/v1/trips/", {}, content_type="application/json")
        self.assertEqual(response.status_code, 403)
        self.assertNotIn("code", response.json())

    def test_api_data_and_errors_use_private_response_headers(self):
        for response in (
            self.client.get("/api/v1/trips/"),
            self.client.get("/api/v1/session/"),
        ):
            self.assertIn("no-store", response["Cache-Control"])
            self.assertIn("private", response["Cache-Control"])
            self.assertEqual(response["Cross-Origin-Resource-Policy"], "same-origin")

        owner = get_user_model().objects.create_superuser(username="owner")
        self.client.force_login(owner)
        response = self.client.get("/api/v1/trips/")
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response["Cache-Control"])
        self.assertEqual(response["Cross-Origin-Resource-Policy"], "same-origin")

    def test_non_loopback_peer_cannot_access_the_api(self):
        response = self.client.get(
            "/api/v1/session/",
            REMOTE_ADDR="192.0.2.10",
            HTTP_X_FORWARDED_FOR="127.0.0.1",
        )
        self.assertEqual(response.status_code, 403)
        self.assertIn("no-store", response["Cache-Control"])

    def test_oversized_api_body_is_rejected(self):
        with self.settings(DATA_UPLOAD_MAX_MEMORY_SIZE=64):
            response = self.client.post(
                "/api/v1/trips/", {"title": "A" * 160}, content_type="application/json"
            )
        self.assertEqual(response.status_code, 413)
        self.assertIn("no-store", response["Cache-Control"])

    def test_json_parse_depth_error_returns_a_bad_request(self):
        owner = get_user_model().objects.create_superuser(username="owner")
        self.client.force_login(owner)
        with patch("rest_framework.parsers.json.load", side_effect=RecursionError):
            response = self.client.post("/api/v1/trips/", {}, content_type="application/json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"detail": "The JSON request is too deeply nested."})
