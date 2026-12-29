# Browsing a large travel journal

## First screen

Someone opening the archive should be able to find a trip or open a place before any street tiles arrive. Keep the map, timeline and year filter together on desktop. On a phone, show the map first and bring the selected gallery into view. The place directory must work with the map hidden.

The default overview draws bundled Natural Earth boundaries with Leaflet. One photo represents each pin. A number on a group counts places, while the timeline counts stops and approved media. Repeat visits to the same place share a pin. The group menu offers a list as well as zoom because two stops can have identical coordinates. The overview gives regional context. For street names and precise picking, load the detailed map separately and explain the external tile request at the control.

## Finding a memory

- Filter by year or trip. Scope covers, counts, pins and stop order to that selection. Connect visits in order, including returns to the same place.
- Choose a pin, timeline stop or place row to open the same gallery. Show which visit is selected. Let the owner expand into the library, search captions, narrow to videos or favorites and return to the stop.
- Keep playback paused until requested. Stop playback when the viewer changes. A visit date should be distinguishable from a camera timestamp.
- Keep useful filters in the URL. Preserve normal link behavior for opening another tab and guard unsaved changes during navigation.

## Maintaining the journal

The trip index supports title and year searches. Keep edits with the stop they affect. Show approved cover photos and counts so similar trip names are easier to tell apart. Coordinate entry must remain available during tile failures.

A single import can cover several trips. Keep the source batch intact. Let the owner select a destination trip explicitly and clear a previously chosen stop whenever the destination changes. Require confirmation to move an existing approval. Keep batch progress separate from filtered results and preserve a way to inspect each original item before applying a decision.

## Acceptance checks

Use synthetic media and a separate database. Run the [browser workflows](../browser-tests.md) with external requests blocked. Verify these cases in a desktop window and at phone widths.

- The overview shows selectable pins without WebGL, street scripts or external tiles. Fit controls leave room for pins at the edges. A failed map still leaves the list and stop form usable.
- Multiple years, repeated visits and trips without media keep their correct covers and totals.
- A switched review destination clears the old stop. Stale tokens or changed stops leave the selection unchanged. An accepted assignment appears in the destination gallery while the batch retains its history.
- Closing a preview restores focus. Keyboard navigation, playback controls, edits and favorites still work after changing gallery pages.
