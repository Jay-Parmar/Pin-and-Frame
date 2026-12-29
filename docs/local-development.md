# Run Pin & Frame on Windows

Use Python 3.13, PostgreSQL 17, and Node.js 24 LTS. Start PostgreSQL on `127.0.0.1:5432`.

## Open the journal

After the first setup below, run `.\Start-PinFrame.ps1` from the repository root and open [Pin & Frame](http://127.0.0.1:8000/). The script builds the frontend if it is missing or a source or configuration file is newer than the built page. It then checks the database and starts one loopback server. Stop it with Ctrl+C. Choose another port with `-Port 8100`.

Before upgrading, save drafts and back up the journal. Run `.\Start-PinFrame.ps1 -Migrate -Rebuild` once to apply pending migrations and force a fresh build even if file timestamps were preserved. Reload any open journal tabs so the editor sends the current version of each record. Without `-Migrate`, startup stops if there are pending migrations.

The launcher asks for the database password if `POSTGRES_PASSWORD` is unset. Without `PINFRAME_SECRET_KEY` it generates a temporary key, so you will need to sign in again on the next launch. It writes neither value to disk. Set the environment variables in any separate shell used for imports and status checks.

## Database

Connect as your local PostgreSQL administrator with `psql -h 127.0.0.1 -U postgres`. Run the following and choose a password when prompted.

```sql
CREATE ROLE pinframe LOGIN;
\password pinframe
CREATE DATABASE pinframe OWNER pinframe;
```

## Django

From the repository root in PowerShell, install the backend dependencies and set the local environment.

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python -m pip install -r backend\requirements.txt
$databasePassword = Read-Host 'PostgreSQL password for pinframe' -AsSecureString
$env:POSTGRES_PASSWORD = [System.Net.NetworkCredential]::new('', $databasePassword).Password
$env:PINFRAME_SECRET_KEY = .\.venv\Scripts\python -c 'import secrets; print(secrets.token_urlsafe(48))'
.\.venv\Scripts\python backend\manage.py migrate
.\.venv\Scripts\python backend\manage.py createsuperuser
npm.cmd --prefix frontend ci
.\Start-PinFrame.ps1
```

Use the Django superuser credentials in the app. Reuse the Django secret between runs to keep existing sessions. Set `POSTGRES_PORT` if your local port differs. The media directory defaults to `.pin-and-frame/media` under your user folder. You can set `PINFRAME_MEDIA_ROOT` to another folder outside the checkout.

## Develop with live reload

Stop the launcher. Start `.\.venv\Scripts\python backend\manage.py runserver 127.0.0.1:8000` in the configured environment. Open a second PowerShell window at the repository root.

```powershell
cd frontend
npm.cmd run dev
```

Open `http://127.0.0.1:5173`.

## Import a trip

1. Create a trip under **Trips**. You can add stops now or during review.
2. Open **Import photos for this trip** and select a source. Copy the command into a PowerShell window at the repository root with the same Django and PostgreSQL environment values. Replace the sample path with your actual folder or Instagram ZIP.
3. Open **Imports** or use the review count on **Archive**. Select items in the grid or the preview. Check the trip, date and stop, then choose **Apply to selection**. Suggestions only select items. An update from another tab may require you to refresh the batch and check the choices again.

For a batch covering several trips, choose **Destination trip** before **Assign to stop**. Changing trips clears the stop choice. Each approval changes the archive assignment and keeps the original import history. Moving already approved media between trips requires a separate confirmation.

Keep the source separate from the generated media folder. Set an optional date window before copying the command. **Use trip dates** fills both dates, and either bound can be left blank. The command adds `--from-date YYYY-MM-DD` and `--to-date YYYY-MM-DD` for the bounds you chose. Instagram filters on the publication date in UTC. Leave both dates blank to include posts shared after the trip. Phone and Takeout imports use the available capture date. Photos with unknown dates remain available for review. Exact duplicates reuse the existing photo, and videos appear in the skipped count.

### Instagram stories and video

Choose the original Instagram JSON export ZIP or its extracted folder. The importer reads the posts, stories and reels manifests. A folder of media files alone lacks those manifests. The importer prefers individual carousel slides over the cover, combines duplicate references, and keeps publication times separate from camera dates.

**Include videos** is off by default. To import MP4s, install a local FFmpeg build and put `ffmpeg` on your PATH, or set `$env:PINFRAME_FFMPEG` to the full path to its executable in the same shell as the import. Select **Include videos** before copying the command or add `--include-videos` to an Instagram import. Photos work without FFmpeg.

Each MP4 needs room for an exact local copy plus two WebP previews. The source size limit is 128 MiB per file. The original video can contain personal metadata. Protect the media folder and its backups. The importer decodes a frame locally for the previews. It leaves the video and audio codecs unchanged, so playback depends on the browser's codec support. H.264 MP4s are a good choice for Chrome and Edge.

Open **Imports** and choose **Videos** or **Photos** under **Media type**. Choose **With GPS** to see entries with coordinates. Select **Add stop at GPS** when available, check the date and place, and approve the selection to show it in the archive.

### Check a location visually

1. Choose **No GPS** in **To review**. If another copy in this batch has both coordinates, the item appears under **With GPS** instead.
2. Select the items to check, a destination trip and a stop. Use **Compare photos** to see the selection alongside approved media from that visit. Left and right arrows browse approved items. Hold Shift to browse the selection.
3. Open either image. Double-click or pinch to zoom, then drag to pan. On a video, **Inspect frame** pauses playback. The step buttons move by a tenth of a second. **Return to video** restores the player and leaves it paused.
4. Close the preview and comparison to return to the selection. Check the visit date, especially when the same place appears twice. A posting date can be later than the visit. Only **Apply to selection** saves the assignment.

On the archive map, select a stacked pin to see the places in that group. Groups of six or more include a search field. Escape returns to the pin. Select a trip on the timeline to follow its stops or choose **View trip media** to open the gallery for that trip.

Run `check_media` to verify the previews and the checksum of each stored video. For video repair, use both `--include-videos` and `--repair-media` with the original export.

## Browse and edit

In **Archive**, open a photo pin or search the place list. A number on a pin counts nearby places. Select the group to browse its members or zoom in. Search the timeline to follow one trip. **Stop order** connects consecutive visits with straight lines. **Fit places** returns to the current selection of places.

The overview uses local country boundaries from Natural Earth via world-atlas. **Street detail** loads a more detailed basemap from OpenFreeMap by default. The stop editor also loads external tiles when picking a location. Those requests reveal the area in view. The overview works without a tile service or WebGL.

Switch to **Photos & videos** or press Ctrl+K to search by trip, place and caption. Filter by media type or favorites. Search terms and filters appear in the local URL and browser history. Clear filters to search the full archive. Year filters use the visit date.

Open a photo to mark it as a favorite, edit its caption or return to its stop. Use the arrow keys or swipe between photos, including across pages. Press Escape to close the preview. Changes stay in the catalog and survive exact reimports. The source files are unchanged.

If a caption or favorite change removes a photo from the active filter, the preview stays open. You can undo the edit there or move to the next matching photo. Clear **Show map** to stop loading external map tiles and use the place list and coordinate fields instead.

When a save conflicts with changes from another tab, copy any text you want to keep before reloading. Check the updated record before editing it again. For a review conflict, refresh the batch and recheck the selected photos and destination.

For direct API clients, use the values returned when you opened the editor. A stale edit can return HTTP 409. Missing required fields return HTTP 400.

| Action | Fields to send with the change |
| --- | --- |
| Edit a trip, place or visit | Its `version` |
| Swap stops | `earlier_position` and `later_position` |
| Edit a caption | `previous_caption`, including an empty string for a blank caption |
| Review photos | `run` and `review_tokens` keyed by selected photo ID. For approval, also send the visit's `assignment_version` as `visit_version`. For a stop outside the batch trip, send its trip ID as `destination_trip`. Moving existing approvals between trips requires `confirm_other_trip`. |

Use the [read-only status command](journal-status.md) to check import progress without opening a browser.

## Verify and restore

Use a local PostgreSQL test role that can create a database. From the repository root, name the Django apps explicitly to ensure test discovery.

```powershell
.\.venv\Scripts\python backend\manage.py test catalog imports config
npm.cmd --prefix frontend run build
```

The [optional Edge test](browser-tests.md) checks the complete workflow using temporary photos and a test database.

Pause imports and edits before backing up. Save a PostgreSQL dump and copy the media directory into the same backup. Keep your source files in your existing backup.

```powershell
pg_dump -h 127.0.0.1 -U pinframe -Fc -f 'C:\backups\pinframe.dump' pinframe
```

For a restore check, create a fresh database owned by `pinframe`, then load the dump.

```powershell
createdb -h 127.0.0.1 -U postgres -O pinframe pinframe_restore
pg_restore -h 127.0.0.1 -U pinframe --no-owner --no-privileges -d pinframe_restore 'C:\backups\pinframe.dump'
```

Set `POSTGRES_DB` to `pinframe_restore` and `PINFRAME_MEDIA_ROOT` to the copied media directory. From the repository root, check that the restored catalog's thumbnail and display copies are present and readable.

```powershell
.\.venv\Scripts\python backend\manage.py check_media
```

The check lists issues by photo ID and variant. It checks readability and expected dimensions. A different, valid WebP with the same dimensions can still pass. Once the check passes, start Django and open a photo from a restored trip.

### Repair photo copies

1. Confirm the database and media folder point to the journal you intend to repair. Back them up together first.
2. In **Trips**, open **Import photos for this trip** and select **Check and repair existing photo copies**. Alternatively, add `--repair-media` to your original import command. Use the same unmodified originals. Choose the source and dates carefully because this is a regular import and can bring new photos into review.
3. Run the command, then run `check_media` again. A matching original restores missing copies during any import. Repair mode also replaces unreadable or incorrectly sized copies. It preserves healthy copies, captions, favorites and assignments. If issues remain, check the date window, original files and storage paths before trying again.
