# Browser smoke test

The optional Windows tests run the built frontend in headless Microsoft Edge. Django serves the app and API together on a temporary loopback port. The tests use a synthetic owner, temporary media and a separate PostgreSQL test database.

Follow [the Windows setup](local-development.md) first. Use a local PostgreSQL role with permission to create test databases and keep the Django and PostgreSQL environment variables set. From the repository root, install Playwright once.

```powershell
.\.venv\Scripts\python -m pip install playwright==1.66.1
```

Build with the default map style and run the tests explicitly.

```powershell
npm.cmd --prefix frontend run build
.\.venv\Scripts\python backend\manage.py test config.browser
```

The journal test signs in, creates a trip, reorders two stops and imports a generated JPEG. It checks that pending photos stay out of the gallery, approves the photo and opens it at a 360 px viewport. It checks captions, favorites, search after reload, keyboard navigation across pages, focus restoration and direct photo access after sign-out.

Other cases cover cancelled navigation with unsaved edits, changes to a stop or review destination in another tab, year-specific cover photos, and removing or restoring a match across a gallery page boundary.

The Instagram test uses FFmpeg with the libx264 encoder to generate a silent synthetic story, then checks filtering, playback, seeking, approval and gallery playback. Put FFmpeg on PATH or set `PINFRAME_FFMPEG` to the executable. This test skips when FFmpeg is unavailable.

The journal test runs without WebGL. Map tests cover local clusters, zoom, saved visibility and the fallback when the map fails to load. They check pin accessibility on desktop and mobile and verify that the archive only requests the street map when selected. An intercepted style fixture exercises the detailed map. The suite blocks external requests.

The cross-trip review test switches destination trips, confirms that the old stop selection clears, and checks the resulting approval and unchanged import batch.

The comparison test uses two visits to the same place. It checks that the reference pane only shows media from the chosen visit, verifies zoom and reset on a narrow screen, and closes both dialogs without changing the selection or approving anything. The story test also switches GPS filters and steps through a paused video. A map test searches a group of six overlapping places, including an accented name, and checks that Escape returns focus to the group.
