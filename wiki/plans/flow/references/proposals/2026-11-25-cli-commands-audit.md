---
proposal cli-commands-audit
status accepted user 2026-11-25
    proposed 2026-11-25
description Audits what story, trace, graph and explain print and ranks 26 missing facts; nothing decided.
---
# Audit of `flow explain`, `graph`, `story` and `trace` (proposed)

**Bottom line:** the four built-or-planned commands print too little of what the evidence and the compiled graph
already hold, and none of them can answer an agent's first question after a failure (why was this refused, what
fired, where is it written). Of 54 facts audited, 34 stay, 6 merge into shared code, 2 drop, and 12 are weak. 26
additions are ranked below; the top five need no new public name: print what `Turn` already carries but `trace`
leaves out (`cause`, `steps`, `skipped`), group the trace by Step, print a rejected run's step and earliest error,
build `graph` on the one reachability and producer walk `flow check` gets in @task.V3.T154, and give every command
one JSON envelope. Answer the ten questions in section 9.

**Status:** proposed. No Plan, Spec, Task or code changed. "Probe" facts were read from the sources named; no test
suite ran. `graph` and `explain` do not exist yet, so their rows describe @task.V3.T154 and
`wiki/plans/flow/CommandLine.plan` O1 against `src/core/compiled.ts`.

**Read first:** `wiki/plans/flow/CommandLine.plan` O1 to O4, `wiki/plans/flow/Inspection.plan` O4 to O6,
@proposal.check-rules-audit (the model), `src/host/cli/main.ts`, `src/host/trace.ts`.

## 1. What each command does today

- `story list`: `<id> <app or ->` per Story the config lists (`main.ts:73-77`); T69 (done); exit 0 or 2.
- `story run`: `story <id>`, then per checkpoint `checkpoint <name> <seq>` and `  <actor> <state>`
  (`main.ts:51-61`); T69; exit 0 or 2.
- `trace`: `render(run.trace, "text")`, a header and one line per event; T65, T69; exit 0 or 2.
- `graph` and `explain`: not built; @task.V3.T154.
- `trace --at`, `story describe`, `story list --coverage`, `--trace-output`: @task.V3.T29 (draft).
- Outputs for people (layouts, JSON, locations): @task.V3.T31 (draft).

None of them takes `--app`, a format flag or `--at`; only `--project-root` exists (`main.ts:30-33`). None emits
JSON, so O3's envelope (`version`, `command`, `status`, `data`, `diagnostics`) is built nowhere yet. A usage error
prints help on stdout, against O3 (T29's routed item 2).

## 2. `flow story list`, `describe`, `run`

### 2.1 Facts today and verdicts

- **keep** Story id (`Found.id`): the operand every other command takes
- **keep** app id or `-` (`Found.app`): O1 "declared identities"
- **drop** one `story <id>` header (`main.ts:68`): the caller typed it; JSON carries `data.id` instead
- **keep** checkpoint name and trace sequence: the cut a `trace --at` takes
- **keep** each actor's state at the checkpoint: `run.checkpoints[name].inspection.actors`
- **weak** `RunFailed` with `details: {}` on a rejected run (`main.ts:17`): prints "the run failed" and nothing a
  reader can act on
- **keep** file order of ids (`discover.ts:159` says path order): deterministic; JSON must keep the same order
- **weak** Stories of `Story.machine` and `Story.fragment`: `isStory` (`discover.ts:41-47`) drops them, so no flow
  command can list or run them (Q8)
- **merge** `checkpointLines` reading the trace for step order: the same projection `trace --at` needs; one function

Counts: 9 rows: 5 keep, 1 drop, 2 weak, 1 merge.

### 2.2 Ranked additions

1. **`story run` on rejection prints the failing step and the earliest error (S1).** Today `RunFailed` has empty
   details, so an agent sees exit 2 and no cause. Print `step <index> <data form>` of the step that failed, the
   FlowError's boundary and its Diagnostics, and the last 5 trace events before it. Source: `FlowError`'s evidence
   field (@task.V3.T100) and `run.trace`. No new public name. O2 already requires it ("exits 2 ... printing the
   FlowError's boundary and evidence"); T114 owns the exit table, so say it in T114's acceptance.
2. **`story run` reports what ran (S2).** O2's list: steps, checkpoints with state and sequence, endings reached,
   requests per endpoint, issues, `UnusedWireRule`, earliest error first. Source: `run.trace` records `Step`,
   `Request`, `Runtime` (`Ended`, `Issue`); requests per endpoint is `Request` grouped by `server.endpoint`. No new
   name. Without it `story run` is a worse `trace`, and the two commands overlap (Q2).
3. **A checkpoint shows the runtime cut (S3).** Beside the state, per actor: its memory, armed schedules with due
   time, owed lanes, context slots. Source: `run.checkpoints[name].inspection` (the same inspection T29's tests
   read). Text shows state and armed schedules; JSON shows everything, with sensitive values as digests (O5, see 3.1
   item 7). No new name.
4. **`story list` gains kind, step count and checkpoint names (S4).** `shop/usual app:shop steps:12
   checkpoints:paid,shipped`. Source: `Found.steps` is already loaded. An agent picks the Story that reaches a state
   without running every one. No new name.
5. **`story describe` and `--coverage` as the Plan says (S5).** Describe prints from the plan alone, so it must
   reuse `trace.ts`'s `stepText` (step in its data form) instead of a second writer. `--coverage` is "stated as
   reached, never as checked" and is graph-shaped: it needs the same edge ids as `graph` (section 6). Already
   planned in T29; the audit adds only the sharing rules.
6. **`story list --app <id>` and `story run` accepting a unique-suffix id (S6).** O1 lists `--app`; none of the
   commands takes it. Source: `Found.app`. No new name beyond the flag O1 already names.

Not recommended: a pass or fail line on `story run`. O2 says "no pass or fail on correctness"; the exit code 2 for a
rejected run is the only verdict.

## 3. `flow trace`

### 3.1 Facts today and verdicts

`render(trace, "text")` prints `story <id>`, then per event: sequence (width 4), `tab.name:tab.open`, the record.

- **keep** sequence (`padStart(4)`): the cut for `--at`; wider than 9999 breaks alignment only
- **weak** tab `name:open` on every line: noise for the 1-tab Stories; print it only on a change of tab
- **keep** `step <index> <data form>` (`stepText`): O2: "each step in its data form"; shared with `describe`
- **keep** `request server.endpoint <input> <status>`: what the fake server saw
- **keep** `write <purpose> [keys] <status>`: store batches
- **keep** `turn actor event from -> to`: the core fact
- **keep** `parts` of a turn: `at node -> target`: which alternative ran; the place is the source key (4.4)
- **weak** `Part.cause` (Source, Raise, Notify, Exit, Abandoned): in evidence, never printed: a raised event reads
  like a send
- **weak** `Part.address` (instance path) and `Part.emits`: never printed; an emit's origin is lost in the turn line
- **weak** `Turn.steps` (instance start, end, freeze, thaw): never printed; a fragment's life is invisible
- **weak** `Turn.skipped` (fan-out copies that skipped): never printed; this is O1's "handled or skipped" fact
- **keep** `members` (commit, retry, cancel with lane target): the writes a turn ran
- **keep** `minted`, `sent`, `ended`, `delivered`, `parked`, `unparked`: the operation's life by attempt id
- **keep** `recorded <why>`: an ending kept but not delivered
- **weak** `denied event reasons`: deny codes only: no alternative place, no guard index
- **keep** `unhandled`, `invalid input/update`, `send dropped <reason>`: the refusals; but scattered among 40 other
  kinds
- **keep** `paused`, `resumed` with reasons and `left`: pause reasons by name, as O1 asks
- **keep** `lane`, `issue`, `reported`, `incarnated`, `finished`: lifecycle and issue evidence
- **weak** `published actor state <memory>`, `props`, `emitted <payload>`: prints raw values; O5 says CLI output
  redacts (item 7)
- **keep** `slow`, `hold forgotten`, `list repair`, `exit`, `callback`: each one fact
- **keep** `task` and `report` (Owner records): cleanup truth
- **weak** header carries the Story id only: no app id, outcome or counts; a reader opens the run to learn whether it
  completed

Counts: 22 rows: 14 keep, 8 weak (4 never-printed evidence fields, noisy tab, thin denial, raw values, header).
Drop none: every record kind is evidence the Plan lists (Inspection O4).

Seven weaknesses in prose, because the table cannot hold them:

1. **No grouping.** O1: "prints a trace that reads like the Story rather than evidence sequence numbers". Today a
   Step is one line among the records it caused. Group by Step: `step 3 send cart AddItem {...}`, then its turns,
   requests and endings indented under it. Source: records already follow their Step in sequence order.
2. **Schedule evidence is missing, not unprinted.** Inspection O4 lists schedule arm, fire, restart and disarm;
   `Evidence` has only `Paused` and `Resumed` (`evidence.ts:186-193`). A fired schedule is a Turn under an
   `advance` Step, indistinguishable from any send. The question "which schedule fired" cannot be answered
   from any trace.
3. **`Turn` carries no cause.** A send, a props patch, an ending, a schedule and a raise all read `turn actor event`.
   Only a Step record before it hints at the input, and an `advance` can fire several.
4. **Denial names no alternative.** `Denied { actor, event, reasons }` has no place; the turn that denied is not
   linked to the handler whose guard did. "Which guard denied" is knowable statically (graph) but not joined.
5. **No JSON.** `renderers` has one key, `text`. O3 and Inspection O6 want JSON (the canonical form) and
   `trace.export` (T49) produces bytes; the CLI has no path to either.
6. **No query.** `--at`, `--actor`, `--attempt`, `--view issues` are O1/O4 words that do not exist; a trace of a
   30-step Story is 400 lines and an agent reads all of them.
7. **Raw values.** `json(payload)`, `json(memory)` and `json(input)` print sensitive values in clear (O5: CLI output
   and trace artifacts carry digests; "a Story's fake truth and request inputs leave the process as digests"). This
   is the one finding that is a defect, not a gap. The print path should call the same redaction as `trace.export`.

### 3.2 Ranked additions

1. **Print the unprinted evidence (T1).** `Part.cause`, `Part.address`, `Part.emits`, `Turn.steps`, `Turn.skipped`:
   `turn cart AddItem EMPTY -> FILLED (raised by states.FILLED.on.AddItem[0])`, `skipped copies [k2, k3]`,
   `started cart.rows[k1]`. Source: `Evidence.Turn`. No new name. Rank 1: it is the whole "handled or skipped" and
   "which instance" story, free.
2. **Group by Step (T2).** As item 1 above. No new name; the golden is the Plan's "reads like the Story".
3. **`--view refusals` (T3).** One list of everything that did not happen: `Denied`, `Unhandled`, `InvalidInput`,
   `InvalidUpdate`, `SendTargetAbsent` (with reason), `Recorded` with a drop reason, an `Issue`. Each line ends
   with the Step that caused it. Source: those `Evidence` kinds; no new data. Answers "why was X refused" in one
   screen. `--view` is a word O4 already uses (`--view issues`); this adds one value. User's call (Q4).
4. **`--actor <key>` and `--attempt <id>` (T4).** Exact match on `actorKey(actor)` or the attempt id; keep each
   matching event plus the Steps that contain them. Source: `Who` and `attempt` fields on evidence. O4 words.
5. **`--at <checkpoint>` prints the runtime cut (T5).** The trace up to the checkpoint's sequence, then the same
   block `story run` prints for it (S3). One function for both.
6. **Header with outcome and counts (T6).** `story shop/usual app shop completed, 41 events, 3 refusals, 0 issues`.
   Source: `Trace` plus a count over the same refusal kinds as T3. No new name.
7. **Name the guard that denied (T7).** `Denied` gains `at` (the alternative's place) and `guard` (its index in the
   guard array). Source: the compiled alternative the turn selected, known where the denial is raised
   (`core/apply.ts`). Prints `denied Pay at states.PAID.on.Pay[0] guard 1: AlreadyPaid`. **New public field** on
   `Evidence.Denied`: the user's call (Q5).
8. **Schedule evidence (T8).** `Armed`, `Fired`, `Restarted`, `Disarmed` with schedule, key, due and (for `Fired`)
   the send. Inspection O4 already promises them; the code does not have them. **Four new `Evidence` kinds**: the
   user's call (Q5). Cheap alternative with no new kind: a `Turn.cause` of `Schedule { name, key }` (one field,
   covers "which fired" but not "armed").
9. **`Emitted` records how many listeners heard it (T9).** `emitted Paid at cart -> 2 listeners` and a warning view
   for `0`. Source: the Runtime's emit fan-out. The check audit rejected a static "emit never heard"; a run knows.
   **New field** on `Evidence.Emitted`; low rank (Q5).
10. **JSON (T10).** `render(trace, "json")` is `trace.export` of the redacted trace inside the O3 envelope. No new
    name beyond the flag (Q3).

## 4. `flow graph`

### 4.1 What it will print (T154, O1, Inspection O6) and what the data holds

Source of every fact is `Compiled` (`core/compiled.ts`): `Node.on` (a `Level` of ordered `Alternative`s),
`Node.schedules`, `Node.placements`, `Alternative.{at, target, guards, actions, raises, notifies, emits, exit}`.
`Level` is a `Map` (declaration order) and `Alternative` has an `at`: both deterministic, so text and JSON can be
stable if JSON writes arrays, never Maps. No `Model` value exists in `src` yet (`rg "Model"` finds none): Inspection
D1 says the Model is the one structural representation, so T154 must either build it or say it reads `Compiled`
and calls that the Model.

- **keep** state tree: path, default, children (`Node`): grouping by state, O1
- **keep** one edge per alternative: event, target, `Alternative.at`: O1 "named by its place in the source"
- **keep** what decides an edge: `InState`, `Idle`, `Retryable`, `Port`: each guard element is data
- **weak** a `Check` guard: slot name only; deny codes need type facts: Inspection D2: fail closed, else unseen; print
  `unseen`
- **keep** edge markers late, shadowed, unreached, unsourced: shadowed is local; the rest need the check walk (4.2)
- **keep** schedules: armOn, disarmOn, onEntry, send, pause reasons by name: `Schedule`
- **keep** `emit` parts, a fragment's under its instance path: `Alternative.emits`
- **keep** raises per copy state (handled or skipped): needs the fan-out rule of `core/fan-out.ts`
- **keep** `whenAbandoned`, `onProps` reactions: named in O1
- **keep** placements (fragment, keys, subject): `Node.placements`
- **merge** commit actions: operation, contract, verb, lane key: the same facts `explain` prints; one renderer
  (section 6)
- **weak** source location per edge: `locator` follows a finding path, not an alternative's `at` (4.3)
- **merge** the graph command, per app (no `--app` yet): one resolver for app and machine operands (section 6)

Counts: 13 rows: 9 keep, 2 weak (data, location), 2 merge. Drop none.

### 4.2 Ranked additions

1. **One walk, three readers (G1).** `check`'s `UnhandledEvent`, `StateUnreachable` and `EventNeverProduced`
   (@proposal.check-rules-audit 3.1 to 3.3) compute the reachable set of states and the producers of each event.
   `graph` should print them as its markers and `explain` as its answers; build the walk once in `src/core/`
   (T154 builds both sides, so one Task owns it). Source: `Compiled`. No new name. This is the largest sharing win.
2. **Producers per event (G2).** Under each handled event: `produced by: operation X success, schedule tick,
   reaction C.user.change, raise from fragment F, public send only`. Source: the producer collection of G1. Answers
   an agent's "who sends Failed?" without grepping. No new name.
3. **Shadowed alternative, with the reason (G3).** An alternative with no guard shadows every later one at the same
   event; a duplicate target with equal guards is flagged. Source: `Alternative.guards` order. O1 names the marker;
   this audit only fixes that it needs no evaluation.
4. **Mermaid ids (G4).** The state diagram per machine and a flowchart of sends and context reads need ids that are
   stable and never collide. Derive each id from the state path (`App.Cart.FILLED` becomes `Cart_FILLED`), keep the
   first, and on a collision append the path's index in sorted order. Test the property (two paths, one id) with the
   fixtures' 114 machines, not a golden. Names holding `:` or `-` must be quoted in labels, never in ids. No new
   name.
5. **Locations per edge (G5).** See 4.3.
6. **Compact text for agents (G6).** `--format json` is the agent's form (a flat list of edges: id, from, event,
   guards, target, at, location, markers); text is for people. No new name beyond the flag.

### 4.3 Locations

`Location` is `{ file, export, line }` and `locator(root, configPath)(owner, path)` follows a *finding path*
(`["states","A","on","Pay"]`) through the owner's written object (`locate.ts:20-300`, using oxc). `Alternative.at`
is the compiled place and `Part.at` in a trace is the same key, so one translation from `at` to a path serves
`graph`, `explain`, `trace` (a part's place) and `check` alike. Today only `check` calls the locator, and only when a
finding exists. For `graph` every edge needs one: parse each project file once per run (cache by file), and print
`(computed)` where the reader cannot follow, never a closure path (O1). This is one formatter used by four commands.

## 5. `flow explain`

### 5.1 What it will print (T154, O1) and verdicts

- **keep** a code's meaning and corrective action (`core/catalog.ts`): Diagnostics O2; what `check` shows as a bare code
- **merge** `explain <machine>`: its rules and unruled values: the same facts as `graph <machine>`; reuse its renderer
- **keep** `explain <machine> <state> <event>`: alternatives in order: the "why refused" answer, static
- **keep** denials and fallthrough to a parent handler: `Alternative.guards`, `Level` along `Node.chain`
- **keep** each commit: operation, contract, verb, policy, lane key: `Operation` and `Action`; shared with graph
- **keep** each stream placement, schedule path to a write, pause reasons: `Placement`, `Schedule`
- **keep** emits and copy denials of a fan-out raise: `Alternative.emits`, `raises`, `fan-out.ts`
- **merge** domain read and write facts (predicted entity, keys, carriers): belongs with the Entity Domains Tasks;
  same renderer
- **-> --at <checkpoint>`** `explain --trace <artifact\: merge
- **drop** `explain <release> --since <release>`: "proposed spelling"; no diff command exists (O1); Q9

Counts: 10 rows: 6 keep, 3 merge, 1 drop. None prints a location or JSON yet.

### 5.2 Ranked additions

1. **"Why would this event be refused here" (E1).** `explain cart Pay` lists every state that handles `Pay`,
   its alternatives in order, each guard element and what it denies, and the states that do *not* handle it (so
   `Unhandled`). Source: G1's reverse index over `Node.on`. Answers the most common debugging question from the
   graph, no run. No new name.
2. **Join to a run (E2).** `trace --view refusals` (T3) with T7's `at` gives the same answer from evidence; E1 then
   says what the guard was. The join key is `Alternative.at`; without T7 the join is by event and state only.
3. **A finding's `explain` hint (E3).** `check`'s line ends with `explain <code>`, so an agent knows the next
   command. Source: the code. No new name.
4. **Explain a schedule (E4).** `explain cart tick`: delay, armOn, disarmOn, `onEntry`, restart selection,
   pause reasons, the event it sends, the states that handle it (G2). Source: `Schedule`. No new name; it is E1 for
   a schedule.

## 6. What the commands share

1. **One envelope.** `{ version: 1, command: "story run", status, data, diagnostics }` for every command (O3), one
   function `document(command, status, data, diagnostics, format)` in `src/host/cli/`; `main.ts`'s `document(texts)`
   becomes its text branch. Today `check`, `story` and `trace` each call `Console.log` themselves.
2. **One `Location` formatter**, `file:line`, from `locator` (4.3), used by `check`, `graph`, `explain`, `trace`.
3. **One step writer**: `stepText` serves `trace`, `story describe` and `story run`.
4. **One checkpoint block**: `story run`, `trace --at`, `explain --trace` print it the same way.
5. **One resolver** for `--app`, machine operands and ambiguous prefixes (O1), used by `graph`, `explain`, `check`
   and `story list`. Today `check` takes no `--app` either.
6. **One reachability and producer walk** (G1), in the core, called by `check`, `graph` and `explain`.
7. **One redaction** for every printed value (3.1 item 7), the one `trace.export` uses.
8. **One id for an edge**: `Alternative.at` plus its machine id. Used by `graph` edges, `--coverage`, the trace's
   `Part.at`, and a finding's path. This makes "an edge and the Runtime's turn record share one name" (O1) true.

Cuts: `trace` and `story run` overlap on checkpoints (keep both: `run` is the summary, `trace` the timeline); `explain`
and `graph` overlap on a machine's rules (explain takes a question, graph the whole); `explain --trace` overlaps
`trace` queries.

## 7. Summary of counts

- `story list`: `<id> <app or ->` per Story the config lists (`main.ts:73-77`); T69 (done); exit 0 or 2.
- `story run`: `story <id>`, then per checkpoint `checkpoint <name> <seq>` and `  <actor> <state>`
  (`main.ts:51-61`); T69; exit 0 or 2.
- `trace`: `render(run.trace, "text")`, a header and one line per event; T65, T69; exit 0 or 2.
- `graph` and `explain`: not built; @task.V3.T154.
- `trace --at`, `story describe`, `story list --coverage`, `--trace-output`: @task.V3.T29 (draft).
- Outputs for people (layouts, JSON, locations): @task.V3.T31 (draft).

New public names: `Evidence.Denied.at` and `guard`; `Armed`, `Fired`, `Restarted`, `Disarmed` (or `Turn.cause`);
`Evidence.Emitted.listeners`; the CLI words `--view refusals`, a format flag and `--actor`/`--attempt`/`--at`
(the last four already in the Plan).

## 8. Order of work if the user agrees

1. @task.V3.T154: G1 walk (shared with `check`), then `graph` text and JSON, Mermaid, then `explain` E1 and E4,
   all through the one envelope, locator and step writer (section 6).
2. @task.V3.T114: the rejected-run output (S1), the redaction fix (3.1 item 7).
3. @task.V3.T29: T1, T2, T5, `--at`, `--actor`, `--attempt`, `describe`, `--coverage`, S2 to S4.
4. @task.V3.T31: layouts, accepted by the user in the one round; the Denied and schedule evidence if the user says yes.

## 9. Questions for the user

**Q1. Print the evidence `Turn` already holds (cause, instance address, emits, steps, skipped) and group by Step?**
A: yes, both. B: only group. *Recommend A:* no new data; it is the Plan's "reads like the Story".

**Q2. Keep `story run` as a summary and `trace` as the timeline, and fold `explain --trace` into `trace` queries?**
A: yes. B: keep `explain --trace` as O1 says. *Recommend A:* the Plan has two commands answering one question
("what happened in this run").

**Q3. One flag for the format (`--format text|json|mermaid`), one envelope, on every command?**
A: yes. B: separate `--json`, `--mermaid`. *Recommend A:* one word, and it extends to later formats.

**Q4. Add `--view refusals` (every denied, unhandled, dropped and invalid line, with its Step)?** A: yes.
B: `--view issues` only. *Recommend A:* it answers "why was it refused" in one screen, with no new evidence.

**Q5. Evidence changes (new public fields): `Denied.at`/`guard`, a schedule `Turn.cause` or four schedule kinds,
`Emitted.listeners`?** A: `Denied.at`/`guard` and `Turn.cause` now, listeners later. B: all now. C: none.
*Recommend A:* the first two close "which guard" and "which schedule fired"; four kinds are the Plan's own wording
but one field covers the question, and listeners needs a Host decision.

**Q6. Build the shared reachability and producer walk in T154 and have `check` read it?** A: yes. B: duplicate it.
*Recommend A:* same data, three readers; a second copy would drift (@proposal.check-rules-audit 3.1 to 3.3).

**Q7. Fix the raw-value printing in `trace` now (redact as `trace.export` does)?** A: yes, in T114. B: wait for T29.
*Recommend A:* O5 already says CLI output redacts; a trace of a real Story prints keys and payloads today.

**Q8. Make `Story.machine` and `Story.fragment` Stories visible to `story list`/`run` (an id with no app)?**
A: yes, listed with kind `machine`. B: keep them test-only. *Recommend A:* they are Stories an author wrote; today no
CLI command reaches them.

**Q9. Drop `explain <release> --since <release>` from O1 until a use shows up?** A: yes. B: keep. *Recommend A:* it
is "proposed spelling" with no diff command (O1) and no Task owns it.

**Q10. Make `Model` real (build it, `graph --format json` prints it) or say `Compiled` is the Model?**
A: `Compiled` is the Model, no new value; JSON is its data view (`core/data-view.ts`). B: build a `Model` value.
*Recommend A:* a second structure would break Inspection D1 (one representation); revisit if T154's JSON proves too
raw for an agent.
