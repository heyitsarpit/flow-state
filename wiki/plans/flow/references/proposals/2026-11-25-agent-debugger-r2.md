---
proposal agent-debugger-r2
status accepted user 2026-11-25
    proposed 2026-11-25
description flow debug revised: a journal at step entry, an Input codec, six rungs each gated by an evaluation; Q6-Q11.
---
# An agent-first debugger for Flow runs, revision 2 (proposed)

**Bottom line:** build `flow debug` as a serial ladder of six rungs, each adding the fewest commands that answer one
class of question, and each shipped only after a measured evaluation shows agents doing better with it than with the
rung before: (1) `record` + `at`, (2) `why`, (3) `steps` + `find`, (4) `at --diff` and `--follow`, (5) `until`, (6)
`check` over a saved corpus. Underneath is one journal, written where an input enters `step`, holding the inputs,
the clock, the seed and the schedule answers the core cannot re-derive, plus the host facts it cannot re-derive;
replay in Node re-derives the rest. Rung 1 is about 2,500 production lines and 800 test lines; the six rungs together
about 6,100. Everything below is proposed except the tagged decisions; the questions for the user are Q6-Q11.

**Why now:** proposal agent-debugger-review (deleted; text at accf8012d) found the first design right in direction, short on size (no Input codec,
a digest that is no state check, replay needing its own loop) and overbuilt for v1, with an evaluation that handed the
debugger arm the answer. Host A (@task.V3.T135) is being built; the debugger is the slice after it.

**Read first:** proposal agent-debugger (deleted; text at accf8012d) (prior art; its decisions bind this revision),
proposal agent-debugger-review (deleted; text at accf8012d), code:packages/flow-state-v3/src/host/driver.ts#drainInbox,
code:packages/flow-state-v3/src/core/tx.ts#Env, code:packages/flow-state-v3/src/core/input.ts#Input,
code:packages/flow-state-v3/tests/faults.ts#Fault.

## Decisions this revision keeps and adds

Kept from proposal agent-debugger (deleted; text at accf8012d), where their tags live: `flow debug` is its own command; it is built after Host A;
narrow, never dump; the runtime is the intake, any run can be recorded on demand, scratch scenarios included (its Q5).

- **Serial ladder** [decided: user 2026-11-25] "design these features to be built serially where the early commands
  prove to me and you that the agents are actually more productive as a result of it." Each rung adds the fewest
  commands that answer one class of question and ships only after a measured evaluation shows agents doing better
  with it than with the rung before, by a bar and on a fault set stated before the rung is built; a rung that does not
  beat the one before is cut or redesigned, and later rungs wait. Section 4 holds the rungs, bars, fault sets and
  costs. Why: evidence, not the design's confidence, picks each command. Reverse: one spike, then all of v1.

## 1. The journal: one format, written at step entry

### What it records, and why only that

The core's turn is `step(machines, world, input, env)`, and `Env` is `{ now, seed, admit, step }`
(code:packages/flow-state-v3/src/core/tx.ts#Env, built only in `drainInbox`). Of those, four things are not
re-derivable from the journal's earlier lines: the `Input`, `now`, the boot's `seed` (host state, never restored), and
the answers of `env.step`, which runs an Effect Schedule in the host
(code:packages/flow-state-v3/src/host/owners/schedule-steps.ts#makeScheduleSteps; a Schedule that reads the Clock or
Random gives another answer on replay). `admit` freezes values in place and changes no result.

The recorder sits at the one call of `step` in `drainInbox`, after `waits` and after the driver forked its `Serve`.
So the journal holds the inputs in the order the core received them, and replay needs none of the driver's decisions:
the capture waits, the `Serve` loop and the edge's nested `answered` calls are already resolved into that order. The
host facts that no replay can re-derive (Owner tasks and reports, which depend on fiber timing; the edge's occasions
and pages; a Story's step labels; a test's failure) are written beside the inputs, as facts only. Evidence, commands,
worlds and the edge's next phase are never stored: replay derives them (`transition(phase, occasion, page)` is pure).

```jsonc
// header: format, build, where it came from
{"journal":1,"flow":"3.0.0-dev","build":"5e1b09c3","source":"story","target":"transfers/deposit-reloaded"}
// a Runtime opened in a tab: its seed and whether the store persists
{"s":1,"t":"main:1","k":"open","seed":"3f9a…e1","persist":true}
// a core input as step received it; its now; the schedule answers it drew; the digest of its Out
{"s":7,"t":"main:1","k":"in","now":1000,"in":{"_tag":"Send","actor":{"machine":"ChequeDeposit","name":"dep-1"},
 "tag":"Resume","payload":{}},"sched":[{"ms":2000,"out":{"$u":1}}],"d":"9c2f41aa03b7e512"}
// host facts: an edge occasion with its page; an Owner task; a capture held while mail was owed
{"s":19,"t":"main:1","k":"edge","occasion":{"_tag":"Hidden"},"page":{"hidden":true,"now":1000,"interval":250}}
{"s":20,"t":"main:1","k":"task","owner":"edge","task":3,"key":"capture","phase":"Started"}
{"s":21,"t":"main:1","k":"wait","in":"Capture","owed":2}
// labels: a Story step, and the failure a test saw (only on a red)
{"s":30,"t":"main:2","k":"label","text":"step 5: reload main"}
{"s":64,"k":"fail","text":"step 6: the emits of dep-1 were [...], not [...]"}
```

- **The sequence `s`** is the recorder's own counter, one per run across every tab and open. A plain Runtime has no
  trace stamper (the Story run stamps trace sequences in code:packages/flow-state-v3/src/host/testing/run.ts), so a
  run-level recorder is passed to each Runtime it opens, as a Runtime option beside `traced`.
- **One format with the trace.** The trace today is Story-only (code:packages/flow-state-v3/src/host/trace.ts imports
  the Story's steps and the fake store), has no edge record, and stores outputs. The journal stores inputs and host
  facts; the trace becomes a projection of it (replay, then render the evidence with the journal's `s`), proposed for
  rung 4 and checked by rendering every fixture's trace both ways in one test. Until then both exist; neither is
  written from the other.
- **Not recorded:** the World, evidence, commands, the edge's phase, the fakes' internals, run rules.

### The Input codec and its error policy

The canonical codec (code:packages/flow-state-v3/src/core/codec.ts) writes only plain JSON: it refuses a `Map`, an
`Option`, any class instance (`notPlain`), `undefined`, `-0` and non-finite numbers. `Input` carries all of them. The
journal encodes `Input` with one Effect Schema, `InputJson`, in the host, decoded once when a journal is read:

- Tagged variants (`Input`, `CallResult`, `Stored`, `Mark`): `Data.taggedEnum` is `{...fields, _tag}`; as is.
- `ActorId`, `Use`, `Start`, `Ticket`, `TicketId`, `CallId`: plain objects and branded strings; as is.
- `Option` (`Ensure.use`, `Ensure.wiring`, `CleanupFailed.ending`): `Schema.OptionFromNullOr`.
- `Map` (`Stored.Loaded.records`, `Wiring`, `Capture.again`): entry arrays.
- Application values (`Send.payload`, `Create` and `Props` values, the `Settled` value and error, `Progress.value`,
  schedule outputs; `Values` and `unknown` in input.ts): `ValueJson`, below.

`ValueJson` writes plain JSON as the codec does, with three escapes: `{"$u":1}` for `undefined` (a `Props` patch uses
it to return a field to its default), `{"$map":[[k,v],…]}` and `{"$opt":null|v}`. Anything else is decided by one
policy, in this order:

1. **Plain or escapable:** written; replay gives back an equal value.
2. **An error or a tagged class** (`OutcomeFailure`'s inner error, a write's `TimeoutError`, `Data.TaggedError`):
   written as `{"$lossy":{"_tag":…,"message":…, own plain fields}}`; replay gives back a plain object with those
   fields. A contract's mapper that reads only `_tag` and plain fields replays exactly; one that reads more diverges,
   and the digest names that turn as `lossy value at @N`. Write contracts carry mappers, not success or error Schemas
   (code:packages/flow-state-v3/src/contract.ts keeps a Schema only for a persisted read's output), so there is no
   Schema to encode with; Q11 asks whether to add one.
3. **Anything else** (a function, a cycle, a `Date`, a class with no tag): `{"$unencodable":{"path":"$.payload.at",
   "reason":"notPlain"}}`. Replay stops before that turn with that finding and exit 125; it never guesses.

A journal with a lossy or unencodable value says so in its `record` summary, so an agent knows where replay is exact.

### The digest: a state check

Each `in` line carries `d`, a 64-bit hash (two 32-bit FNV-1a lanes, hex) of the step's `Out` as `step` returned it,
before the driver appends `SlowWork` (timing evidence, added after the step in `drainInbox`): the commands' tags and
encoded fields, the evidence's encoded text, and for each actor `touched` names its incarnation's state and memory in
canonical text (memory fields already carry `Canonical` text, so an unchanged field is not walked again). `Touched.All`
hashes every incarnation. Replay recomputes it per turn: the first mismatch is `nondeterminism at @N` on the build that
recorded it (impure user code: an action read `Date.now()`), or `behaviour changed at @N` on another build.

### Replay: its own loop

Replay does not reuse the Story runner. Per tab and open it builds `emptyWorld(persist)` and calls `step` directly
for each `in` line, with `Env` = the line's `now`, the open's `seed`, `admit` as is, and `step` answering from the
line's `sched` tape in order (a tape that runs short or long is a divergence at that turn). Edge lines replay through
`transition` to rebuild the edge's phase at any `s`. `at` and `diff` replay from the start on every call and
`retain` only the worlds they were asked for (a world a step took is spent: code:packages/flow-state-v3/src/core/tx.ts
#retain); no checkpoints. Cost: the largest saved stress Stories reprint to 960 to 3,550 steps (Host A builder 2,
@task.V3.T135 comment of 2026-11-25), about 0.7 s at 0.2 ms a turn; checkpoints wait until a journal measures slower
than 2 s.

### Cost, versions, where it is written

- **Recording budget:** at most 5% of a turn on the bench's lanes tier, measured in rung 1; over budget, the digest is
  written on labelled turns only and replay bisects between them. Off by default in production; on in Story and test
  runs, held in memory and written by `flow debug record` or on a red.
- **Versions:** `journal` is the format; a reader refuses a newer one ("upgrade flow", exit 125). `build` digests the
  compiled Model plus the package version; replay on another build is refused (125) unless `--any-build`.
- **On a red:** the Story test helper writes `.flow/runs/<run>.jsonl` and its failing message ends with
  `journal: flow debug record .flow/runs/7c41e2a0.jsonl`; `flow story run` prints the same line; AGENTS.md's Commands
  gain one line for `flow debug`.
- **Run id:** the first 8 hex of the journal's digest; `last` names the newest in `.flow/runs/`.

### The drift guard

From rung 1, one golden journal per fixture area (transfers first) is saved under `tests/debug/journals/` and
replayed in the normal suite: a runtime change that breaks the format or the replay fails there, with the turn.
Rung 6 turns the same corpus into `check`.

## 2. References (proposed)

Five kinds, the names the trace and the Specs already use, every form shell-safe (no brackets, quotes or spaces:
zsh refuses an unquoted `[` with `no matches found`, which this revision's own commands hit). Every answer prints
references in this form so they paste into the next command; minted ids appear only in `--format json`.

| Kind    | Form                               | Example                             |
| ------- | ---------------------------------- | ----------------------------------- |
| turn    | `@<s>`, or a Story step `step:<n>` | `@48`, `step:5`                     |
| actor   | `<Machine>/<name>`                 | `ChequeDeposit/dep-1`               |
| Attempt | `<operation>#<n>`, run-local       | `depositCheque#2`                   |
| lane    | `<actor>.<operation>[:<key>]`      | `ChequeDeposit/dep-1.depositCheque` |
| entry   | `entry:<domain>.<entry>:<key>`     | `entry:bank.accounts:acc-1`         |

Host facts are named the way they are printed (`edge`, `edge#3` for an Owner task, `edge:Hidden.Out` for a row once
rung 2 names rows) but are not reference kinds an agent must learn. A reference matching several things is refused
with at most five candidates and the narrowing form; a reference matching nothing says what was searched and
suggests `find` (rung 3) or the nearest names.

## 3. Commands, rung by rung (proposed)

Every command: the answer first; at most 20 lines (`--limit N`), and past it `N more: <the flag that narrows>`; the
CLI's JSON envelope with `--format json`; a last `next:` line with the run id filled in; stateless and deterministic,
so a command line is citable evidence. The outputs below are designs, not runs, except where marked as today's.

### Today, for comparison (real)

A red from a run rule is a string, `<Spec id>: <text>` (code:packages/flow-state-v3/tests/rules/rules.ts, for example
`WriteLanes I15: … was delivered … again (evidence 41) with nothing owed`); a Story expectation prints
`step 6: the emits of dep-1 were [...], not [...]` (code:packages/flow-state-v3/src/host/testing/run.ts). The next
thing an agent has is the whole trace, one line per event, `  48 main:2 <record>`, for a Story of 60 to 3,550 steps,
or the transfers golden rows such as `[2, "ending", "transfer", "unknown", "Restored"]`
(code:packages/flow-state-v3/tests/transfers/trace.test.ts). `flow` has `check`, `story` and `trace`; exit 0, 1 for
failed checks, 2 for refusals (code:packages/flow-state-v3/src/host/cli/main.ts).

### Rung 1: `record` and `at`. Where did the run first go wrong, and what stood there?

`flow debug record <story-id | script.ts | test-file -t name | journal.jsonl>` runs the target with recording on (or
indexes a journal) and answers with the verdict and the turns most worth reading first. Suspects are ranked by fixed
signals, highest first: a turn with a `Defect` or a `Stopped` life; the first digest mismatch (journal files only);
the last turn that touched an actor the failure names; a turn whose evidence carries an Unknown or Refused ending, a
report code, or a store refusal; the turn that opened the failing Story step. It prints no Spec id the red did not.

```text
$ flow debug record .flow/runs/7c41e2a0.jsonl
run 7c41e2a0  transfers/deposit-reloaded  64 turns, 2 opens of main  replay exact
failed: step 6: the emits of dep-1 were ["Sent"], not ["Resent"]
Story step 6 "resume main" ran @55..@64
suspects (3 of 5):
  @48 main:2 Send ChequeDeposit/dep-1 Resume  lane depositCheque re-sent; Invoke carries depositCheque#2
  @47 main:2 Tick                             ending Unknown Restored for depositCheque#1
  @44 main:2 Boot, 3 records                  lane depositCheque restored Held
next: flow debug at 7c41e2a0 @48 ChequeDeposit/dep-1 --changed
```

`flow debug at <run> <turn> [ref…] [--changed]`: the cut at a turn. With no reference, one line per actor plus the
edge; with references, only those; `--changed` keeps only what that turn changed, each with its before value.

```text
$ flow debug at 7c41e2a0 @48 ChequeDeposit/dep-1 --changed
@48 main:2 in Send ChequeDeposit/dep-1 Resume  (Story step 5)
ChequeDeposit/dep-1  state Unsure -> Sending
  lane depositCheque  head depositCheque#1 Held -> Sending, retry 0 -> 1
  command Invoke depositCheque, Attempt depositCheque#2   (not the head's id)
  (unchanged, not shown: 4 fields)
next: flow debug at 7c41e2a0 @47 ChequeDeposit/dep-1.depositCheque | flow debug at 7c41e2a0 @48 edge
```

```text
$ flow debug at 9b12f0d4 @20 edge
@20 main:1 edge Out: 1 batch flying (tickets t4), waiting marked, due 1500; page hidden since @19
  task edge#3 capture Started @19, not ended
next: flow debug at 9b12f0d4 @21 edge
```

### Rung 2: `why`. Why is this value what it is, and which code wrote it?

`flow debug why <run> <ref> [--at <turn>]` walks back from a value to the outside inputs, at most 8 links: the turn
that last changed it, that turn's input, and where the input came from (a `Settled` to the turn that minted the call,
a `Tick` to the turn that armed the alarm, a `Boot` to the open and turn that wrote the records, a `Send` stops: it
came from outside). A write that set the same value is shown, not skipped (Pernosco's dataflow rule, prior art).

It names the code function. On replay only, `why` re-runs the one turn that wrote the value with an optional
`Env.probe(field, key)` that `makeTx`'s writers, mints and `command` call when it is set; the probe takes
`new Error().stack` for writes to the asked key and keeps the first frame inside `src/core/` or the user's machine
file. Off, it costs one `undefined` check per write, measured on the bench (budget 1%); recording never sets it.
Host decisions get the same naming through edge rows: `transition` returns a `row` name
(`<Occasion>.<Phase>[.<branch>]`) beside `Stepped`, a change of about 60 lines in
code:packages/flow-state-v3/src/host/edge-table.ts, made by the debugger slice.

```text
$ flow debug why 7c41e2a0 depositCheque#2
depositCheque#2 first appears @48, in the Invoke of lane ChequeDeposit/dep-1.depositCheque written by invoke
(src/core/lane-moves.ts:127); the lane's head at @48 is depositCheque#1
  @48 in Send ChequeDeposit/dep-1 Resume   head depositCheque#1 retry 1; the Invoke carries depositCheque#2
  @47 in Tick                              ending Unknown Restored for depositCheque#1
  @44 in Boot, 3 records from main:1 @31   lane restored Held, head depositCheque#1
  @31 in Settled depositCheque#1 Success   part 1 landed
next: flow debug at 7c41e2a0 @48 ChequeDeposit/dep-1 --changed
```

### Rung 3: `steps` and `find`. Where is the thing I am looking for?

`flow debug steps <run> [ref] [--input <tag>] [--from <turn>]`: one line per turn (turn, tab, input, what it
touched), filtered; the index an agent reads instead of the trace. `flow debug find <run> <text>`: fuzzy resolution of
a name to references, ranked, at most five. Zero results say what was searched and how to widen it.

```text
$ flow debug find 7c41e2a0 deposit
ChequeDeposit/dep-1   actor, 31 turns
ChequeDeposit/dep-1.depositCheque   lane, Attempts depositCheque#1, depositCheque#2
entry:bank.deposits:dep-1   entry, written @33, @50
next: flow debug steps 7c41e2a0 ChequeDeposit/dep-1.depositCheque
```

### Rung 4: `at --diff <turn>` and `at --follow`. What changed between two points; one thing's life

Flags on `at`, not commands: `--diff @46` prints only the fields of the asked references that differ between @46 and
the cut, each with the turn that changed it; `--follow` prints one line per turn that changed the reference, birth to
end, with `--from`/`--to`. They absorb @plan.CommandLine.O4's `--actor` and `--attempt` queries. The trace becomes the
journal's projection in this rung (section 1).

### Rung 5: `until <predicate>`. When did this first hold?

The first turn where a predicate holds, with the turn that made it hold. The grammar is the first design's
(comparisons over references joined by `and`, about 150 lines), plus `changed(ref)`; run rules become watchpoints only
when each breach carries the turn it cites, which needs code:packages/flow-state-v3/tests/rules/rules.ts#Rule to
return turns and `flow.config.ts` to name the rules, so `src/` never imports `tests/`.

### Rung 6: `check <journal | dir>`. Did a change alter recorded behaviour?

Temporal's replayer shape (prior art): replay a corpus of saved journals and fail on the first divergence, so the
drift guard of rung 1 becomes the regression suite. Exit codes for `git bisect run`: 0 every journal replays the same,
1 a divergence (printed first, with turn and first differing evidence), 125 cannot replay (another build without
`--any-build`, a newer format, an unencodable value), 128 the debugger's own failure (usage, I/O, a defect), since
git reads 1 to 127 as bad and anything higher aborts the bisect. @plan.CommandLine.O3 maps those to 2 today; the change
applies to `flow debug check` only and goes through @plan.Pending with Q7.

### Past the ladder (deferred, one line each)

- `at --script`: a replay file that stops before turn N at a `debugger` statement, for any JavaScript debugger.
- skip and fork: replay with one input removed or one answer changed (Redux DevTools' skip, unverified prior art).
- `shrink`: ddmin over Story steps, never journal lines (answers are bound to minted call ids).
- `why-not`: needs @task.V3.T154's producer walk.
- Live producers: the dev host's inspector sink and an e2e browser recorder; the production flight recorder.

## 4. The ladder: order, bars, fault sets and costs (proposed)

### Order by expected value per line

| Rung | Adds                       | Question class                            | Lines       | Why here               |
| ---- | -------------------------- | ----------------------------------------- | ----------- | ---------------------- |
| 1    | `record`, `at`, journal    | where it first went wrong; what was there | 2,500 + 800 | all rungs stand on it  |
| 2    | `why`, probe, edge rows    | why this value; which function wrote it   | 450 + 300   | replaces reading code  |
| 3    | `steps`, `find`            | where the thing is                        | 300 + 200   | cheap; navigation only |
| 4    | `at --diff`, `--follow`    | what changed; one thing's life            | 300 + 200   | `at` twice does some   |
| 5    | `until`, predicates        | when did this first hold                  | 400 + 250   | rare; a new grammar    |
| 6    | `check` corpus, exit codes | did a change alter behaviour              | 250 + 150   | CI and bisect only     |

Rung 1 in detail: recorder at `drainInbox` with host facts and the run counter 250; `InputJson` and `ValueJson` with
the error policy 400; digest 120; journal write, read, header and versions 150; replay loop with the schedule tape
250; references 300; cut projection and `--changed` 250; `record` with suspects 300; `at` 120; CLI wiring, envelope,
limits and `next:` 200; red helper and `story run` line 80; golden journals 100: about 2,500, and tests about 800.
Through rung 3, the review's v1, about 4,550 lines with tests; all six about 6,100.

**Slices:** one slice per rung, built in turn. Rung 1 is a full slice (requirements, build, review; about 40 to 60
reds). Rungs 2 to 6 are small slices. A rung's slice is planned only after the rung before it passed.

### The protocol, the same for every rung

- **Two arms, one model:** Sonnet, one brief. Arm A has the tools of the last rung that passed (rung 1's A: tests,
  `flow trace`, `flow story run`, the code); arm B adds this rung and a usage card of at most 15 lines.
- **The answer key out of reach:** each run works in a fresh copy of the package with the fault applied and committed
  as the only commit (a planted edit left in a working tree shows in `git diff`), with `tests/*faults.ts`,
  `tools/faults/` and `wiki/plans/flow/references/` removed (proposals name faults and their branches; this one does).
  Specs stay, equally for both arms.
- **Rules hidden from both arms:** breach texts in the copy have their Spec ids stripped, the score never asks for a
  rule, and the debugger prints no Spec id the red did not.
- **The task:** the agent gets the red only and must name the faulty file and the function holding the planted edit,
  and propose a fix. Scored mechanically against the fault's `edits` (file and enclosing function); a named cause
  that is wrong is a **false root cause**, counted separately from "no answer".
- **Several runs:** 5 faults x 2 arms x 3 runs = 30 runs per rung, paired by fault, run up to 8 at a time.
- **Measured:** correct root causes, false root causes, tokens to the final answer (session usage), tool calls, wall
  time (secondary: parallel runs share the machine).
- **Transcripts read:** one Haiku reader per transcript returns which commands preceded the answer and where the agent
  went wrong; the evaluation lead (Opus) verifies every false root cause and a third of the rest against the
  transcript itself, and logs each reader result as accepted, changed or rejected.

### Bars, stated before each rung is built

A rung passes when, over its 15 paired runs, arm B (a) names the correct root cause at least as often as arm A, (b)
states no more false root causes than arm A, and (c) either cuts median tokens to a correct answer by at least the
rung's bar or adds at least 3 correct runs. Bars: rung 1, 30% (its fixed cost is largest); rungs 2 to 5, 20%; rung 6
is judged on its own task (below).

**Stop rule:** a rung that misses is not shipped. Its transcripts say why; one redesign round is allowed, evaluated on
a fresh fault set; a second miss cuts the rung, and later rungs wait for the user's call on whether to continue.

### Fault sets, frozen before each rung's build

Selection rule: the red comes from a Runtime run (a Story or a Runtime test, so a journal exists); the edit sits in a
file over 400 lines, or in two files, or away from the red's test folder; the question class is the rung's. No fault
is used twice. Builders' briefs never cite this section, and the evaluation copy removes the proposals, so a builder
does not tune to a set; `resend-new-id`, this proposal's example, is excluded from every set. A Haiku runner
confirms each candidate applies and reds before the set is frozen; a candidate that fails the rule is replaced from
the same area.

- Rung 1: `exit-keeps-schedules` (core/schedules.ts, 526 lines; reds in three folders),
  `hold-skipped-without-reasons` (core/schedule-decision.ts, 551), `restore-binds-default-context`
  (core/incarnations.ts, 395), `publish-ignores-owed-mail` (host/driver.ts, 482), `stopped-runtime-writes`
  (core/life.ts and core/disposal.ts).
- Rung 2: `cancelled-echo-kept` (two files), `restore-drops-refused-marker` (core/schedule-restore.ts, 496),
  `stale-blocks-new` (core/cells.ts, 388), `retry-scoped-by-admission` (core/lane-releases.ts),
  `runtime-disposal-cancels` (two files).
- Rungs 3 to 5: drawn by the rule from the faults left, at each rung's start.
- Rung 6: `mint-not-replayable` (core/tx.ts, 588) and two others, each planted in one commit of a 20-commit range.

Rung 6's task differs: given a corpus and a commit range, find the commit that changed behaviour. Arm A has the
suite and `git bisect` by hand; arm B adds `check`. Bar: the right commit at least as often, in 20% fewer tokens.

### Cost per rung

30 Sonnet runs at an estimated 40,000 to 100,000 tokens each, 1.2 to 3 million tokens; 30 Haiku readers, small; one
Opus lead's verification. About 2 to 3 hours of wall time with 8 runs in parallel, scheduled inside a usage window.
Six rungs at most 18 million tokens; a cut rung stops the spend for the rungs after it.

## 5. `debug` beside `trace`, `story run` and the CommandLine Plan (proposed)

`trace` and `story run` stay for people. `debug` reuses the trace's text for evidence, absorbs O4's trace queries at
rung 4 and the folded `explain --trace` at rung 2. @plan.CommandLine.O1's "no diff, trace diff or search command" and
O3's exit 2 conflict with rungs 4, 3 and 6; each change goes through @plan.Pending when its rung passes, not before.

## Questions for the user (round 2)

The first design's Q6-Q9, restated against this revision, and two new ones. None is decided.

**Q6. The ladder's order and rung 1's contents** [decided: user 2026-11-25] A, "agree, keep scope small and expand only when it makes sense too after proving it". Why: the recommendation, with the serial ladder's proof per rung. Reverse: the other options below.

- A. (recommended) Section 4: `record` + `at`; `why`; `steps` + `find`; `at --diff`/`--follow`; `until`; `check`.
  Before: one v1 of seven commands, gated once. After: six rungs, each gated; the first two answer the two questions
  builders ask most. Added: `steps`, `find`, `--changed`. Dropped from v1: `diff`, `follow` (as commands), `until`,
  `check`.
- B. `why` in rung 1: one evaluation fewer, but rung 1 grows by 750 lines and the evaluation can't tell which command
  earned its place.
- C. Discovery (`steps`, `find`) in rung 1: friendlier first contact, 500 more lines before any evidence.

**Q7. `debug` beside `trace` and the CommandLine Plan** [decided: user 2026-11-25] A, "agree, keep scope small and expand only when it makes sense too after proving it". Why: the recommendation, with the serial ladder's proof per rung. Reverse: the other options below.

- A. (recommended) Coexist (section 5); each Plan change through @plan.Pending only when its rung passes; exit 128 for
  the debugger's own failures under `debug check` only.
  Before: `flow trace transfers/deposit-reloaded --actor ChequeDeposit/dep-1` (O4, unbuilt).
  After: `flow debug at 7c41e2a0 @64 ChequeDeposit/dep-1 --follow`.
- B. `debug` replaces `trace` once the trace is the journal's projection (rung 4): one command fewer; people lose the
  Story-shaped timeline.
- C. Keep O4's trace queries too: two ways to ask one question.

**Q8. How rung 1 proves itself** [decided: user 2026-11-25] A, "agree, keep scope small and expand only when it makes sense too after proving it". Why: the recommendation, with the serial ladder's proof per rung. Reverse: the other options below.

- A. (recommended) A rung 1 prototype first, in `prototypes/` (about 400 lines): the recorder through the runtime hook,
  held in memory, each command re-running its target in-process instead of reading a file, no codec; evaluated by
  section 4's protocol. Production rung 1 (3,300 lines with tests) is built only if it passes. Stories and
  scratch scripts on the test clock are both producers, so the runtime intake is what is tested (the first design's Q5).
- B. Build production rung 1 and evaluate it: no throwaway code, but 3,300 lines at risk on an unproven rung.
- C. Prototype every rung: the same check per rung, but later rungs are small enough to build for real.

**Q9. What to integrate** [decided: user 2026-11-25] A, "agree, keep scope small and expand only when it makes sense too after proving it". Why: the recommendation, with the serial ladder's proof per rung. Reverse: the other options below.

- A. (recommended) JSONL (jq reads it), `git bisect run`'s exit codes at rung 6, nothing else. No MCP: a CLI line is
  citable and re-runnable by a reviewer (schema cost is no longer the reason; deferred tool loading removes it). No
  `node:sqlite`, DAP or OpenTelemetry until a question needs them.
- B. An MCP server over the commands now, for harnesses without a shell.
- C. `node:sqlite` as the journal index now.

**Q10. The evaluation's size and model** [decided: user 2026-11-25] A, "agree, keep scope small and expand only when it makes sense too after proving it". Why: the recommendation, with the serial ladder's proof per rung. Reverse: the other options below.

- A. (recommended) Sonnet, 5 faults x 2 arms x 3 runs per rung, 1.2 to 3 million tokens a rung.
- B. Opus arms: closer to the builders who will use it, about five times the cost.
- C. 3 faults x 2 runs: a third of the cost, but one lucky run decides a rung.

**Q11. Errors and values with no encoded form** [decided: user 2026-11-25] A, "agree, keep scope small and expand only when it makes sense too after proving it". Why: the recommendation, with the serial ladder's proof per rung. Reverse: the other options below.

- A. (recommended) Section 1's policy: plain values exact, errors and tagged classes lossy and marked, anything else
  unencodable and replay stops there. No API change.
  Before: `Settled { result: Unknown { reason: "TimeoutError", error: <TimeoutError> } }` cannot be written.
  After: `{"_tag":"Unknown","reason":"TimeoutError","error":{"$lossy":{"_tag":"TimeoutError","message":"…"}}}`.
- B. Contracts declare success and error Schemas (`success`, `error`), and the journal encodes with them: exact
  replay, but every write contract changes, an API change for a debugging feature.
- C. Record only plain values; any other value makes the journal unreplayable from that turn.

## Notes: the review's findings, verified (2026-11-25)

Each finding was checked against the code at this commit; four Haiku sidecars (Input shapes, host state replay
rebuilds, today's CLI and red outputs, the fault set) returned findings that were re-read at their file:line.

1. Input codec: **accepted**, verified (codec.ts `notPlain`; `Map` in `Stored`, `Wiring`, `Marks`; `Option` in
   `Ensure`, `CleanupFailed`; `unknown` values). Added from the sidecar, re-read: `undefined` in a `Props` patch fails
   `notPlain`; write contracts keep no success or error Schema; schedule outputs are `unknown` too. Section 1, Q11.
2. Digest: **accepted, changed**: 64 bits as two FNV-1a lanes; touched actors' state and memory; over `step`'s `Out`
   before `SlowWork` (verified: `slowWork` is added in `drainInbox` after the step). "Commands", not "effects".
3. Replay loop: **accepted, changed**: its own loop, but it need not reproduce the driver's decisions, since the
   journal is written at the `step` call after `waits` and the forked `Serve` (driver.ts `drainInbox`), and the edge's
   nested calls are serialized by the driver. New, not in the review: `env.step` runs Effect Schedules in the host, a
   fourth nondeterministic source; recorded as a tape. `Stepped` has no row id (verified); rung 2 adds it.
4. Random access: **accepted**, verified (`retain`, `spent`); replay from the start per call, cost sized on the
   3,550-step stress Stories.
5. Size: **accepted**: 4,550 through rung 3, 6,100 for six rungs, tests included.
6. Rules return text with no turn; a plain Runtime has no stamper: **accepted**, verified; watchpoints wait for rung 5;
   the recorder owns its counter.
7. One format: **changed**: the trace has no edge record and is Story-only (verified, trace.ts imports the Story's
   steps and fake store), so the journal cannot be the trace plus inputs; the journal is inputs plus host facts and
   the trace becomes its projection at rung 4. Edge decisions recomputed, not stored: **accepted**.
8. Smaller v1: **accepted**, reshaped by the user's ladder decision.
9. Drift guard: **accepted**, rung 1. 10. Deferrals as one line each: **accepted**. 11. Plan conflicts: **accepted**,
   re-read (CommandLine.plan O1 and O3).
12. Evaluation fairness: **accepted, extended**: the fault's `says` and the proposals in `wiki/` name the answer, and a
    planted edit shows in `git diff`; the copy removes all three. The sidecar's fault parse counts (585 entries) are
    approximate and **not used**; the candidates were read one by one.
13. `record` without a breach: **accepted** (suspects). 14. Discovery and fewer kinds: **accepted**; shell safety
    confirmed by zsh's `no matches found` on `[` in this session. 15. `why` names the function: **accepted**, through a
    replay-only probe instead of tags in the hot path. 16, 17: **accepted**.
18. Temporal's replayer: **accepted as a shape**, wording not verified and not relied on. 19. Exit codes: **accepted**
    for `check` only. 20. Redux skip: **deferred**, unverified. 21. MCP: **accepted** (Q9's reason). 22. DAP:
    **not used** in the ladder. 23. `node:sqlite`: **not used**.
- Orchestrator's calls: `check` in corpus form at rung 6 with the golden journal from rung 1: **accepted**. The spike
  through the runtime hook in memory with no encoder: **accepted** as Q8 A's prototype. The proposed v1 list:
  **accepted** as rungs 1 to 3.

## Scope rule

**Small first, expand on proof** [decided: user 2026-11-25] "keep scope small and expand only when it makes sense too
after proving it": each rung is built at its smallest form; a later rung, command, flag or integration is added only
after the rungs before it passed their evaluation and the evidence shows the need. Why: the debugger earns each
addition by measured agent productivity. Reverse: build the ladder as one plan.

