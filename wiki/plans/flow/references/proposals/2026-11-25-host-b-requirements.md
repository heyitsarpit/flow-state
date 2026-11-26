---
proposal host-b-requirements
status merged user 2026-11-26 [@task.V3.T97, @task.V3.T146]
    proposed 2026-11-25
description Host B's requirements as failing checks (T97, T146): state inventory, mapping, faults, fixtures, questions.
---
# Host B: requirements, state inventory and faults (proposed)

**Bottom line:** after the review's fix round (@review.host-b-requirements-review), slice @task.V3.T136 has 162 red
rows in the default suite (107 of @task.V3.T97, 55 of @task.V3.T146), 43 under the stress flag (T146's full depth),
4 type limit pins in the convention's form and two red tools checks (`tools/faults/plant.test.ts`,
`tools/faults/timeout.test.ts`, both T97's). Every row sits in `tests/pending/host/` (run, not type-checked). Each
red fails because its word, rule, fault or fixture value is not built yet, as its title says; none is the
runtime's. The seam reaches eleven files and 77 planted-fault targets (section 4, Q2).

**Faults verdicts before this round may hold made-up catches.** The runner credits a test that failed on its time
limit (review finding 1): planted together, four twins were "caught" by one stress cell timing out, and each alone is
MISSED. Until `timeout.test.ts` passes, a parallel `nub run faults` verdict is not evidence; T97's close re-runs the
slice's faults one at a time (`--only <name>` each, alone), and so does every gate that rests on A2 or B3.

**Read first:** @proposal.host-foundations-consult (sections 1, 2, 5), @proposal.host-a-requirements,
@proposal.algo-host section 6.10, @convention.fixtures.

## 1. State inventory, one owner each

- Sweep frontier and visited set (summary to first witness): today none; after, the sequence enumerator in
  `sweep.ts`, the only writer.
- Whole-state summary (World, edge phase, fake world `save()`, rule monitors; ids renamed by first appearance, times
  as differences): today none (the inspection cut is too coarse, consult section 2); after, one `summaryOf` beside
  the enumerator.
- A sweep run's phase: today `tryCell`'s `given`, `fired`, `stood`, `replayed` (an implicit state machine,
  `sweep.ts:186-198`); after, one tagged phase per run (@proposal.algo-host 6.10 `CellRun`), owned by the
  enumerator. The 2h clean-up lands here, after the enumerator, so the state is modelled once.
- Rule monitors (a path rule's state that joins the summary): today inside each rule's `breaches(run)`; after, the
  same rules, read whole per judged run.
- Depth tiers per fixture: today `pairs.ts` seeds; after, `pairs.ts` constants from one recorded bench case.
- The Story runner's drive of a Runtime: today `run.ts` through `seam.ts#testing` (attach, detach, send, forget);
  after, `run.ts` alone over the driver (seam deleted).
- A Story's Runtime disposal Exit: today dropped (`run.ts:1350`); after, the run's `disposals` (section 2).
- Idempotency answers per key: Host A's `makeWorld` (`fake.ts:385-391`); this slice changes only which endpoints
  declare a key (fixtures).
- A lost answer's word: today built in `fake.ts:255`, `sweep.ts:150`, `generate.ts:438`; after, the fake's one
  constructor.
- Reload-variant verdict (breaches kept across a skip) and skip positions: `tests/rules/sweep.ts` `judgedVariant`,
  `skipBound`.
- Test clock queue: `clock.ts` (cancel scans the queue, 3g).
- A fault's plant: `tools/faults/verdict.ts#applyEdits`; a no-op plant is stale.

No state has two writers across T97 and T146. The one shared module is `sweep.ts`: T146 owns its state, and T97's
lost-answer and 2h items land on T146's code.

## 2. Decisions the requirements rest on

Each is `[decided: agent requirements 2026-11-25]` unless named otherwise, with Why and Reverse.

- **Records I20 added** to @spec.Records, the committed prefix the user accepted (Q1 on T136). The write-ahead
  clause is WriteAhead I15's existing `acknowledgedBeforeSent`, reused. Why: the consult says check before adding.
  Reverse: a separate write-ahead rule.
- **Records I4's rule keys on the boot report's reason, not its code.** Case: a store holds K under a newer format;
  boot reports it; a capture writes K. Trace A (reason `kept (…)` or `dormant`): every kept fate counts, the write is
  a breach. Trace B (code `RecordKept`): Kept(Structure), Kept(Name), Kept(Foreign), Kept(NotPersisted) report other
  codes (`admit.ts` `codeOf`), so their overwrite passes. A loses no case; a removal in a batch is a breach too (a
  forget is the store's `clear`). A blind Haiku chose A on its own reading (Fates "Capture: withheld"). Reverse: a
  fate field on the report, a runtime change.
- **2i closed:** a fake batch's `status` is not derivable from `answered` (a held and an aborted batch both have
  none). Reverse: derive it once the death is recorded per batch.
- **5f routed on:** after the seam goes, `admit` still serves the Story runner's turn limit (`run.ts:285`), so it is
  not a test-only hook and the split's premise fails. Reverse: split `buildRuntime` when the limit moves.
- **`Failure.shrinks`:** Effect counts the accepted shrink path (`effect/src/internal/arbitrary/runner.ts:559`), so
  the doc ("candidates tried") is the wrong side; the build fixes the doc. Gate: `rg "candidates tried"
  packages/flow-state-v3/src/host/testing/generate.ts` returns nothing.
- **Quieting and machine timers hold by construction:** two quiet rounds each advance `LATEST_ANSWER`, a timer firing
  there settles within its step, and an open lane at the end is pending (`pendingOf`). Bound: two rounds of two
  minutes; a timer due later is past the horizon by design. The builder shows a probe (a sign-in reauth run). Reverse:
  `pendingOf` lists armed one-shot timers.
- **Edge values come from the event Schema:** a candidate (`""`, 0, `[]`, undefined, null, None) is an edge of a field
  only when the event with it decodes; usual and stress steps count together; a field with no such edge asks
  nothing. Why: the boundary oracle is the writer's Schema.

- **Records I20's run record (fix round).** The image, forget and progress rules read, per quiescent step, the
  World's image (`encodeStore`, kept keys riding along) beside the store's records, and each store clear with the
  step its answer was heard (rows' proposed shape: `end.records.images`, `end.records.clears`; a public addition to
  `Cut`, for the orchestrator's read). Rule names, once: `Records I4`, `Records I20 (image)`, `Records I20 (forget)`,
  `Records I20 (progress)`; restore is the sweep's lookup. Progress is judged only between honest words: a death
  with `lostAcked`, or a `wipe`, resets it. Reverse: a per-batch text record instead of per-step images.
- **The disposal's Exit lives on the run, as `run.disposals`** (one per `disposeRuntime` step, in order), not on
  `run.end`: the end is a `Cut`, which every checkpoint also is, and only the run disposes; a second disposal keeps
  its own Exit. Changes the orchestrator's `run.end.disposal` (Q1 ruling) for review finding 16. Reverse: the
  ruling's name.
- **Twin `acknowledged-before-landing-swept` is a regression guard**, not a new requirement: today's stress sweep
  catches the fault for its own rule (the cells and draft-document cells).

## 3. Requirements, mapped to the acceptance

@task.V3.T146 (55 rows and 43 stress rows; `sequences.test.ts` at depth 2, `sequences.stress.test.ts` at full
depth with its probes in `sweep-probes.ts`, `prefix-rules.test.ts`, `faults-plan.test.ts`):

- **B1, sequences:** at depth 2 (default tier, within `LIMITS.pairSweep`) each persisted pairs entry reports its
  summaries (31 rows); host words drawn from `HOST_EVENTS`; a rule broken at a one-step dispose is reported at that
  step (the rules run after every step, not only at a sequence's end). Under `FLOW_STRESS`: depths 2 to at least 5,
  saturated or bounded (31 rows); every verb crossed; a failing sequence prints as a Story of the fixture's setup
  with its steps. Reach is read by probes over the judged runs' own steps and evidence (`sweep-probes.ts`), never by
  labels the sweep reports. Sources: Task Approach, consult sections 2 and 5.
- **B2, Records I4 and I20 run rules:** I4, 7 crafted rows (written, untouched, removed in a batch, a later open,
  kept for structure, reset, dormant); I20, a breach and a pass each for image, forget and progress (6 rows).
  Write-ahead: WriteAhead I15, existing.
- **B3, planted faults by the sweep alone:** twins with the same edits and only sweep targets: `dispose-clears-kept`,
  `capture-ignores-fate`, `marks-not-recarried` (image), `forget-over-pending-write` (forget),
  `crash-heard-not-sent` (restore), `fate-out-of-order` (progress), and `acknowledged-before-landing`
  (write-ahead, a regression guard: today's stress sweep catches it); `summary-drops-store` (the two-witness
  check); `started-host-starts-no-child` reached by a sweep Story. Each but the guard is MISSED by today's sweep
  planted alone (the review's scratch runs).
- **B4, tiers:** depth and count per tier from one recorded `--only` bench case; the default tier stays depth 2 within
  `LIMITS.pairSweep`; full depth under `FLOW_STRESS`. Gate, not a row: the bench record and `pairs.ts` constants.
- **B5, report:** distinct summaries per depth; "saturated at depth d over n words with k keys per operation" or
  "bounded to depth d", k equal to the most keys the judged runs minted Attempts under for one operation, at most 2
  (Q4 on T136).
- **B6, Correctness:** whole-state summary with two witnesses (its wrong ending is `summary-drops-store`); restore as
  a lookup in the visited set; the dead core fails the sweep. Routed in, each a probe row: forget with a hold out
  (Actors R21), sends while held (L5), child-first and parent-first disposal from the samples' wiring (S6); the
  toaster joins kanban's pairs and reaches two archives while one is held and an archive after close; wizard reaches
  a host whose first publication shows its children.
- **B7, Types:** `pairSweep` returns `{ cells, sequences }` and takes `depth`; two limit pins plus the `depth: "deep"`
  negative. Callers the build changes: `tests/generated/pairs.ts:91`, `tests/generated/sweep.test.ts:95` and
  `:114`, and the exact pin `tests/types/public.test-d.ts:422` (`Array<Cell>`), which flips two-sided.

@task.V3.T97 (107 rows and two tools reds; `seam-port.test.ts`, `tooling.test.ts`, `faults-plan.test.ts`):

- **A1, the port:** seam and `test/cleanups.ts` deleted; no importer; six other files off it; the four named files
  gone with their 16 faults kept planted and re-aimed at Story tests citing the same rule ids (matched whole, so
  "Actors R2" is not met by "Actors R22"); `disabledFaults` keeps its two entries; the three I23 faults exist and
  aim under `tests/` (Host R8, I23).
- **A2, faults before and after:** run `nub run faults --only <name>` on each file's faults before the move and
  after, one fault at a time (gate). The four named files hold 16; the other five 61. The runner first stops
  crediting a timeout (`tools/faults/timeout.test.ts`, review finding 1).
- **A3, fixtures first:** each ported test lands as a fixture Story (section 5).
- **A4, routed items:** idempotency keys on every fake endpoint carrying a write key (20 rows, git's cancel exempt);
  `Images.put` answered once per image, its business key (Operations R1); one lost-answer constructor (no `"lose"`
  literal left in the sweep or the generator); `ending-turn-commands` off its module flag; reload variants keep
  their breaches and
  skips stay inside their positions, each run on a real held Story (2 rows); the disposals' Exits, compared with the
  cleanup's CleanupFailed; feature coverage (`Diagnostic`, `FlowError`,
  `render`, `renderAll` unused today); edge values (57 rows); 2g, 2h, 3g (3 rows); the no-op plant (tools). Done or
  routed with evidence: section 6.
- **A5, Turn I9:** home-rooms resolved (section 6); the rule's why filter is the context-wave fix.
- **A6, Types:** props samples through `samplesOf` over a machine Story (Q3), `run.disposals`; two limit pins.
- **A7, Correctness:** Host R8, I23, Types R15; I13, I15 run on every ported Story through `checked`.

## 4. Planted faults

Twins (section 3, B3) and the harness: `skip-drops-breaches`, `skip-outside-window` (`tests/rules/reloads.test.ts`),
`dispose-exit-dropped` (`tests/stories/`), `fixture-key-ignored` (`tests/draft/`). Faults that move with the port, by
file: lanes 4,
ledger 6, life 5, identity 1, runtime 22, close 14, restore 11, cleanups 13, hide-drain 1 (some shared).

## 5. Fixtures

Catalog rows this slice owns: `runPromise` from a host as a Story step (Actors R27); L5, S6 and forget-with-hold step
samples and HoldForgotten under load (T146); props samples with E codes for Palette/Menu, Search/Pager and the
kanban card menu, whose machine Stories join their manifests (T97). Reused: transfers, shop, sign-in, kanban, wizard,
search, command-palette. The sidecar review's findings are logged on T97.

## 6. Routed items found done

- The pair sweep stops at every reachable phase (`pairs.ts:94`, `sweep.ts:382`).
- Lanes and player join the reload sweep (`tests/rules/sweep.ts:24`, `:489-503`).
- Failure words and salts: dropped fixtures keep their slots (decided 2026-11-16 on T29); no module state.
- Coverage timeouts: the Host A close coverage run listed none in shop's cart or home's 64 rooms.
- Home-rooms Turn I9: stress seed 5 and usual seeds 1 to 40 pass at `687b2ec0f`.
- Chat's pair sweep: OnWire × lost answer is reached with no breach at `687b2ec0f`.

## 7. Questions for the user

**Q1. The Story surface this slice adds?**

```ts
// existing: pairSweep, StoryRun   NEW: depth, sequences, end.disposal
const { cells, sequences } = pairSweep(samples, { properties: rules, seeds, stopAt, depth: 5 }); // NEW: depth
sequences.depths      // NEW: [{ depth: 2, summaries: 41 }, ...]
sequences.report      // NEW: "saturated at depth 6 over 14 words with 2 keys per operation"
run.end.disposal      // NEW: Option<Exit<void, FlowError>>, as dispose() answered
```

A: as above (`pairSweep` returns `{ cells, sequences }`, a break of today's array). B: keep the array and add
`lifecycleSweep`. *Recommend A:* the Task says one sweep, not two.

**Q2. The five other files that reach the seam** (`runtime`, `close`, `restore`, `cleanups` tests and
`hide-drain`, 61 faults)? A: each test that cites a Story-visible rule becomes a Story; the Runtime API tests
(`dispose`, `runPromise`) build their Runtime through the public route with `Fake.storage`. B: all become Stories.
*Recommend A:* Host R8 lets a plain Runtime test judge nothing; the acceptance needs the seam gone, not every test
moved.

**Q3. Props samples?** A: `samplesOf` takes a machine Story, so `.props(patch)` steps are samples (no new word). B: an
app Story word `.props(Machine, patch)` for its created local actors. *Recommend A:* the three targets are machine
Stories already.
