---
proposal agent-debugger
status merged user 2026-11-25 [@proposal.agent-debugger-r2]
    proposed 2026-11-25
description Proposed design for flow debug: an input journal replayed through the core, seven v1 commands, a spike gated on ten planted faults, Q1-Q4 answered, Q5-Q9 for the user.
---
# An agent-first debugger for Flow runs (proposed)

**Bottom line:** build `flow debug` as seven one-shot commands (`record`, `at`, `diff`, `why`, `follow`, `until`,
`check`) over a JSONL input journal that the driver and the edge append to, replayed through the pure core in Node;
first a one-run spike (`record`, `at`, `diff`, a crude `why`) measured on ten planted faults, the same agent with and
without it, and the full build only if the spike cuts tokens or time to the right root cause. Integrate almost
nothing: the journal is plain JSONL (jq and DuckDB read it for free), `check` speaks `git bisect run`'s exit codes, and
DAP, CDP, MCP and OpenTelemetry wait for a later UI. Everything below is proposed; the decided items are tagged.

**Why now:** the test system checks behaviour well (the graph, Stories that run it, run rules, planted faults), but
nothing lets anyone look inside a run while working. `flow trace` prints a flat timeline; `flow story run` prints
checkpoints; `inspect(runtime)` returns one cut. Builders and reviewers find the wrong side of a red, and the owner of
a state, by reading code and guessing (Host A's ownership questions on 2026-11-25 were settled by hand-written traces
and a blind sidecar reading Specs). That makes each slice slow, and it will make the later optimisation work slow:
cutting and reshaping the graph's lifecycle needs to see where state and time go.

**Why Flow can afford a real one:** the core is pure, synchronous and deterministic; a turn is (state, input) to
(state, effects); ids come from the runtime's mint; a Story replays exactly. Recording every input gives full reverse
execution without instrumentation, the thing rr and Pernosco work hard to get. rr records syscall results, signals
and scheduling points and replays the rest, at under 2x recording slowdown on most of its paper's workloads
([rr paper, Tables 1-2](https://ar5iv.labs.arxiv.org/html/1705.05937)); Flow's core has exactly two
nondeterministic inputs per turn, the `Input` and `env.now` (code:packages/flow-state-v3/src/core/tx.ts#Env), plus
the session seed once per open.

**Read first:** code:packages/flow-state-v3/src/host/driver.ts#drainInbox (the one place an input enters `step`),
code:packages/flow-state-v3/src/host/edge.ts (the edge's one `step` over
code:packages/flow-state-v3/src/host/edge-table.ts#transition), code:packages/flow-state-v3/src/host/trace.ts,
code:packages/flow-state-v3/tests/faults.ts, @plan.CommandLine, @plan.Inspection.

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
- Impure user code (an action reading `Date.now()` or `Math.random()`) makes a replay diverge; a digest per turn
  turns that into a finding ("nondeterminism at turn N, in action X").
- A journal replays only against the build that made it, so it carries the app build's id.

v1 may start with Stories, but it is built on the journal format, with Stories as its first producer; a v1 that reads
a Story's Runtime directly would lock the debugger to fakes.

## 1. The journal (proposed)

### What a line records

One JSONL file per run. A header line, then one line per event in the order the host saw it. `seq` is the run-wide
sequence the trace already stamps, so a journal line and a trace line share a number.

```jsonc
// header: the format, the build it replays against, and where it came from
{"journal":1,"flow":"3.0.0-dev","build":"5e1b09c3","app":"transfers","source":"story",
 "story":"transfers/deposit-reloaded","rules":["WriteLanes I6", "WriteAhead I17"]}
// an open of a tab: its seed (the mint's), its page at the start
{"seq":1,"tab":"main","open":1,"k":"open","seed":"main:1","hidden":false}
// a core input, exactly as drainInbox hands it to step, with env.now, and the turn's output digest
{"seq":7,"tab":"main","open":1,"k":"in","now":1000,"in":{"_tag":"Send","actor":{"machine":"ChequeDeposit",
 "name":"dep-1"},"tag":"Send","payload":{"parts":3}},"out":"9c2f41aa"}
// a host decision the core never sees: a capture asked while mail was owed waits for the slice end
{"seq":19,"tab":"main","open":1,"k":"wait","in":"Capture","owed":2}
// an edge step: the occasion, the page, the phase before and after, the row that fired
{"seq":20,"tab":"main","open":1,"k":"edge","occasion":{"_tag":"AcceptLater"},"hidden":false,"now":1000,
 "from":"Out","to":"Out","row":"AcceptLater.Out.shown","issued":false}
// an Owner's task record (code:packages/flow-state-v3/src/host/owners/owners.ts), as the trace has it
{"seq":23,"tab":"main","open":1,"k":"task","owner":"edge","task":3,"key":"capture","phase":"Started"}
// a Story step boundary, so answers can name the Story step a turn came from (Story journals only)
{"seq":30,"tab":"main","open":1,"k":"step","index":4,"text":"reload main"}
```

- **Inputs** (`k:"in"`): the `Input` and `env.now` per turn. Values are encoded with the one codec
  (@plan.Inspection: "one codec carries every value that crosses a process or storage boundary"); a `Settled` value
  is encoded by its contract's Schema. A value with no encoded form is written as `{"unencodable":"<reason>"}`, and
  replay stops at that turn with that finding, never guesses.
- **Host decisions** (`open`, `wait`, `edge`, `task`): what the driver, the edge and the Owners decided. The edge
  table is pure (`transition(phase, occasion, page)`), so `check` re-runs it on the recorded occasions and pages and
  reports a row whose recorded result differs, as it does for the core. The driver's ordering is the journal's order.
- **The row id**: an edge row is `<Occasion>.<Phase>[.<branch>]`, the cell of
  code:packages/flow-state-v3/src/host/edge-table.ts#transition, with the branch named where a cell tests `hidden`
  or a due time. The table names its branches in a small lookup beside it (one owner, the table).
- **Digest per turn** (`out`): a 32-bit FNV-1a over the turn's evidence records' encoded text and the effects' tags.
  Replay compares it: the first mismatch is "nondeterminism at @N" (impure user code) or, across builds, "behaviour
  changed at @N". State is never written; replay derives it. A whole-World hash is computed only on replay, at the
  cut asked for.
- **Not recorded:** the World, the evidence (replay re-derives both), the fakes' internals. A Story journal adds the
  Story's step boundaries (`k:"step"`) only as labels.

### Cost

A turn runs in about 0.2 ms; encoding a small input and a digest is a few microseconds, but that is a guess until the
spike measures it. Proposed budget: recording on costs at most 5% of a turn on the bench's lanes tier
(`nub run bench --only <id> --dev`), or it is off by default outside Stories. A Story journal is tens of KB (one line
per input; a `Boot` line carries the loaded records). Sweeps and stress runs hold the journal in memory only and
write it when a rule breaches.

### Versioning

`journal` is the format version; a reader refuses a newer one with the fix ("upgrade flow"). `build` is a digest of
the compiled Model bytes (@plan.Inspection: Model bytes through the codec) plus the package version: it changes when a
machine or the runtime changes, not when an action's body changes. Replay against another build is refused by default
(exit 125, so `git bisect run` skips it) and allowed with `--any-build`, where the first digest mismatch is reported
as a behaviour change, not a fault. That is how `check` runs an old journal against new code.

### How each source produces one

| Source          | Who writes                                                                                   | Where                                     |
| --------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------- |
| A Story run     | the run installs a journal sink on the host (an option beside `admit`); always on, in memory | written by `flow debug record`, or on red |
| A test red      | the Story test helper writes the journal of a run whose expectation or run rule failed       | `.flow/runs/<run>.jsonl`, printed in red  |
| A generated run | the same, from the seed's Story                                                              | on red only                               |
| A dev app       | the dev host's inspector sink appends lines; the page exports a file                         | after v1                                  |
| An e2e run      | the same recorder in the browser; the test downloads the file on failure                     | with the example apps                     |

A run id is the first 8 hex of the journal's digest (`7c41e2a0`); a Story id is accepted where it names one recorded
run.

## 2. References and predicates (proposed)

### References

An agent names a thing by its domain kind and name, the names the trace and the Specs already use, never a record
key. Every answer prints references in this form, so they paste into the next command.

| Kind       | Form                                                         | Example                             |
| ---------- | ------------------------------------------------------------ | ----------------------------------- |
| step       | `@<seq>`, or a checkpoint name                               | `@48`, `resumed`                    |
| actor      | `<Machine>/<name>`                                           | `ChequeDeposit/dep-1`               |
| lane       | `<actor>.<operation>[<key>]`                                 | `ChequeDeposit/dep-1.depositCheque` |
| Attempt    | `<operation>#<n>` (run-local, @task.V3.T154's `pay #1` form) | `depositCheque#2`                   |
| entry      | `entry:<domain>.<entry>[<key>]`                              | `entry:bank.accounts["acc-1"]`      |
| tab        | `<name>:<open>`                                              | `main:2`                            |
| batch      | `batch:<n>` (run-local)                                      | `batch:4`                           |
| timer      | `<actor>.<schedule>[<key>]`                                  | `Customer/me.remind["bill-3"]`      |
| owed       | `owed:<Attempt>`                                             | `owed:depositCheque#1`              |
| edge row   | `edge:<Occasion>.<Phase>[.<branch>]`                         | `edge:AcceptLater.Out.shown`        |
| run rule   | `rule:<Spec> <id>`                                           | `rule:WriteLanes I6`                |
| Owner task | `<owner>#<n>`                                                | `edge#3`                            |

The minted id (`att-0000…6d61696e3a31-1`) is accepted too and printed only in `--format json`. A reference that
matches several things is refused with the candidates, at most five, and the narrowing flag.

### Predicates

The smallest language that answers the questions in section 3: comparisons over references, joined by `and`.

```text
predicate := clause ("and" clause)*
clause    := path op value | path            # a bare path: it exists
path      := reference ("." field)*          # fields are the cut's domain fields, listed by `at`
op        := "=" | "!=" | "<" | ">" | "in"
value     := number | word | "[" word ("," word)* "]"
```

Built-in paths beside references: `input` (the turn's input tag), `mail(<actor>)` (owed mail count), `edge` (the edge
phase), `breach` (any run rule breached at this step), `breach:<rule>`. Examples: `input = Capture and mail(any) > 0`;
`ChequeDeposit/dep-1.state = Unsure`; `depositCheque#2`; `breach:WriteLanes I6`.

Why not jq or JSONPath: they query the raw JSON shape, which is the internal wiring (record keys, maps of maps) an
agent should not learn, and their answers are as large as the slice they select. Anything the grammar can't say is
still one pipe away: `--format json | jq`. Size: a parser and evaluator of about 150 lines.

## 3. The v1 command set (proposed)

Every command: answer first; at most 20 lines by default (`--limit N`); `--format json` with the CLI's one envelope
(@plan.CommandLine.O3); a last `next:` line with the useful follow-ups, run id filled in; stateless and deterministic,
so a command line is citable evidence. Output keeps internal names (Attempt numbers, owners, rows, record kinds)
that @task.V3.T154 cuts from the default views; redaction of sensitive values still applies (@plan.Inspection.O5).
The outputs below are designs, not runs.

### `flow debug record <story|seed|file>`

Runs a Story (or a generated seed) once and writes its journal, or validates and indexes a journal file.
Example question: "which run rule breaks, and where first?"

```text
$ flow debug record transfers/deposit-reloaded
run 7c41e2a0  transfers/deposit-reloaded  build 5e1b09c3  64 turns  2 opens  checkpoints: reloaded @46, resumed @55
breach rule:WriteLanes I6 first at @48 (1 breach)
next: flow debug why 7c41e2a0 breach:WriteLanes I6 | flow debug at 7c41e2a0 @48
```

Narrows: one line of verdict instead of a 150-line trace; the first breach's step is the place to start.

### `flow debug at <run> <step> [ref…]`

The cut at a step: with no reference, one line per actor and the edge; with references, only those.
Example question (Host A): "who owns the capture task when the page hides?"

```text
$ flow debug at 7c41e2a0 @20 edge edge#3
@20 edge Out: 1 batch flying (batch:2, tickets t4), waiting marked, due @1500
edge#3 capture, owner edge, Started @19, not ended
next: flow debug follow 7c41e2a0 edge#3
```

Narrows: the agent asks for the two things it needs; a cut with 40 actors prints 2 lines.

### `flow debug diff <run> <a> <b> [ref…]`

Only what changed between two steps, by reference and field.
Example question: "what did the reload change about the deposit?"

```text
$ flow debug diff 7c41e2a0 reloaded resumed ChequeDeposit/dep-1
ChequeDeposit/dep-1: 3 changes @46..@55
  state Unsure -> Sending                                    @48 Send Resume
  lane depositCheque head depositCheque#1 -> depositCheque#2  @48 Send Resume   (minted, retry member)
  owed depositCheque#1 Unknown Restored -> delivered          @47 Tick
next: flow debug why 7c41e2a0 depositCheque#2
```

Narrows: changes only, each with the turn that made it.

### `flow debug why <run> <ref> [--at <step>]`

The chain of turns that produced a value or a thing, back to the outside inputs, at most 8 links. v1 attributes a
change to the turn that made it and that turn's evidence (its alternative, members, mints, lane facts); Spec rules are
named where the evidence kind maps to one. Like Pernosco's dataflow, a chain stops at an outside input (Pernosco stops
at "an immediate value, I/O, or arithmetic", per O'Callahan's 2019 post in the notes),
and a write that set the same value is shown, not skipped.
Example question (fault `resend-new-id`): "why does the resend carry a new Attempt id?"

```text
$ flow debug why 7c41e2a0 depositCheque#2
depositCheque#2 minted @48 by a retry of lane ChequeDeposit/dep-1.depositCheque; its head was depositCheque#1
  @48 in Send ChequeDeposit/dep-1 Resume   turn Unsure -> Sending, member retry depositCheque   Story step 5
  @47 in Tick                              owed depositCheque#1 delivered Unknown Restored
  @44 in Boot (3 records)                  lane restored, head depositCheque#1 Unsure            Story step 4 reload
  @31 in Settled depositCheque#1 Success   part 1 landed
rule:WriteLanes I6 says a re-send keeps its head's id: breached here
next: flow debug diff 7c41e2a0 @47 @48 ChequeDeposit/dep-1.depositCheque
```

Narrows: the agent learns the turn (@48), the member (`retry`) and the rule, so it reads one module, not the core.

### `flow debug follow <run> <ref>`

One thing from birth to end: an Attempt, a lane, an entry, a timer, a tab, a batch or an Owner task. One line per
event of that thing; past the limit it prints the count left and the `--from`/`--to` flags.
Example question (fault `armon-keeps-deadline`): "when was the reminder armed, paused and fired?"

```text
$ flow debug follow 3a90c7e1 Customer/me.remind["bill-3"]
Customer/me.remind["bill-3"]: armed @12 due 86400000, re-armed @30 due 86400000 (kept), fired @41
  @12 in Send Customer/me Load       armed, due 86400000
  @30 in Send Customer/me Snooze     armOn: re-armed, due unchanged 86400000
  @41 in Tick                        fired, mail Remind queued
next: flow debug why 3a90c7e1 Customer/me.remind["bill-3"] --at @30
```

Narrows: replaces grepping a flat trace for an id; @task.V3.T154 and @plan.CommandLine.O4's `--actor`/`--attempt`
trace queries are this command.

### `flow debug until <run> <predicate> [--from <step>]`

The first step where the predicate holds, with the turn that made it hold.
Example question (Host A): "why did a capture happen while mail was owed?"

```text
$ flow debug until 9b12f0d4 'input = Capture and mail(any) > 0'
@37 Capture asked while 2 mail owed (Customer/me): the driver waited; it ran @39 after the mail
  @36 in Send Customer/me Pay          queued 2 mail to Customer/me
  @37 wait Capture owed 2
  @39 in Capture (tickets t6)          mail 0
next: flow debug at 9b12f0d4 @37 Customer/me
```

Narrows: a watchpoint over the run, answered once; run rules are watchpoints through `breach:<rule>`.

### `flow debug check <run|file> [--rule <rule>] [--any-build]`

Replays the journal and checks it: every turn's digest, every edge row, every run rule the header lists. Prints the
first finding only. Exit 0 clean, 1 a finding, 125 cannot replay (another build without `--any-build`, an unencodable
value) so `git bisect run flow debug check old.jsonl --any-build` finds the commit that changed a recorded behaviour.

```text
$ flow debug check 7c41e2a0 --any-build
behaviour changed at @48: digest 4b0e19c2, recorded 9c2f41aa; first different evidence: minted depositCheque#2
next: flow debug why 7c41e2a0 depositCheque#2
```

### Deferred past v1 (proposed)

`why-not` (needs @task.V3.T154's reachability and producer walk: "this event has no edge from the state the actor was
in", the Whyline's "predicate that evaluated false"), `fork`, `compare`, `shrink` (section 5, Q2), and the cost
profile. Each comes back only if the evaluation shows a question v1 can't answer in three calls.

### Before and after: one red

The planted fault `resend-new-id` (code:packages/flow-state-v3/tests/faults.ts, rule WriteLanes I6) turns
`src/host/lanes.test.ts` red.

Today (a typical builder's sequence, about 10 calls; tokens to be measured by the evaluation):

```bash
nub run test src/host/lanes.test.ts        # the red: an expectation on the Attempt id, ~40 lines
flow trace transfers/deposit-reloaded      # the whole timeline, ~150 lines; ids like att-000…6d61696e3a31-2
grep -n "minted" <(flow trace transfers/deposit-reloaded)   # two mints; which turn, which member?
# reads src/core/lanes.ts, lane-moves.ts, cells.ts to find who mints on a retry (~1200 lines)
# writes a probe test with console.log of the lane's head before and after the Resume turn, runs it
# names lane-moves.ts's resend branch
```

With `flow debug` (three calls, about 15 lines in context):

```bash
flow debug record transfers/deposit-reloaded       # breach WriteLanes I6 first at @48
flow debug why 7c41e2a0 breach:WriteLanes I6        # minted @48 by a retry member; head was depositCheque#1
flow debug diff 7c41e2a0 @47 @48 ChequeDeposit/dep-1.depositCheque   # head id changed on the retry
# reads only the retry branch of lane-moves.ts; the Task comment cites the three commands
```

## 4. `debug`, `trace` and `story run` (proposed)

- **Coexist; reuse.** `story run` (what a run did, for people) and `trace` (the timeline, for people) stay. `debug`
  reuses the trace's sequence numbers and its text for evidence (code:packages/flow-state-v3/src/host/trace.ts),
  and the Story runner to produce journals. `trace` becomes a projection of the journal later (replay, then print),
  so one recording serves both.
- **Absorbs** @plan.CommandLine.O4's trace queries (`--actor`, `--attempt`, issues view) into `follow` and `at`,
  and the folded `explain --trace` (@task.V3.T154 comments) into `why`: one system answers questions about a run.
- **A Plan conflict:** @plan.CommandLine.O1 says "there is no diff, trace diff or search command" (OD55), and O3's
  usage failures exit 2, which `git bisect run` reads as bad. `debug diff`, `debug until` and `check`'s exit 125
  change both; the change goes through @plan.Pending with the user's answer to Q7.
- **Names:** default views cut internal names (@proposal.graph-explain-requirements Q1); `debug` keeps them, run-local
  and short (`depositCheque#2`, `edge#3`, `batch:4`), with minted ids in JSON only. One renderer of references,
  shared with T154's `pay #1` form.

## 5. Build or integrate: the user's questions (2026-11-25)

### Q1. How hard is it to build? [open: 2026-11-25; recommend: about three slices, spike first]

Small where the core is pure; large where it needs the host's decisions or knowledge of what could have happened.
Sizes are proposed estimates in production lines plus tests, to be corrected by the spike.

| Part                                                                | Size         | Why                                                                                                                 |
| ------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------- |
| Journal sink: driver `drainInbox`, edge `step`, Owners, opens       | ~300, small  | three call sites already single; the codec exists                                                                   |
| Edge row ids (the table's branch lookup)                            | ~60, small   | one table, one owner                                                                                                |
| Replay in Node: inputs into `step` with the recorded `now` and seed | ~150, small  | the core is pure; this is the Story runner minus the fakes                                                          |
| Cut projection at a step                                            | ~200, small  | `inspect(runtime)`'s projection over a replayed World                                                               |
| References and predicates                                           | ~350, medium | resolving run-local names to minted ids both ways                                                                   |
| `record`, `at`, `diff`, `follow`, `until`, `check`                  | ~600, medium | thin over replay and the cut                                                                                        |
| `why`, evidence-level                                               | ~300, medium | change per turn by reference, attributed to the turn's evidence                                                     |
| `why`, writer-level (which module wrote a field)                    | ~250, large  | tags in the tx's writers (`put`, `putLane`, …) in the hot path; measured                                            |
| Run rules as watchpoints                                            | ~150, medium | rules return text, not a step (code:packages/flow-state-v3/tests/rules/rules.ts#Rule); they need the step they cite |
| `why-not`                                                           | ~400, large  | needs T154's producer walk plus the run; the Whyline needed static analysis too                                     |
| `shrink`                                                            | ~250, medium | ddmin over Story steps (Q2), each try one Story run                                                                 |
| Dev-app and e2e producers                                           | ~300, medium | the inspector sink (@plan.Inspection.O3) and a browser export                                                       |
| The evaluation harness                                              | ~250 + runs  | plants a fault, runs two agents, scores against the fault's rule and file                                           |

v1 (the seven commands, evidence-level `why`, watchpoints) is about 2,000 lines: two slices. `why-not`, `shrink`,
`fork`, `compare` and the live producers are a third.

### Q2. What existing tooling can we integrate instead of building? [open: 2026-11-25; recommend: JSONL, exit codes]

| Tool                                                                                         | Saves                             | Costs                                                                           | Narrowed answers for agents?                          | Self-contained?    |
| -------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------ |
| JSONL journal, read by jq or DuckDB                                                          | ad-hoc queries for humans, free   | nothing: it is the format                                                       | only as the `--format json` escape hatch              | yes                |
| SQLite via `node:sqlite` (built in; ran on Node 24.21 here)                                  | an index for large journals       | Node-only; SQL over internal shapes                                             | no: the narrowing is replay and references, not query | yes, no dependency |
| DuckDB                                                                                       | columnar scans of many runs       | a native dependency                                                             | no                                                    | no                 |
| OpenTelemetry from Effect's tracer (`effect/observability` OtlpTracer ships in effect 4.1.4) | host timing in Jaeger and friends | spans for fibers, not turns                                                     | no; humans gain, for the cost profile                 | yes (in effect)    |
| fast-check shrinking                                                                         | shrinking of values it generated  | not a dependency of the package; no public API found to shrink a given sequence | n/a                                                   | no                 |
| ddmin (Zeller) over Story steps, written here                                                | a 1-minimal failing Story         | ~250 lines                                                                      | yes: the smallest Story is the narrowest answer       | yes                |
| `git bisect run` with `debug check`                                                          | regression search across commits  | the exit-code contract (0, 1, 125)                                              | yes: one commit                                       | yes                |

Shrinking works on Story steps, not journal lines: a journal's answers are bound to minted call ids, so dropping an
input leaves an answer to a call never made. A real app's journal is shrunk after it is saved as a Story (deferred).
Recommend: v1 integrates JSONL and `git bisect run`'s exit codes; a query engine waits until journals outgrow memory.

### Q3. Should it integrate with existing JavaScript debuggers? [open: 2026-11-25; recommend: a replay script, not CDP]

They meet at one point: a turn runs user actions and guards, and a line-level question ("why did this guard return
false") needs a JavaScript debugger at that turn. Driving Node's inspector or CDP from `debug` costs a stateful session
and many calls per question, the opposite of one-shot, and only humans step through frames well. Recommend:
`flow debug at <run> @N --script` writes a 20-line TypeScript file that replays the journal to @N-1 and runs turn N
after a `debugger` statement; any debugger (VS Code, `node --inspect-brk`, Chrome) opens it with source maps, and Flow
integrates with none. Replay.io records a browser; for e2e runs the journal covers Flow and Replay.io the app's own DOM
code; no integration.

### Q4. Is there language-agnostic debugging tooling we could plug into? [open: 2026-11-25; recommend: none in v1]

- **Debug Adapter Protocol:** one adapter, every editor; it has step-back and reverse-continue capabilities, so turns
  could map to steps. Stateful sessions and frame-and-variable views: humans gain; agents get no narrowed answers.
  For the later UI.
- **Chrome DevTools Protocol:** the same, for the browser; see Q3.
- **OpenTelemetry:** host spans for humans and for the cost profile; see Q2.
- **rr and Pernosco:** a design reference, adopted: record only what is nondeterministic, replay the rest; a dataflow
  answer stops at an outside input and shows idempotent writes. rr itself records native processes, not a Flow run.
- **MCP:** a server over the same commands would load its tool schemas into every request of a session; agents here
  already have a shell, and a CLI line is citable and re-runnable by a reviewer. A thin MCP wrapper generated from
  the command table is cheap later, for a harness without a shell.

## 6. Proof it helps: spike, then evaluation (proposed plan)

1. **Spike (one builder run, in a worktree, thrown away):** a journal hook of a few lines in `drainInbox` and the
   edge's `step`; `record`, `at`, `diff` and an evidence-level `why` in the package's `prototypes/`, over Story runs
   only; plain text output. Measure the recording cost on the bench (budget: at most 5% of a turn).
2. **Evaluation set:** ten planted faults from code:packages/flow-state-v3/tests/faults.ts across areas, each with the
   red its own tests give: `resend-new-id`, `refused-acknowledgement-sent`, `kept-redelivered`, `retry-not-owed`,
   `ending-heard-twice`, `turn-published-twice`, `disposal-resends-held`, `armon-keeps-deadline`,
   `exit-keeps-schedules`, and one from `host-faults.ts` on the edge.
3. **Protocol:** the same model and brief per fault, two arms: A with today's tools (tests, `flow trace`,
   `flow story run`, code), B with A plus the spike and a 15-line usage card. The agent gets the red only and must
   name the faulty file and the Spec rule. One run per arm per fault first (20 runs), a second round only if the
   difference is within noise. Measured per run: wall time, tokens (session usage), tool calls, and whether the named
   file and rule match the fault's `edits` and `rule` (scored mechanically).
4. **Gate:** build v1 if arm B names the right root cause at least as often as A and cuts median tokens or time by at
   least 30%. Otherwise keep only the commands that preceded correct answers in B's command logs, or stop.
5. **Cost:** about 20 agent runs of tens of thousands of tokens each; scheduled inside a usage window.

## Open, for the design lead and the user

- **The command** [decided: user 2026-11-25] "I would want it to be called debug, not trace, because this is a new
  system": a sixth CLI command, `flow debug`, beside @plan.CommandLine's `check`, `explain`, `graph`, `story` and
  `trace`. Whether it later supersedes `trace` or `story run`, reuses what they are built on, or coexists as a tool
  not needed on every run is for the design lead to propose (section 4). The Plan change goes through @plan.Pending
  when this proposal is accepted. Why: a new system with its own job. Reverse: subcommands under `trace`.
- **When** [decided: user 2026-11-25] "We will build this after host A is complete": the next slice after Host A
  (@task.V3.T135); its design lead starts when the 5-hour usage window allows. Why: Host A builds the publication,
  edge and store events the journal records. Reverse: the first Task of P5.
- **Narrow, never dump** [decided: user 2026-11-25] "it needs to actually make the agents productive, and we do not
  want to dump too much context into them at all points ... get tooling which will narrow down exactly the thing that
  we want instead of just dumping raw logs entirely into context". The recording may hold the whole run, as rr's does;
  an agent never reads it raw. Every command is a narrowing step that takes a question and returns only what answers
  it, so the agent controls how much enters its context, one call at a time. A command that can only answer by
  printing a large slice is redesigned, not shipped. Why: raw logs cost context and attention, and agents then guess.
  Reverse: a raw export command for tools, never for agents.
- Live runs: attaching to a dev Runtime through the inspector sink (@plan.Inspection.O3) and saving a dev session as a
  Story; after v1.
- Risk: a redacted journal (dev or production, @plan.Inspection.O5) replays only until a turn reads a redacted value;
  replay reports that turn, never fills in a value.
- Risk: run rules live in `tests/rules/` and return text; watchpoints need each breach to carry the step it cites,
  and `flow.config.ts` to name the rules a journal checks, so `src/` never imports `tests/`.

## Questions for the user (round 1)

**Q5. Where recording happens and when it is on** [decided: user 2026-11-25] The runtime, not Stories, is the
intake, and any run can be recorded on demand ("why do we need to do story first, it should be runtime intake no? and
why only when a test fails? ... a scenarios maybe temporary that would be written specifically to do debugging"):

- The recorder is a journal sink in the Runtime's host (the driver's inbox, the edge's `step`, the Owners), so any
  run that boots a Runtime writes a journal: a Story on fakes, a dev app in the browser or Node, a plain script that
  builds a runtime and sends events, an end-to-end run. Nothing in the journal or the commands knows about Stories;
  Stories are only the first producer.
- Recording is a Runtime option: on in debug and dev runs, off by default in production.
- `flow debug record <target>` runs anything with recording on: a registered Story, a test, or a scratch scenario.
- Scratch scenarios: an agent probing a question writes a throwaway Story or plain runtime script in a scratch folder
  and records it, with no registration and no fixture rules; a probe that finds a real bug is promoted to a Story with
  expected results.
- The suite keeps a cheap default: it records in memory and writes a journal only for a failing test, whose last line
  names it; any passing test can be re-run under `record`.
- The spike records through this runtime hook from its first commit, with Stories and scratch scripts both as
  producers, so the evaluation tests the real intake.

Why: debugging must reach real runs and ad-hoc probes, not only failing fake-backed tests. Reverse: record only Story
runs, written on a red (the options below). The options as written:

- A. (recommended) A journal sink on the host at `drainInbox`, the edge's `step` and the Owners; always on in Story
  runs, in memory, written by `flow debug record` or on a red; off by default in apps until the dev producer.
  Before: a red prints the expectation; the agent re-runs `flow trace`. After: the red's last line is
  `journal .flow/runs/7c41e2a0.jsonl: flow debug record .flow/runs/7c41e2a0.jsonl`.
- B. Opt-in everywhere (`FLOW_JOURNAL=1`): no cost in plain test runs, but a red seen once in a sweep must be re-run to
  be recorded.
- C. Record the World per turn instead of inputs: no replay needed, but large, and it can't replay a real app.

**Q6. The v1 command set** [open: 2026-11-25; recommend A]

- A. (recommended) `record`, `at`, `diff`, `why` (evidence-level), `follow`, `until`, `check`; `why-not`, `fork`,
  `compare`, `shrink` and the cost profile wait for the evaluation. Added: seven commands. Dropped from the brief's
  ten: three for now.
- B. All ten at once: `why-not` needs @task.V3.T154's walk first, and the evaluation can't tell which command earned
  its place.
- C. The spike's four only (`record`, `at`, `diff`, `why`), more by evidence.

**Q7. `debug` beside `trace` and the CommandLine Plan** [open: 2026-11-25; recommend A]

- A. (recommended) Coexist: `trace` and `story run` stay for people; `debug` absorbs CommandLine O4's trace queries
  and `explain --trace`; O1's "no diff or search command" gains "except under `flow debug`", and `debug check` exits
  125 for "cannot replay". Through @plan.Pending.
  Before: `flow trace transfers/deposit-reloaded --actor ChequeDeposit/dep-1` (O4, unbuilt).
  After: `flow debug follow 7c41e2a0 ChequeDeposit/dep-1`.
- B. `debug` replaces `trace` now: one fewer command, but the people's timeline and T154's clean names go with it.
- C. Keep O4's trace queries too: two ways to ask one question.

**Q8. Spike and evaluation before the build** [open: 2026-11-25; recommend A]

- A. (recommended) Section 6: one spike run, ten faults, two arms, the 30% gate; the slice is planned only after.
- B. Build v1 straight after Host A and evaluate it afterwards: faster to a tool, but no evidence picks the commands.
- C. A smaller evaluation (five faults): cheaper, but one lucky run swings the result.

**Q9. What to integrate** [open: 2026-11-25; recommend A]

- A. (recommended) JSONL, `git bisect run`'s exit codes and a replay script for any JavaScript debugger (`at --script`);
  no DAP, CDP, MCP, OpenTelemetry or query engine in v1.
- B. Add an MCP server over the commands now: usable from harnesses without a shell, at a schema cost in every
  request.
- C. Add `node:sqlite` as the journal index now: no dependency, but no question needs it yet.

## Notes: sidecar findings, verified (2026-11-25)

Four Haiku sidecars researched read-only; each finding used above was re-read at its source.

- rr records syscall results, signals, scheduling, RDTSC and mapped files; record slowdown 1.49x to 1.79x except
  `make` 7.85x; checkpoints by fork in under 10 ms: **accepted**, re-read in the paper (ar5iv 1705.05937). rr's
  `reverse-cont` with watchpoints: **not used**. Pernosco's storage and view limits: **rejected**, no source found.
- Pernosco's dataflow stops at immediates, I/O and arithmetic and shows idempotent writes: **accepted**, re-read in
  O'Callahan's 2019 post (robert.ocallahan.org/2019/11/explaining-dataflow-in-pernosco.html); adopted for `why`.
- Whyline questions generated by static and dynamic analysis; a why-not answer shows the predicate that was false;
  debugging 7.8x faster, 40% more of the task: **accepted**, re-read on cs.cmu.edu/~NatProg/whyline.html. The ICSE
  2008 details and why-not provenance complexity papers: **not used**, not re-read.
- ddmin's 1-minimal guarantee: **accepted** (Zeller and Hildebrandt, TSE 2002); its quadratic worst case:
  **changed** to unverified and left out. fast-check's `replayPath` exists (node_modules/fast-check/lib/fast-check.js
  around line 9470, `.d.ts` line 4056): **accepted, re-read**; "no public API to shrink a given sequence": **changed**
  to "none found", and fast-check is no dependency of the package (its package.json). Hypothesis's choice-sequence
  shrinking: **not used**.
- `git bisect run`: 0 good, 1 to 127 bad except 125 skip, else abort: **accepted**, re-read on git-scm.com; it found
  the exit-2 conflict in Q7.
- SWE-agent: search capped at 50 results with "write a more specific query", observations before the last 5 collapsed,
  ablations on SWE-bench Lite (18.0 full; 12.7 full-file viewer; 10.3 no edit command; 15.0 no linting): **accepted**,
  re-read in arXiv 2405.15793v3, Table 3. Anthropic's tool guide (25,000-token cap in Claude Code, `response_format`,
  actionable errors, truncation that names the narrowing): **accepted**, re-read. MCP-versus-CLI token figures from
  blogs: **rejected** as evidence (no controlled study); only the schema-per-request point is used, as reasoning.
