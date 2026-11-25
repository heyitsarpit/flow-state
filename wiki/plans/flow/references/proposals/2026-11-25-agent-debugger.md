---
proposal agent-debugger
status proposed 2026-11-25
description Incomplete: an agent-first terminal debugger over recorded Flow runs; what to build, why, prior art, open questions.
---
# An agent-first debugger for Flow runs (proposed, incomplete)

**Bottom line:** build a terminal debugger over recorded runs of Flow's runtime, designed first for coding agents and
used by the loop's builders and reviewers: one-shot commands that answer one question about a run (state at a step,
what changed, why a value is what it is, why something never happened, where two runs diverge) in bounded,
citable output. No UI is in scope; a UI for humans may later read the same data. This record is a starting brief, not
a design: nothing here is decided, and a design lead fills the open sections.

**Why now:** the test system checks behaviour well (the graph, Stories that run it, run rules, planted faults), but
nothing lets anyone look inside a run while working. `flow trace` prints a flat timeline; `flow story run` prints
checkpoints; `inspect(runtime)` returns one cut. Builders and reviewers find the wrong side of a red, and the owner of
a state, by reading code and guessing (Host A's ownership questions on 2026-11-25 were settled by hand-written traces
and a blind sidecar reading Specs). That makes each slice slow, and it will make the later optimisation work slow:
cutting and reshaping the graph's lifecycle needs to see where state and time go.

**Why Flow can afford a real one:** the core is pure, synchronous and deterministic; a turn is (state, input) to
(state, effects); ids come from the runtime's mint; a Story replays exactly. Recording every turn gives full reverse
execution without instrumentation, the thing rr and Pernosco work hard to get.

## What to build

Principles: no nonsense, pure productivity. Every command earns its place by cutting an agent's time or tokens to a
root cause, measured (below). Nothing interactive, nothing decorative.

1. **Recording.** A run of any Story, generated seed or sweep sequence is recorded once: each turn's input, the state
   before and after, the effects, and which rule, transition or edge-table row produced each change, plus every
   fake's view and each run-rule result. Recorded runs have stable ids.
2. **One-shot commands over a recorded run** (shape only; names open):

   ```bash
   flow debug record <story|seed>                 # run id, steps, breaches, first failing step
   flow debug at <run> <step|checkpoint>          # the whole runtime cut there, answer first
   flow debug diff <run> <a> <b>                  # only what changed between two steps
   flow debug why <run> <ref> [--at <step>]       # the chain of turns and rules that produced it
   flow debug why-not <run> <expectation>         # why an ending, write or transition never happened
   flow debug follow <run> <ref>                  # one Attempt, lane, entry, timer or tab, birth to end
   flow debug until <run> <predicate>             # first step where a condition over the cut holds
   flow debug fork <run> --at <step> <world word> # what-if run beside the original, first divergence
   flow debug compare <runA> <runB>               # two runs aligned, first divergence and its cause
   flow debug shrink <run>                        # the smallest Story that still fails the same rule
   ```

3. **Domain references, not code locations:** actors, lanes, entries, Attempts, tabs, batches, timers, owed endings,
   edge-table rows and run rules, with a small predicate language over the cut. Answers name Spec rules, so a reviewer
   can check them against the Spec.
4. **Run rules as watchpoints:** every run rule can stop a run at its first breach; a breach report includes the
   `why` chain.
5. **Cost profile for the optimisation phase:** per-turn time and allocation, and per state, lane and entry costs,
   over the same recordings.

## Intake: input journals, not Stories

The debugger reads an input journal, never a Story or a Runtime directly, so real applications can be debugged as well
as fake-backed Stories (the user, 2026-11-25: "i don't [want] the debugger to intake only stories built on fakes").
The core is the same code in a Story and in a real app, pure and deterministic, so its turns are determined by what
the host feeds it: events sent to actors, server answers (what came back), store answers, timer fires and clock
readings, page events (hide, freeze, pagehide) and the mint's seed. A journal records those; replaying it in Node
reproduces every turn exactly, with no network, browser or fake: the recorded answers stand in for the world (rr's
model: record what is nondeterministic, replay deterministically).

| Source                                                        | How the journal is made                                                                             | When                           |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------ |
| Story runs on fakes                                           | the run writes it                                                                                   | v1                             |
| A real app in development (browser or Node)                   | the dev host appends each input through the inspector sink (@plan.Inspection.O3) and exports a file | soon after v1                  |
| End-to-end runs of the example apps in real Chrome and Safari | the same recorder                                                                                   | with the example apps          |
| Production                                                    | an opt-in flight recorder: a redacted ring buffer (@plan.Inspection.O5), exported on an error       | later; privacy and size decide |

Every command works the same on any journal, `fork` included: change one server answer at step N of a real session
and see what Flow would have done.

Limits:

- The host's own decisions (the edge table, the driver, on Effect fibers and real timing) are recorded in the journal
  too, or a host bug shows only as "the core received this".
- The outside world is seen by its answers: the journal shows what IndexedDB or a server answered, not why.
- Impure user code (an action reading `Date.now()` or `Math.random()`) makes a replay diverge; a state hash per turn
  turns that into a finding ("nondeterminism at turn N, in action X").
- A journal replays only against the build that made it, so it carries the app build's id.

v1 may start with Stories, but it is built on the journal format, with Stories as its first producer; a v1 that reads
a Story's Runtime directly would lock the debugger to fakes.

## How it makes agents productive

**Narrow, never dump** [decided: user 2026-11-25] "it needs to actually make the agents productive, and we do not
want to dump too much context into them at all points ... get tooling which will narrow down exactly the thing that
we want instead of just dumping raw logs entirely into context". The recording may hold the whole run, as rr's does;
an agent never reads it raw. Every command is a narrowing step that takes a question and returns only what answers
it, so the agent controls how much enters its context, one call at a time. A command that can only answer by printing
a large slice is redesigned, not shipped. Why: raw logs cost context and attention, and agents then guess. Reverse:
a raw export command for tools, never for agents.

- One tool call, one question, one bounded answer: the answer first, a line budget, `--format json` for parsing,
  nothing to page through.
- Stateless and deterministic: the same command prints the same thing, so it can be cited as evidence in a Task
  comment and re-run by a reviewer (the loop's "replay the red and name the wrong side" becomes "cite the command").
- Stable ids an agent can paste into the next command; each answer ends with the next useful commands.
- Errors say what to do, as `flow story run`'s `UnknownStory` fix line does.
- Guardrails against wasted calls: refuse ambiguous references with the candidates listed; never print a whole cut
  when a path was asked.
- Measured: the planted faults in `tests/faults.ts` are a ready evaluation set. An agent gets a fault with and without
  the debugger; time and tokens to the named root cause decide which commands stay.
- The loop adopts it: builders and reviewers cite debug commands for every red they reason about.

## Prior art to explore

- Debuggers: gdb and lldb (breakpoints, watchpoints, scripting), rr (record and reverse execution), Pernosco
  (omniscient debugging, dataflow "where did this value come from"), UndoDB, Replay.io (time travel for the web),
  omniscient debuggers such as TOD.
- Asking why: the Whyline (Amy Ko's "why did" and "why didn't" questions over a recorded run), provenance and
  causality tracking.
- Narrowing a failure: delta debugging (Zeller) and test-case shrinking (Hypothesis, fast-check), `git bisect run`
  with a debug predicate across commits.
- State-machine and event tools: Redux DevTools and the Elm debugger (time travel over pure updates), Stately's
  inspector for XState, Temporal's event-history replay, the TLA+ TLC trace explorer.
- Effect: its tracer and spans, `Effect.withSpan`, OpenTelemetry export, for the host side.
- Interfaces: the Debug Adapter Protocol and Chrome DevTools Protocol (for a later UI or editor), and agent-computer
  interface research (SWE-agent's ACI: concise output, guarded commands, feedback per call) for the command design.

## A UI later

Optional, for humans and demos: the same recordings and JSON drive a graph view with the run laid over it, timelines
of lanes and tabs, run diffs, and an editor adapter through the Debug Adapter Protocol. Nothing in the CLI is shaped
for it.

## Open, for the design lead and the user

- **The command** [decided: user 2026-11-25] "I would want it to be called debug, not trace, because this is a new
  system": a sixth CLI command, `flow debug`, beside @plan.CommandLine's `check`, `explain`, `graph`, `story` and
  `trace`. Whether it later supersedes `trace` or `story run`, reuses what they are built on, or coexists as a tool
  not needed on every run is for the design lead to propose. The Plan change goes through @plan.Pending when this
  proposal is accepted. Why: a new system with its own job. Reverse: subcommands under `trace`.
- **When** [decided: user 2026-11-25] "We will build this after host A is complete": the next slice after Host A
  (@task.V3.T135); its design lead starts when the 5-hour usage window allows. Why: Host A builds the publication,
  edge and store events the journal records. Reverse: the first Task of P5.
- @task.V3.T154 cuts internal names from CLI output for readers; the debugger needs them. A debug view keeps them,
  the default views stay clean.
- The recording format and its cost; whether recording is always on in tests or opt-in.
- The predicate language: as small as answers need, or an existing one (jq paths, JSONPath).
- Where it lands: an Epic phase or Tasks, and which first (record, at, diff, why, until first is the obvious cut).
- Live runs: attaching to a dev Runtime through the inspector sink (@plan.Inspection.O3) and saving a dev session as a
  Story.

## Build or integrate: questions the user asked (2026-11-25)

The design lead answers each with evidence (sources read, a spike where cheap) and a recommendation; none is decided.

### Q1. How hard is it to build? [open: 2026-11-25]

The size of each part, in Flow's terms: the journal recorder in the host, replay in Node, the reference and predicate
language, each v1 command, the evaluation on planted faults. Which parts are small because the core is pure and
deterministic, and which are large (the host's recorded decisions, `why` and `why-not`, shrinking).

### Q2. What existing tooling can we integrate instead of building? [open: 2026-11-25]

Leads to check, not conclusions: storing the journal as JSONL or Parquet and querying it with DuckDB, SQLite or jq,
so the narrowing commands are thin queries over a standard engine; OpenTelemetry spans from Effect's tracer for the
host side, read by existing trace tools; fast-check's shrinking for `shrink`; `git bisect run` for regressions across
commits. For each: what it saves, what it costs (a dependency, a format, output agents can't narrow), and whether it
keeps the package self-contained.

### Q3. Should it integrate with existing JavaScript debuggers? [open: 2026-11-25]

Node's inspector and the Chrome DevTools Protocol, V8 breakpoints in user actions and guards, editor debuggers through
source maps, Replay.io's recordings. Where a turn-level debugger and a line-level JavaScript debugger meet: for
example, a `debug` step that opens the JavaScript debugger at the action a turn ran, replayed from the journal.

### Q4. Is there language-agnostic debugging tooling we could plug into? [open: 2026-11-25]

The Debug Adapter Protocol (one adapter, every editor and some agent harnesses), the Chrome DevTools Protocol,
OpenTelemetry and its trace viewers, rr's and Pernosco's model as a design reference (rr itself records native
processes, not a Flow run), Model Context Protocol servers as the agent-facing surface. For each: whether an agent
gets narrowed answers through it, or only humans gain.
