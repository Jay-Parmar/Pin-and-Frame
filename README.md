# Pin & Frame

A personal travel journal with an interactive map, a trip timeline, and photo galleries organized by place.

![Pin & Frame Archive with four map pins along the California coast beside a timeline of dated stops](docs/images/archive-demo.png)

*A synthetic Pacific Coast Drive demo trip. The dashed line connects stops in timeline order.*

The app uses Django REST Framework and PostgreSQL for its catalog and React with TypeScript for the browser interface.

Search the archive by place, trip or caption with Ctrl+K. Mark favorites, edit captions and revisit stops from the gallery. Imports from a phone, Google Takeout or Instagram stay in review until you approve them.

Import Instagram posts and stories from a JSON export. [Include MP4 videos](docs/local-development.md#instagram-stories-and-video) to play clips from posts, stories and reels in the private viewer. Filter a batch by media type or GPS availability to find the next stop to review.

After [Windows setup](docs/local-development.md), run `.\Start-PinFrame.ps1` to serve the built app on one local port.

The map is on by default and requests external tiles for the area in view. Clear **Show map** to use the place list and enter coordinates by hand. The browser remembers this setting for both the archive and the stop editor when local storage is available.

- [Check import progress from PowerShell](docs/journal-status.md)
- [Test the owner workflow in Edge](docs/browser-tests.md)
- [App design](docs/specs/2026-11-22-travelmap-design.md)
- [Implementation plan](docs/plans/2026-11-23-pin-and-frame-implementation.md)
- [Research and project handoff](docs/handoff/2026-11-22-handoff.md)
