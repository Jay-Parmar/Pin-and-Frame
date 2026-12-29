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

The journal test runs without WebGL. The map test uses software rendering and a local style fixture to check that map controls leave pins clickable at desktop and mobile widths. Both tests block external requests.
