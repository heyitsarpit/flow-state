---
review host-b-requirements-review
status resolved 2026-11-25
    open 2026-11-25
description Requirements review of Host B (T97, T146): ISSUES at a7b3e9823; PASS at a3e0aa200 with three build notes.
---
# Requirements review of Host B (@task.V3.T136)

**Verdict: ISSUES at `a7b3e9823` (calls at `0bf66a4a2`).** Four findings block the build; items 5 to 16 go in the
same fix round. The 164 reds re-ran red (179 rows, 15 green), each on its missing word, rule, fault or fixture
value; the mapping to the acceptance is one to one; the items found done hold.

**Read first:** @proposal.host-b-requirements, @task.V3.T97, @task.V3.T146.

## 1. Blocking

1. **The faults runner counts a test that fails on its time limit as a catch.** Planted together against today's
   pair sweep (`tests/generated/pairs-*.test.ts` and their stress files as the only targets), four twins came back
   "caught" by one test: shop-store's stress cell in `pairs-0.stress.test.ts`. Planted one at a time, each of the
   four is MISSED (twins below). With `dispose-clears-kept`'s edit applied by hand, that cell passes in
   12.8 s against its 22 s limit (`LIMITS.pairSweep`, 5.5 s x 4). So under the parallel run's load it failed on
   time, and `verdict.ts#verdictOf` credits any failed test. Wrong ending: a made-up catch. A2 and B3 rest on this
   verdict, and T146 makes the sweep slower. Origin: the faults runner (pre-existing; in range through A2, B3 and
   T97's runner item). Missed because `verdict.test.ts` has no row for a timed-out test. Fix: a red that a run whose
   only failures are time limits is NOT JUDGED, or is run again alone.
2. **Records I4 has no row for a Dormant key.** I4 covers `Kept` and `Dormant` (`Records.spec:405`). A Dormant fate
   reports `dormant: …` with code `RecordKept` (`admit.ts:72`, `:121`). A rule keyed on `reason.startsWith("kept")`
   passes all six rows (`prefix-rules.test.ts:83-129`) and lets a dormant record be overwritten. Origin: the
   requirements (missing row). Fix: a breach row with the reason `dormant: …`.
3. **Records I20 (progress) has no row and no fault, and the other clauses' rows pass on stubs.** I20 has four
   clauses (`Records.spec:455-460`); "(progress, an honest store only) the cut never moves back" has no check. A
   store rolled back to an older prefix loses committed writes. The image and forget rows (`prefix-rules.test.ts:
   131-146`) check that rules exist and pass an honest run, so three rules that return no breaches pass them all;
   their wrong endings rest on the twins (and so on finding 1). Origin: the requirements. Fix: crafted-run rows like
   I4's, a breach and a pass, for image, forget and progress.
4. **"The run rules after each step" has no working row.** `sequences.test.ts:124-141` collects `lengths` and never
   asserts it, so a sweep that judges only finished sequences passes. This is T146's first acceptance item. Origin:
   the requirements. Fix: assert each judged sequence was judged at every length from 1 to its depth.

Twins, each planted alone against today's sweep only (`bun tools/faults/run.ts --only <name>-swept` in a scratch
copy whose `tests/faults.ts` adds the twin): `dispose-clears-kept`, `capture-ignores-fate`, `marks-not-recarried`,
`forget-over-pending-write`, `crash-heard-not-sent` and `started-host-starts-no-child` are each MISSED.
`acknowledged-before-landing` is caught alone, for its own rule, by today's stress sweep (the `cells` and
`draft-document` cells): its twin guards what exists and is no new requirement; say so in B3. The B3 rows are red
for their stated reason (the twin is not listed), and "today's sweep misses them" holds for the other six.

## 2. Fix round (not blocking)

5. Depth 5 in the default suite: `sequences.test.ts:42-57` runs 31 depth-5 sweeps in the default tier, while B4 keeps
   the default at depth 2 within `LIMITS.pairSweep`. Put the depth-5 rows in a stress file, the default at depth 2.
6. Rule ids matched as substrings (`seam-port.test.ts:118-126`): "Actors R2" is met by "Actors R22" (44 files cite
   the substring, 2 the id), and "WriteAhead R1" and "Restore R1" alike. Match the id followed by a non-digit.
7. Faults dropped instead of re-aimed: `faults` leaves out `disabledFaults` (`tests/faults.ts:450-475`), so moving a
   ported file's faults there empties `aimed` (`seam-port.test.ts:122`); the I23 row (`:129-139`) passes if the
   three named faults are deleted. Assert `disabledFaults` keeps its two names and the three faults exist.
8. The two-witness check and the key bound have no row of their own wrong ending: `witnessed: 1, mismatches: []`
   and a hard-coded report pass `sequences.test.ts:82-94`. `summary-drops-store` covers the first through the
   runner; add a row that the report's k equals the most keys the sweep drew for one operation, at most 2.
9. Stubs pass: `skipBound` returning any Set (`tooling.test.ts:90-95`), any `judgedSkip` function (`:97-103`),
   `Option.some(Exit.void)` as the disposal (`:106-111`), self-reported pattern labels (`sequences.test.ts:144-180`),
   and a failure whose `story` is the bare word "transfers" (`:101-122`). Run a skip outside the window, compare the
   disposal with the cleanup's failure, and read the printed Story's steps.
10. Limit pins are not in the convention's form (`// @ts-expect-error <Task> builds <word>`, @convention.public-types),
    so the close gate's `rg` misses all four in `tests/types/tooling-words.test-d.ts`.
11. `KEY` in `prefix-rules.test.ts:14` is no real key: `checkout` is `Checkout/Pay`, so the key is
    `actor/Checkout/Pay/checkout-1` (`record-key.ts#keyText`). And `ruleOf("Records I20")` (`:132`) is exact while
    the twins name "Records I20 (image)": choose the rule names once.
12. The lost-answer row (`tooling.test.ts:76-81`) misses `generate.ts:474` and `:646` (a `lose` built from a timer
    word), so the item can pass with a hand-built word left.
13. Idempotency by business key is not checked: `Images.put` is declared idempotent on `image`
    (`fixtures/draft/operations/writes.ts:30`) but its fake appends on repeat (`fixtures/draft/server/images.ts:20`);
    the row sees only a field named `key` (`tooling.test.ts:64`). `fixture-key-ignored`'s target is all of `tests/`.
14. T146's acceptance still says "runtime cut" (consult Q3 says summary) and has no "Types:" item though Q1 adds
    `depth`, `sequences` and `end.disposal`; the orchestrator amends the text.
15. Callers the record does not name: `tests/generated/pairs.ts:91`, `tests/generated/sweep.test.ts:95` and `:114`,
    and the exact pin `tests/types/public.test-d.ts:422` (`Array<Cell>`), which the build changes two-sided.
16. `run.end` is a `Cut`, the checkpoints' type (`run.ts:177-178`): put `disposal` where only the end carries it,
    and say which Exit a run that disposes twice keeps.

## 3. Build notes (routed to @task.V3.T146)

- The sweep judges with `p.breaches(run)` and never calls `noteSteps` (`sweep.ts:324`, `generate.ts:1094`;
  `tests/rules/rules.ts:622`), so a rule that reads the noted steps (`deliveries.ts:143`) sees none there. Impact
  not shown; the sequence sweep judges through one entry that notes steps.
- The reload fault is `inflight: "abort"` only (`sweep.ts:144`): `crash-heard-not-sent` needs a reload whose
  batch lands and is not heard.
- Depth 2 is the enumerator's depth 2: retire `found` (`sweep.ts:379`) rather than keep a second witness map.
- Fake idempotency compares the key, not the body (`fake.ts:396-400`); a real server refuses a reused key with a new
  body. Not this slice's (Host A's fake); for @task.V3.T111's conformance.

## 4. Checked and kept

- The 77 fault targets hold: 77 entries over nine test files, 73 faults, 58 of them aimed only at those files;
  `forget-before-boot` (disabled) aims at `restore.test.ts` and must stay listed. The Runtime-API-versus-Story
  split loses no cited rule the faults gate does not see; the three I23 faults are Story-visible (Actors R27).
- Items found done, each checked: the sweep stops at every reachable phase (`pairs.ts:94`, `sweep.ts:382`); lanes
  and player are in the reload sweep (`fixtureStories` over every manifest); no module state in the generator;
  home-rooms Turn I9 has its own row (`tests/generated/generated.test.ts:36`, seed 15) and the context waves keep
  their faults (`context-faults.ts:199`, `:413`); chat's pairs run uninverted and passed in the unchanged run;
  coverage timeouts as the Host A close found (not re-run).
- Decisions accepted: I4 keyed by the boot report's reason (`admit.ts:68-73` renders every fate; the code does not
  tell kept from reset, `:105-122`); 2i; 5f (`admit` serves `run.ts:285`); `Failure.shrinks` (Effect counts
  `path.length`, `effect/src/internal/arbitrary/runner.ts:559`); quieting, with the builder's probe.
- Edge rows: the oracle works (`Schema.is` over each definition's Struct union; the reds name real fields such as
  `Start.cartId`), and no row compares a value with itself. Per samples set, a shared event repeats its field
  (`SignIn.who` in chat, chat-composer and kanban): the routed item asks for every fixture's samples, so kept.
- No imports from outside the package; no temporary names in code-facing text; nothing re-creates Effect.

## 5. Sidecar log

- Blind A (saw the lead's comments through `wk show`; used none): accepted the Types gap (14) and the bell port
  risk as covered by Fake words. Rejected: "rules after every step" against Host R8 (each prefix is a run of its
  own); the `StoryFailed` rename (`Host.md:144`, not this slice).
- Blind B (same breach): accepted Dormant (2, changed from "key on the fate tag"), the reload variants and the
  body check (section 3). Rejected: a dispose over Reset (`prefix-rules.test.ts:114` covers it); an absent key
  (keys come from the runtime's Attempt, `fixtures/home/server/layer.ts:33`).
- Flip A: accepted 6, 9, 11, 13 and the edge-row mechanism. Rejected: the type file "not red" (limit pins pass by
  design); `sweep.ts:150` flagged by the lost-answer regex (it is a hand-built word, the routed item's target).
- Flip B: accepted 3 (I20 stubs), 4, 7, 8 and 9. Rejected: the SWEEP pattern accepting today's pair files (the
  sweep is extended in place); a directory target for `dispose-exit-dropped` (a prefix, not a target).
- Cohesion: accepted 10, 12, 15, 16 and the `noteSteps` note. Rejected: pin count drift (two per Task, four in
  all); no Fake word for `hung` or refusals (`Fake.storage` holds and refuses, `fake-store.ts:15`, `:66`).

## 6. Re-review of the fix round (`a3e0aa200`, shape calls `fb010dee4`)

**Verdict: PASS.** The four blockers are closed and items 5 to 16 are resolved; three notes go to the build.

- Blocker 1: `tools/faults/timeout.test.ts` fails today for its stated reason (a run whose only failure is
  "Test timed out" is judged `caught`); the mixed case keeps the assertion's catch.
- Blocker 2: the dormant row (reason `dormant: …`, code `RecordKept`) is red on the missing rule.
- Blocker 3: I20 image, forget and progress each have a breach and a pass over a made-up run; the progress pass
  excuses only a death that lost acknowledged batches (`Step.reload({ inflight: "land", lostAcked: 1 })`).
- Blocker 4: the every-step row needs a one-step dispose failure, which a sweep judging only finished pairs never
  reports.
- The reds re-ran: 162 of 178 default rows red and 43 of 43 stress rows red, each on its missing word, rule, fault or
  field; the 16 green are the disabled-faults guard and the earlier honest greens. The type pins compile clean
  (`tsc -p packages/flow-state-v3` has no error) and take the convention's form.
- Twins, one at a time against today's sweep: `fate-out-of-order`, `dispose-clears-kept`, `capture-ignores-fate`,
  `marks-not-recarried`, `forget-over-pending-write`, `crash-heard-not-sent` and `started-host-starts-no-child` are
  each MISSED; `acknowledged-before-landing` is caught, as its regression-guard label says.
- Shape calls: `run.disposals` (one Exit per `disposeRuntime`, the row checks `CleanupFailed`) and
  `end.records.images` and `clears` fit: a checkpoint's records carry the prefix up to it.

Notes for the build:

1. The breach rows read `?? []`, so a missing rule shows "expected [] to have a length of 1"; read `?? ["not built"]`
   as the pass rows do, or the build's first failure misleads.
2. `timeout.test.ts` and `plant.test.ts` run only once wired into `nub run faults` (`package.json:22`); wire both in
   the build's first commit.
3. The two-witness row still passes on `witnessed: 1, mismatches: []`; its wrong ending is `summary-drops-store`
   through the runner, which blocker 1's fix now makes trustworthy. Run it alone at the close.
