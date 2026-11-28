---
proposal entity-store-redesign
status proposed 2026-11-28
description Entity store redesign: answers hold keys, freshness apart from invalidation, denial apart from delete.
---
# Entity store redesign (proposed)

**Bottom line:** three state changes fix almost every finding by construction, and the rest are table cells.

1. **Answers own keys, not responses.** A domain read's answer is its own state (`Answer`, owned by a new
   `core/entity-answers.ts`): ordered keys per page, the cursor each page gave, carried keys per part, a landing
   sequence, and an explicit state `Pending | Landed | Gone | Denied`. The raw output is read once, at landing,
   and never kept. A reverse index `holders: EntityKey -> answers` replaces every scan of entries.
2. **Freshness is apart from invalidation.** An entry's `staleAt` splits into `invalidatedAt` (a request asked
   before it lands behind and is asked again) and `staleAfter` (the data is old, kept, shown, never discarded).
   The store can only *mark* stale; only a machine, a gap, a restore or a repair start *invalidates*.
3. **Denial is apart from delete, and absence is a fact.** A new per-answer outcome, `.denied(tag)`, empties one
   answer and tombstones nothing; `.gone(tag)` stays the server's "does not exist". A whole row's omitted optional
   field is stored and saved as `Absent` with its version, so `I5` holds across a reload. `Entity.pick` makes a
   read partial, and only a whole read clears.

New public words: `serverMatches(input, fields)` (field list required), `.staleOnChange()`, `.carries(...)`,
`.gone(tag | NonEmptyArray<tag>)` on `.one` and `.list`, `.denied(tag | NonEmptyArray<tag>)`, `Entity.pick`,
`Entity.fields`, `.one(Entity, at?)`, `.alsoChanges(...)`, and an answer view with `state`, `carried` and `hasMore`.
The record format goes from 9 to 10 (saved answers hold keys; saved fields can be absent). Nothing here is decided;
open questions Q1-Q9 need the user.

**Read first:** @proposal.entity-gaps-review, @proposal.entity-gaps, @proposal.plan-delivery-audit (EntityDomains
rows), @plan.EntityDomains, @spec.EntityStore, @spec.Records.

## Why one redesign

Both proposals and the audit found bugs that share three roots (@proposal.entity-gaps-review "Three holistic root
causes"). Patching each one keeps the roots: every reader of `Entry.data` re-derives records (so `.list.gone`,
carried lines, page holds and `PageOverlap` each break on their own), every writer of `staleAt` both ages and
aborts (so `.staleOnChange()` would drop in-flight search responses), and the one `Tombstone` serves both a server
delete and a lost permission. The redesign removes each conflation, then walks every finding against the tables.

C1 stays whole: no offline-first, CRDT or field merge, instant inserts, undo or client-built queries. Dependent
creates stay a machine pattern; large-list windowing waits for a bench.

## State inventory

Every piece of entity state, its one owner, and its writers. A state with two or more writers has a table below.

| State                                   | Owner (module)      | Writers (inputs)                                  | Table               |
| --------------------------------------- | ------------------- | ------------------------------------------------- | ------------------- |
| `Answer` (keys, pages, parts, state)    | `entity-answers.ts` | read landing, `more`, repair swap, gone, denied   | `AnswerTable`       |
| `Answer.rebuild` (a repair's new chain) | `entity-answers.ts` | repair page landing, restart, fail, leave         | `RepairChainTable`  |
| `holders` index (record -> answers)     | `entity-answers.ts` | derived from `Answer` in the same write           | none (derived)      |
| `answersByEntity`, `eqBuckets` index    | `entity-answers.ts` | answer placed or dropped                          | none (derived)      |
| `Entry.invalidatedAt`                   | `entries.ts`        | `Invalidate` cue (machine, gap, restore, repair)  | `FreshnessTable`    |
| `Entry.staleAfter`                      | `entries.ts`        | landing, `Invalidate`, `MarkStale` cue (store)    | `FreshnessTable`    |
| `Entry.request`, `last`, `unheldSince`  | `entries.ts`        | the existing entry table                          | existing            |
| record fields (value or `Absent`)       | `entity-judge.ts`   | read, write success, confirms, frame, boot, hydr. | `FieldTable`        |
| record existence (Present / Tombstone)  | `entity-judge.ts`   | `.gone` on `.one`, confirms delete, frame delete  | `ExistenceTable`    |
| contests                                | `entity-judge.ts`   | the judge's Equal rows                            | `ContestTable`      |
| `serverRanked` (by contract and part)   | `entity-judge.ts`   | `HiddenOrder` at landing                          | one writer          |
| record queues, `unboundHeldFronts`      | `entity-queues.ts`  | lane moves, endings, yield                        | `RecordQueueTable`  |
| forced repairs                          | `entity-store.ts`   | unknown endings, answers, news                    | `ForcedRepairTable` |
| marks                                   | `entity-marks.ts`   | endings, give-ups, reads, guarded proof           | `MarkTable`         |
| repair heap, slots, trailing refetch    | `entity-repairs.ts` | deltas, holders' stale/contest, `alsoChanges`     | `ResponseKindTable` |
| unechoed doubts                         | `entity-listen.ts`  | sends, frames, reads asked after                  | `ListenTable`       |
| listen sessions' `delivered` keys       | `entity-listen.ts`  | batches, gaps, close                              | `ListenTable`       |
| `unheld` clocks                         | `entity-collect.ts` | hold changes reported by every owner              | `HoldTable`         |
| the store's life (Open/Disposing/Gone)  | `entity-store.ts`   | `disposeEntityStore(phase)`                       | `DisposalTable`     |

`staleAt`, `answersHolding`, `pagesOf`, `answerView`'s re-derivation and `Entry.data.value` for domain reads are
gone. A plain (non-domain) read keeps `Entry.data.value`; a `.derivedFrom` read keeps its value too, because a
count is not a record.

### The answer

```ts
// core/entity-answers.ts (proposed)
type AnswerId = EntryKey; // the chain's anchor: its first page's entry
type PartName = string; // "" is the read's own records; other names are `.carries` parts
type Answer = {
  readonly read: string; // the domain read's contract
  readonly input: Values; // the anchor's input, Type side
  readonly state: AnswerState;
  readonly pages: ReadonlyArray<AnswerPage>; // in load order
  readonly rebuild: Option.Option<Rebuild>; // RepairChainTable's buffer; never shown
  readonly rev: number; // bumped on every write to this answer (publication reuse)
};
type AnswerState = Data.TaggedEnum<{
  Pending: {}; // no page landed yet
  Landed: {}; // zero keys is the empty answer
  Gone: { tag: string; at: number }; // `.gone`: what the read names does not exist
  Denied: { tag: string; at: number }; // `.denied`: this answer is refused to this caller
}>;
type AnswerPage = {
  readonly entry: EntryKey; // the page's request carrier
  readonly cursor: Json | null; // the input cursor it was asked with
  readonly next: Option.Option<Json>; // the cursor it gave; none ends the chain (`hasMore` false)
  readonly parts: ReadonlyMap<PartName, ReadonlyArray<EntityKey>>; // in response order
  readonly landedSeq: number; // tx.mintPosition() at landing
  readonly asked: number;
};
type Rebuild = { readonly pages: ReadonlyArray<AnswerPage>; readonly restart: boolean; readonly page: number };
```

The view is derived, never stored: a key on two pages of one chain shows on the page with the larger
`landedSeq`; a key whose record is tombstoned or missing does not show; stale is `FreshnessTable`'s answer for the
anchor plus a failed rebuild.

### Freshness

```ts
// core/entry-view.ts: `staleAt: number` is replaced by
readonly invalidatedAt: number; // a request asked at or before it lands Behind
readonly staleAfter: StaleAfter;
type StaleAfter = Data.TaggedEnum<{
  Unknown: {}; // nothing landed
  At: { time: number }; // fresh until landed-at + staleTime (clock)
  Marked: { since: number }; // stale from this position until data asked after it lands
}>;
```

### Fields and existence

```ts
type ConfirmedField = {
  readonly value: FieldValue; // NEW: `Absent` is a confirmed value
  readonly version: Option.Option<unknown>;
  readonly position: number;
  readonly settled: number;
  readonly contested: Option.Option<number>;
};
type FieldValue = Data.TaggedEnum<{ Present: { value: unknown }; Absent: {} }>;
```

### Saved shapes (format 10)

```ts
type SavedEntityField =
  | { readonly value: Json; readonly version?: Json }
  | { readonly absent: true; readonly version?: Json }; // NEW
type SavedAnswer = {
  // NEW: replaces `SavedEntry { data, at }` for domain reads; plain reads keep SavedEntry
  readonly state: "Landed" | "Gone" | "Denied";
  readonly tag?: string;
  readonly pages: ReadonlyArray<{
    readonly cursor: Json | null;
    readonly next: Json | null;
    readonly parts: Readonly<Record<string, ReadonlyArray<string>>>; // key texts
  }>;
  readonly at: number;
};
```

A restored answer starts `Marked` stale and its placement refetches; a key whose record did not restore is not
shown. `Gone`/`Denied` restore as they were, stale.

## Transition tables

Each table has one owner. "Marked stale" is the `MarkStale` cue (asks nothing); "invalidated" is the `Invalidate`
cue (a running request lands behind and asks again); "repaired" pushes `RepairHeap`.

### AnswerTable (owner `entity-answers.ts`)

| State              | Input                                          | Next / effect                                                                                                                 |
| ------------------ | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| none               | the anchor is placed                           | `Pending`; indexed in `answersByEntity`, `eqBuckets`                                                                          |
| `Pending`          | page 1 lands (plain read)                      | `Landed`, `pages = [p1]`; holds every key of p1                                                                               |
| `Pending`          | a `.gone` tag                                  | `Gone`; holds nothing; `.one`: tombstone (`ExistenceTable`)                                                                   |
| `Pending`          | a `.denied` tag                                | `Denied`; holds nothing; tombstones nothing                                                                                   |
| `Pending`          | another failure                                | `Pending`; the lane shows the failure                                                                                         |
| `Pending`, Running | a delta whose `before` or `after` is Yes/Maybe | trailing refetch due (`again`); with `.staleOnChange()`: marked stale                                                         |
| `Landed`           | `more` lands page k+1 (plain read)             | appended if its cursor is the last page's `next`, else dropped (`ReadReplaced`); earlier pages stay held                      |
| `Landed`, rebuild  | `more` asked                                   | waits until the swap; the lane shows loading                                                                                  |
| `Landed`, rebuild  | page k lands outside the repair (k rebuilt)    | replaces page k in `rebuild` too (the newer ask wins)                                                                         |
| `Landed`           | `more` page fails with a `.gone`/`.denied` tag | the whole chain `Gone`/`Denied` (a chain is one answer)                                                                       |
| `Landed`           | `more` page fails otherwise                    | unchanged; the lane shows the failure; `hasMore` stays                                                                        |
| `Landed`           | refetch of page 1 lands (plain read, unpaged)  | `pages = [p1']`; holds move to the new keys                                                                                   |
| `Landed`           | a repair swaps (`RepairChainTable`)            | `pages = rebuild.pages`; holds move in the same write                                                                         |
| `Landed`           | a `.gone` tag (any page, any kind)             | `Gone { at: asked }`; every page and part unheld; `rebuild` dropped and its run ended; `.one`: tombstone                      |
| `Landed`           | a `.denied` tag (any page, any kind)           | `Denied { at: asked }`; every page and part unheld; `rebuild` dropped and its run ended; holders of what it held marked stale |
| `Landed`           | a record it holds is tombstoned                | keys unchanged; the view hides it; repair per kind                                                                            |
| `Gone` / `Denied`  | page 1 asked after `at` lands                  | `Landed`; holds the new keys                                                                                                  |
| `Gone` / `Denied`  | page 1 asked at or before `at` lands           | unchanged; its records are judged, its keys are not taken                                                                     |
| `Denied`           | a `.gone` tag asked after `at`                 | `Gone`; `.one`: tombstone                                                                                                     |
| `Gone`             | a `.denied` tag asked after `at`               | `Denied`                                                                                                                      |
| `Gone` / `Denied`  | another failure, a delta, `more`               | unchanged; `hasMore` false; it holds nothing so no delta repairs it (a derived answer still does)                             |
| any                | a page lands during `Life.Disposing`           | records judged; the answer takes nothing; no swap                                                                             |
| any                | the anchor's last hold leaves                  | kept until the anchor entry is collected; then none                                                                           |
| any                | the anchor entry is collected / disposal end   | none; every key unheld; unindexed                                                                                             |

One request is in flight per entry, so an answer's own responses land in ask order; `landedSeq` orders pages
within a chain. `Gone` and `Denied` are server answers for this input only (C1): no member is tombstoned.

### FreshnessTable (owner `entries.ts`)

| `staleAfter`       | Input                                              | Next                                                   |
| ------------------ | -------------------------------------------------- | ------------------------------------------------------ |
| any                | data asked at `a` lands, `a > invalidatedAt` and   | `At { landed + staleTime }`                            |
|                    | not `Marked { since >= a }`                        |                                                        |
| `Marked { since }` | data asked at `a <= since` lands                   | `Marked { since }`: installed, shown, stale on arrival |
| any                | `Invalidate` (machine, gap, restore, repair start) | `Marked { p }`; `invalidatedAt = p`                    |
| any                | `MarkStale` (the store)                            | `Marked { p }`; `invalidatedAt` unchanged              |
| any                | a failure lands                                    | unchanged; `last` holds the failure                    |

| Request         | Input                           | Next                                          |
| --------------- | ------------------------------- | --------------------------------------------- |
| Running `asked` | lands, `asked > invalidatedAt`  | Current: installed (`readSettled`)            |
| Running `asked` | lands, `asked <= invalidatedAt` | Behind: `ReadReplaced`, asked again if wanted |
| Running         | `MarkStale`                     | unchanged (never Behind)                      |

`p` is `tx.mintPosition()`, the counter `asked` uses; only `At` is clock time. A Behind repair page asks again
because a machine, gap or restore invalidated it, not because of the repair's response, so I10 holds.
`MarkStale` never moves `invalidatedAt`, so a marked response is never discarded (finding L4). An answer is stale
when its anchor's `staleAfter` is `Marked`, or `At { time <= now }`, or its last rebuild failed. A marked answer
asks again on its next placement, `O.x.refetch` or an invalidation; nothing asks while it stays mounted.

### FieldTable (owner `entity-judge.ts`; extends `EntityVersionJudge`)

A source is **whole** when its part's entity argument is the entity (decoded by `Entity.Record`), or it is an
`Entity.row` frame; **partial** when it is an `Entity.pick` face or an `Entity.delta`.

| Source                      | Field in source                                                                                                                            | Field omitted                | Version    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- | ---------- |
| whole, versioned entity     | judged                                                                                                                                     | optional: judged as `Absent` | the row's  |
| partial with the version    | judged                                                                                                                                     | untouched                    | the pick's |
| partial without the version | fills only a field never confirmed (not a confirmed `Absent`); never overwrites, never Lower, never contests, never resurrects a tombstone | untouched                    | none       |
| unversioned entity, any     | by position                                                                                                                                | whole: `Absent` by position  | none       |

`Absent` is judged like any value: a Lower version never clears, an equal version with a differing value is a
contest, and a `Present -> Absent` change is a delta (finding L36). Saving writes `{ absent: true, version }`.
A write's `confirms` installs in `EntityStepOrder` step 1 with the write's output, before step 2 retires claims and
quiets carried marks (L14).

### ExistenceTable (owner `entity-judge.ts`)

| Record    | Input                                                  | Next                                                                              |
| --------- | ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| any       | `.one` answer `.gone` tag (needs `.byKey`)             | Tombstone at the read's position; its floor is the highest version the record had |
| any       | confirms `Entity.delete(key, { version })`             | Tombstone at the larger of that version and the floor (never lowered)             |
| any       | frame `Entity.delete`                                  | versioned: Tombstone; unversioned: in memory while older lookups run              |
| any       | `.denied` tag, `.gone` on a `.list`                    | unchanged: no tombstone, ever                                                     |
| Tombstone | a versioned source past the floor and asked after it   | Present                                                                           |
| Tombstone | a versionless source (pick, unversioned past position) | versioned entity: unchanged; unversioned: Present                                 |
| Tombstone | a source not past it                                   | unchanged; `Stale`                                                                |
| any       | collected / disposal end                               | none; a tombstone is held while a lookup asked before it is in flight             |

### RepairChainTable (owner `entity-answers.ts` for the buffer, `entity-repairs.ts` for slots)

| State           | Input                                   | Next / effect                                                                         |
| --------------- | --------------------------------------- | ------------------------------------------------------------------------------------- |
| idle            | a repair is due                         | Running when a slot is free; `rebuild = { pages: [] }`                                |
| Running         | due again (not a paged matching change) | one trailing refetch after this run                                                   |
| Running         | page k < P lands                        | appended to `rebuild`; records installed (repair kind); nothing shown                 |
| Running         | page P lands, or k < P with `next` none | swap: `pages = rebuild.pages` in one write; idle; trailing                            |
| Running (paged) | a matching change before the swap       | the run finishes and swaps marked stale on arrival; one trailing rebuild follows (Q9) |
| Running         | a page fails (no tag)                   | idle; `rebuild` dropped; old chain kept, stale with failure                           |
| Running         | a page answers `.gone` / `.denied`      | swap to `Gone` / `Denied` (`AnswerTable`); idle                                       |
| Running         | a page is interrupted                   | restart from page 1 when its parked ending settles                                    |
| Running         | the last subscriber leaves              | idle; `rebuild` dropped; marked stale                                                 |
| any             | `Life.Disposing`                        | heap cleared; no new page                                                             |

### ResponseKindTable (owner `entity-judge.ts` judges, `entity-repairs.ts` acts)

Kinds as today (plain read, frame, repair, forced ask; a write's success acts as a frame). New columns: carried
parts and `.staleOnChange()`.

| Kind       | stale (Lower)                             | contest opened       | enter / leave         | carried part change                              | cascade |
| ---------- | ----------------------------------------- | -------------------- | --------------------- | ------------------------------------------------ | ------- |
| plain read | holders repaired; own answer marked stale | holders repaired     | affected repaired     | `where` part: as enter/leave; display part: none | yes     |
| frame      | none                                      | holders repaired     | affected repaired     | as plain read                                    | yes     |
| repair     | holders marked stale                      | holders marked stale | affected marked stale | marked stale                                     | none    |
| forced ask | holders marked stale                      | holders marked stale | affected marked stale | marked stale                                     | none    |

- "Holders" come from the `holders` index and include carried parts.
- An answer with `.staleOnChange()` is marked stale wherever this table would repair it.
- Own answer: a response's enters and leaves never reach its own chain; its Lower marks it stale and never
  repairs it (the store already holds the newer value; asking again cannot help) (Q2, finding L11).
- A leave needs a hold: a delete or a change of a record an answer does not hold never repairs a list (finding
  L7); a derived answer still repairs on a Yes or Maybe delete.
- `.denied` on any answer marks the holders of the records it held stale, asking nothing (Q4).
- `alsoChanges` targets, on a success: answers whose condition is not eq-disjoint are repaired; `Entity.fields`
  marks those fields unconfirmed and schedules one confirming read. On an unknown: marked stale only.

### ForcedRepairTable additions (owner `entity-store.ts`)

| State        | Input                                              | Next                                                                                                                |
| ------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Asking { n } | the answer asked answers `Gone` (list) or `Denied` | not placed: counts as an ask; the next carrier is asked; none left: the no-carrier row (queue released, mark stays) |
| Asking { n } | the `.one` loader answers `.gone`                  | absent, as a placing answer (unchanged)                                                                             |

This ends the `.list.gone` hang (finding L37): no answer state leaves a forced repair waiting.

### ContestTable

Unchanged (@spec.EntityStore). Holders are found through the `holders` index, carried parts included; the
`serverRanked` set is keyed by `(contract, part)` (finding L13).

### RecordQueueTable

Unchanged rows. The yield check reads `unboundHeldFronts: Set<EntityKey>` (queues whose front is a `Held` head no
live actor binds), kept by `entity-queues.ts` on the events the Spec's trigger list names, so the check costs
O(fronts), not O(queues).

### ListenTable changes (owner `entity-listen.ts`)

- A batch installs every frame at one position, consolidates deltas per record, then matches once.
- `stream-deliver.ts` calls `applyListenBatch` / `applyListenGap` in the landing step for every `StoreListen`;
  `DeliverStoreBatch` and listen bookmarks go (finding L44).
- A dropped versionless delta or a refused batch reports `Act.InvalidUpdate` with `VersionRequiredOnDelta` or
  `Defect`, as @spec.EntityStore R10 decided; the Plan's `UserClosure` word is amended to name them (audit row 11).
- Each session keeps `delivered: Set<EntityKey>` for its default cover; a gap evaluates `.covers` over records of
  the listened entities only.

### HoldTable (owner `entity-collect.ts`)

Owners report each record whose hold may have changed into the step's `touchedHolds` (answers, claims, kept claims,
marks, forced repairs, unechoed, queues, settling heads). At step end, for each touched record only:

| Was    | Any owner holds it now | Next                                                        |
| ------ | ---------------------- | ----------------------------------------------------------- |
| held   | yes                    | unchanged                                                   |
| held   | no                     | `unheld = now`; `Alarm.CollectEntity` at now + entityGcTime |
| unheld | yes                    | clock and alarm cleared                                     |
| unheld | no                     | unchanged                                                   |

Each owner answers "do you hold `ek`" from its own index in O(1). A tombstone is held while a lookup asked before
it is in flight, so a slow older read cannot land after the tombstone is collected.

### DisposalTable (owner `entity-store.ts`, `disposeEntityStore(phase)`)

| Phase       | Effect                                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `started()` | no new forced or repair Lookup; `RepairHeap` and `rebuild`s cleared; `CollectEntity` alarms cleared; sent heads keep their queue entries so `OnWire` writes settle |
| `end()`     | records, answers, indexes, queues, marks, forced repairs, unechoed, contests, dormant stashes cleared                                                              |

Wired from `disposal.ts#started` and `#end` (finding L46).

## Findings, each with its home

L-numbers are this proposal's ledger of @proposal.entity-gaps-review (`R:`) and @proposal.entity-gaps (`G:`) lines,
plus @proposal.plan-delivery-audit rows (`A:`).

| #   | Finding (source)                                                                         | Handled by                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | `Entry.data` keeps raw output, re-derives records (R:21, G:Drift 5)                      | `Answer` holds keys; output read once at landing                                                                                                           |
| L2  | `staleAt` both aborts and ages (R:30)                                                    | `FreshnessTable`: `invalidatedAt` vs `staleAfter`                                                                                                          |
| L3  | one `Tombstone` for delete and revocation (R:35)                                         | `.denied`; `ExistenceTable` row "never"                                                                                                                    |
| L4  | `markStale` skips Running; `.staleOnChange()` loses responses (R:67, G:166)              | `MarkStale` never Behind (`FreshnessTable`)                                                                                                                |
| L5  | answer view hard-codes `stale: false` (R:70, G:Drift 6; A:3)                             | view stale from anchor freshness + failed rebuild                                                                                                          |
| L6  | `serverMatches` lost its field argument; missed entry (R:74, G:62; A:5)                  | `serverMatches(input, fields)`, fields required; the reference form is `ticket.domain.ts` line 62, not 63                                                  |
| L7  | `serverMatches` takes any input, exposes `version`; unheld delete over-repairs (R:75)    | typed `InputRef`, `VersionInFilter`; "a leave needs a hold"                                                                                                |
| L8  | `ServerMatchesReadsNothing` warning (G:114)                                              | rejected: fields are required, `[]` says it                                                                                                                |
| L9  | `repairGap` clock (G:172)                                                                | rejected now: bench `entities/search-storm` first                                                                                                          |
| L10 | versionless partials read Lower every time; repair loops (R:80)                          | `FieldTable` "partial without the version"                                                                                                                 |
| L11 | `readSettled` + `repairHolding` self-repair loop (R:83)                                  | own answer marked stale on Lower (Q2)                                                                                                                      |
| L12 | builder lacks `orderBy`; `unordered()` breaks chaining; lint (R:86)                      | API: `.carries` options; `ReadList` type; lint allowlist                                                                                                   |
| L13 | `serverRanked` key collides; `.one` parts ignore `where` (R:90)                          | key `(contract, part)`; parts judged per own options                                                                                                       |
| L14 | `confirms` drops `Patch` and `Row` (R:93, G:Drift 3; A:1)                                | confirms takes `Entity.row` and `Entity.delete`; `Patch` refused (`ConfirmsPatch`)                                                                         |
| L15 | `write.entities` omits parts/confirms; `carriedBy` overwrites (R:93)                     | entities = output, parts, predicts, confirms, alsoChanges; holders union                                                                                   |
| L16 | chat copies author name into messages (G:234)                                            | `.carries("authors", ChatAuthor, ...)`                                                                                                                     |
| L17 | one contract per entity needs two requests (G:249)                                       | rejected for `.carries`                                                                                                                                    |
| L18 | automatic normalization (G:382)                                                          | rejected: implicit, breaks the single graph                                                                                                                |
| L19 | carried part rules (G:370)                                                               | `ResponseKindTable` carried column                                                                                                                         |
| L20 | `affectsEntry` skips Running entries with no data (R:100)                                | `AnswerTable` `Pending, Running` row                                                                                                                       |
| L21 | `OrderForm` lacks failure endings, `ensureActor` (R:104)                                 | fixture fix in Migration (`OrderForm` failure endings, `ensureActor`); pattern, no word                                                                    |
| L22 | no temporary ids; drafts retire on answer holding client ids (G:431)                     | kept; pattern Story                                                                                                                                        |
| L23 | create-unsure / lines-refused Stories unbuilt (G:444)                                    | Proof                                                                                                                                                      |
| L24 | server creates both, preferred (G:619)                                                   | `write(...).carries(...)`                                                                                                                                  |
| L25 | dependency word (G:622)                                                                  | rejected: workflow belongs to the machine                                                                                                                  |
| L26 | `more` unholds earlier pages; `pagesOf` truncates (R:110)                                | answer holds every page (`AnswerTable` `more` row)                                                                                                         |
| L27 | non-atomic paged repair (R:113)                                                          | `rebuild` buffer, one swap                                                                                                                                 |
| L28 | `PageOverlap` passive, no `landedSeq`, empty-page sort (R:115)                           | `landedSeq` per page; overlap emitted at landing; pages never sorted by first record                                                                       |
| L29 | Date ms ties Maybe; client-clock `asOf` skew (R:118)                                     | ties stay Maybe (Plan); pattern takes `asOf` from the server's first page                                                                                  |
| L30 | 20 sequential requests per new message (G:676)                                           | anchored pair pattern + chat frame carries `thread`                                                                                                        |
| L31 | offset pages show a post twice (G:680)                                                   | overlap rule (`landedSeq`)                                                                                                                                 |
| L32 | anchored pair (G:685)                                                                    | pattern, social feed example                                                                                                                               |
| L33 | de-duplication cannot recover skipped records (G:781)                                    | stated limit; the overlap rule is G:780 option B, adopted in L31                                                                                           |
| L34 | windowing `keep: n` (G:787)                                                              | deferred to bench `entities/deep-history`                                                                                                                  |
| L35 | chat `pushed` lacks `thread` (G:729)                                                     | fixture: `ChatMessage.row` with `thread`                                                                                                                   |
| L36 | whole-row clearing breaks I5 on reload; `ABSENT -> undefined` (R:122, G:850; A:2)        | `FieldTable`, `Absent` saved                                                                                                                               |
| L37 | `.list.gone` hangs forced repair, leaks pages, misses page failures (R:126)              | `ForcedRepairTable` addition; `AnswerTable` chain rows                                                                                                     |
| L38 | `.gone` on `.derivedFrom`; repeat calls overwrite (R:131)                                | type: not on derived, method removed after use; `DuplicateGone`                                                                                            |
| L39 | `.one.gone("Forbidden")` poisons every view (R:132, G:832)                               | `.denied("Forbidden")`; docs say `.gone` is for "does not exist"                                                                                           |
| L40 | revoked list keeps cards; versioned delete blocks re-grant (G:843)                       | `.denied` on lists; no tombstone                                                                                                                           |
| L41 | revoke must reach every answer (G:935)                                                   | machine invalidates (pattern); `.denied` marks holders stale                                                                                               |
| L42 | store-wide `revoke(where)` (G:941)                                                       | rejected: invents removals for maybe records                                                                                                               |
| L43 | multi-tag `.gone`, `.gone` on lists (G:876)                                              | adopted, with `.denied` split                                                                                                                              |
| L44 | `stream-deliver` keeps `DeliverStoreBatch`, writes bookmarks (R:137)                     | `ListenTable` changes                                                                                                                                      |
| L45 | `listenFrame`, `stepEnds`, `listenGap` costs (R:139)                                     | Complexity                                                                                                                                                 |
| L46 | `disposeEntityStore` missing (R:148)                                                     | `DisposalTable`                                                                                                                                            |
| L47 | chat already drops `pending` on `Sent` (R:150)                                           | accepted; fixture retires on history holding `clientId` instead (gap between success and repair)                                                           |
| L48 | `flow explain`, `trace --issues` omit entities (R:152)                                   | Checks and CLI                                                                                                                                             |
| L49 | `Entity.pick`/`fields` missing; `derivedFrom` fields required; `.get` type (R:154; A:15) | `Entity.pick`, `Entity.fields`; `.derivedFrom(E, fields?)`; `.get` elements typed `EntityView<E>` (was `RecordOf<E>` in `EntityRecordOfEntry`)             |
| L50 | checks unenforced (R:157)                                                                | Checks and CLI                                                                                                                                             |
| L51 | `alsoChanges` unbuilt (G:994; A:4)                                                       | designed (Q5)                                                                                                                                              |
| L52 | publication reuse misses marks; `setEntityStore` O(A) (R:170)                            | `Answer.rev` + page entry identity in reuse; touched answers only                                                                                          |
| L53 | Q1-Q7 verdicts (R:44-62)                                                                 | reflected as proposed: review Q1 modified B, Q2 A, Q3 A, Q4 A, Q5 A, Q6 split B, Q7 modified A (the user decides; open questions below are numbered apart) |
| L54 | lane `hasMore` after `pagedBy` (A:14)                                                    | `hasMore` = last page's `next` is some                                                                                                                     |
| L55 | `.one(Entity, at?)`, `.list(Entity, at, member?)` (A:15)                                 | `.one(E, at?)` added; `member` folded into `at` (Q6)                                                                                                       |
| L56 | `InputDecodeFailed` maybe reason (A:17)                                                  | evaluator: Encoded input decoded once; failure = Maybe with `InputDecodeFailed` evidence                                                                   |
| L57 | `ModuleDisabled` decline (A:17)                                                          | `RecordQueueTable` rows exist; add the reason to `Decline`                                                                                                 |
| L58 | no test asserts C1 "never predicts membership" (A:37)                                    | invariant M1 below, a Story and a property check                                                                                                           |
| L59 | `checkReplays`, `audit`, configurable `repairSlots` (A:16)                               | owned by @task.V3.T29; room left (below)                                                                                                                   |
| L60 | a mapper throw drops the batch with evidence (A:11)                                      | `ListenTable`: `Act.InvalidUpdate` + `Defect`, as @spec.EntityStore R10; Plan word amended                                                                 |
| L61 | self-referential entity (`Comment.replies`) (R:97)                                       | allowed: parts are separate key lists in `AnswerPage.parts`; holders index `(answer, part)`                                                                |
| L62 | carried records repeated across pages rebuild 20 pages (R:96)                            | display parts never repair; the view shows a part key once, by `landedSeq`                                                                                 |
| L63 | `FieldRef` is top-level only (R:76)                                                      | kept top-level now; nested paths wait for a fixture that needs them (Plan's prefix rule)                                                                   |
| L64 | `compareTerm` omits booleans (R:117)                                                     | order check compares booleans (Plan: number, boolean, date and key values)                                                                                 |
| L65 | `ContractFace.output` missing (R:80, R:124)                                              | the part's entity argument (entity or pick) decides whole vs partial; `ContractFace.output` types each `at` against it                                     |
| L66 | `.carries` on `.derivedFrom`; options hit lint (R:86)                                    | type: no `.carries` on derived; `no-optional-domain-properties` allowlists the options files                                                               |
| L67 | a repair-opened contest stays shown while mounted (adversary)                            | rejected: I10 forbids the ask; the value shows stale until the next placement or refetch settles it                                                        |
| L68 | given-up marks pin records for the session (adversary)                                   | rejected here: @plan.EntityDomains D24 (no cap); out of this redesign's scope                                                                              |
| L69 | a paged rebuild restarts forever under churn (adversary)                                 | `RepairChainTable`: finish, swap stale, one trailing rebuild (Q9)                                                                                          |
| L70 | @proposal.entity-gaps states two false premises (R:148-151)                              | this proposal supersedes it; on acceptance it is marked merged with this one, never edited in place                                                        |

**Invariant M1 (new, A:37):** an answer's keys change only in `AnswerTable` rows whose input is a server response
(a page landing, a swap, a `.gone`/`.denied` tag) or a collection. No prediction, frame or write success writes
`Answer.pages`. Proof: `kanban/predicted-move-keeps-membership` (a predicted move to another column: the target
column's keys unchanged until its repair lands) and a property check in `domainPropertyOptions`.

**Room for T29 (A:16):** `repairSlots` is read once per step from the Runtime's options, never a constant in a
table; `audit` compares an answer's refetched keys with `Answer.pages` (keys make it cheap); `checkReplays` is
untouched.

## Public API, before and after

Keywords: **NEW**, **RENAMED**, existing, user-defined. Every example starts from the server's JSON.

### Kanban: search, permissions, delete

```json
GET /boards/b1/search?q=bug  ->  [{ "id": "c1", "board": "b1", "column": "todo", "title": "Fix bug",
                                     "position": 3, "revision": 7 }]
GET /cards/c9                ->  403 { "_tag": "Forbidden" }  |  404 { "_tag": "NotFound" }
```

```ts
// Before
card: read(cardById).one(Card).byKey(({ input }) => ({ id: input.id })).gone("NotFound"),
cards: read(columnCards)
  .list(Card, ({ output }) => output.cards)
  .where(({ record, input }) => and(eq(record.board, input.board), eq(record.column, input.column)))
  .orderBy(cardOrder)
  .pagedBy("cursor", ({ output }) => output.nextCursor),
search: read(searchCards)
  .list(Card, ({ output }) => output)
  .where(({ record, input }) => and(eq(record.board, input.board), serverMatches(input.text)))
  .unaffectedBy(["position"]),

// After
// NEW: denied, staleOnChange, gone([...])   CHANGED: serverMatches(input, fields)
// existing: read, one, list, byKey, where, and, eq, orderBy, pagedBy, unaffectedBy
// user-defined: cardById, columnCards, searchCards, Card, cardOrder
card: read(cardById)
  .one(Card)
  .byKey(({ input }) => ({ id: input.id }))
  .gone("NotFound") //                       existing: the card does not exist -> tombstone
  .denied("Forbidden"), //                   NEW: this answer is refused -> empty, no tombstone
cards: read(columnCards)
  .list(Card, ({ output }) => output.cards)
  .where(({ record, input }) => and(eq(record.board, input.board), eq(record.column, input.column)))
  .orderBy(cardOrder)
  .pagedBy("cursor", ({ output }) => output.nextCursor)
  .denied("Forbidden"),
search: read(searchCards)
  .list(Card, ({ output }) => output)
  .where(({ record, input }) =>
    and(eq(record.board, input.board), serverMatches(input.text, [record.title])), // CHANGED
  )
  .staleOnChange() //                        NEW: changes mark it stale; nothing asks
  .denied("Forbidden"),
```

```ts
// The view, from a snapshot. NEW: state, hasMore; existing: pages, stale
const search = KanbanCards.search.get(snapshot, { board: "b1", text: "bug" });
// { state: "Landed", pages: [[EntityView<Card>, ...]], stale: true, hasMore: false }
// { state: "Denied", tag: "Forbidden", pages: [], stale: false, hasMore: false }
```

### Chat: authors carried by history pages, pushed rows

```json
GET /threads/general/messages?before=c2
{ "messages": [{ "id": "m1", "thread": "general", "authorId": "u1", "text": "hi", "sentAt": 1, "version": 1,
                 "clientId": "k1" }],
  "authors":  [{ "id": "u1", "name": "Ana", "avatar": "/a/u1.png", "version": 3 }],
  "before": "c1" }
socket: { "id": "m2", "thread": "general", "authorId": "u1", "text": "yo", "sentAt": 2, "seq": 2, "clientId": "" }
```

```ts
// Before: ChatMessage.author holds a copied name; the frame is a delta without `thread`.
history: read(historyPage)
  .list(ChatMessage, ({ output }) => output.messages)
  .where(({ record, input }) => eq(record.thread, input.thread))
  .orderBy(messageOrder)
  .pagedBy("before", ({ output }) => output.before),
pushed: listen(chatMessagesStream)
  .as([ChatMessage], (frame) =>
    ChatMessage.delta({ id: frame.id }, { author: frame.author, text: frame.text, version: frame.seq }),
  )
  .covers(({ record, input }) => eq(record.thread, input.thread)),

// After
// NEW: carries, denied   existing: entity, read, list, where, eq, orderBy, pagedBy, listen, as, row, covers
// user-defined: ChatAuthor, ChatMessage (authorId replaces author), HistoryPage, historyPage, chatMessagesStream
export const ChatAuthor = entity({
  id: "Chat/Author",
  fields: { id: Schema.String, name: Schema.String, avatar: Schema.String, version: Schema.Number },
  primaryKey: "id",
  version: "version",
});

export const HistoryPage = Schema.Struct({
  messages: Schema.Array(ChatMessage.Record),
  authors: Schema.Array(ChatAuthor.Record),
  before: Schema.NullOr(Schema.String),
});

history: read(historyPage)
  .list(ChatMessage, ({ output }) => output.messages)
  .where(({ record, input }) => eq(record.thread, input.thread))
  .orderBy(messageOrder)
  .pagedBy("before", ({ output }) => output.before)
  .carries("authors", ChatAuthor, ({ output }) => output.authors) // NEW: display part, repairs nothing
  .denied("Forbidden"), //                                          NEW: removed from the channel
pushed: listen(chatMessagesStream)
  .as([ChatMessage], (frame) =>
    ChatMessage.row({ //                   existing: a whole row, so `thread` is known (definite yes or no)
      id: frame.id,
      thread: frame.thread,
      authorId: frame.authorId,
      text: frame.text,
      sentAt: frame.sentAt,
      version: frame.seq,
      clientId: frame.clientId,
    }),
  )
  .covers(({ record, input }) => eq(record.thread, input.thread)),
```

```ts
// The view. NEW: carried
const page = ChatMessages.history.get(snapshot, { thread: "general", before: null });
// { state: "Landed", pages: [[EntityView<ChatMessage>]], carried: { authors: [EntityView<ChatAuthor>] },
//   stale: false, hasMore: true }
// A view joins by key: ChatAuthor.get(snapshot, { id: message.data.authorId }) -> the latest name everywhere.
```

### Transfers: confirms as a row, `alsoChanges`

```json
POST /transfers/t1/cancel  ->  { "transfer": { "id": "t1", "account": "a1", "payee": "p", "cents": 500,
                                               "dueOn": 20, "status": "cancelled", "version": 9 } }
```

```ts
// Before: confirms may only delete; a Row or Patch is dropped silently.
cancelScheduled: write(cancelScheduled)
  .predicts(({ input }) => Transfer.delete({ id: input.id }))
  .confirms(({ input, output }) => Transfer.delete({ id: input.id }, { version: output.version })),

// After: the server keeps cancelled transfers as rows, so the write confirms the row it returns.
// NEW: alsoChanges, Entity.fields   existing: write, predicts, patch, confirms, row
// user-defined: cancelScheduled, Transfer, Account, accountById
cancelScheduled: write(cancelScheduled)
  .predicts(({ input }) => Transfer.patch({ id: input.id }, { status: "cancelled" }))
  .confirms(({ output }) => Transfer.row(output.transfer)) //   existing word, now applied (was dropped)
  .alsoChanges(({ output }) => [
    Account.fields({ id: output.transfer.account }, ["scheduledCents"]), // NEW: unconfirmed, one confirming read
  ]),
```

`statementOrder`, `statement`, `payee` and `search` are unchanged; `statement` adds `.denied("Forbidden")` for an
account switch whose old account is refused.

### Explorer: a batch holding its intents

```json
GET /batches/7    ->  { "id": "7", "status": "open", "version": 4,
                        "intents": [{ "id": "i1", "batch": "7", "amount": 120, "version": 2 }] }
POST /batches     ->  same shape, with the server's ids
```

```ts
// Before: not expressible; intents would be copied into Batch or need a second request.
// After
// NEW: carries (with where, orderBy), .one(E, at), gone([...])
// existing: entity, resource, transaction, read, write, one, byKey, where, eq, domain, order
// user-defined: Batch, Intent, BatchWithIntents, batchById, createBatch, ExplorerApi, intentOrder
export const Batch = entity({
  id: "Explorer/Batch",
  fields: { id: Schema.String, status: Schema.Literals(["open", "sealed"]), version: Schema.Number },
  primaryKey: "id",
  version: "version",
});

export const Intent = entity({
  id: "Explorer/Intent",
  fields: { id: Schema.String, batch: Schema.String, amount: Schema.Number, version: Schema.Number },
  primaryKey: "id",
  version: "version",
});

export const intentOrder = Intent.order((i, { asc }) => [asc(i.amount), asc(i.id)]);

export const BatchWithIntents = Schema.Struct({
  batch: Batch.Record,
  intents: Schema.Array(Intent.Record),
});

export const batchById = resource({
  id: "Explorer/batch",
  input: { id: Schema.String },
  output: BatchWithIntents,
  key: ["id"],
  services: [ExplorerApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) =>
    ExplorerApi.use((api) => api.batch(input)).pipe(
      Effect.map((json) => ({ batch: { id: json.id, status: json.status, version: json.version },
        intents: json.intents })),
    ),
});

export const Explorer = domain("Explorer", {
  batch: read(batchById)
    .one(Batch, ({ output }) => output.batch) //                       NEW: at
    .byKey(({ input }) => ({ id: input.id }))
    .gone(["NotFound"])
    .denied(["Forbidden"]) //                                          private batches
    .carries("intents", Intent, ({ output }) => output.intents, {
      where: ({ record, input }) => eq(record.batch, input.id), //    membership: an intent moving batch repairs
      orderBy: intentOrder,
    }),
  createBatch: write(createBatch)
    .one(Batch, ({ output }) => output.batch)
    .carries("intents", Intent, ({ output }) => output.intents), //   a write's part has no where
});
```

### Search box: autocomplete

```json
GET /search?q=ana  ->  { "hits": [{ "objectID": "u1", "name": "Ana", "team": "core", "version": 3 }] }
```

```ts
// Before: serverMatches(input.q) reads no field, so a renamed user never enters; every edit refetches.
// After
// NEW: Entity.pick, staleOnChange   CHANGED: serverMatches(input, fields)
// existing: entity, resource, read, list, where, serverMatches, domain
// user-defined: User, UserHit, findUsers, SearchApi, People
export const User = entity({
  id: "People/User",
  fields: { id: Schema.String, name: Schema.String, team: Schema.String, email: Schema.optional(Schema.String),
    version: Schema.Number },
  primaryKey: "id",
  version: "version",
});

export const UserHit = User.pick("id", "name", "team", "version"); // NEW: partial; never clears `email`

export const findUsers = resource({
  id: "People/find",
  input: { q: Schema.String },
  output: Schema.Array(UserHit.Record),
  key: ["q"],
  services: [SearchApi],
  staleTime: "10 seconds",
  gcTime: 0,
  lookup: (input) =>
    SearchApi.use((api) => api.search(input)).pipe(
      Effect.map((json) => json.hits.map((h) => ({ id: h.objectID, name: h.name, team: h.team,
        version: h.version }))),
    ),
});

export const People = domain("People", {
  find: read(findUsers)
    .list(UserHit, ({ output }) => output) //                         a pick: partial records
    .where(({ record, input }) => serverMatches(input.q, [record.name, record.team]))
    .staleOnChange(),
});
```

Each keystroke is its own entry; only the placed one is marked. A rename marks it stale, and the next keystroke
asks anyway.

### Multi-tenant SaaS: role change hides a field, removal denies

```json
GET /w/w1/employees/e1 (admin)   ->  { "id": "e1", "name": "Bo", "salary": 90000, "version": 5 }
GET /w/w1/employees/e1 (viewer)  ->  { "id": "e1", "name": "Bo", "version": 6 }
GET /w/w1/employees              ->  403 { "_tag": "Forbidden" }   (removed from w1)
socket: { "kind": "membership", "workspace": "w1", "role": "viewer" | "removed" }
```

```ts
// Before: the viewer's read leaves salary 90000 shown; a 403 keeps the list, stale; .gone("Forbidden") would
// tombstone e1 for every view.
// After
// NEW: denied, whole-row clearing (Absent)   existing: entity, read, one, list, byKey, where, eq, gone, orderBy,
//   definition, machine, outcomes, invalidate
// user-defined: Employee, employeeById, employees, Staff, Members, RoleChanged, NoAccess, employeeOrder
export const Employee = entity({
  id: "Hr/Employee",
  fields: { id: Schema.String, workspace: Schema.String, name: Schema.String,
    salary: Schema.optional(Schema.Number), version: Schema.Number },
  primaryKey: "id",
  version: "version",
});

export const Staff = domain("Hr", {
  employee: read(employeeById)
    .one(Employee) //                       whole: an omitted `salary` is stored Absent at version 6
    .byKey(({ input }) => ({ id: input.id }))
    .gone("NotFound")
    .denied("Forbidden"),
  employees: read(employees)
    .list(Employee, ({ output }) => output.items)
    .where(({ record, input }) => eq(record.workspace, input.workspace))
    .orderBy(employeeOrder)
    .denied("Forbidden"),
});

export const Members = definition({
  id: "Hr/Members",
  states: ["OPEN"],
  events: { RoleChanged: { role: Schema.Literals(["admin", "viewer", "removed"]) } },
  internalEvents: { NoAccess: {} },
  memory: {
    workspace: Flow.input(Schema.String),
    opened: Flow.initial(Schema.String, ""),
    notice: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    Hr: Staff.outcomes({ employees: { failure: { Forbidden: E.NoAccess } } }),
  }),
});

export const MembersMachine = machine(Members, ({ S, O }) => ({
  default: S.OPEN,
  states: { OPEN: { activities: [O.Hr.employees.subscribe(({ memory }) => ({ workspace: memory.workspace }))] } },
  on: {
    // The server decides what each answer now holds: ask again; nothing is removed by the client.
    RoleChanged: {
      actions: [
        O.Hr.employees.invalidate(({ memory }) => ({ workspace: memory.workspace })),
        O.Hr.employee.invalidate(({ memory }) => ({ id: memory.opened })),
      ],
    },
    NoAccess: { updateMemory: () => ({ notice: "you no longer have access to this workspace" }) },
  },
}));
```

A re-grant's next read shows the rows again at their versions: nothing tombstoned blocks them.

### Social feed: ranked, authors embedded, new posts above

```json
GET /clock -> { "now": 1700 }
GET /feed?asOf=1700&before=null -> { "posts": [{ "id": "p1", "likes": 4, "body": "hello",
                                       "createdAt": 1690, "author": { "id": "u1", "name": "Ana", "version": 3 } }],
                                     "before": "p0" }
GET /feed/since?asOf=1700       -> { "posts": [], "before": null }
```

```ts
// After (no Before: the feed is new)
// NEW: carries, staleOnChange, Entity.pick   existing: entity, resource, read, list, where, gt, lte, pagedBy,
//   domain
// user-defined: Post, User, Author, FeedPage, feedPage, feedSince, FeedApi, Feed
export const Post = entity({
  id: "Social/Post",
  fields: { id: Schema.String, authorId: Schema.String, body: Schema.String, likes: Schema.Number,
    createdAt: Schema.Number, version: Schema.Number },
  primaryKey: "id",
  version: "version",
});

export const Author = User.pick("id", "name", "version"); // NEW: an embedded author is partial

export const FeedPage = Schema.Struct({
  posts: Schema.Array(Post.Record),
  authors: Schema.Array(Author.Record),
  before: Schema.NullOr(Schema.String),
});

const toPage = (json: FeedJson) => ({
  posts: json.posts.map((p) => ({ id: p.id, authorId: p.author.id, body: p.body, likes: p.likes,
    createdAt: p.createdAt, version: p.version })),
  authors: json.posts.map((p) => p.author),
  before: json.before,
});

export const feedPage = resource({
  id: "Social/feed",
  input: { asOf: Schema.Number, before: Schema.NullOr(Schema.String) }, // asOf from GET /clock
  output: FeedPage,
  key: ["asOf", "before"],
  services: [FeedApi],
  staleTime: "1 minute",
  gcTime: "5 minutes",
  lookup: (input) => FeedApi.use((api) => api.feed(input)).pipe(Effect.map(toPage)),
});

export const Feed = domain("Social", {
  feed: read(feedPage)
    .list(Post, ({ output }) => output.posts)
    .where(({ record, input }) => lte(record.createdAt, input.asOf)) // no orderBy: server-ranked
    .pagedBy("before", ({ output }) => output.before)
    .carries("authors", Author, ({ output }) => output.authors)
    .staleOnChange(), //                     likes change constantly; the feed never reshuffles under the finger
  newer: read(feedSince)
    .list(Post, ({ output }) => output.posts)
    .where(({ record, input }) => gt(record.createdAt, input.asOf))
    .carries("authors", Author, ({ output }) => output.authors)
    .staleOnChange(),
});
```

The `lte` / `gt` pair splits every post into exactly one list. The machine takes `asOf` from the server's
`GET /clock` (a plain call), never the client clock, so skew costs nothing (L29).

### Builder signatures (all new words)

```ts
serverMatches(input: InputRef, fields: FieldRef | ReadonlyArray<FieldRef>): Condition; // version refs: type error
read(c).list(E | Pick, at).staleOnChange(): ReadList                                      // lists and derived only
read(c).one(E | Pick, at?: (ctx: { output; input }) => Row): ReadOne                     // NEW `at`
.carries(name, E | Pick, at, options?: { where?: Where; orderBy?: Order<E> })           // reads
.carries(name, E | Pick, at)                                                             // writes: no options
.gone(tag | NonEmptyArray<tag>) // on .one (needs .byKey) and .list; once; not on .derivedFrom
.denied(tag | NonEmptyArray<tag>) // on .one and .list; once; tags disjoint from .gone's
.derivedFrom(E, fields?) // fields optional again: omitted means any field (Plan)
.alsoChanges((ctx: { input; output }) => ReadonlyArray<E.all() | E.where(cond) | E.fields(key, fields)>)
Entity.pick(...fields): Pick<E> // must include the primary key; Record is the partial Schema
Entity.fields(key, fields): AlsoChange
ReadList.unordered(): ReadList // returns the chainable list type (was DomainReadEntry)
```

`.carries` is not on `.derivedFrom`; its options are the one allowlisted optional shape.

Kept out: `ServerMatchesReadsNothing` (L8), `repairGap` (L9), a dependency word (L25), `Card.revoke(where)` (L42),
windowing (L34). `Entity.patch` stays predicts-only.

## Checks

| Check                      | Where enforced                                       | Rule                                                                                   |
| -------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `VersionInFilter`          | type (refs omit version) + `domain()` + check        | a version field in `where`, `serverMatches`, `.carries` `where`, `alsoChanges` `where` |
| `DuplicateEntityId`        | `entity()` registry at App construction + check      | two entity objects with one id                                                         |
| `DuplicateDomainId`        | App construction, lazy adoption + check              | two domains with one id                                                                |
| `DuplicateDomainOperation` | App construction, lazy adoption + check              | one operation in two domains or two entries                                            |
| `GoneWithoutKey`           | type (`.gone` on `.one` needs `.byKey`) + `domain()` | `.one(...).gone` without `.byKey`; lists exempt                                        |
| `DeleteVersionMissing`     | `domain()` + check                                   | confirms/frame `Entity.delete` of a versioned entity with no version path              |
| `ListenUnversionedWarn`    | check (warning)                                      | `listen(...).as([E])` over an unversioned entity                                       |
| `DuplicateGone` (new)      | type (method removed) + `domain()`                   | `.gone` or `.denied` twice                                                             |
| `GoneDeniedOverlap` (new)  | `domain()`                                           | one tag in both `.gone` and `.denied`                                                  |
| `DuplicatePart` (new)      | type + `domain()`                                    | two `.carries` with one name                                                           |
| `WritePartWhere` (new)     | type                                                 | a write's part with options                                                            |
| `ConfirmsPatch` (new)      | type + `domain()`                                    | `Entity.patch` returned from `confirms`                                                |
| `PickWithoutVersion` (new) | check (warning)                                      | a pick of a versioned entity without the version                                       |
| `StaleOnChangeOnOne` (new) | type                                                 | `.staleOnChange()` on `.one`                                                           |

Each check is in `CHECKS` and each runtime code in `CATALOG` (R16). The checks run at App construction and lazy
adoption for factory domains too (@plan.EntityDomains O1).

### `flow explain` and `flow trace --issues`

- **explain**, one line per entry, from the compiled domain (no adapter runs):
  `search: server-ranked list of Card, stale on change; serverMatches(text) reads title; denied on Forbidden`,
  `batch: one Batch by id, gone on NotFound, denied on Forbidden; carries intents: Intent where batch = input.id,
  ordered (repairs on enter, leave, order)`, `cancelScheduled: confirms Transfer row; also changes
  Account.scheduledCents`, `pushed: listens Card (row), covers board = input.board`.
- **trace --issues** shows entity issues by default: `Stale`, `ContestedField`, `HiddenOrder`, `PageOverlap`,
  `RepairOverdue`, `RecordHeld`, `GuardContradicted`, `PredictionFault`, `InputDecodeFailed`,
  `VersionRequiredOnDelta`, `AnswerDenied`, `AnswerGone`. `--all` adds `Repaired { cause }`,
  `RepairSkipped { reason: "StaleOnChange" }`, `MarkedStale { cause }` and installs. Today's 8 hidden entity
  `Evidence` events are routed by this split (L48).

## Complexity

N = active answers, K = frames in a batch, R = keys an answer holds, E = entries, c = candidate answers for one
delta (holders plus eq-bucket hits plus broad answers), F = touched records in a step.

| Path                | Today                                                     | Structure                                                                                    | Target               |
| ------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------- |
| `listenFrame`       | O(K·E·R): each frame scans entries and re-derives records | batch installs once; deltas consolidated per record; candidates from `holders` + `eqBuckets` | O(K·c)               |
| `stepEnds`          | O(N²): every step rebuilds every hold                     | `touchedHolds`; each owner answers holds in O(1)                                             | O(F)                 |
| `listenGap`         | O(N²): all records × all entries                          | `delivered` keys + records of listened entities; answers from `answersByEntity`              | O(R_e + N_e) per gap |
| holders of a record | O(E·R) scan (`answersHolding`)                            | `holders: Map<EntityKey, Set<(AnswerId, PartName)>>`                                         | O(1) + output        |
| answer view         | re-decodes every page                                     | keys -> record views, memo on `(Answer.rev, entityRev)`                                      | O(R) once per change |
| yield check         | every queue                                               | `unboundHeldFronts`                                                                          | O(fronts)            |
| publication         | `setEntityStore` touches all actors                       | answers know their placing actors; only those touched                                        | O(touched)           |

`holders` and `eqBuckets` are written in the same write as `Answer.pages` (one owner), so they cannot drift.
Bench: `entities/listen-burst` (1,000 frames over 1,024 cards, 8 boards) and `entities/deep-history` decide
whether more indexing is needed.

## Migration

| Module (today)                                                                            | Fate                                                                             |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `entity-pages.ts`                                                                         | goes; replaced by `entity-answers.ts` (answers, view, holders, overlap)          |
| `entity-store-context.ts`                                                                 | stays minus `answersHolding`; reads indexes                                      |
| `entity-repairs.ts`                                                                       | stays; matching by indexes; rebuild buffer moves to answers                      |
| `entity-judge.ts`                                                                         | stays; `Absent`, partial rules, `.gone` on lists, `.denied`                      |
| `entity-collect.ts`                                                                       | stays; `HoldTable` on touched records                                            |
| `entity-listen.ts`                                                                        | stays; batch consolidation, `delivered`                                          |
| `entity-store.ts`                                                                         | stays; confirms rows, `alsoChanges`, `disposeEntityStore`                        |
| `entity-record.ts`                                                                        | stays; format 10 (`SavedAnswer`, absent fields), `EntityRefRows` rows            |
| `entity-queues.ts`, `-marks`, `-boot`, `-eval`, `-meta`, `-version`, `-view`, `-snapshot` | stay; small changes                                                              |
| `entry-view.ts`, `entries.ts`, `entry-writes.ts`                                          | `staleAt` splits; `MarkStale` becomes an entry cue; domain entries keep no value |
| `entry-placements.ts`, `entry-slots.ts`                                                   | `more` no longer unholds; holds belong to the answer                             |
| `domain-entries.ts`, `domain-types.ts`, `domain-where.ts`, `entity.ts`, `entity-types.ts` | new words                                                                        |
| `host/publication.ts`                                                                     | reuse keys on `Answer.rev` and anchor entry identity                             |
| `stream-deliver.ts`                                                                       | `DeliverStoreBatch` path and listen bookmarks go                                 |
| `explain.ts`, `trace-filters.ts`                                                          | entity lines and issue routing                                                   |

Record format 9 -> 10: `SavedEntry` for domain reads becomes `SavedAnswer` (keys), and `SavedEntityField` gains
`{ absent: true, version? }`. `envelopeOf` reads 9 and 10: a format 9 domain entry is discarded (its answer starts
`Pending` and refetches), format 9 fields read as present. New `EntityRefRows`: `cache.Answer.{pages, parts}`
(Discard | Discard | Never | Waits) and `Held.fields[f].absent` (Dropped | Dropped | Starts | Never).

Fixtures: kanban (search fields, `.staleOnChange`, `.denied`), chat (authors carried, pushed rows with `thread`,
drafts retired on history holding `clientId`), transfers (confirms row, `alsoChanges`), shop (`ShopOrders` with
`OrderForm` and failure endings, `ensureActor`), and a new `explorer`, `people` (search) and `hr` (SaaS) fixture.

### Proof (each with its wrong ending)

- `kanban/search-rename-enters` / `kanban/search-rename-without-fields` (a type error now).
- `kanban/search-stale-on-change` / `kanban/search-stale-in-flight` (a rename while a keystroke runs: the response
  installs, shown stale, never discarded).
- `kanban/board-access-denied` / `kanban/denied-card-other-lists` (the card stays in the column until its own
  answer is denied; no tombstone) and `kanban/access-regranted`.
- `kanban/predicted-move-keeps-membership` (M1).
- `chat/author-renamed` / `chat/author-renamed-old-page` (I5 on a carried part).
- `chat/new-messages-above` / `chat/new-message-without-thread`.
- `explorer/intent-moves-batch` / `explorer/batch-deleted-drops-intents`.
- `hr/role-downgrade-clears-salary` / `hr/salary-after-reload` (an old frame does not bring it back after reload).
- `transfers/cancel-confirms-row` / `transfers/cancel-unknown-also-changes` (marked stale only).
- `shop/order-with-lines`, `shop/order-create-unsure`, `shop/order-lines-refused`.
- `paging/more-keeps-pages` (gcTime passes, pages 2..19 still shown) / `paging/repair-mid-rebuild`.

## Plan and Spec edits this needs (proposed; nothing edited)

- @plan.EntityDomains O1: `.gone` on lists and with several tags; `.denied`; `.one(Entity, at?)`; `member` folded
  into `at` (Q6); `UserClosure` named as `VersionRequiredOnDelta` / `Defect`; Lower on own answer (Q2); rebuild
  under churn (Q9).
- @spec.EntityStore: I1 met; R1 answer state; `ResponseKindTable`, `RepairChainTable`, `ForcedRepairTable` rows
  above; new `AnswerTable`, `FreshnessTable`, `FieldTable`, `ExistenceTable`, `HoldTable`, `DisposalTable`; M1.
- @spec.Records: format 10, `SavedAnswer`, absent fields (Records lines 781-783).
- On acceptance, @proposal.entity-gaps and @proposal.entity-gaps-review are marked merged into this proposal (L70).

## Open questions

**Plan-changing answers (Q2, Q6, Q9 take A).** [decided: user 2026-11-28] "will accept recommendation". Why: each
Plan reading loops or never finishes. Reverse: keep the Plan's reading.

**Internal answers (Q1, Q3, Q4, Q5, Q7, Q8 take A).** [decided: agent orchestrator 2026-11-28] under the user's
delegation. Why: each is the reading that loses no ending and invents no answer. Reverse: the B options below.

1. **Q1 Empty as a state.** The direction asked for explicit `Empty`. A: `Landed` with zero keys is the empty
   answer; `Pending` is "not landed" (store facts, derive views) (recommended). B: a fifth state `Empty`, written
   on every landing that holds no key.
2. **Q2 Own answer's Lower.** The Plan says a machine's request whose answer is behind the store refetches. That
   loops when the server's replica lags (L11). A: the own answer is marked stale; other holders repair
   (recommended). B: refetch once, then mark stale. C: keep the Plan.
3. **Q3 Versionless picks.** A: a pick without the version fills absent fields only, never overwrites, and warns
   `PickWithoutVersion` (recommended). B: refuse a pick without the version. C: judge it by position (it can show
   an older value with a newer version beside it).
4. **Q4 Denial marks holders stale.** A: a `.denied` answer marks the holders of what it held stale, asking nothing
   (recommended: honest, C1-safe, cheap). B: it touches only its own answer.
5. **Q5 `alsoChanges` stays in the Plan.** A: build it as above: success repairs answers not eq-disjoint from
   `Entity.where`, `Entity.all` repairs every answer on the entity, `Entity.fields` unconfirms and asks one
   confirming read; an unknown only marks stale (recommended: audit's `UndeclaredEffect` needs it). B: drop it from
   the Plan; machines invalidate.
6. **Q6 `member` in `.list(Entity, at, member?)`.** A: `at` returns the records (`output.edges.map((e) => e.node)`),
   so `member` is dropped from the Plan (recommended: one extractor). B: add `member` as a second mapper.
7. **Q7 Format 10.** A: bump to 10, discard format 9 domain entries (they refetch) (recommended). B: keep 9 and
   convert saved outputs to keys at boot (runs mappers at boot, against I8).
8. **Q8 Forced repair through a refused answer.** A: an answer that ends `Gone` (list) or `Denied` does not place
   the record, counts as an ask, and the next carrier is asked (recommended). B: treat it as placing absent (would
   end a forced repair on a permission error, which says nothing of the write).

9. **Q9 A matching change during a paged rebuild.** The Plan says it restarts from page one, which never finishes
   when frames arrive faster than N pages. A: the run finishes, swaps marked stale on arrival, and one trailing
   rebuild follows (recommended: bounded, two rebuilds per burst, still never shows a record twice). B: keep the
   restart and add a restart cap. C: keep the Plan.

## Sidecar log

- **Finding ledger** (Haiku, medium): 59 items. Accepted as the base of L1-L53; changed: merged its Q-verdict items
  into L53 and split nothing; line numbers spot-checked against both files.
- **Prior-art survey** (Haiku, medium; mostly search snippets, some from memory): accepted with changes. Apollo
  `cache.evict(field)` as the explicit clear confirms "only a whole read clears"; RTK `invalidatesTags` refetches
  active subscribers, so `.staleOnChange()` is closer to TanStack `refetchType: "none"`; Apollo `retain` and Relay
  `retain()` match holds by answers. Rejected: its unverified claim about Zero removing rows on permission loss.
- **Adversary** (Haiku, high; 16 findings, each traced against the tables and Spec): accepted 12. Pending leave in
  flight (`before` or `after`); older page 1 undoing `Gone`/`Denied` (now `at` by ask); tombstone floor and max
  version; versionless picks never resurrect nor fill a confirmed `Absent`; plain landing during a rebuild; `more`
  during a rebuild and cursor check; denial ends the rebuild; `Gone`/`Denied` input rows; churn livelock (Q9);
  position units; tombstone held while older lookups run; landing during disposal. Rejected 3: a Behind repair
  re-ask (caused by the invalidation, not the response; I10 holds); a contest left open while mounted (L67); marks
  pinning records (L68, Plan D24). Changed 1: forced repair's next carrier is the forced repair's own ask, which
  I10 exempts.
- **Ledger check** (Haiku, high): accepted 11: confirms order in step 1; L60-L66 and L70 added; L6, L21, L33, L36,
  L49, L53 corrected. Rejected 2: a new P5 Task for the audit rows (Task scope is the user's, not this proposal's);
  T29's option design (owned by T29, room stated).
