---
proposal plan-delivery-audit
status accepted user 2026-11-28
    proposed 2026-11-28
description Audit of every Plan item against production code and tests: 51 claims missing with no open Task naming them, 19 drifts; asks how to own them.
---
# Plan delivery audit (proposed)

**Bottom line:** of 177 Plan claims checked, 33 are delivered, 9 partial, 53 missing but named by an open Task, 51
missing with no open Task naming them, 19 drift and 12 are deferred. The unowned items cluster where a `done` Task
`satisfies` a whole outcome (T24 for EntityDomains, T16/T21 for Operations, T17 for Machines and Diagnostics) and
where an open Task `satisfies` one but its acceptance says only "every outcome holds" (T29, T30, T49, T108, T28).
Neither names the claim, so no requirements list and no close review ever checked it. Nothing here is decided.

Counts are per concrete claim (one Plan sentence or bullet that names a word, argument or guarantee), not per
outcome id. "S" marks a claim whose only owner is an open Task's `satisfies` link: counted unowned by the audit's
rule, with that Task named as where it fits.

## Missing, unowned, and drift, ranked by user impact

### Wrong data or a lost ending

| #   | Claim                                                                                  | Plan                          | Code                                                                         | Fix direction                                                          | Fits                                   |
| --- | -------------------------------------------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------- |
| 1   | A write's `confirms` applies `Patch` and `Row`, not only `Delete`                      | EntityDomains:172             | code:packages/flow-state-v3/src/core/entity-store.ts#confirmedDeletes (:192) | Apply every instruction kind                                           | new entity Task                        |
| 2   | A read clears fields the response omits                                                | EntityDomains:45              | `core/entity-judge.ts`: present fields only                                  | Clear carried, omitted fields on accept                                | new entity Task                        |
| 3   | `Domain.entry.get(...).stale` reports stale data                                       | EntityDomains:290             | `core/entity-pages.ts:180`, `entity-judge.ts:93` hardcode `false`            | Derive from the Stale evidence already emitted (`entity-judge.ts:125`) | new entity Task                        |
| 4   | `alsoChanges` with `Entity.all`, `Entity.where`, `Entity.fields`                       | EntityDomains:98-102          | none (`src/entity.ts` face has no such member)                               | Builder plus repair targets                                            | new entity Task, @proposal.entity-gaps |
| 5   | `serverMatches` over record fields                                                     | EntityDomains:48              | `src/domain-where.ts:141` takes input only; always maybe                     | Add the fields argument                                                | @proposal.entity-gaps item 1           |
| 6   | Persistence without a scope is refused, not silently off                               | Persistence:18-19, Runtime:53 | `src/host/runtime.ts:253` drops persistence when `scope` is absent           | Refuse at construction (typed setups already fail)                     | T28 (S)                                |
| 7   | `scope` is a nonempty string, so data never lands in a shared partition                | Runtime:53                    | `src/config.ts:366` accepts `""`                                             | `Schema.NonEmptyString`                                                | T28 (S)                                |
| 8   | A capture with a non-durable context provider is refused (`NonDurableContextProvider`) | Persistence:123-125           | none                                                                         | Check providers before capture                                         | T28 (S)                                |
| 9   | `cancel(k, { attempt })` acts only on that Attempt, else `CancelMissed`                | Operations:442-447            | `src/handle-types.ts:48-52` has `{ onDispose: false }` only                  | Add the option and evidence                                            | new Task                               |
| 10  | Boot reports `HoldWithoutRecord` and lists `OldVersionActor`                           | Persistence:246, 262          | none                                                                         | Evidence at boot                                                       | T28 (S)                                |
| 11  | A listened delta without a version is dropped with `UserClosure`; a mapper throw too   | EntityDomains:105, 268        | none                                                                         | Evidence on drop                                                       | new entity Task                        |
| 12  | `TurnStorm` evidence and `AsksForever` check; `EndedWithWork` warning                  | Runtime:161, 233-235          | none                                                                         | Evidence and check rules                                               | new Task                               |

### Missing public API

| #   | Claim                                                                                                                                   | Plan                                                | Code                                                          | Fits                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------- | ------------------------- |
| 13  | `Flow.NotSent` and `Flow.Unknown` as values (TaggedEnum and Schema)                                                                     | Operations:159-164                                  | `src/flow.ts:429` type only                                   | new Task                  |
| 14  | Lane `hasMore` after `pagedBy`                                                                                                          | EntityDomains:72-73                                 | none; `src/handles.ts:414` has `more`                         | new entity Task           |
| 15  | `Entity.pick`, `.one(Entity, at?)`, `.list(Entity, at, member?)`                                                                        | EntityDomains:42-45                                 | `src/domain-entries.ts:224-229`                               | new entity Task           |
| 16  | `checkReplays` and `audit` Runtime options (`HiddenFilter`, `UndeclaredEffect`); `repairSlots` option                                   | EntityDomains:84-87, 339-343; Runtime:50            | none; `repairSlots` is a fixed default, `core/defaults.ts:42` | T29 (S, EntityDomains.O4) |
| 17  | `InputDecodeFailed` maybe-reason; `ModuleDisabled` decline                                                                              | EntityDomains:58, 255; Operations:161               | none                                                          | new entity Task           |
| 18  | `DuplicatePlacement`, `VerbMismatch`, `KeyRequired`, `KeyOmitsInput`, `InvalidKey`, `InvalidWrite`, `SelectedNoKey`                     | Machines:662; Operations:57, 69, 100, 142, 237, 306 | none in `src/core/checks.ts`                                  | new Task                  |
| 19  | `contract.get(snapshot, input)` passive read (proposed name)                                                                            | Operations:432-434                                  | none                                                          | new Task                  |
| 20  | `sensitive: true` annotation treated like `Schema.Redacted`                                                                             | FlowState:76                                        | `core/lift.ts:77` handles Redacted only                       | T115 (S)                  |
| 21  | `useNow(every)`                                                                                                                         | React:170; Package:29                               | none                                                          | T30 (S)                   |
| 22  | `Fake.Refused`, `Fake.Closed`, `DuplicateFixture`, `StoryFakeError` reasons                                                             | Testing:181-196; Package:30                         | `src/host/testing/fake.ts:1076` has `Lost` only               | T29 (S)                   |
| 23  | Story `setContext`, `reset(subject)`; `advance(d, { suspended })`                                                                       | Testing:43, 68-70, 131-136                          | none                                                          | T29 (S)                   |
| 24  | `checkpoint(name, { at: { settled } })`, `serverView`, `quietWithin`; `AmbiguousRead`, `SubjectAbsent`                                  | Testing:215, 232, 242, 293                          | none                                                          | T29 (S)                   |
| 25  | `StoryInvalidCommand` family (`ActorAbsent`, `AlreadyEntered`, `NotEntered`, `NothingHeld`, `NoConnection`)                             | Testing:362-365                                     | none                                                          | T29 (S)                   |
| 26  | `Attempt` as a Schema value                                                                                                             | Package:26                                          | `src/index.ts:92` exports the type only                       | T50 (S)                   |
| 27  | `source()`, `Surface.ensure`, `FlowProvider`'s `surface` prop; `play()` pacing `maxWait`, `minDwell`                                    | Presentation:592, 935                               | none                                                          | T108 (S)                  |
| 28  | Buffered `attachInspector` (`drain`, `snapshot`, capacity codes); `render`; trace projections; `appFingerprint`; `TypeFactsUnavailable` | Inspection:90-98, 186-215                           | `src/host/inspect.ts:48` callback form only                   | T49 (S)                   |

### Tooling and docs

| #   | Claim                                                                                                                                                                                                                              | Plan                       | Fits                    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ----------------------- |
| 29  | `--overwrite`, no-clobber atomic artifact writes                                                                                                                                                                                   | CommandLine:76-85          | T29 (S)                 |
| 30  | `--app` on `run`, `trace`, `explain` (only `list` and `check` take it)                                                                                                                                                             | CommandLine:21             | T31 (S)                 |
| 31  | Exit 130 on SIGINT, 143 on SIGTERM                                                                                                                                                                                                 | CommandLine:108-109        | T31 (S)                 |
| 32  | `trace <artifact>` queries (`--attempt`, `--read`, `--entity`, `--sequence`)                                                                                                                                                       | CommandLine:112-127        | T29 (S, CommandLine.O4) |
| 33  | `check --watch`; `defineConfig({ tsconfig })`                                                                                                                                                                                      | CommandLine:193-199        | new Task                |
| 34  | About 20 check reasons with no rule (`ScheduleLeadsToWrite`, `UnusedEmit`, `UnusedOperation`, `FeedUnhandled`, `SharedFills`, `FillsNotPerKey`, `PredictionNotRetained`, `UnresolvedHold`, `DuplicateListen`, `InputFieldForm`, …) | CommandLine:140-185        | new triage Task         |
| 35  | About 15 run and Story codes (`HostTimeWait`, `PropertyDefect`, `InvalidArtifactOperand`, `UnknownSelector`, …)                                                                                                                    | Diagnostics:80-83, 161-178 | new triage Task         |
| 36  | Lints `no-bare-export`, `rules-argument` live in `tools/flow-state-lint/`, not shipped                                                                                                                                             | Rules:226-229              | T50 (S)                 |
| 37  | Rule C1 "never predicts membership" has no test asserting it                                                                                                                                                                       | EntityDomains C1           | new entity Task         |

### Drift

Resolved: D1 and D3-D9 are in the Plans, commit `plans: bring Plans up to the built code (audit D1, D3-D9)`;
D2 stays with @task.V3.T50.

| #   | Plan says                                                                                                                                                                                                                                                                                                                  | Code does                                                                            | Note                                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| D1  | Effect peer exactly 4.0.5 (FlowState:68, 88; Package:57)                                                                                                                                                                                                                                                                   | 4.1.4 (`packages/flow-state-v3/package.json:42`)                                     | T93 (done) moved it; open T50 K05 still says 4.0.5                 |
| D2  | React optional peer 18 and 19 (Package:59)                                                                                                                                                                                                                                                                                 | `^19.0.0`                                                                            | T50 K05 names it                                                   |
| D3  | `story run` reports with no pass or fail (CommandLine:63-65)                                                                                                                                                                                                                                                               | prints FAILED, exits 1 (`host/cli/explain.ts:152-171`)                               | T114 (done) set the verdict; Plan not edited                       |
| D4  | `StoryTurnLimit` error (Testing:113, 362)                                                                                                                                                                                                                                                                                  | reason `Turns` or `Settle`, no named error (`host/testing/run.ts:845`)               |                                                                    |
| D5  | `reload({ heldWrites: "land" })` (Testing:198-202)                                                                                                                                                                                                                                                                         | `inflight: "abort" \| "land"` (`steps.ts:73-75`)                                     | rename noted at P4.task:1685                                       |
| D6  | `CleanupFailed` carries `CleanupOverdue` (Runtime:380)                                                                                                                                                                                                                                                                     | `ReleaseOverdue` (`host/close.ts:99`)                                                | T123 recorded the rename                                           |
| D7  | bigint key restores as `"$1n"` (Operations:60)                                                                                                                                                                                                                                                                             | key text is the Schema-encoded JSON (`"1"`; `tests/restore/key-names.test.ts:63-77`) | code is better: the key follows its Schema                         |
| D8  | `ListenNeedsEvery` (CommandLine)                                                                                                                                                                                                                                                                                           | `ListenRequiresEvery` (`core/checks.ts:99`)                                          |                                                                    |
| D9  | Accepted, built, unmerged amendments: `Flow.Guard`→`Flow.guard` (D43), `StorageRefused`→`StorageFailure` (D46), `OldVersion`/`previous` hold→carried lane (D42), `OpRenamed`/`LaneRekeyed` gone (D31), `setData`→`resource.set` (D41), `onProps` array→`P.x.change` (D44), `explain --trace`, `--since` dropped (D47, D48) | code follows @plan.Pending                                                           | Plans still state the old words; 11 rows counted under their Plans |

## Missing, owned (named in an open Task)

- @plan.LazyFeatures O1-O5 and `NotAdopted`: T48. @plan.ServerRendering O1-O7: T115, T30 (`<Hydrate>`), T116, T50
  (`./server` route, `ServerOnlyImport`). @plan.Presentation O1-O10's named words: T108.
- @plan.Inspection `inspect(app)`, `CodecMalformed`, `CodecSchemaMismatch`, `trace.export`, `trace.import`: T49.
- @plan.React `useActor(machine, { props })`, `useOnEmit`: T30. @plan.Testing `together`, `advance({ next | to })`,
  `NoDeadline`, `StoryFrame`, `domainPropertyOptions`, `story describe`, `--coverage`, `--trace-output`,
  `trace --at`: T29. Dehydrate and hydrate steps: T115. StoryPlayer, `definePresentation`: T108.
- @plan.Package `sideEffects: false`, root `asc`/`desc`, peer ranges: T50. `layerMemory` on `flow-state/persistence`:
  T28. `graph --format json`: T154. `Fake.call`, `Fake.control`, `Fake.http` finish: T29.

## Deferred or excluded

`cancelAll` (`revisit.md:110`); Rules not adopted (eventually, relations, reachable…; Rules:17-24); Presentation Q5,
Q8, Q11 and Story `.fire`, `connections` (`[deferred: user 2026-11-27]` in the Plan); model-based exploration
(Testing O5, removed); `graph` and `explain` operands (P4.task:144, T154); a persistence-less second tab (T27,
parked); `UnboundedBridge` ("not built" in Diagnostics:112, with no deferral record).

## Per Plan

| Plan            | Del. | Part. | Owned | Unowned | Drift | Def. | Not audited                     |
| --------------- | ---- | ----- | ----- | ------- | ----- | ---- | ------------------------------- |
| CommandLine     | 3    | 0     | 4     | 7       | 3     | 2    |                                 |
| Diagnostics     | 0    | 0     | 4     | 1       | 1     | 1    | O1, O3, O4 claim by claim       |
| EntityDomains   | 2    | 2     | 2     | 11      | 1     | 0    | D1, C2                          |
| FlowState       | 0    | 1     | 0     | 0       | 1     | 1    | O1, O2, D1-D3, D5, C1 (process) |
| Inspection      | 0    | 1     | 3     | 4       | 0     | 0    | O5, C2                          |
| LazyFeatures    | 0    | 0     | 5     | 0       | 0     | 0    |                                 |
| Machines        | 2    | 1     | 1     | 1       | 1     | 1    | O3, O4, O5, O8 claim by claim   |
| Operations      | 6    | 0     | 0     | 9       | 4     | 0    |                                 |
| Package         | 1    | 0     | 8     | 2       | 2     | 0    |                                 |
| Persistence     | 0    | 1     | 1     | 3       | 2     | 0    | positives checked by name only  |
| Presentation    | 0    | 0     | 9     | 3       | 0     | 4    | O11                             |
| React           | 1    | 0     | 2     | 1       | 0     | 0    | O5                              |
| Rules           | 6    | 2     | 0     | 0       | 0     | 1    |                                 |
| Runtime         | 6    | 1     | 1     | 3       | 1     | 0    |                                 |
| ServerRendering | 0    | 0     | 7     | 0       | 0     | 0    |                                 |
| Testing         | 6    | 0     | 6     | 6       | 2     | 1    |                                 |
| **Total**       | 33   | 9     | 53    | 51      | 19    | 12   |                                 |

Pending: D22, D31, D41, D42, D43, D44, D46, D47, D48, D50 are built; D45 partial (`InvalidProps` absent); D7 owned by
T29; D49 owned by T154; D21 has no code to check.

Delivered evidence, weakest first: propertyTest's 1,000-candidate bound is in `src/host/testing/generate.ts:1233` but
no test asserts it; lane concurrency policies are exercised only through fixtures (`tests/generated/sweep.test.ts`);
`ConflictingActorRef` is tested in `tests/actors/context.test.ts:337`; `.each max` drops keys with a repair record
(`src/core/instances.ts:185`, `tests/home/probes.test.ts:163`). Rules O1-O8, React O1 and Runtime O1-O6 hold.

## Sidecar log

Six Haiku sweeps (one per Plan group) and one adversary on Delivered claims. Every item in the ranked tables was
re-checked against `src/` by name or by reading the cited lines.

- **Rejected:** Pending D41 and D44 missing: `resource.set` exists (`src/handle-types.ts:80`) and `P.prop.change`
  is typed (`tests/types/emits-props.test-d.ts:72`).
- **Changed:** Operations old-version hold, `previous`, `setData` and the `StorageRefused` tag from unowned to drift
  under D42, D41, D46; bigint `"$1n"` from delivered to drift; `repairSlots` from absent to partial (fixed default);
  EntityDomains C1 and lane policies from delivered to weak; Testing `advance({ to })` to owned (T29 acceptance);
  ownership of T29, T30, T49, T108, T28 claims from owned to "S" where only `satisfies` links them.
- **Corrected:** the audit brief's open list; T98, T106, T114 and T125 are done, and T108, T115, T138 and T170 are
  open.
- **Accepted:** the rest, with grep counts of zero in `src/` for every "none" above.
- **Unclear:** fragment Story `hostEvents` (`src/fragment.ts:44` declares it; sendability unchecked); Machines O1
  `handler(path, h)`, `guard(path?, g)` and reserved `key`/`item` in `.each`.

## Questions

1. Should every open Task that `satisfies` an outcome list that outcome's claims in its acceptance before its
   requirements phase (T29, T30, T49, T108, T28 first)? Recommendation: yes; it closes the gap this audit found.
2. Should one new P5 Task own the 11 unowned EntityDomains claims (rows 1-5, 11, 14-17, 37), before T115?
   Recommendation: yes, with @proposal.entity-gaps as its design input.
3. Should the built Pending amendments (D9) merge into their Plans now? Recommendation: yes, in one Plan commit.
4. Effect 4.1.4 or 4.0.5 for the Plan and T50 (D1)? Recommendation: 4.1.4, as built.
5. For rows 34-35, build or prune? Recommendation: build those that guard data (`KeyOmitsInput`,
   `DuplicatePlacement`, `VerbMismatch`, `NonDurableContextProvider`); move the rest to `revisit.md`.
6. Should drifts D3-D8 become Plan edits to match the code? Recommendation: yes; D7's code is better than the Plan.
7. Should the two lints ship with the package (row 36)? Recommendation: decide with T50.
