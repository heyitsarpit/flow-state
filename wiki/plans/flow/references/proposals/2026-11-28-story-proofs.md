---
proposal story-proofs
status proposed 2026-11-28
description Public explore Stories: a bounded exhaustive check of the real core over a fixture's step samples, with rules as the assertions; to explore further, nothing decided.
---
# Story proofs: explore Stories as a public verification layer (proposed)

**Bottom line:** a Story could declare a step alphabet and a bound instead of one script, and Flow would check every
interleaving of the real core up to that bound, judging each state by the app's `.rules(build)` and the run rules.
This would be public: app authors get a bounded model checker over their own machines with no second model to write.
The user asked for this to be explored further (2026-11-28). Nothing here is decided; every name below is a proposal.

## Why

- Hand-written Stories check the timings their author thought of. T25 Streams lost five close-review rounds to seven
  lost or doubled endings in timings no Story tried (an input while hidden, a second request while the first was
  releasing, a move from a session's own handler, a proof mid-repair); T136's depth-5 sweep found three lost saves no
  hand-written Story had.
- Flow's core is pure, synchronous and deterministic, returns work as data, and mints its own ids, so the real `step`
  is already a transition function a checker can explore. Model checkers built around a separate hand-written model
  (TLA+, P, tsmodel, everystate) need trace conformance to tie the model back to the code; here the code is the model.
- Users get the same layer: a machine's correctness claims become rules plus an explore Story, with no `expect` lines.
  Flow's own suite is large, so it may run explore Stories at small bounds or on a cadence; a user with a few machines
  may run them on every change.

## Sketch

```ts
// existing: Story, samplesOf, rules        // NEW (proposed): Story.explore, depth, reachable, settles
// user-defined: kanbanApp, moveCard
export const cardsExplored = Story.explore(kanbanApp, { // NEW: every interleaving, not one script
  steps: samplesOf(kanbanApp),                          // existing: the fixture's step samples
  depth: 6,                                             // NEW: the bound
  reachable: [(run) => run.ended("moveCard", "unknown")], // NEW: this ending must be possible
  settles: true,                                        // NEW: no owed ending is left undelivered under fair fakes
});
// The app's .rules(...) and the run rules are checked at every state.
// Output: "✓ 48,210 states to depth 6, exhaustive" | "~ held to the state limit" | "✗ broken" with the shortest
// counterexample written as a plain Story that replays as a regression.
```

## What it needs

- A canonical encoding of the runtime cut for state hashing (built on `encodeCanonical`), with minted ids made
  symmetric so equivalent states merge.
- Breadth-first search to a bound, with state, time and memory limits, so counterexamples are shortest.
- Property kinds from prior art: safety (the rules, every state), reachability, and "settles" (a liveness check that no
  owed ending hangs, judged under fairness for the fakes; faults are never fair).
- A three-way verdict that never calls a bounded result a proof: broken, holds in every state within the bound, held
  up to a limit.
- Counterexamples emitted as ordinary Story files; the CLI's `story` and `trace` commands read them unchanged.

## Prior art

- tsmodel (https://tsmodel.leostera.dev/): TypeScript model checker; BFS over event orders, `always`/`never`/
  `reachable`/`eventually`/`leadsTo` under fairness, symmetry, fault budgets, shortest counterexamples, `--as-scenario`,
  trace conformance. Checks a separate model.
- everystate (https://github.com/mattzcarey/everystate): TLC-compatible TLA+ checker in Rust, MIT; explicit-state
  search to a few million states, TLC-style traces, JSONL conformance. Checks a hand-written TLA+ spec.
- Also to read: TLC, the P checker, XState's model-based testing, fast-check's model-based runs, Jepsen-style histories.

## Open questions

1. Does checking the real core fit the user's "no tla-ts" (2026-11-03) and the Epic's "no model of the core, second
   runtime" constraints? The proposal reads them as forbidding a second model, which this avoids; the user confirms.
2. Public names and shape: `Story.explore`, its options, and how a bound is chosen without arbitrary limits (bench
   decides).
3. Relation to the deferred stress runs and sweeps (2026-11-26): does an explore Story replace the reload and deep
   sweeps?
4. Cost: about 0.2 ms per turn gives about 100k states in 20 s; the bench measures what symmetry reduction buys before
   any default is set.
5. Where it lands in the Order: after @task.V3.T29 (the rest of Story) at the earliest.
