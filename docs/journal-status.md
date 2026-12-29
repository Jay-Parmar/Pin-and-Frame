# Check the journal from PowerShell

Use the [Django environment](local-development.md#django) from the repository root.
The read-only command queries PostgreSQL directly. It works with both web servers
stopped and leaves photo review to the owner.

```powershell
$status = .\.venv\Scripts\python backend\manage.py journal_status | ConvertFrom-Json
$status
.\.venv\Scripts\python backend\manage.py journal_status --since $status.tag
```

Each call prints one line of JSON. An unchanged summary returns `{}`.
Keep the last tag until a new summary arrives. The tag covers the selected trip
and the returned fields. Edits that leave those fields unchanged, such as a
caption correction, produce the same tag.

| Field | What it counts |
| --- | --- |
| `trips`, `visits` | Trips and their stops |
| `approved` | Photos assigned to those stops |
| `pending` | Distinct photos awaiting review across the selected imports |
| `failed`, `skipped` | Entries in import history, including earlier attempts after a retry |
| `running`, `interrupted` | Import batches with each recorded status |

Pass `--trip` with the UUID from the trip's import command to narrow the check.
An approved photo counts toward its current trip, even if first imported elsewhere.
When several trips reference the same pending photo, the global tally counts it once.

Use `--links` to include relative URLs for the latest batch with pending
photos and the latest batch with failed entries, when present. Open the links
on the local frontend while signed in. The default output contains only counts
and the summary tag. Neither mode reads image files or prints filenames, trip
names, coordinates, captions or error details.
