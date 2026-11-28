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

Items 1 to 17 were merged into @epic.V3 or routed on 2026-11-24 (the user). New, from slice T135 (Host A), all
proposed:

18. **A blind sidecar on every mid-build design ruling, before the code changes.** The orchestrator's first ruling on
    T156's ownership would have deleted a path one Spec still used; the builder's blind Haiku found the conflict
    first. Keep it as written; worth stating in briefs as "stop if the sidecar disagrees".
19. **Hand-overs count a run by exit code and its errors, not failed tests.** An escaping listener error made the
    suite exit 1 with every test green, and the hand-over missed it.
20. **Forged ids in fixtures come from a seed no Story can produce.** Two stress breaks (seeds 12 and 20) and one
    earlier requirements red came from saved records using an id the run's own mint later issues.
21. **Stress runs go in capped shards with at most 4 workers, killed by process group.** A full stress run exceeds
    the 10-minute cap, heats the laptop, and killing `vp` alone left `vitest` running.
22. **Count reds per row at sizing, and expect builder rotation.** Host A ran about 285 reds through four builders;
    rotation worked because each left a resume comment with ordered next steps.
23. **A deeper sweep pays for itself** (slice T136): crossing lifecycle steps to depth 5 found three real lost or
    rolled-back saves no hand-written Story had; most of its other breaches were the run rules' own false alarms,
    so a new sweep's first findings need a wrong-side replay before any fix.
24. **Builders stop for every ruling** (slice T136): five builders and several mid-build stops each waited on a call
    the orchestrator could make at once; a brief that lists the expected rulings up front would keep builds going.
25. **No hand-over is accepted without a full-suite run at its stamped HEAD** (slice T25): a hand-over that ran only
    the slice's tests hid 30 failures and a broken `docs:build`; the orchestrator checks the stamp before routing.
26. **Requirements Stories cover the risky timings of a stateful feature** (slice T25): seven ending bugs passed the
    build's own tests because no Story sent while hidden, counted catch-up starts, moved a session from its own
    handler, or proved mid-repair; the requirements review asks for each input at each phase of the feature's table.
27. **The requirements lead reviews the feature Spec's table first** (slice T25; the user decided it for T24): silent
    rows and unowned write order in @spec.Streams became five close-review rounds.
28. **A type pin under a blanket `@ts-expect-error` proves nothing** (slice T24): every entity pin passed the
    requirements review only because each line expected an error; lifted, real fixtures gave about 320 type errors.
    The requirements review compiles each positive pin once against a stub of the public words, and the builder
    lifts pins at its first checkpoint, not at promotion.
29. **Moving a test to new wiring can silently flip the rule it pins** (slice T24): the poison-pill Story moved from an
    actor stream to a domain listen and began pinning the opposite rule, leaving Streams R12 with no Story. A moved
    Story keeps its old rule covered somewhere, named in the hand-over.
30. **Fixture merges are part of the slice, not a follow-up** (slice T24): parallel machines for one concept hid two
    coverage losses and a shaped-to-pass gate; one machine per concept from the requirements commit avoids it.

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
