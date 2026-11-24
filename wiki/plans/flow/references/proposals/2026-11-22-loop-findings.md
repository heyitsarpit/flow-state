---
proposal loop-findings
status proposed 2026-11-22
description Collects proposed lessons and loop changes from each slice of the V3 Epic until the user confirms them.
---
# Loop findings: what worked and what to change, gathered per slice

**What it is:** the orchestrator's running record of generally applicable lessons from each slice of @epic.V3: what
worked, and changes worth making to the loop for future slices. Only lessons that would apply to other slices go here;
a slice's own details stay in its Tasks. Every item is proposed until the user confirms it; confirmed items are merged
into the Epic (or a convention) and then deleted here, with the merging commit named in the Epic note.

## Worked (keep)

- **The requirements review is a real gate** (slice T89). Twice it caught a "wrong build passes" hole before any code:
  a missing state in the inventory, and an oracle that could not fail.
- **The close review catches what the tests share with the code** (slice T89). Its blocker was a check whose walk had
  the same blind spot as the code it checked.
- **Spec tables become red tests cleanly** (slice T89): where a Spec was specific, its rows mapped one to one to checks
  and planted faults.
- **A mechanical pass beside agent inventories** (slice T89): a draft lint rule cross-checked two independent
  inventories of a migration and found the cases both missed.
- **Rulings asked as two traces get fast, good answers** (slice T118): Q1 (A refuses and sits in LOADING for good, B
  commits with the timer Refused) took the user one line to decide.
- **The blind requirements sidecar keeps its value** (slice T118): its re-derivation of the expected values matched, and
  it found the order cells the Spec left open.

## Proposed changes

Proposed by the orchestrator at slice T21's close (2026-11-23); none is decided.

1. **A slice too big for one window runs as builders in turn.** T21's four Tasks needed two building leads (T121
   and T122, then T123 and T124) and a third after one ran out of context mid fix round. Proposed: size a slice by
   its Task count before the requirements round, and say in the Epic that a slice may run as builders in turn with
   one build review.
2. **Tests written after their code keep recurring** (T122's B3, T123's R11 select, dispose Story and reach count).
   The flip sidecar caught each, so nothing slipped, but the cost is a re-plant per test. Proposed: the builder's
   close gate lists each new test with the commit that made it red first.
3. **The shared index is a trap.** A plain `git commit` took another agent's staged paths twice (5ad6dc52,
   3317e15a). Proposed: every agent commits with `git commit -- <paths>` when anyone else works in the checkout.
4. **Lane heads have several writers** (`ledger.ts`, `lanes.ts`, the boot), found by T21's slice review; it
   predates the slice. Proposed: one owner for the lane head, owned by the next Task that touches lanes.
5. **The review lead that stays across a slice works well.** One reviewer took all four close reviews and both fix
   rounds by message, re-running its own probes; it caught the shared-read and optimistic-hold seams. Keep.
6. **A planted fault can go stale silently** (slice T56). `refusal-reaches-first-namespace-only` matched `lane/`
   keys the writer stopped emitting at format 6, so it planted nothing and read as an ordinary miss. Proposed: the
   faults runner fails a fault whose plant changed no line, apart from one its targets miss.
7. **A lost ending reported as "needs a ruling" stalls a round** (slice T56). The builder handed over with the
   displaced Attempt lost and asked whether to fix it, though a lost ending is the blocking class and the Spec
   already had the shape. Proposed: a lost, doubled or made-up ending in the Task's range goes into the fix round
   by default; only a user-level call (a guarantee, a public name, a Plan) waits.
8. **A piped gate hides its exit code** (slice T56). A stress run printed one failure beside "exit code 0", from a
   `tail` after the command. Proposed: briefs say gates run unpiped, or read the command's own status.
9. **Pair depth misses lifecycle bugs** (slice T56): dispose then capture over a kept record was found by hand, not
   by the generated tests. Taken up as @task.V3.T146 (the user, 2026-11-23); listed so later reviews name it when a
   finding needs three or more steps.

10. **Excluded `pending/` fixtures hid the type gap** (slice T133). The fragment face was erased to `object` for the
    whole build because the fixtures and type tests sat outside `tsc`, and the type requirements asked only "not
    `any`". Proposed: typed-face tests live in `tests/types/` from the requirements commit, and the builder reports
    an advisory `pending/` type-error count at each checkpoint.
11. **"No fault can show it" was wrong twice** (slice T133). The faults tool plants several edits at once, and one
    target Story never exercised its rule. Proposed: a reviewer rejects "unplantable" unless the builder shows the
    multi-edit plant failing to reach any test.
12. **Three fix rounds in one area** (slice T133): each round in the instance-end and walk-state code found the next
    defect there. Proposed: a third finding in one area triggers skill:policy-convergence's area redesign instead of
    a fourth patch.
13. **One builder could not finish the slice** (slice T133): it rotated at its fourth compaction before the fix
    round. Proposed: split a slice whose requirements exceed about 100 reds into two builder runs at the start.

14. **"Holds by construction" was wrong again** (slice T77): five props faults were called unreachable after a check
    at 10 devices; the 100-item mail drain makes them reachable at 128. Proposed: a construction claim names the bound
    it relies on and is probed past that bound before a fault is skipped.
15. **The builder skipped two close steps** (slice T77): each red's flip line before building, and the Haiku review
    sidecars. Proposed: the hand-over comment lists each close step with its evidence, and a missing one returns the
    Task before review.
16. **Parallel runs starved the suite** (slice T77): the builder's own concurrent suites and stress pushed load to
    about 15, and only time limits failed. Proposed: the full suite and the stress run each run alone.
17. **Type requirements in `tests/types/` worked** (slice T77): no erased public type shipped this slice. Keep.

## Already merged

- Merged into the Epic's instructions (the user, 2026-11-23): every Requirement in range, not only Invariants (was 12);
  the variety and extend-first rules in the requirements brief (was 6); one agent inventory plus one mechanical pass
  before a migration's requirements (was 2); checks walk by the rule, not the code (was 1); a boundary's oracle
  derived from its writer (was 16); both sides of a mirrored fact checked (was 14); an `rg` gate for absence items
  (was 5); a fix round carries blockers and decisions only (was 7); before/after code with a ruling, pointing to
  AGENTS.md (was 9); a fresh spike for a doubted decision (was 10). Deleted as superseded by the 5 to 10% slice
  cost: 4, 8, 15. Dropped: 3 (re-review only what changed), since it could narrow review and miss new bug classes.
- The user's fixture taste is written in @convention.fixtures "How fixture code reads", which every fixture brief
  already cites (was 11; the user, 2026-11-23).

- Who runs each step: the requirements lead stops after its fix round, a fresh medium builder takes the build, and a
  fix round's review returns to the same reviewer (was item 13; Epic "Models and agents", the user, 2026-11-23).
- The requirements lead runs at high effort; other leads stay medium (Epic, the user, 2026-11-22). Check over the
  next slices that it cuts fold-in rounds.
- Builder decisions tagged and reversible, Specs not kept in step; logs only via `wk log add`; mid-build design
  validated (Epic, commit `afac37e9`).
- Lint-driven refactors: temporary lint rules with their own tests as the mechanical pass for migrations and
  deletions, then deleted or promoted (Epic "Building a Task", the user, 2026-11-22).
