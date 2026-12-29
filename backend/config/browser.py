"""Optional end-to-end checks against a local production build."""

from contextlib import asynccontextmanager
from datetime import date
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory

from asgiref.sync import sync_to_async
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import LiveServerTestCase, override_settings
from PIL import Image
from playwright.async_api import async_playwright, expect

from catalog.models import Photo, Place, Trip, Visit
from config.urls import BUILD


@override_settings(
    # Exercise the same routes as the local app.
    STATIC_URL="/static/",
    MEDIA_URL="http://unused.invalid/",
)
class JournalBrowserTest(LiveServerTestCase):
    host = "127.0.0.1"

    def setUp(self):
        self.assertTrue((BUILD / "index.html").is_file(), "Run npm.cmd run build in frontend first.")
        root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(self.settings(MEDIA_ROOT=root / "media"))
        self.source = root / "photos"
        self.source.mkdir()
        with Image.new("RGB", (720, 480), "teal") as photo:
            photo.save(self.source / "coast.jpg")
        get_user_model().objects.create_superuser("traveller", password="test-only-password")

    @asynccontextmanager
    async def signed_in_page(self, *, render_map=False):
        async with async_playwright() as playwright:
            args = ["--use-angle=swiftshader"] if render_map else ["--disable-webgl"]
            browser = await playwright.chromium.launch(channel="msedge", args=args)
            page = await browser.new_page(service_workers="block", viewport={"width": 1360, "height": 920})
            page.set_default_timeout(10000)

            async def local_only(route):
                if route.request.url.startswith(self.live_server_url + "/"):
                    await route.continue_()
                elif render_map and route.request.url == "https://tiles.openfreemap.org/styles/positron":
                    await route.fulfill(
                        headers={"Access-Control-Allow-Origin": "*"},
                        json={"version": 8, "sources": {}, "layers": [{"id": "background", "type": "background"}]},
                    )
                else:
                    await route.abort()

            await page.route("**/*", local_only)
            await page.goto(self.live_server_url)
            await page.get_by_label("Username").fill("traveller")
            await page.get_by_label("Password", exact=True).fill("test-only-password")
            await page.get_by_role("button", name="Sign in").click()
            try:
                yield page
            finally:
                await browser.close()

    async def test_map_controls_leave_corner_pins_clickable(self):
        day = date(2025, 8, 2)
        trip = await Trip.objects.acreate(title="Hill country", start_date=day, end_date=day)
        for index, name in enumerate(["North lookout", "South lookout"]):
            place = await Place.objects.acreate(name=name, latitude=18 - 3 * index, longitude=73 + 6 * index)
            await Visit.objects.acreate(trip=trip, place=place, position=index + 1, visited_on=day)
        async with self.signed_in_page(render_map=True) as page:
            panel = page.get_by_role("region", name="Travel map")
            fit = panel.get_by_role("button", name="Fit places")
            await fit.wait_for()
            for width, name in [(1360, "North lookout"), (360, "South lookout")]:
                await page.set_viewport_size({"width": width, "height": 920})
                await fit.click()
                await panel.get_by_role("button", name=name).click()
                await expect(page.get_by_role("heading", name=name)).to_be_visible()

    async def test_trip_import_review_and_gallery(self):
        async with self.signed_in_page() as page:
            nav = page.get_by_role("navigation", name="Main navigation")
            await nav.get_by_role("link", name="Trips").click()
            await page.get_by_label("Trip name").fill("Coast weekend")
            await page.get_by_label("Start date").fill("2025-08-02")
            await page.get_by_label("End date").fill("2025-08-03")
            await page.get_by_role("button", name="Create trip").click()
            for place, longitude in [("Harbour", "2"), ("West beach", "1")]:
                await page.get_by_role("button", name="Add stop").click()
                await page.get_by_label("Place name").fill(place)
                await page.get_by_label("Latitude").fill("0")
                await page.get_by_label("Longitude").fill(longitude)
                await page.get_by_role("button", name="Save stop").click()
                await expect(page.get_by_text(place, exact=True)).to_be_visible()
            await page.get_by_role("button", name="Move West beach up").click()
            first_stop = page.get_by_role("link", name="View photos at West beach, stop 1")
            await expect(first_stop).to_be_visible()

            trip = await Trip.objects.aget(title="Coast weekend")
            await sync_to_async(call_command)(
                "import_photos", str(self.source), source="device", trip=trip.pk, stdout=StringIO()
            )
            archive = nav.get_by_role("link", name="Archive")
            beach = page.get_by_role("list", name="Places").get_by_role("button", name="West beach")
            await archive.click()
            await beach.click()
            await expect(page.get_by_text("No approved photos here yet.")).to_be_visible()

            await page.get_by_role("link", name="1 to review").click()
            await page.get_by_role("checkbox", name="Select this page").check()
            await page.get_by_label("Assign to stop").select_option(index=1)
            await page.get_by_role("button", name="Apply to selection").click()
            await expect(page.get_by_text("No photos are waiting for review.")).to_be_visible()

            await page.set_viewport_size({"width": 360, "height": 740})
            await archive.click()
            await beach.click()
            opener = page.get_by_role("button", name="Open photo 1,")
            await expect(opener).to_be_in_viewport()
            self.assertTrue(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
            await opener.click()
            preview = page.get_by_role("dialog", name="Photo preview")
            image = preview.locator("img")
            await image.evaluate("img => img.decode()")
            url = await image.get_attribute("src")
            favorite = preview.get_by_role("button", name="Favorite")
            await favorite.click()
            await expect(favorite).to_have_attribute("aria-pressed", "true")
            await preview.get_by_role("button", name="Add caption").click()
            await preview.get_by_label("Caption", exact=True).fill("Blue hour")
            await preview.get_by_role("button", name="Save caption").click()
            await expect(preview.get_by_role("button", name="Edit caption")).to_be_enabled()
            await expect(preview.get_by_text("Blue hour", exact=True)).to_be_visible()
            await page.keyboard.press("Escape")
            await expect(preview).not_to_be_visible()
            await expect(opener).to_be_focused()

            await page.keyboard.press("Control+k")
            search = page.get_by_role("searchbox", name="Search photos")
            await expect(search).to_be_focused()
            await search.fill("weekend west blue")
            await search.press("Enter")
            await page.get_by_role("button", name="Favorites", exact=True).click()
            await page.reload()
            await expect(opener).to_be_visible()
            await expect(page.get_by_role("button", name="Favorites", exact=True)).to_have_attribute("aria-pressed", "true")
            self.assertTrue(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
            await opener.click()
            await expect(preview.get_by_text("Blue hour", exact=True)).to_be_visible()
            await expect(favorite).to_have_attribute("aria-pressed", "true")
            await favorite.click()
            await expect(favorite).to_have_attribute("aria-pressed", "false")
            await page.keyboard.press("Escape")
            await expect(page.get_by_text("0 photos", exact=True)).to_be_visible()
            await page.get_by_role("button", name="Clear filters").click()
            await expect(opener).to_be_visible()

            original = await Photo.objects.aget()
            await Photo.objects.abulk_create([
                Photo(
                    sha256=str(index).zfill(64), state=Photo.State.APPROVED,
                    visit_id=original.visit_id, width=original.width, height=original.height,
                    thumbnail_key=original.thumbnail_key, display_key=original.display_key,
                )
                for index in range(30)
            ])
            await page.reload()
            await page.get_by_role("button", name="Open photo 30,").click()
            await page.keyboard.press("ArrowRight")
            await expect(preview.get_by_text("31 of 31", exact=False)).to_be_visible()
            await page.keyboard.press("ArrowLeft")
            await expect(preview.get_by_text("30 of 31", exact=False)).to_be_visible()
            await page.keyboard.press("Escape")

            await page.get_by_role("button", name="Sign out").click()
            await expect(page.get_by_label("Username")).to_be_visible()
            response = await page.request.get(self.live_server_url + url)
            self.assertEqual(response.status, 403)
