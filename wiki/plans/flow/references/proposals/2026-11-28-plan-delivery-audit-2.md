---
proposal plan-delivery-audit-2
status proposed 2026-11-28
description Plan-delivery audit pass 2: partials, unaudited sections and weak evidence; 6 unhomed rows, 4 drifts.
---
# Plan delivery audit, pass 2 (proposed)

**Bottom line:** of 68 claims checked, 24 are delivered, 8 partial, 26 missing and homed by name, 6 missing and
unhomed (about 40 words), 4 drift and 0 deferred. The two weak-evidence items resolve as one confirmed weak and one
rejected. The biggest unhomed gap is Inspection O5: sensitive values leave the process as `<redacted>` text, never as
keyed digests, and `attachInspector` hands out raw evidence. Nothing here is decided; the first pass is
@proposal.plan-delivery-audit.

Counts are per concrete claim, as in the first pass. "S" marks a claim whose only owner is an open Task's `satisfies`
link. Expected-result sources are the Plans; code and tests are named by file and line.

## How far this pass got

- **Audited claim by claim:** Diagnostics O1-O4 and D1; Machines O3, O4, O5, O8 (about 20 named claims); Inspection O1
  (the cut), O5, C2; React O5; EntityDomains O2, D1, C2; FlowState D4, D6, C3; Persistence O1-O7 (about 30 distinctive
  words each checked in code and tests); Rules O3-O7 (names and verdicts).
- **Not claim by claim:** FlowState O1, O2, D1-D3, D5, C1 are process or structure rules, checked only where a tool
  asserts them (C3 toolchain pins, D4 Effect version, the import lint). Presentation O11 is prior art and holds no
  claim. Machines O1 and O2 beyond the two words below; Persistence rows past the 30 words are unaudited.
- The first pass counted 9 partials but did not list them. Its per-Plan table says EntityDomains 2, FlowState 1,
  Inspection 1, Machines 1, Persistence 1, Rules 2, Runtime 1. Those cannot be recovered row by row; the partials
  below are the ones this pass can evidence, and they replace the count.

## Partial, missing-unhomed and drift (items 1-18)

Each item: claim and Plan line, then code evidence, fix direction and home.

1. **Partial: `InvalidProps` as a `SchemaValidation` reason** (Pending:34, D45).
   Code: none in `src/`. Fix: add the reason with a must-flag case. Home: T30.
2. **Partial: `repairSlots` is a Runtime option** (Runtime:50; EntityDomains:339).
   Code: a fixed default, `core/defaults.ts:42`. Fix: read it from setup. Home: T29 (S).
3. **Partial: `inspect(runtime)` carries the whole cut** (Inspection:35-52).
   Code: `host/inspect.ts:82-118` holds actors, lanes, owed, timers, uses and lifecycle; its doc says "first slice".
   Fix: add evidence sequence, clock, work with `waitsFor`, props, revision, mailbox depth, paused `left`,
   placements, incarnations, issues, resource entries, stream sessions, domain answers, persistence status, lazy
   entries and hydration provenance. Home: T49 (S; its acceptance names `inspect(app)` only).
4. **Partial: a sensitive value is safe** (FlowState D6; Inspection O5).
   Code: `core/lift.ts:77` handles `Redacted` only; `sensitive: true` is row 20 of the first pass.
   Fix: treat the annotation like `Redacted`; digests are row 10. Home: T115 (S), T49.
5. **Partial: inspection stays out of root, react and persistence bundles** (Inspection C2).
   Code: true today, since only `host/testing/run.ts:78` imports `host/inspect.ts`; no test or lint case asserts it.
   Fix: a lint case or packed-consumer assertion for the three routes. Home: T50.
6. **Partial: a selector exception reaches the boundary and is not re-run on unchanged data** (React O5).
   Code: ready failures do (`tests/react/react-binding.test.ts:244`); `useView` (`src/react/index.ts:292-337`) caches
   nothing when `select` throws, so each read runs it again and throws a new error; no relevant-data tracking.
   Fix: cache the failure beside the snapshot it read; retry on a relevant change. Home: T30 (S).
7. **Partial: writes allow `invalidate` only; `clear` is forbidden** (EntityDomains D1).
   Code: `src/handles.ts:455-456` offers both on every read; no check, type pin or test refuses `clear` for a
   domain-fed read. Fix: refuse it (check reason plus a `.test-d.ts` pin). Home: T171 (deferred), else new entity Task.
8. **Partial: the code list is closed; a code outside it is a Flow defect** (Diagnostics O2).
   Code: `CATALOG` (`core/catalog.ts:116-211`) has 42 codes, the Plan about 150, and no test compares them.
   Fix: test both directions once the owners settle. Home: T174.
9. **Missing, unhomed: definition `handler(path, h)` and `guard(path?, g)`** (Machines:84).
   Code: none in `src/definition*.ts`; no Task or revisit entry names either. Fix: build, or cut the sentence (a Plan
   edit needs the user's yes). Home: T172 (add a bullet).
10. **Missing, unhomed: sensitive values leave as `hmac:` plus 64 hex digests** (Inspection O5; EntityDomains O2).
    Code: `host/trace-sanitize.ts:133-141` and `host/print.ts:79` print `<redacted>`; no HMAC and no per-Runtime key
    in `src/`; Story fake truth and entity values are not digest-only. Fix: keyed digest, a repeat-stable Story key,
    the `{ unencodable }` form. Home: T49 (add a bullet).
11. **Drift: sink events redact; `attachInspector` carries raw evidence** (Inspection O5).
    Code: `host/inspect.ts:48-52` passes core `Evidence` straight to the callback. Fix: redact on the way out, or
    amend the Plan to say sinks are in-process. Home: T49, decided with row 10.
12. **Missing, unhomed: stream session flags** `ValuesWhileDown`, `RegistrationChurn`, `ProofWithoutPosition`,
    `PingsWithoutLive`, `IdleWithoutPing`, `FillsUntouched` (Inspection:46-52; Diagnostics:116-119).
    Code: none in `src/` (`FillsOtherKey` and `DeliveryDenied` exist). Fix: derive each from the session facts, or
    move the unbuilt ones to `revisit.md`. Home: T49 (S) or T174.
13. **Missing, unhomed: `key` and `item` are reserved memory names in a trait placed with `.each`** (Machines:165).
    Code: the only reserved field is `_tag` (`src/construction.ts:436`); no test places such a field.
    Fix: refuse with `ReservedField`, both names. Home: T172 (add a bullet).
14. **Missing, unhomed: 22 vocabulary words no Task names** (Diagnostics:52-205; list below).
    Code: zero matches in `src/` and in `wiki/tasks/V3`. Fix: add each to its owner's acceptance, or move it to
    `revisit.md`. Home: T48, T49, T115, T116, T173.
15. **Missing, unhomed: the `Interruption` code** (Diagnostics:66).
    Code: not in `CATALOG`; interruption is only the class `ByCause` gives `RunFailed` and `CleanupFailed`
    (`core/catalog.ts:142,193`). Fix: add the code, or amend the Plan to say it is a class. Home: T174.
16. **Drift: a declined `S.X` element reads `{ code: "NotInState", context: { state } }`** (Machines:398, O4).
    Code: `core/turn.ts:88` makes `NOT_IN_STATE` with `context: undefined`; no test names `NotInState`.
    Fix: carry the state and pin it. Home: T172 (add a bullet).
17. **Drift: a record names its boot and restore's id floor is the largest it reads** (Persistence O3).
    Code: ids are `${kind}-${sessionSeed}-${counter}` (`core/tx.ts:254`, seed from `host/driver.ts:331`); no floor.
    Fix: the seed is simpler; amend the Plan and test that two boots never collide. Home: Plan edit (user's yes).
18. **Drift: `EntryMismatch`, `ServerOnlyImport`, `HydrateOutsideProvider`, `HydrationCrossRequest` classify as
    Defect** (Diagnostics:75-77). Code: none is in `CATALOG`, so no class exists to check. Fix: pin each class in
    `catalog.test.ts` when its owner adds the code. Home: T48, T50, T115.

### Vocabulary words with no home by name (row 14)

- Server rendering (T115, T116): `DehydratePersistentSetup`, `DehydrateUnsettled`, `ConcurrentCapture`,
  `DehydrateCommitInFlight`, `HydrateOutsideProvider`, `HydrationCrossRequest`, `HydrationScopeMismatch`,
  `HydrationIncompatible`, `HydrationMalformed`, `HydrationRejected`.
- Lazy features (T48): `EntryLoadFailed`, `EntryMismatch`.
- Inspection (T49): `InvalidInspectorCapacity`, `InspectorAlreadyAttached`, `InspectorSinkFailed`,
  `InvalidTraceRecord`, `InvalidLifecycleTransition`, `InvalidStoryEvidence`, `ArtifactIdentityMismatch`,
  `EvidenceUnavailable`.
- Machines and Persistence (T173): `RestoreMissingInput`, `ReservedReason`.

### Routing gap in T174

T174 homes "about 20 check reasons" and "about 15 run and Story codes" by count, with a pointer to the first pass. The
words themselves sit only in that proposal. `HostTimeWait`, `PropertyDefect`, `InvalidArtifactOperand`,
`UnknownSelector`, `ScheduleLeadsToWrite`, `UnusedOperation`, `FeedUnhandled`, `SharedFills`, `FillsNotPerKey`,
`PredictionNotRetained`, `UnresolvedHold`, `DuplicateListen`, `InputFieldForm`, `UnboundedBridge`, `ActorAbsent`,
`AlreadyEntered`, `NotEntered`, `NothingHeld` and `NoConnection` are named in no Task. Fix: list them in T174's
acceptance so its close review checks each by word. That is the failure the first pass found.

## Missing, already homed by word (26)

Each word appears in an open Task's description or acceptance in `wiki/tasks/V3/P5.task`:

- T173: `NonDurableContextProvider`, `HoldWithoutRecord`, `OldVersionActor`, `TurnStorm`, `AsksForever`,
  `EndedWithWork`.
- T172: `DuplicatePlacement`, `VerbMismatch`, `KeyRequired`, `KeyOmitsInput`, `InvalidKey`, `SelectedNoKey`.
- T171: `HiddenFilter`, `UndeclaredEffect`, `InputDecodeFailed`, `UserClosure`.
- T29: `DuplicateFixture`, `StoryFakeError`, `StoryInvalidCommand`, `SubjectAbsent`, `AmbiguousRead`, `NoDeadline`,
  `UnplacedStream`.
- T49: `CodecMalformed`, `CodecSchemaMismatch`, `TypeFactsUnavailable`.

## Delivered (24 groups, code plus a test)

- Diagnostics O1: `FlowError` carrier and closed codes and reasons on decode (`error.ts:196`; `src/catalog.test.ts:127,
  147`); summary and help derive from data (`catalog.test.ts:171,180`); evidence on a rejected run
  (`tests/rules-verdict/verdict-cleanup-cli.test.ts:463`).
- Diagnostics O3: cleanup failures keep the execution failure primary and every cause classed
  (`tests/actors/close.test.ts:428`, `tests/actors/run-promise.test.ts:205`, `src/host/cleanups.test.ts:497`); no
  Cause, stack or fiber id in CLI output or a rendered `FlowError` (`tests/cli/check.test.ts:185`,
  `src/render.test.ts:171`).
- Diagnostics O4: control, separator and bidirectional characters escaped in every format
  (`src/render.ts:13-22`, `src/render.test.ts:109,139`); no invented location (`render.test.ts:165`).
- Machines O3: a pre-commit defect keeps state and publishes one issue; `InvalidTurn` denial (13 test files, for
  example `tests/turn/placements-and-check.test.ts`).
- Machines O5: `DelayOutOfRange`, a computed NaN refuses the arming turn (`src/host/runtime.test.ts:234`), schedule
  `send` metadata (`tests/compile/schedules.test.ts:188`, `tests/types/schedules-metadata.test-d.ts:54`), `{ dueAt }`
  or `{ left, pausedBy }`, same-deadline order (`tests/wizard/booking.test.ts`), restore of paused timers
  (`tests/restore/schedule-records.test.ts`).
- Machines O8: `Flow.private` omitted from outside snapshot types (`tests/types/snapshot.test-d.ts:24`,
  `tests/types/react.test-d.ts:231`), frozen snapshots, `quarantined` lifecycle.
- Persistence: `layerIndexedDb` and `layerMemory`; `StorageSilent`; `SlowWork` (`src/host/slow-work.test.ts`);
  `RecordUndecodable`; `RecordShapeChanged`; `HoldForgotten`; second tab and Web Lock loss or absence
  (`tests/host/locks.test.ts:91,106`); restored entries start stale and an undecodable one is dropped
  (`tests/restore/entry-edits.test.ts`); pagehide flush; restore baselines (`tests/restore/reaction-baselines.test.ts`).
- Rules: `RuleNameTwice`, `RulesDiffer`, `RulesBypassed`, `TerminalLeft`, unknown rule keys refused
  (`src/compile-rules-decode.ts:190`), `off: "all"` with `expectBroken` refused (`host/testing/story.ts:392`), the
  never-broke verdict (`tests/rules-verdict/verdict.test.ts:354`).
- FlowState: toolchain pins (`package.json:53,58,76`) and Effect 4.1.4 in both manifests (D4, C3).
- EntityDomains O2: queue evidence kinds `Superseded` and `Released` (`core/evidence.ts:16-17`).
- Lane concurrency policies: see the weak-evidence section; they are delivered.

## Weak-evidence items

1. **propertyTest's 1,000-candidate bound** (`src/host/testing/generate.ts:1233`, used at `:1404`; Testing:313).
   Confirmed weak. `tests/generated/mix.test.ts:311` asserts `shrinks <= 1000` on one real failure, which a search that
   stops early also passes; no test forces a search past the bound and reads the report naming it. Add a test in T29:
   a property whose shrink never converges ends at exactly 1,000 candidates and says the bound was hit.
2. **Lane concurrency policies exercised only through fixtures.** Rejected: already asserted at
   `tests/write-lanes/policy-cells.test.ts:201-315` (each policy against each phase, `Superseded`, reload, disposal,
   cancel), `tests/write-lanes/lane-policies.test.ts`, and seven planted faults in `tests/lane-policy-faults.ts`.
   `tests/generated/sweep.test.ts` only adds the generated pass.
3. **New, weak:** the `basedOn` lane-record claim (Persistence:327-329) has one test file; and restored unobserved
   entries starting `gcTime` at `ready` (Persistence:216) has no test found by name. Add both in T173.

## Questions

1. Should T49 take rows 3, 10, 11 and 12 as one "Inspection O1 and O5 complete" bullet set before its requirements
   phase? Recommendation: yes; they share the cut, the sink and the trace sanitizer.
2. Should T172 take rows 9, 13 and 16? Recommendation: yes; they are Machines authoring claims beside its key checks.
3. Row 17: amend the Plan to the per-boot seed? Recommendation: yes; the seed already prevents reuse and the floor
   would add a persisted counter.
4. Rows 9 and 12: build or cut the sentence? Recommendation: cut `handler(path, h)` and `guard(path?, g)` unless a
   fixture needs them; build the flags that guard a lost ending (`ProofWithoutPosition`, `FillsUntouched`).
