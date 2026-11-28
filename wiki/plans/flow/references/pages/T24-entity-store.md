---
page T24-entity-store
description Entity store (T24 + T125 + T126): entity, domain, read, write, listen; one owner per Spec table; claims, forced repair, marks, contests, yields; kanban, chat and transfers on domains.
---
# Entity store: what an app author notices (slice T24 + T125 + T126; 2026-11-28)

**Bottom line:** an app can declare `entity`, group reads and writes in a `domain`, and get one coherent copy of each
record across actors: predictions show at once and settle by version, lists repair when a record enters or leaves,
and an unknown write keeps its record uncertain until a fresh read. @spec.EntityStore holds on production, shown by
the entity Stories and the step-12 fixtures in `kanban`, `chat` and `transfers`, which now run on their domains with
one machine per concept.

## What you notice

- **Typed with no annotation:** `entity({ id, fields, primaryKey })` gives `Card.Record.Type`; `read(...).list(...)
  .where(...).orderBy(...)`, `.unordered()`, `write(...).predicts(...)` and `O.Domain.entry` handles type from the
  declaration.
- **Writes queue per record across actors:** a forgotten identity's held write yields to a live one, and whoever adopts
  the identity hears `unknown { Abandoned }`; the record stays uncertain.
- **Repairs:** a plain read's first sighting counts as an enter; a repair or forced ask only marks other answers stale,
  never cascades; a same-version difference opens one contest, settled by the next read asked after it.
- **Pending creates:** a sent chat message shows as a memory draft beside the history and is retired by its client id
  when a page holds it, on rejoin, refresh or reload.
- **Listens:** a refused frame drops the frames its item maps to and reports one `InvalidUpdate`; a listen saves no
  position.
- **Testing:** `Story.hide` and `Story.show` take `{ persisted }` to fire pagehide and pageshow (bfcache).
- **Persistence:** record format 9; older records restore, an old listen position is dropped with one report.

## Calls made

- Orchestrator, under your delegation: Q7 A (yield, `Abandoned`, mark stays), Q8 A (`.unordered()`), `InvalidUpdate`
  keeps one report shape, report codes not tags, `Ledger:adjust` as the internal name, `persisted` on hide/show,
  `EntityDiscarded`, one machine per concept (kanban, chat, and the step-11 stream duplicates), chat drafts per
  @plan.EntityDomains, dead `pending` exclusions deleted.
- Builders, tagged in @spec.EntityStore: the step write order, the yield trigger set, the response-kind table, the
  contest table, a listen batch is one item's frames, `Flow.ignore` releases at once (a runtime fix).

## Left

- A draft whose message lands past the newest page stays shown until an older page loads.
- The ledger feed's `@ts-expect-error` on the unlisted-entity line belongs in a two-sided pin; Streams R12's scope
  line should say "no saved position".
- Hydrate and lazy adoption (R11's rest, I14, I15) come with @task.V3.T138; R15 and I17 need planted faults, deferred.

## Review the diff

- The whole slice: `hunk diff 1d06f23dc 2c56126f3 -- packages/flow-state-v3 wiki/specs`
- Requirements and Spec repairs: `hunk diff 1d06f23dc 6a545b54a`
- Build (four builders): `hunk diff 68867aeea de23326f7 -- packages/flow-state-v3`
- Close-review fix rounds: `hunk diff de23326f7 7eecaeb7c -- packages/flow-state-v3 wiki/specs`
