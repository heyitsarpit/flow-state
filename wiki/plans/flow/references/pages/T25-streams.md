---
page T25-streams
description Streams (T25): stream contracts, Feed and Fake.stream, format-8 bookmarks, one owner for the delivery step's order, and the catch-up slot; seven ending bugs found in close review and fixed.
---
# Streams: what an app author notices (slice T25; 2026-11-28)

**Bottom line:** a machine can declare `stream({ … })` with typed input, output, key and `position`, feed it from SSE,
an AI stream, a pull source or `Feed.multiplex`, and get each item exactly once across reload, pagehide/bfcache,
refetch and repair. @spec.Streams R1–R16 and I1–I11 hold on production, shown by 57 stream Stories in
`packages/flow-state-v3/tests/streams/` and the step-11 fixtures in seven apps.

## What you notice

- **Typed streams with no annotation:** `stream({ output: { seq, body }, position: "seq" })` types its items, and
  `position: "sequence"` is a type error (PT7 pins in `tests/types/streams.test-d.ts`).
- **One item, one delivery:** each item's turn runs, its bookmark lands (per item, also during catch-up), then a
  handler's `refetch` or unplace applies, then nothing more arrives from the old connection
  (`src/core/stream-moves.ts`). A refused follow-up in another actor no longer redelivers the item; that actor gets
  its own `Defect` issue.
- **Repair without loss:** a second head waits for the old catch-up to release; a proof or `restartAt` during repair
  delivers the buffered items past the bookmark; a buffer past 1024 items runs a fresh catch-up.
- **bfcache:** a `send` while the page is hidden resumes parked streams as pageshow would, so a page that never fires
  pageshow does not leave a dead stream.
- **Testing:** `Fake.stream` is typed by the stream's output; `Story.world` and `samplesOf` take stream words.
- **Persistence:** record format 8 stores stream bookmarks.

## Calls made

- Agent rulings, tagged in @spec.Streams with Why and Reverse: R7 (a session keeps no actor alive; a send while hidden
  resumes parked calls), R8 (a source's end is told before cleanup), R6 (handler moves queued and applied after the
  bookmark), I2 (catch-up slot `Running`/`Restarting`/`Idle`, one writer), I8 (a refused follow-up keeps the feed
  Live), and the orchestrator's ruling that a proof mid-repair drains the buffer.
- Session delivery was redesigned once, after a third round of blockers in that area (convergence rule).
- The 11 files the build left over 500 lines were split by concern into 14 modules.

## Your decisions

- T7's planted stream faults stay out of the close under the 2026-11-26 deferral of faults.
- T24's requirements lead reviews @spec.EntityStore before writing requirements (2026-11-28).

## Review the diff

- The whole slice: `hunk diff afae84f45 c7c4cfada -- packages/flow-state-v3 wiki/specs`
- Requirements: `hunk diff 1f420eaf0^ afae84f45 -- packages/flow-state-v3`
- First build (Gemini): `hunk diff afae84f45 6f76f1300 -- packages/flow-state-v3`
- Leftovers and file splits: `hunk diff 6f76f1300 29d4ca0cb -- packages/flow-state-v3`
- Close-review fix rounds: `hunk diff 29d4ca0cb 9a183d006 -- packages/flow-state-v3`
- Refetch fix and delivery redesign: `hunk diff 9a183d006 44196b984 -- packages/flow-state-v3`
- Last blockers: `hunk diff 44196b984 3d448c39e -- packages/flow-state-v3`
