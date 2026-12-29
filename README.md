# Pin & Frame

A personal travel journal with an interactive map, a trip timeline, and photo galleries organized by place.

![Pin & Frame Archive with four map pins along the California coast beside a timeline of dated stops](docs/images/archive-demo.png)

*The earlier street map layout with a synthetic Pacific Coast Drive trip. The dashed line connects stops in timeline order.*

The app uses Django REST Framework and PostgreSQL for its catalog and React with TypeScript for the browser interface.

Search the archive by place, trip or caption with Ctrl+K. Mark favorites, edit captions and revisit stops from the gallery. Imports from a phone, Google Takeout or Instagram stay in review until you approve them.

Import Instagram posts and stories from a JSON export. [Include MP4 videos](docs/local-development.md#instagram-stories-and-video) to play clips from posts, stories and reels in the private viewer. Filter a batch by media type or GPS availability to find the next stop to review.

After [Windows setup](docs/local-development.md), run `.\Start-PinFrame.ps1` to serve the built app on one local port.

The archive opens with a local overview map using Leaflet and Natural Earth boundaries. Select a photo pin to see its gallery. Numbered pins group nearby places. Choose a trip to see its stops in order or expand the map to full screen.

**Street detail** and the stop editor's **Pick on map** use external tiles for the visible area. Clear **Show map** to browse the place list and enter coordinates by hand. The browser remembers this choice for both screens.

- [Check import progress from PowerShell](docs/journal-status.md)
- [Test the owner workflow in Edge](docs/browser-tests.md)
- [App design](docs/specs/2026-11-22-travelmap-design.md)
- [Implementation plan](docs/plans/2026-11-23-pin-and-frame-implementation.md)
- [Research and project handoff](docs/handoff/2026-11-22-handoff.md)
