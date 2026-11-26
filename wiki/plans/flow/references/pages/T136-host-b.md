---
page T136-host-b
description Flow's own host tests run only through Stories and the public runtime, and a deeper sweep crosses lifecycle steps to depth 5, which found three lost or rolled-back saves.
---
# Host B: what an app author notices (slice T136; 2026-11-26)

**Bottom line:** three bugs a real user could hit are fixed, each found by the new deeper sweep: fresh saves lost
after a kept record was forgotten and started again, a call never ended when the store refused a disposal's write,
and a fragment copy's ending saved where the next boot could not read it. Flow's own tests no longer reach the
runtime through a side door, and the planted-fault runner no longer counts a timeout as a catch.

## What you notice

```ts
// changed: pairSweep returns { cells, sequences } and takes depth   NEW: run.disposals, end.records.images/clears
// existing: Story, Fake, samplesOf   user-defined: TransfersApp
const swept = pairSweep(TransfersApp, { depth: 5 })   // was an array of cells
swept.sequences                                       // each failing lifecycle sequence prints as a Story
```

- **Saves after a forget and re-ensure are kept.** A record the boot kept from a newer release, forgotten while the
  store refused, then ensured again, no longer has its new saves deleted at the next open.
- **A refused disposal write ends every call on the wire**, so no call stays open forever.
- **A fragment copy's unsent, declined or failed ending** is saved and read back at the copy's own place, so a
  re-added copy hears it after a reload.
- **Tests:** generated runs now send each field's edge values (empty, zero, none) and sample machine props; a test
  that only times out is "not judged", never a catch; a plant that changes no line fails the runner.

## Calls made for you (tagged on @task.V3.T97 and @task.V3.T146, reversible)

- Records I20 is judged in sweep runs, not every Story (your decision); depth runs per fixture shard: 5 for most,
  4 for seven large fixtures, 3 for session, 6 for palette at its real 5 keys per operation.
- Runtime API tests use the public route; rules a Story can show became Stories; late host reports are checked
  through a hand-made `Host.of({ report })`. The dead mail drop and its fault were deleted.
- Two Records I4 readings are not breaches: an actor's own forget removing its kept keys, and a legacy key removed by
  its work write.

## Still open

- @task.V3.T165: an ending that finds its copy by address (`decline` in `lanes.ts`; draft-sections seed 25, a
  released lane delivering a parked ending to a new copy, which predates this slice).
- A whole `nub run faults`, your call, to find any other fault caught only by hanging.

## Review the diff

- The whole slice: `hunk diff a7b3e9823^ 5eaf67ff6 -- packages/flow-state-v3 tools wiki/specs`
- Requirements and their fix round: `hunk diff a7b3e9823^ a3e0aa200 -- packages/flow-state-v3 tools`
- Build: `hunk diff a3e0aa200 9add3134d -- packages/flow-state-v3 tools wiki/specs`
- Fix round: `hunk diff 9add3134d 5eaf67ff6 -- packages/flow-state-v3`
- T97 (the port and tooling): `hunk diff a7b3e9823^ 5eaf67ff6 -- packages/flow-state-v3/src/host packages/flow-state-v3/tests/host tools/faults`
- T146 (the sweep and rules): `hunk diff a7b3e9823^ 5eaf67ff6 -- packages/flow-state-v3/src/host/testing/sweep.ts packages/flow-state-v3/tests/rules packages/flow-state-v3/tests/generated`
