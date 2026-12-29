"""Optional end-to-end checks against a local production build."""

import json
import os
import shutil
import subprocess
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
    async def signed_in_page(self, *, render_map=False, fail_map_chunk=False):
        async with async_playwright() as playwright:
            args = ["--use-angle=swiftshader"] if render_map else ["--disable-webgl"]
            browser = await playwright.chromium.launch(channel="msedge", args=args)
            page = await browser.new_page(service_workers="block", viewport={"width": 1360, "height": 920})
            page.set_default_timeout(10000)

            async def local_only(route):
                if fail_map_chunk and "/assets/TravelMap-" in route.request.url:
                    await route.abort()
                elif route.request.url.startswith(self.live_server_url + "/"):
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
                await page.get_by_role("navigation", name="Main navigation").wait_for()
                yield page
            finally:
                await browser.close()

    async def create_stop(self):
        start = date(2026, 10, 1)
        trip = await Trip.objects.acreate(title="October drive", start_date=start, end_date=date(2026, 10, 4))
        place = await Place.objects.acreate(name="Pier", latitude=10, longitude=5)
        return await Visit.objects.acreate(trip=trip, place=place, position=1, visited_on=start)

    async def import_photo(self, visit):
        await sync_to_async(call_command)(
            "import_photos", str(self.source), source="device", trip=visit.trip_id, stdout=StringIO()
        )
        return await Photo.objects.aget()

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

    async def test_local_atlas_clusters_and_street_detail_on_demand(self):
        pier = await self.create_stop()
        day = pier.visited_on
        for number, longitude in enumerate([5.001, 60], 2):
            place = await Place.objects.acreate(name=f"Point {number}", latitude=11, longitude=longitude)
            await Visit.objects.acreate(trip_id=pier.trip_id, place=place, position=number, visited_on=day)
        async with self.signed_in_page(render_map=True) as page:
            await page.set_viewport_size({"width": 375, "height": 780})
            requests = []
            page.on("request", lambda req: requests.append(req.url))
            await page.reload()
            panel = page.get_by_role("region", name="Travel map")
            await panel.get_by_role("button", name="2 nearby places").click()
            await panel.get_by_role("button", name="Zoom to group").click()
            await panel.get_by_role("button", name="Point 2").click()
            await expect(page.get_by_role("heading", name="Point 2")).to_be_visible()
            self.assertFalse(any("StreetMap-" in url or "openfreemap.org" in url for url in requests))
            await page.get_by_role("button", name="Street detail").click()
            await expect(panel.get_by_role("button", name="Fit places")).to_be_visible()
            self.assertTrue(any("openfreemap.org" in url for url in requests))
            await page.get_by_role("button", name="Offline map").click()
            await expect(panel.get_by_role("button", name="Point 2")).to_be_visible()
            self.assertTrue(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"))

    async def test_find_a_place_in_a_dense_group_with_the_keyboard(self):
        first = await self.create_stop()
        for position in range(2, 7):
            place = await Place.objects.acreate(
                name="Café terrace" if position == 4 else f"Beach {position}",
                latitude=10, longitude=5,
            )
            await Visit.objects.acreate(
                trip_id=first.trip_id, place=place, position=position, visited_on=first.visited_on,
            )
        async with self.signed_in_page() as page:
            panel = page.get_by_role("region", name="Travel map")
            cluster = panel.get_by_role("button", name="6 nearby places")
            await cluster.click()
            search = panel.get_by_role("searchbox", name="Search nearby places")
            await search.fill("waterfall")
            await expect(panel.get_by_text("No matching places.")).to_be_visible()
            await search.press("Escape")
            await expect(cluster).to_be_focused()
            await cluster.press("Enter")
            await search.fill("cafe")
            await expect(panel.get_by_role("button", name="Beach 3")).to_have_count(0)
            await panel.get_by_role("button", name="Café terrace").click()
            await expect(page.get_by_role("heading", name="Café terrace")).to_be_visible()

    async def test_review_to_a_different_trip_keeps_the_batch_and_resets_the_stop(self):
        original = await self.create_stop()
        photo = await self.import_photo(original)
        day = original.visited_on
        trip = await Trip.objects.acreate(title="Second trip", start_date=day, end_date=day)
        visit = await Visit.objects.acreate(trip=trip, place_id=original.place_id, position=1, visited_on=day)
        async with self.signed_in_page() as page:
            await page.get_by_role("link", name="1 to review").click()
            await page.get_by_label("Select coast.jpg").check()
            stop = page.get_by_label("Assign to stop")
            await stop.select_option(str(original.pk))
            await page.get_by_label("Destination trip").select_option(str(trip.pk))
            await expect(stop).to_have_value("")
            await stop.select_option(str(visit.pk))
            await page.get_by_role("button", name="Apply to selection").click()
            await expect(page.get_by_text("No photos are waiting for review.")).to_be_visible()
            await photo.arefresh_from_db()
            self.assertEqual(photo.visit_id, visit.pk)
            self.assertEqual(photo.state, Photo.State.APPROVED)
            self.assertTrue(await photo.import_items.filter(run__trip_id=original.trip_id).aexists())

    async def test_compare_with_stop_and_inspect_photos_before_review(self):
        visit = await self.create_stop()
        pending = await self.import_photo(visit)
        other = await Visit.objects.acreate(
            trip_id=visit.trip_id, place_id=visit.place_id, position=2, visited_on=visit.visited_on,
        )
        for n, destination in enumerate([visit, visit, other], 1):
            await Photo.objects.acreate(
                sha256=str(n) * 64, width=pending.width, height=pending.height,
                thumbnail_key=pending.thumbnail_key, display_key=pending.display_key,
                visit=destination, state=Photo.State.APPROVED, caption=f"Reference {n}",
            )
        async with self.signed_in_page() as page:
            await page.get_by_role("link", name="1 to review").click()
            selection = page.get_by_label("Select coast.jpg")
            await selection.check()
            stop = page.get_by_label("Assign to stop")
            await stop.select_option(str(visit.pk))
            compare = page.get_by_role("button", name="Compare photos")
            await compare.click()
            dialog = page.get_by_role("dialog", name="Compare with Pier")
            await expect(dialog.get_by_text("1 of 2", exact=True)).to_be_visible()
            await page.keyboard.press("ArrowRight")
            await expect(dialog.get_by_text("2 of 2", exact=True)).to_be_visible()
            await page.set_viewport_size({"width": 360, "height": 800})
            await expect(dialog.get_by_role("button", name="Open selected photo")).to_be_visible()
            self.assertTrue(await dialog.evaluate("d => d.scrollWidth <= d.clientWidth + 1"))
            await dialog.get_by_role("button", name="Open approved photo").click()
            preview = page.get_by_role("dialog", name="Photo preview")
            await preview.get_by_role("button", name="Zoom in").click()
            zoom = preview.get_by_label("Zoom level")
            await expect(zoom).to_have_text("150%")
            await page.keyboard.press("0")
            await expect(zoom).to_have_text("100%")
            await page.keyboard.press("+")
            await expect(zoom).to_have_text("150%")
            await page.keyboard.press("ArrowLeft")
            await expect(zoom).to_have_text("100%")
            await page.keyboard.press("Escape")
            await expect(dialog.get_by_text("1 of 2", exact=True)).to_be_visible()
            await page.keyboard.press("Escape")
            await expect(dialog).not_to_be_visible()
            await expect(compare).to_be_focused()
            await expect(selection).to_be_checked()
            await expect(stop).to_have_value(str(visit.pk))
            await pending.arefresh_from_db()
            self.assertEqual(pending.state, Photo.State.PENDING)

    async def test_map_preference_and_year_scoped_cover(self):
        visit = await self.create_stop()
        await Trip.objects.filter(pk=visit.trip_id).aupdate(end_date=date(2027, 1, 2))
        photo = await self.import_photo(visit)
        await Photo.objects.filter(pk=photo.pk).aupdate(visit=visit, state=Photo.State.APPROVED)
        async with self.signed_in_page() as page:
            toggle = page.get_by_role("checkbox", name="Show map", exact=True)
            await toggle.uncheck()
            await expect(page.get_by_role("region", name="Travel map")).not_to_be_visible()
            requests = []
            page.on("request", lambda req: requests.append(req.url))
            await page.reload()
            await expect(toggle).not_to_be_checked()
            trip = page.get_by_role("button", name="October drive")
            await expect(trip.locator("img")).to_be_visible()
            await page.get_by_label("Filter by year").select_option("2027")
            await expect(trip).to_be_visible()
            await expect(trip.locator("img")).to_have_count(0)
            await page.get_by_label("Filter by year").select_option("2026")
            await page.get_by_role("list", name="Places").get_by_role("button", name="Pier").click()
            await expect(page.get_by_role("button", name="Open photo 1,")).to_be_visible()
            await page.get_by_role("link", name="Trips", exact=True).click()
            await trip.click()
            await page.get_by_role("button", name="Add stop").click()
            await page.get_by_role("button", name="Pick on map").click()
            await expect(toggle).not_to_be_checked()
            await expect(page.get_by_label("Latitude")).to_be_editable()
            self.assertFalse(any("/assets/TravelMap-" in url or "openfreemap.org" in url for url in requests))

    async def test_trip_draft_and_stale_stop(self):
        visit = await self.create_stop()
        async with self.signed_in_page() as page:
            await page.get_by_role("link", name="Trips", exact=True).click()
            await page.get_by_role("button", name="October drive").click()
            await page.get_by_text("Import photos for this trip").click()
            await page.get_by_role("checkbox", name="Check and repair existing photo copies").check()
            await page.get_by_role("button", name="Use trip dates").click()
            await expect(page.locator("code.command")).to_contain_text("--to-date 2026-10-04 --repair-media")
            await page.get_by_role("button", name="Edit Pier stop").click()
            day = page.get_by_label("Visit date")
            await day.fill("2026-10-02")
            await page.get_by_role("button", name="Edit saved place").click()
            await page.get_by_label("Place name").fill("New pier")
            await page.get_by_role("button", name="Save place").click()
            await expect(page.get_by_text("Place updated", exact=False)).to_be_visible()
            await expect(day).to_have_value("2026-10-02")
            page.once("dialog", lambda dialog: dialog.dismiss())
            await page.go_back()
            await expect(page).to_have_url(self.live_server_url + "/?view=trips&trip=" + str(visit.trip_id))
            await expect(day).to_have_value("2026-10-02")
            await page.get_by_role("button", name="Save stop").click()
            edit = page.get_by_role("button", name="Edit New pier stop")
            await expect(edit).to_be_enabled()
            await edit.click()
            await day.fill("2026-10-03")
            other = await Place.objects.acreate(name="Bay", latitude=1, longitude=1)
            await Visit.objects.filter(pk=visit.pk).aupdate(place=other)
            await page.get_by_role("button", name="Save stop").click()
            await expect(page.get_by_role("alert")).to_contain_text("changed")
            await expect(day).to_have_value("2026-10-03")
            await visit.arefresh_from_db()
            self.assertEqual(visit.place_id, other.id)
            self.assertEqual(visit.visited_on, date(2026, 10, 2))

    async def test_review_draft_and_changed_destination(self):
        visit = await self.create_stop()
        photo = await self.import_photo(visit)
        await self.import_photo(visit)
        async with self.signed_in_page() as page:
            await page.get_by_role("link", name="1 to review").click()
            await page.get_by_role("button", name="Add stop", exact=True).click()
            name = page.get_by_label("Place name")
            await name.fill("Draft stop")
            for label in ["Refresh", "Approved", "Sign out"]:
                page.once("dialog", lambda dialog: dialog.dismiss())
                await page.get_by_role("button", name=label).click()
                await expect(name).to_have_value("Draft stop")
            batch = page.get_by_label("Import batch")
            original = await batch.input_value()
            page.once("dialog", lambda dialog: dialog.dismiss())
            await batch.select_option(index=1)
            await expect(batch).to_have_value(original)
            await expect(name).to_have_value("Draft stop")
            page.once("dialog", lambda dialog: dialog.accept())
            await page.get_by_role("button", name="Refresh").click()
            await expect(name).not_to_be_visible()
            await page.get_by_label("Select this page").check()
            await page.get_by_label("Assign to stop").select_option(index=1)
            await Place.objects.filter(pk=visit.place_id).aupdate(name="Updated pier")
            await page.get_by_role("button", name="Apply to selection").click()
            await expect(page.get_by_role("alert")).to_contain_text("stop changed")
            await photo.arefresh_from_db()
            self.assertEqual(photo.state, Photo.State.PENDING)

    async def test_instagram_story_video_review_and_playback(self):
        ffmpeg = shutil.which(os.environ.get("PINFRAME_FFMPEG") or "ffmpeg")
        if not ffmpeg:
            self.skipTest("FFmpeg is needed to generate the story video.")
        visit = await self.create_stop()
        await sync_to_async(subprocess.run)(
            [
                ffmpeg, "-nostdin", "-v", "error", "-f", "lavfi",
                "-i", "color=c=teal:s=180x320:r=12:d=12", "-an", "-c:v", "libx264",
                "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(self.source / "pier.mp4"),
            ],
            check=True, timeout=30, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        # The second item makes ArrowRight a gallery shortcut outside the video controls.
        stories = [
            {
                "uri": "pier.mp4", "title": "Pier at dawn",
                "media_metadata": {"video_metadata": {"exif_data": [{"latitude": 10, "longitude": 5}]}},
            },
            {"uri": "coast.jpg"},
        ]
        (self.source / "stories.json").write_text(json.dumps({"ig_stories": stories}), encoding="utf-8")
        await sync_to_async(call_command)(
            "import_photos", str(self.source), source="instagram", trip=visit.trip_id,
            include_videos=True, stdout=StringIO(),
        )

        async with self.signed_in_page() as page:
            await page.get_by_role("link", name="Trips", exact=True).click()
            await page.get_by_role("button", name="October drive").click()
            await page.get_by_text("Import photos for this trip").click()
            include = page.get_by_role("checkbox", name="Include videos")
            await expect(include).not_to_be_checked()
            await include.check()
            await expect(page.locator("code.command")).to_contain_text("--include-videos")
            await page.get_by_label("Photo source").select_option("device")
            await expect(include).not_to_be_visible()
            await expect(page.locator("code.command")).not_to_contain_text("--include-videos")

            await page.get_by_role("link", name="Imports", exact=True).click()
            media = page.get_by_role("combobox", name="Media type")
            gps = page.get_by_role("combobox", name="GPS filter")
            await media.select_option("photo")
            await expect(page.get_by_label("Select coast.jpg")).to_be_visible()
            await gps.select_option("1")
            await expect(page.get_by_text("No items match these filters.")).to_be_visible()
            await media.select_option("video")
            await expect(page.get_by_label("Select pier.mp4")).to_be_visible()
            await expect(page.get_by_label("Select coast.jpg")).to_have_count(0)
            await gps.select_option("0")
            await expect(page.get_by_text("No items match these filters.")).to_be_visible()
            await page.reload()
            await expect(gps).to_have_value("0")
            await media.select_option("")
            await expect(page.get_by_label("Select coast.jpg")).to_be_visible()
            await expect(page.get_by_label("Select pier.mp4")).to_have_count(0)
            await gps.select_option("")
            await page.get_by_role("button", name="Preview video pier.mp4").click()
            preview = page.get_by_role("dialog", name="Video preview")
            player = preview.locator("video")
            await expect(player).to_have_js_property("controls", True)
            await expect(player).to_have_js_property("paused", True)
            self.assertTrue(await player.get_attribute("poster"))
            await player.evaluate("video => video.play()")
            await page.wait_for_function("() => document.querySelector('video')?.currentTime > 0")
            await player.evaluate("video => { video.pause(); video.currentTime = 2 }")
            await page.wait_for_function("""() => {
                const video = document.querySelector('video')
                return video?.currentTime >= 2 && !video.seeking
            }""")
            await player.press("ArrowRight")
            await expect(player).to_be_visible()
            await preview.get_by_role("button", name="Inspect frame").click()
            await expect(player).to_have_js_property("paused", True)
            await expect(player).to_have_js_property("controls", False)
            await expect(preview.get_by_label("Zoom level")).to_have_text("200%")
            await page.wait_for_function("() => !document.querySelector('video').seeking")
            before = await player.evaluate("video => video.currentTime")
            await preview.get_by_role("button", name="Step forward 0.1 seconds").click()
            await page.wait_for_function("() => !document.querySelector('video').seeking")
            self.assertAlmostEqual(await player.evaluate("video => video.currentTime"), before + 0.1, places=2)
            await preview.get_by_role("button", name="Return to video").click()
            await expect(player).to_have_js_property("paused", True)
            await expect(player).to_have_js_property("controls", True)
            await preview.get_by_role("button", name="Close").click()

            await page.get_by_label("Select pier.mp4").check()
            await page.get_by_label("Assign to stop").select_option(index=1)
            await page.get_by_role("button", name="Apply to selection").click()
            await expect(page.get_by_text("1 item approved.", exact=True)).to_be_visible()
            await page.get_by_role("link", name="Archive", exact=True).click()
            await page.get_by_role("button", name="Photos", exact=True).click()
            await page.get_by_label("Media type").select_option("photo")
            await expect(page.get_by_text("0 photos", exact=True)).to_be_visible()
            await page.get_by_label("Media type").select_option("video")
            await page.get_by_role("button", name="Open video 1,").click()
            await expect(player).to_have_js_property("paused", True)
            await player.evaluate("video => video.play()")
            await page.wait_for_function("() => document.querySelector('video')?.currentTime > 0")
            playing = await player.element_handle()
            await preview.get_by_role("button", name="Close").click()
            await expect(preview).not_to_be_visible()
            self.assertTrue(await playing.evaluate("video => video.paused"))

    async def create_two_pages_of_favorites(self):
        visit = await self.create_stop()
        original = await self.import_photo(visit)
        await Photo.objects.abulk_create([
            Photo(
                sha256=str(number).zfill(64), state=Photo.State.APPROVED, favorite=True,
                visit=visit, width=original.width, height=original.height, caption=f"Sample {number}",
                captured_on=date(2026, 1, 32 - number),
                thumbnail_key=original.thumbnail_key, display_key=original.display_key,
            )
            for number in range(1, 32)
        ])

    async def test_filtered_gallery_after_removing_photo_30(self):
        await self.create_two_pages_of_favorites()
        async with self.signed_in_page() as page:
            preview = page.get_by_role("dialog", name="Photo preview")
            for query in ["favorite=1", "q=sample"]:
                await page.goto(self.live_server_url + "/?layout=photos&" + query)
                await page.get_by_role("button", name="Open photo 30,").click()
                await expect(preview.get_by_text("Sample 30")).to_be_visible()
                if query == "favorite=1":
                    await preview.get_by_role("button", name="Favorite").click()
                else:
                    await preview.get_by_role("button", name="Edit caption").click()
                    await preview.get_by_role("textbox", name="Caption").fill("New title")
                    await preview.get_by_role("button", name="Save caption").click()
                await expect(preview.get_by_text("Outside current filters")).to_be_visible()
                await page.keyboard.press("ArrowRight")
                await expect(preview.get_by_text("30 of 30")).to_be_visible()
                await expect(preview.get_by_text("Sample 31")).to_be_visible()
                await page.keyboard.press("ArrowLeft")
                await expect(preview.get_by_text("Sample 29")).to_be_visible()
                await page.keyboard.press("Escape")
                await expect(page.get_by_role("button", name="Open photo 29,")).to_be_focused()

    async def test_restore_the_only_favorite_on_the_last_page(self):
        await self.create_two_pages_of_favorites()
        async with self.signed_in_page() as page:
            await page.goto(self.live_server_url + "/?layout=photos&favorite=1")
            await page.get_by_role("button", name="Open photo 30,").click()
            preview = page.get_by_role("dialog", name="Photo preview")
            await page.keyboard.press("ArrowRight")
            await expect(preview.get_by_text("31 of 31")).to_be_visible()
            favorite = preview.get_by_role("button", name="Favorite")
            await favorite.click()
            await expect(preview.get_by_text("Outside current filters")).to_be_visible()
            await favorite.click()
            await expect(preview.get_by_text("31 of 31")).to_be_visible()
            await page.keyboard.press("Escape")
            await expect(page.get_by_role("button", name="Open photo 31,")).to_be_focused()

    async def test_missing_map_chunk_preserves_archive_and_editor(self):
        await self.create_stop()
        async with self.signed_in_page(fail_map_chunk=True) as page:
            await expect(page.get_by_text("Map unavailable. Browse places in the list.")).to_be_visible()
            await page.get_by_role("list", name="Places").get_by_role("button", name="Pier").click()
            await expect(page.get_by_role("heading", name="Pier")).to_be_visible()
            await page.get_by_role("link", name="Trips", exact=True).click()
            await page.get_by_role("button", name="October drive").click()
            await page.get_by_role("button", name="Add stop").click()
            await page.get_by_label("Place name").fill("Inland")
            await page.get_by_role("button", name="Pick on map").click()
            await expect(page.get_by_text("Map unavailable. Enter coordinates below.")).to_be_visible()
            await expect(page.get_by_label("Place name")).to_have_value("Inland")
            await page.get_by_label("Latitude").fill("25")
            await page.get_by_label("Longitude").fill("15")
            await page.get_by_role("button", name="Save stop").click()
            await expect(page.get_by_role("button", name="Edit Inland stop")).to_be_visible()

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
