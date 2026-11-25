---
proposal graph-explain-requirements
status accepted user 2026-11-25
    proposed 2026-11-25
description T154's requirements as failing checks, state inventory and planned faults; asks nine questions.
---
# Requirements for `flow graph`, `flow explain` and clean CLI output (proposed)

**Bottom line:** @task.V3.T154's requirements are 58 red tests and two type limit pins over the fixtures and three new
CLI projects. Nine choices below are the user's; the tests follow each recommendation and change with the answer.

**Read first:** @task.V3.T154 (its comments hold the decisions), @proposal.check-rules-audit,
@proposal.cli-commands-audit, @plan.Pending D47 to D49.

## 1. State inventory, one owner each

| State                            | Writers today                              | Its one owner after the build      |
| -------------------------------- | ------------------------------------------ | ---------------------------------- |
| printed bytes, stdout and stderr | `main.ts#document`, `#refused`, `check.ts` | one writer in `src/host/cli/`      |
| format of one invocation         | none: text only                            | one `--format` flag                |
| redaction of printed values      | none: `print.ts#printValue` prints raw     | the writer's one redaction         |
| escaping of printed text         | `render.ts#escaped`; trace text skips it   | `render.ts#escaped`, by the writer |
| reach, producers, shadowing      | `warnings.ts#reachableAlternatives`, exits | one pure walk in `src/core/`       |
| graph projection of a Compiled   | none                                       | one pure projection for renderers  |
| Mermaid ids                      | none                                       | one derivation in the renderer     |
| check rows (severity)            | `CHECKS`; seven codes default to error     | `CHECKS` rows, no `stage`          |
| an app's own findings            | `app.ts#app` raises                        | on the app value, raised at start  |
| command operands                 | none                                       | one resolver in `src/host/cli/`    |
| exit code and status             | `main.ts#main` catches                     | one mapping from status to exit    |

One transition table: data, then redaction, then the format's renderer, then escaping, then one stream. A failure
goes to stderr as the same envelope; nothing else writes.

## 2. Requirements, one to one with the acceptance

- **A1 graph (O1).** Every fixture alternative is exactly one JSON edge by machine, state, event and place; every
  Story part's place and emit is an edge of its machine or placed fragment; text puts each edge on its own line under
  its machine, naming no other edge, and every text line names a fact of a machine; hand-written edges for
  `Search/ResultList`, `Checkout/Pay` (state token), `Git/Sync` (idle), `Music/Player` (history true),
  `Music/Household` (PlayGroup sends Next, target unseen), `Home/Room` schedules with their arm and disarm events,
  `Home/Thermometer` placement, `Wizard/Quote`'s raise (LICENCE handled, CLAIMS skipped); `Checkout/Pay`, held by
  cells and shop, is an ambiguous operand. File: `packages/flow-state-v3/tests/cli/graph.test.ts`.
- **A1 explain (O1, D47).** Schedules with pause reasons, emits by place (fillings too), props reactions,
  alternatives in order (`Music/Household`), fallthrough to a parent (`Music/Player`), Unhandled in a state, the
  states of a placed fragment that skip a raise, producers of an event, a code's reasons, a reason's meaning,
  unknown operand, no `--trace`, and `trace --at` as D47's proof; each fact on a line of its own, and every line
  naming a fact of the machine. File: `packages/flow-state-v3/tests/cli/explain.test.ts`.
- **A2 Mermaid (Inspection O6).** Grammar subset (no parser is installed); one state diagram per machine of the
  fixtures and the `walk` project, each state declared once by its path, compound states too, with an id no other
  state has; each targeted alternative an arrow from its state's node to its target's node, labelled with its event
  (a root edge from any node); five ids for `Walk/Collide`'s `A_B`, `A`, `A.B`, `C`, `C.B`; a context-read arrow
  joining reader and provider; deterministic bytes in all three formats. File: `graph.test.ts`.
- **A3 Types.** Not none: `defineConfig`'s `silence` keys gain `UnhandledEvent`, `StateUnreachable` and
  `EventNeverProduced`; `ReactionUnhandled` is refused. Limit pins in `tests/types/testing.test-d.ts`.
- **A4 Correctness.** The walk's warnings with near cases (`tests/cli/walk.test.ts`, project `walk`); the check table
  (`src/catalog.test.ts`), with the six runtime-only reasons out of it yet still `InvalidConfiguration` reasons;
  `app()` as a value (`walk.test.ts`, `tests/compile/construction-value.test.ts`, project
  `twice`); Stories of the wrong ending `home/card-offline` and `search/list-offline` beside two existing Stories
  that drop `SavedOk` and `Renamed` (`tests/stories/silent-drops.test.ts`).
- **The user's output goal.** One envelope, status completed and data, on every command on every fixture app; a
  failure's envelope on stderr; text by default, never empty; no internal name; request inputs where the request
  prints, a refresh token, sync's access token and stored text never raw, also as a substring; no unsafe character
  from pasted text (project `forged`); each finding one line with its reason, its path once and its help, and each
  check line one finding but for one summary; a clean app prints no line. File: `tests/cli/outputs.test.ts`.
- **Gates by `rg`, no red possible:** `malformedOf` absent from the check path; `KEPT` without
  `PersistWithoutOutput`; no `KeyOutsideInput` twin in `well-formed.ts`; no `silence lacks` limit pin left at close.
- **Carried from @task.V3.T134 (review items, no red):** `setup.ts#noStore` wording; the stopped doc's timing; the
  unreachable `Delete` arm of the late forget; two non-doc comments and the dropped `Runtime.forget` span in
  `close.ts`.
- **CartLoaded:** declared and handled in both `fixtures/cells/machines/cells.ts` and
  `fixtures/services/shop/machines/pay.ts` with no producer; the walk test's fixture guard catches both.
- **Owed coverage:** no `.each` fragment in the fixtures has more than one state, so a copy-state split is shown on
  single placements only (`Wizard/Quote`, `Shop/CheckoutFlow`).
- **Sidecar review of the reds (one Haiku, high), each verified:** accepted and fixed 17: the ambiguous
  `Checkout/Pay` operand, a state operand that changed nothing, unchecked missing edges behind markers, `handled`
  matching `unhandled`, the unchecked ON line, the unchecked arming, the unchecked `success`, emits read off the
  whole edge, raw values unmatched in text, empty leaves and empty outputs passing, `data` not required, the flowchart
  arrow pattern, the repository path read as a symbol, the empty path, the clean-app word match, a dropped ending
  passing with no Turn. Kept 1: arrows match by label and ids, not direction, which the Plan does not fix.
  Rejected 2: a tab is escaped by `render.ts` too; `ReactionUnhandled` was accepted with the audit's Q1.

- **Requirements fix round (the independent review's R1 to R8), each fixed in the tests:** the leaf-id fault, shown
  red by a probe that feeds `mermaidOf` a diagram whose ids are last names (4 ids for 5 states); usefulness checked
  both ways; compound nodes and arrows by source, target and event; Player, PlayGroup, Room and skipped tightened;
  sync's token, substring leaks and `owed/` keys; D47's `trace --at` and the dropped rows; Mermaid on other commands
  moved to Q5 and the marker words to Q2; Task names, change-narrating comments, status on every command and empty
  text.

## 3. Planned faults (`tests/faults.ts`; edits written by the builder)

graph-drops-alternative, graph-edge-renamed, graph-loses-history, graph-send-omitted (graph.test);
walk-ignores-schedule-sends, walk-armon-not-heard, walk-default-not-entered, walk-never-produced-ignores-schedules,
shadow-ignores-guards (walk.test, graph.test); mermaid-id-from-leaf, mermaid-arrow-unlabelled (graph.test);
explain-reorders-alternatives, explain-drops-pause-reason (explain.test); envelope-without-version,
failure-on-stdout, writer-raw-payload, writer-unescaped-line, writer-keeps-record-keys (outputs.test);
app-raises-again (walk.test, construction-value.test).

## 4. Questions for the user

### Q1. What counts as an internal name and is cut [open: 2026-11-25; recommend A]

A: record keys (`actor/`, `work/`, `lane/`, `owed/`, `entry/`), minted attempt and call ids, owner task numbers with
the routine owner task lines (started, Done), timer records, symbol descriptions and closure paths; an attempt prints
as `pay #1`, run-local. A schedule's name (`poll`, `tick`) is written by the user and prints. B: the same, but minted
attempt ids stay as they are. C: JSON only. *Recommend A:* `att-000000000000000000006d61696e3a31-1` tells no reader
anything.

### Q2. The graph's JSON shape against Pending D49 [open: 2026-11-25; recommend A]

The raw data view holds closure paths (`on.Load[0].actions[0].select`), internals, and prints Options and Sets as
`{}`, so it cannot round-trip. A: a projection read from Compiled, flat objects for edges `{ machine, from, event,
at, target, guards, emits, markers }`, a history target as `{ path, history: true }`, a raise's copy states as
`{ state, handled | skipped }`; states `{ machine, path, markers }`; schedules `{ machine, state, name, send, armOn,
disarmOn, paused }`; placements `{ machine, state, operation }`. D49's proof becomes "every alternative is one edge".
New words, each the user's: the markers `shadowed`, `unreached` and `unsourced`; a copy state's `handled` and
`skipped`; `unseen` for what the data cannot say (a send's target, a closure's deny codes); `from: "root"` for a
root-level edge. B: the raw view, graph exempt from Q1. *Recommend A*, amended through @plan.Pending.

### Q3. Redaction before `trace.export` exists (@task.V3.T49) [open: 2026-11-25; recommend B]

A: request inputs, stored text and sensitive values as `hmac:` digests under a key random per process. B: the same
values as a fixed `<redacted>` with field names kept. C: every value redacted. In A and B a `Flow.private` field
prints redacted too, being kept out of outside reads, and an event payload is redacted when its field's Schema is
sensitive: sign-in's `refreshToken` and sync's `token` (`tok-docs`, sent by `SetToken`, kept private) are marked
sensitive in their fixtures. *Recommend B* now (output stays the same across runs); T49 moves it to digests.

### Q4. Check's status when it finds errors [open: 2026-11-25; recommend A]

A: `completed`, the errors are its diagnostics, exit 1. B: `failed`. *Recommend A:* `failed` means the command could
not run (exit 2).

### Q5. Mermaid document form [open: 2026-11-25; recommend A]

A: Markdown with one `mermaid` fence per diagram, each under a heading naming its machine or app; each state declared
once as `state "<path>" as <id>`, compound states too; an arrow per targeted alternative from its state to its
target; a context-read arrow in either direction. B: one raw diagram per invocation, an operand required. *Recommend
A:* many diagrams in one output, and it renders. And `--format mermaid` on check, explain, story and trace, which
D49's "every command takes text|json|mermaid" allows: A: refused, InvalidUsage naming graph, D49 reworded. B: accepted,
each printing its own diagram. *Recommend A:* none of them has a structure to draw. No test is written for it.

### Q6. Explain a check reason [open: 2026-11-25; recommend A]

A: `explain SharedTransaction` works beside a code, a machine, and machine, state and event. B: codes only.
*Recommend A:* a reason is what `check` prints.

### Q7. `--app` in this Task [open: 2026-11-25; recommend B]

A: build it for graph, explain and check with the resolver. B: leave it to @task.V3.T29 with `story list`.
*Recommend B:* the slice is already near its size bound.

### Q8. Clean check text [open: 2026-11-25; recommend A]

A: an app with no finding prints no line, one summary line for the run; JSON still lists every app. B: keep today's
count line per app. *Recommend A.* T22's test that text names every app id then reads the JSON.

### Q9. Sends in the flowchart [open: 2026-11-25; recommend A]

`Action.Send` computes its target when the turn runs, so no static send graph exists. A: the flowchart draws context
reads, and each send is listed unseen (O1's word). B: record a token send's target in Compiled (a Compile Spec
change). *Recommend A.*
