# Pin & Frame pull requests

**Six new PRs** cover the journal changes in [Jay-Parmar/Pin-and-Frame](https://github.com/Jay-Parmar/Pin-and-Frame). The numbers below indicate merge order. GitHub will assign the PR numbers.

[PR #18 · Show the map and timeline in the README](https://github.com/Jay-Parmar/Pin-and-Frame/pull/18) already exists. Review it separately. All six branch tips merged cleanly with its README preview in local merge checks.

## Before opening the PRs

All six branches are on GitHub. Use the links below to open each pull request.

The series starts at [`0802791`](https://github.com/Jay-Parmar/Pin-and-Frame/commit/080279119df9f467deaaed2a6ac0ac711c597ddf). It incorporates changes that reached `main` after the original journal work began. Keep `feat/journal` for reference. Creating a second PR from it would repeat work and introduce conflicts.

## Create in order

Open all six PRs from the table **before merging the first one**. Check **Find PR** first. **Create PR** fills in the title, description and checks. Each feature link opens the exact changes for that step.

| Order | Review changes | Head branch | Initial base | GitHub |
| --- | --- | --- | --- | --- |
| 01 | [Catalog and favorites][diff-01] | `feat/journal-catalog` | `main` | [Create PR][create-01] · [Find PR][find-01] |
| 02 | [Photo import reliability][diff-02] | `feat/journal-imports` | `feat/journal-catalog` | [Create PR][create-02] · [Find PR][find-02] |
| 03 | [Trip and stop editing][diff-03] | `feat/journal-trips` | `feat/journal-imports` | [Create PR][create-03] · [Find PR][find-03] |
| 04 | [Import review and status][diff-04] | `feat/journal-review` | `feat/journal-trips` | [Create PR][create-04] · [Find PR][find-04] |
| 05 | [Archive and map][diff-05] | `feat/journal-archive` | `feat/journal-review` | [Create PR][create-05] · [Find PR][find-05] |
| 06 | [Windows launch and end-to-end tests][diff-06] | `feat/journal-windows` | `feat/journal-archive` | [Create PR][create-06] · [Find PR][find-06] |

## Merge in order

1. Review and merge **01** into `main` with **Create a merge commit**. This preserves the commits shared by the stack.
2. Open **02**. Verify its base is now `main`. If it still targets the previous branch, choose **Edit**, set the base to `main`, and confirm.
3. Check **Files changed** against that row’s review link. Wait for checks and approvals, then merge into `main`. Repeat for **03** through **06**. Keep each parent branch until the next PR targets `main`.
4. If a parent was squashed or rebased, check for repeated changes before continuing. If earlier work reappears, pause and update the remaining branches.
5. After **06** merges, back up the catalog and media. Follow the [Windows upgrade guide](https://github.com/Jay-Parmar/Pin-and-Frame/blob/main/docs/local-development.md) on the updated `main` branch.

## Review notes and tests

Run the commands at the repository root on the matching head branch with the Django test environment configured and frontend dependencies installed. Every branch passed the Django suite and TypeScript checks. The final branch passed 86 Django tests, two Edge tests and the frontend production build using synthetic data.

### 01. Add approved photo search, favorites and safer stop edits

Search approved photos by trip, place and caption. Add favorites, trip covers and repeat-visit filters. Save new places with their stops and check for stale caption and stop edits.

**Review check**
Check that pending and ignored photos never appear in search or cover thumbnails. Verify that a stale edit preserves the newer value.

Includes the `catalog.0002_photo_favorite` migration. Apply it before starting the updated app.

```powershell
.\.venv\Scripts\python backend\manage.py test catalog
```

### 02. Keep valid metadata and isolate damaged photo imports

Reject Takeout sidecars that refer to another image. Read capture times and GPS independently, handle broken Instagram entries and keep generated copies out of source folders.

**Review check**
Reimport a corrected photo and check its date, caption, favorite and assignment. A broken entry should leave the rest of the batch usable.

```powershell
.\.venv\Scripts\python backend\manage.py test imports.tests.test_device imports.tests.test_instagram imports.tests.test_takeout
```

If the parent is already in `main` and this PR has not been opened, [create 02 against main][later-02].

### 03. Protect unsaved trip and stop edits

Preserve stop drafts while editing a shared place. Use atomic place creation, check stop positions before moving them, and retain the optional import date window.

**Review check**
Try Back with a dirty stop and cancel the prompt. Then move a stop and verify that its photos follow it.

```powershell
npm.cmd --prefix frontend run build
.\.venv\Scripts\python backend\manage.py test catalog.test_stops
```

If the parent is already in `main` and this PR has not been opened, [create 03 against main][later-03].

### 04. Group suggested photos and resume pending reviews

Count each pending photo once, group suggestions by stop and let the owner confirm assignments. Check review versions and cross-trip changes. Add the read-only journal_status command.

**Review check**
Check that choosing a group does not approve it, that cross-trip changes require confirmation, and that stale batches cannot overwrite newer decisions.

```powershell
npm.cmd --prefix frontend run build
.\.venv\Scripts\python backend\manage.py test imports.tests.test_review imports.tests.test_journal_status
```

If the parent is already in `main` and this PR has not been opened, [create 04 against main][later-04].

### 05. Browse and search photos across the travel archive

Add a searchable photo view, favorite filters, repeat-visit selection, trip covers and a review shortcut. Keep the trip route, caption editor and page-to-page viewer. Leave fitted pins clear of map controls.

**Review check**
Try Ctrl+K, filter by favorites, and use the arrow keys across photos 30 and 31. Check corner pins at phone width.

```powershell
npm.cmd --prefix frontend run build
.\.venv\Scripts\python backend\manage.py test catalog
```

If the parent is already in `main` and this PR has not been opened, [create 05 against main][later-05].

### 06. Run the journal on one local port and verify it in Edge

Serve the built frontend with the local Django API. Add the Windows launcher, update the upgrade instructions and cover the owner workflow and map controls in isolated Edge tests.

**Review check**
Run the two browser tests with temporary media. Check that anonymous direct photo requests are denied and that the launcher only migrates on request.

The browser tests use Microsoft Edge and Playwright. See [browser setup](https://github.com/Jay-Parmar/Pin-and-Frame/blob/feat/journal-windows/docs/browser-tests.md).

```powershell
npm.cmd --prefix frontend run build
.\.venv\Scripts\python backend\manage.py test catalog imports config config.browser
```

If the parent is already in `main` and this PR has not been opened, [create 06 against main][later-06].

[create-01]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/main...feat/journal-catalog?expand=1&title=Add%20approved%20photo%20search%2C%20favorites%20and%20safer%20stop%20edits&body=Search%20approved%20photos%20by%20trip%2C%20place%20and%20caption.%20Add%20favorites%2C%20trip%20covers%20and%20repeat-visit%20filters.%20Save%20new%20places%20with%20their%20stops%20and%20check%20for%20stale%20caption%20and%20stop%20edits.%0A%0A%23%23%20Verification%0A%0A%60%60%60powershell%0A.%5C.venv%5CScripts%5Cpython%20backend%5Cmanage.py%20test%20catalog%0A%60%60%60%0A%0A%23%23%20Review%0A%0ACheck%20that%20pending%20and%20ignored%20photos%20never%20appear%20in%20search%20or%20cover%20thumbnails.%20Verify%20that%20a%20stale%20edit%20preserves%20the%20newer%20value.
[diff-01]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/080279119df9f467deaaed2a6ac0ac711c597ddf...a2446bb6365d276228b794e46f7ba4eba8c291d0
[find-01]: https://github.com/Jay-Parmar/Pin-and-Frame/pulls?q=is%3Apr%20head%3Afeat%2Fjournal-catalog
[create-02]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/feat/journal-catalog...feat/journal-imports?expand=1&title=Keep%20valid%20metadata%20and%20isolate%20damaged%20photo%20imports&body=Reject%20Takeout%20sidecars%20that%20refer%20to%20another%20image.%20Read%20capture%20times%20and%20GPS%20independently%2C%20handle%20broken%20Instagram%20entries%20and%20keep%20generated%20copies%20out%20of%20source%20folders.%0A%0A%23%23%20Verification%0A%0A%60%60%60powershell%0A.%5C.venv%5CScripts%5Cpython%20backend%5Cmanage.py%20test%20imports.tests.test_device%20imports.tests.test_instagram%20imports.tests.test_takeout%0A%60%60%60%0A%0A%23%23%20Review%0A%0AReimport%20a%20corrected%20photo%20and%20check%20its%20date%2C%20caption%2C%20favorite%20and%20assignment.%20A%20broken%20entry%20should%20leave%20the%20rest%20of%20the%20batch%20usable.
[diff-02]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/a2446bb6365d276228b794e46f7ba4eba8c291d0...1d59845b6a679b0b06fbb827613dfc307abd5da1
[find-02]: https://github.com/Jay-Parmar/Pin-and-Frame/pulls?q=is%3Apr%20head%3Afeat%2Fjournal-imports
[later-02]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/main...feat/journal-imports?expand=1&title=Keep%20valid%20metadata%20and%20isolate%20damaged%20photo%20imports&body=Reject%20Takeout%20sidecars%20that%20refer%20to%20another%20image.%20Read%20capture%20times%20and%20GPS%20independently%2C%20handle%20broken%20Instagram%20entries%20and%20keep%20generated%20copies%20out%20of%20source%20folders.%0A%0A%23%23%20Verification%0A%0A%60%60%60powershell%0A.%5C.venv%5CScripts%5Cpython%20backend%5Cmanage.py%20test%20imports.tests.test_device%20imports.tests.test_instagram%20imports.tests.test_takeout%0A%60%60%60%0A%0A%23%23%20Review%0A%0AReimport%20a%20corrected%20photo%20and%20check%20its%20date%2C%20caption%2C%20favorite%20and%20assignment.%20A%20broken%20entry%20should%20leave%20the%20rest%20of%20the%20batch%20usable.
[create-03]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/feat/journal-imports...feat/journal-trips?expand=1&title=Protect%20unsaved%20trip%20and%20stop%20edits&body=Preserve%20stop%20drafts%20while%20editing%20a%20shared%20place.%20Use%20atomic%20place%20creation%2C%20check%20stop%20positions%20before%20moving%20them%2C%20and%20retain%20the%20optional%20import%20date%20window.%0A%0A%23%23%20Verification%0A%0A%60%60%60powershell%0Anpm.cmd%20--prefix%20frontend%20run%20build%0A.%5C.venv%5CScripts%5Cpython%20backend%5Cmanage.py%20test%20catalog.test_stops%0A%60%60%60%0A%0A%23%23%20Review%0A%0ATry%20Back%20with%20a%20dirty%20stop%20and%20cancel%20the%20prompt.%20Then%20move%20a%20stop%20and%20verify%20that%20its%20photos%20follow%20it.
[diff-03]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/1d59845b6a679b0b06fbb827613dfc307abd5da1...0db98f17d78bc9e283d155c53940862fbc8a0c8d
[find-03]: https://github.com/Jay-Parmar/Pin-and-Frame/pulls?q=is%3Apr%20head%3Afeat%2Fjournal-trips
[later-03]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/main...feat/journal-trips?expand=1&title=Protect%20unsaved%20trip%20and%20stop%20edits&body=Preserve%20stop%20drafts%20while%20editing%20a%20shared%20place.%20Use%20atomic%20place%20creation%2C%20check%20stop%20positions%20before%20moving%20them%2C%20and%20retain%20the%20optional%20import%20date%20window.%0A%0A%23%23%20Verification%0A%0A%60%60%60powershell%0Anpm.cmd%20--prefix%20frontend%20run%20build%0A.%5C.venv%5CScripts%5Cpython%20backend%5Cmanage.py%20test%20catalog.test_stops%0A%60%60%60%0A%0A%23%23%20Review%0A%0ATry%20Back%20with%20a%20dirty%20stop%20and%20cancel%20the%20prompt.%20Then%20move%20a%20stop%20and%20verify%20that%20its%20photos%20follow%20it.
[create-04]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/feat/journal-trips...feat/journal-review?expand=1&title=Group%20suggested%20photos%20and%20resume%20pending%20reviews&body=Count%20each%20pending%20photo%20once%2C%20group%20suggestions%20by%20stop%20and%20let%20the%20owner%20confirm%20assignments.%20Check%20review%20versions%20and%20cross-trip%20changes.%20Add%20the%20read-only%20journal_status%20command.%0A%0A%23%23%20Verification%0A%0A%60%60%60powershell%0Anpm.cmd%20--prefix%20frontend%20run%20build%0A.%5C.venv%5CScripts%5Cpython%20backend%5Cmanage.py%20test%20imports.tests.test_review%20imports.tests.test_journal_status%0A%60%60%60%0A%0A%23%23%20Review%0A%0ACheck%20that%20choosing%20a%20group%20does%20not%20approve%20it%2C%20that%20cross-trip%20changes%20require%20confirmation%2C%20and%20that%20stale%20batches%20cannot%20overwrite%20newer%20decisions.
[diff-04]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/0db98f17d78bc9e283d155c53940862fbc8a0c8d...2c28abef47886d2c9bfae81854df5c87a6bebca6
[find-04]: https://github.com/Jay-Parmar/Pin-and-Frame/pulls?q=is%3Apr%20head%3Afeat%2Fjournal-review
[later-04]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/main...feat/journal-review?expand=1&title=Group%20suggested%20photos%20and%20resume%20pending%20reviews&body=Count%20each%20pending%20photo%20once%2C%20group%20suggestions%20by%20stop%20and%20let%20the%20owner%20confirm%20assignments.%20Check%20review%20versions%20and%20cross-trip%20changes.%20Add%20the%20read-only%20journal_status%20command.%0A%0A%23%23%20Verification%0A%0A%60%60%60powershell%0Anpm.cmd%20--prefix%20frontend%20run%20build%0A.%5C.venv%5CScripts%5Cpython%20backend%5Cmanage.py%20test%20imports.tests.test_review%20imports.tests.test_journal_status%0A%60%60%60%0A%0A%23%23%20Review%0A%0ACheck%20that%20choosing%20a%20group%20does%20not%20approve%20it%2C%20that%20cross-trip%20changes%20require%20confirmation%2C%20and%20that%20stale%20batches%20cannot%20overwrite%20newer%20decisions.
[create-05]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/feat/journal-review...feat/journal-archive?expand=1&title=Browse%20and%20search%20photos%20across%20the%20travel%20archive&body=Add%20a%20searchable%20photo%20view%2C%20favorite%20filters%2C%20repeat-visit%20selection%2C%20trip%20covers%20and%20a%20review%20shortcut.%20Keep%20the%20trip%20route%2C%20caption%20editor%20and%20page-to-page%20viewer.%20Leave%20fitted%20pins%20clear%20of%20map%20controls.%0A%0A%23%23%20Verification%0A%0A%60%60%60powershell%0Anpm.cmd%20--prefix%20frontend%20run%20build%0A.%5C.venv%5CScripts%5Cpython%20backend%5Cmanage.py%20test%20catalog%0A%60%60%60%0A%0A%23%23%20Review%0A%0ATry%20Ctrl%2BK%2C%20filter%20by%20favorites%2C%20and%20use%20the%20arrow%20keys%20across%20photos%2030%20and%2031.%20Check%20corner%20pins%20at%20phone%20width.
[diff-05]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/2c28abef47886d2c9bfae81854df5c87a6bebca6...36bfb1a6a69234c617c8fc2aaa7c36796968e86e
[find-05]: https://github.com/Jay-Parmar/Pin-and-Frame/pulls?q=is%3Apr%20head%3Afeat%2Fjournal-archive
[later-05]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/main...feat/journal-archive?expand=1&title=Browse%20and%20search%20photos%20across%20the%20travel%20archive&body=Add%20a%20searchable%20photo%20view%2C%20favorite%20filters%2C%20repeat-visit%20selection%2C%20trip%20covers%20and%20a%20review%20shortcut.%20Keep%20the%20trip%20route%2C%20caption%20editor%20and%20page-to-page%20viewer.%20Leave%20fitted%20pins%20clear%20of%20map%20controls.%0A%0A%23%23%20Verification%0A%0A%60%60%60powershell%0Anpm.cmd%20--prefix%20frontend%20run%20build%0A.%5C.venv%5CScripts%5Cpython%20backend%5Cmanage.py%20test%20catalog%0A%60%60%60%0A%0A%23%23%20Review%0A%0ATry%20Ctrl%2BK%2C%20filter%20by%20favorites%2C%20and%20use%20the%20arrow%20keys%20across%20photos%2030%20and%2031.%20Check%20corner%20pins%20at%20phone%20width.
[create-06]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/feat/journal-archive...feat/journal-windows?expand=1&title=Run%20the%20journal%20on%20one%20local%20port%20and%20verify%20it%20in%20Edge&body=Serve%20the%20built%20frontend%20with%20the%20local%20Django%20API.%20Add%20the%20Windows%20launcher%2C%20update%20the%20upgrade%20instructions%20and%20cover%20the%20owner%20workflow%20and%20map%20controls%20in%20isolated%20Edge%20tests.%0A%0A%23%23%20Verification%0A%0A%60%60%60powershell%0Anpm.cmd%20--prefix%20frontend%20run%20build%0A.%5C.venv%5CScripts%5Cpython%20backend%5Cmanage.py%20test%20catalog%20imports%20config%20config.browser%0A%60%60%60%0A%0A%23%23%20Review%0A%0ARun%20the%20two%20browser%20tests%20with%20temporary%20media.%20Check%20that%20anonymous%20direct%20photo%20requests%20are%20denied%20and%20that%20the%20launcher%20only%20migrates%20on%20request.
[diff-06]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/36bfb1a6a69234c617c8fc2aaa7c36796968e86e...feat/journal-windows
[find-06]: https://github.com/Jay-Parmar/Pin-and-Frame/pulls?q=is%3Apr%20head%3Afeat%2Fjournal-windows
[later-06]: https://github.com/Jay-Parmar/Pin-and-Frame/compare/main...feat/journal-windows?expand=1&title=Run%20the%20journal%20on%20one%20local%20port%20and%20verify%20it%20in%20Edge&body=Serve%20the%20built%20frontend%20with%20the%20local%20Django%20API.%20Add%20the%20Windows%20launcher%2C%20update%20the%20upgrade%20instructions%20and%20cover%20the%20owner%20workflow%20and%20map%20controls%20in%20isolated%20Edge%20tests.%0A%0A%23%23%20Verification%0A%0A%60%60%60powershell%0Anpm.cmd%20--prefix%20frontend%20run%20build%0A.%5C.venv%5CScripts%5Cpython%20backend%5Cmanage.py%20test%20catalog%20imports%20config%20config.browser%0A%60%60%60%0A%0A%23%23%20Review%0A%0ARun%20the%20two%20browser%20tests%20with%20temporary%20media.%20Check%20that%20anonymous%20direct%20photo%20requests%20are%20denied%20and%20that%20the%20launcher%20only%20migrates%20on%20request.
