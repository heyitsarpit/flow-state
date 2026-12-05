---
proposal docs-structure
status superseded user 2026-12-05 [@proposal.docs-book]
    proposed 2026-11-30
description Feature matrix of what the docs must cover, with a page plan, examples per page and seven questions.
---
# Docs structure: the feature matrix and the page plan

**Bottom line:** the docs need 48 feature rows (40 built, 5 partly built, 3 planned), which become 48 pages in
ten sections (47 written, the error catalog generated) plus a generated API reference per route and CLI help.
Planned features get no page; partly built ones get a page only where the built part is stable. Seven questions
follow; the matrix and pages are the draft they refer to.

**Why now:** the user decided on 2026-11-30 (@task.V3.T33) that `apps/docs/` is deleted and the docs rewritten in
Effect's style, with pages that are only a title and copyable examples (@task.V3.T34); nothing yet says which pages
exist or in what order.

**Read first:** `packages/flow-state-v3/package.json` (exports), `wiki/plans/flow/*.plan` (outcomes),
`wiki/plans/flow/references/pages/` (slice pages), `codebases/effect-v4/ai-docs/src/` (prior art: numbered topic
folders of one `.ts` file per topic, each a title and compiled examples) and
`codebases/effect-v4/packages/effect/docgen.json` (API reference from doc comments).

**Risk:** every fixture imports the package by relative path (`../../../src/index.ts`; no fixture imports
`flow-state`), so each example needs its specifiers rewritten and is only proven by the `npm pack` check.

## Facts found that change the brief

- The package has six routes, not four: `flow-state`, `/react`, `/testing`, `/inspect`, `/persistence`, `/server`
  (`package.json` exports), plus the `flow` bin. The matrix uses all six.
- Doc comments exist on exported API but their shape is not Effect's (`@since`, `@category`, `@example`); the
  reference is only as good as they are (see Q7).
- Fixtures: 16 apps (`fixtures/index.ts`) plus `services/`; each has `machines/`, `operations/`, `server/` (fakes),
  `stories/` and sometimes `streams/`, `domain/` and `*-view.tsx`.

## Step 1: the feature matrix

Status was read from Task status (`wk list task --all`) and the code, not guessed. **built** = Task done and exported;
**partly** = a built part plus an open Task; **planned** = no code. Fixture paths are under
`packages/flow-state-v3/fixtures/`. Routes: `.` is `flow-state`; `/r` is `/react`; `/t` is `/testing`; `/i` is
`/inspect`; `/p` is `/persistence`; `/s` is `/server`.

### Table A: what, words, route, Plan outcome, status

| id  | feature (the user's words)            | public words                                                                      | route   | Plan outcome             | status  |
| --- | ------------------------------------- | --------------------------------------------------------------------------------- | ------- | ------------------------ | ------- |
| F1  | Define a machine                      | `definition`, `machine`, `Flow.initial/input/private/optional`, `memory`          | .       | @plan.Machines.O1        | built   |
| F2  | States, nesting, history, transitions | `states`, `Flow.state`, `Flow.entry/exit`, `on`                                   | .       | @plan.Machines.O2        | built   |
| F3  | Events, payloads, emits               | `events`, `internalEvents`, `emits`, `E.X.from`, `EventOf`                        | .       | @plan.Machines.O3        | built   |
| F4  | Guards and deny                       | `deny`, `Flow.guard`, `Flow.callback`, `check`                                    | .       | @plan.Machines.O4        | built   |
| F5  | Timers and schedules                  | `schedules`, `after`, `Timers`, `ScheduleDecl`                                    | .       | @plan.Machines.O5        | built   |
| F6  | An operation's ending in a machine    | `operations`, `.outcomes`, `Flow.uncertain`                                       | .       | @plan.Machines.O6        | built   |
| F7  | Context between machines              | `Flow.context`, `Flow.ignore`                                                     | .       | @plan.Machines.O7        | built   |
| F8  | Fragments                             | `trait`, `subroutine`, `Placement`, `Flow.state(..., { traits })`                 | .       | @plan.Rules.O7           | built   |
| F9  | Rules                                 | `rules`, `RuleToken`                                                              | .       | @plan.Rules.O1           | built   |
| F10 | The snapshot                          | `Snapshot`, `surfaceOf`, `Surface`                                                | .       | @plan.Machines.O8        | built   |
| F11 | App and setup                         | `app`, `runtimeSetup`, `Runtime`, `App`                                           | .       | @plan.Runtime.O1         | built   |
| F12 | Actors, refs and send                 | `actorRef`, `Actor`, `LocalActor`, `send`                                         | .       | @plan.Runtime.O3         | built   |
| F13 | Lifecycle, disposal, isolation        | `Runtime`, `Unsettled`, `FlowError`                                               | .       | @plan.Runtime.O6         | built   |
| F14 | Reads                                 | `resource`, `ReadEndings`, `read`                                                 | .       | @plan.Operations.O2      | built   |
| F15 | Writes and lanes                      | `transaction`, `WriteOptions`, lane policy                                        | .       | @plan.Operations.O3      | built   |
| F16 | Honest endings, optimistic values     | `Outcome`, `Flow.NotSent`, `Flow.Unknown`                                         | .       | @plan.Operations.O5      | built   |
| F17 | Streams                               | `stream`, `Feed`, `ReconnectConfig`                                               | .       | @plan.Operations.O4      | built   |
| F18 | Shared connection                     | `MultiplexHub`, `MultiplexConfig`                                                 | .       | @plan.Operations.O4      | built   |
| F19 | Entities and domains                  | `entity`, `domain`, `read`, `write`, `listen`, `eq`, `and`, `serverMatches`       | .       | @plan.EntityDomains.O1   | partly  |
| F20 | Persist what survives reload          | `persist`, `layerIndexedDb`, `layerMemory`, `Store`                               | /p      | @plan.Persistence.O1     | built   |
| F21 | Restore, owed endings, forget         | `persist`, `Unsettled`, restore evidence                                          | /p      | @plan.Persistence.O5     | built   |
| F22 | A custom store                        | `Store`, `StoreWrite`, `storeContract`                                            | /p, /t  | @plan.Persistence.O3     | built   |
| F23 | A second tab                          | `Tab`, `TabOpen`, Web Lock                                                        | /t      | @plan.Persistence.O7     | partly  |
| F24 | Server render, dehydrate, hydrate     | `dehydrate`, `Hydration`, `Hydrate`                                               | /s, /r  | @plan.ServerRendering.O1 | built   |
| F25 | Lazy features                         | `{ id, load }` in `app`, `LazyEntry`, `NotAdopted`                                | .       | @plan.LazyFeatures.O1    | built   |
| F26 | React hooks and views                 | `FlowProvider`, `useActor`, `useActorByRef`, `useView`, `useOnEmit`, `useNow`     | /r      | @plan.React.O1           | built   |
| F27 | The UI bridge                         | `handle`, `connect`, `handle.declare`                                             | /r, .   | @plan.Presentation.O4    | partly  |
| F28 | Stories                               | `Story.app`, `Story.machine`, `send`, `advance`, `checkpoint`, `ensure`, `reload` | /t      | @plan.Testing.O1         | built   |
| F29 | Fakes and the world                   | `Fake`, `Server`, `Fake.stream`, `fixtures`                                       | /t      | @plan.Testing.O3         | built   |
| F30 | Reload, hydrate, tabs in Stories      | `reload`, `hydrate`, `dehydrate`, `open`                                          | /t      | @plan.Testing.O7         | built   |
| F31 | Judging Stories by rules              | `Rule`, `ruleCoverage`, `rules` option                                            | /t      | @plan.Rules.O4           | built   |
| F32 | Property tests                        | `generate`, `propertyTest`, `pairSweep`                                           | /t      | @plan.Testing.O6         | built   |
| F33 | Story playback over real UI           | `definePresentation`, `play`, `StoryPlayer`, `StoryFrame`                         | /t      | @plan.Testing.O9         | partly  |
| F34 | A React render step in Stories        | `render(element)`, `Heard` evidence                                               | /t      | @plan.Testing.O4         | planned |
| F35 | Trace as data                         | `traceView`, `evidenceOf`, `samplesOf`                                            | /t      | @plan.Inspection.O4      | built   |
| F36 | Inspect an app or a Runtime           | `inspect`, `attachInspector`, `trace`                                             | /i      | @plan.Inspection.O1      | built   |
| F37 | Sensitive values stay in              | `Schema.Redacted`, `sensitive: true`, `Flow.private`                              | /i      | @plan.Inspection.O5      | built   |
| F38 | A debugger                            | rungs 1 to 6: `record`, `at`, `why`, `steps`, `find`, `until`                     | none    | none                     | planned |
| F39 | `flow check`                          | `flow check --app --all --format`                                                 | bin     | @plan.CommandLine.O5     | built   |
| F40 | `flow explain`, `flow graph`          | `explain <operand...>`, `graph [machine] --format mermaid`                        | bin     | @plan.CommandLine.O1     | built   |
| F41 | `flow story`                          | `list`, `describe`, `run --trace-output`                                          | bin     | @plan.CommandLine.O2     | built   |
| F42 | `flow trace`                          | `--step --actor --issues --at --attempt --entity`                                 | bin     | @plan.CommandLine.O4     | built   |
| F43 | CLI config and JSON envelope          | `flow.config.ts`, `defineConfig`, `--format json`                                 | bin, /t | @plan.CommandLine.O6     | built   |
| F44 | CLI output for people                 | source locations, grouped graph, story-like trace                                 | bin     | @plan.CommandLine.O3     | planned |
| F45 | FlowError and Diagnostic              | `FlowError`, `Diagnostic`, `Classification`, `render`, `Format`                   | .       | @plan.Diagnostics.O1     | built   |
| F46 | The error-code catalog                | `Code`, `ReportCode`, 92 codes with help                                          | ., /i   | @plan.Diagnostics.O2     | built   |
| F47 | Routes and installed form             | six `exports`, `flow` bin, peers                                                  | all     | @plan.Package.O1         | partly  |
| F48 | Safe failure output                   | `escaped`, `UNSAFE`, redacted rendering                                           | .       | @plan.Diagnostics.O4     | built   |

### Table B: fixture and combos

Fixtures marked **gap** have no source to cut an example from. A path is the best single source; the apps named after it
use the feature too (survey in the sidecar run, checked against the files below).

| id  | fixture to cut from                                                                        | usually used with |
| --- | ------------------------------------------------------------------------------------------ | ----------------- |
| F1  | `sign-in/machines/sign-in.ts`                                                              | F2, F3, F6        |
| F2  | `player/machines/player.ts` (`OFF`, `ON` with `BUFFERING`, `PLAYING`, `PAUSED`)            | F1, F5            |
| F3  | `sign-in/machines/sign-in.ts` (`emits: { SignedIn }`)                                      | F1, F7, F12       |
| F4  | `shop/machines/checkout-flow.ts`; `session/machines/row-menu.ts`                           | F1, F9            |
| F5  | `sign-in/machines/sign-in.ts` (`cooldown`, `unlock`); `player/machines/sleep-timer.ts`     | F2, F28           |
| F6  | `sign-in/machines/sign-in.ts` (`begin`, `verify` outcomes)                                 | F15, F16          |
| F7  | `home/machines/room.ts`; `chat/machines/thread.ts`                                         | F12, F8           |
| F8  | `kanban/machines/menu-action.ts` (`subroutine`); `shop/machines/card-form.ts` (`trait`)    | F2, F9            |
| F9  | `fixtures/rules.ts`; `number-input/machines/stepper.ts`                                    | F28, F31          |
| F10 | `session/mail-dom.ts` (`surfaceOf`)                                                        | F26, F27          |
| F11 | `cells/app.ts`; `sign-in/app.ts`                                                           | F12, F20          |
| F12 | `shop/app.ts`; `session/machines/session.ts`                                               | F3, F7            |
| F13 | `shop/stories/cleanups.ts`                                                                 | F11, F21          |
| F14 | `shop/operations/reads.ts`; `search/operations/reads.ts`                                   | F19, F26          |
| F15 | `lanes/machines/pushes.ts`; `shop/operations/writes.ts`                                    | F6, F16           |
| F16 | `transfers/machines/deposit.ts`; `cells/machines/cells.ts`                                 | F6, F21           |
| F17 | `chat/streams/chat-streams.ts`; `home/streams/live-readings.ts`                            | F18, F29          |
| F18 | `kanban/streams/board-socket.ts`; `home/streams/adapters.ts`                               | F17               |
| F19 | `chat/domain/messages.ts`; `transfers/domain/statement-domain.ts`; `kanban/domain/card.ts` | F14, F15, F24     |
| F20 | `cells/app.ts` (IndexedDB layer); `cells/machines/cells.ts` (`persist: true`)              | F21, F11          |
| F21 | `shop/stories/storage.ts`; `cells/stories/edges.ts`                                        | F16, F28          |
| F22 | **gap**: `storeContract` has no fixture user                                               | F20               |
| F23 | `shop/stories/tabs.ts` (fake tab world only)                                               | F20, F28          |
| F24 | `home/stories/hydration.ts`; `search/search-page-view.tsx`; `shop/header-view.tsx`         | F26, F19          |
| F25 | `kanban/stories/lazy-detail.ts`; `kanban/index.ts`                                         | F11, F28          |
| F26 | `kanban/board-view.tsx`; `number-input/line-stepper.tsx`; `sign-in/sign-in-view.tsx`       | F12, F24          |
| F27 | `number-input/presented-stepper.tsx`; `session/mail-dom.ts`                                | F26, F33          |
| F28 | `sign-in/stories/usual.ts`; `shop/stories/usual.ts`                                        | F29, F31          |
| F29 | `sign-in/server/layer.ts`; `chat/streams/chat-streams.ts` (`Fake.stream`)                  | F28, F17          |
| F30 | `shop/stories/hydration.ts`; `session/stories/hydration.ts`; `shop/stories/tabs.ts`        | F24, F28          |
| F31 | `fixtures/rules.ts` (`runRules`); **gap** for `ruleCoverage`, no fixture uses it           | F9, F28           |
| F32 | **gap**: only `tests/generated/` and `src/host/testing/generate.ts`; no fixture user       | F28               |
| F33 | `session/presentations/header.ts`; `number-input/presented-stepper.tsx`                    | F27, F28          |
| F34 | none (planned, @task.V3.T177)                                                              | F33, F26          |
| F35 | `cells/stories/*` with `samplesOf`; `sign-in/stories/samples.ts`                           | F28, F42          |
| F36 | `shop/inspection.ts`                                                                       | F37, F11          |
| F37 | `shop/inspection.ts` (`CardEntry`: `Schema.Redacted`, sensitive name)                      | F36, F24          |
| F38 | none (planned, @task.V3.T157 to @task.V3.T163)                                             | F36, F42          |
| F39 | any app: `nub run flow check --app shop`; no source, output only                           | F40               |
| F40 | `shop/` and `sign-in/` machines; output only                                               | F39               |
| F41 | `sign-in/stories/usual.ts` story ids; output only                                          | F42, F28          |
| F42 | `sign-in/stories/*` run, trace output only                                                 | F41, F35          |
| F43 | **gap**: `flow.config.ts` at package root, not a fixture                                   | F39               |
| F44 | none (planned, @task.V3.T31)                                                               | F39 to F42        |
| F45 | `shop/stories/findings.ts`; construction-fault cases                                       | F4, F46           |
| F46 | generated from `core/catalog.ts`; no fixture needed                                        | F45, F39          |
| F47 | **gap**: no packed-consumer example yet (@task.V3.T50)                                     | all               |
| F48 | **gap**: no fixture; cases under `tests/diagnostics/`                                      | F45               |

## Step 2: the proposal

### Pages, in reading order

Sections follow Effect's grouping (basics first, then data, then hosts, then tools). Every page is its title plus
examples (@task.V3.T34); the "after it" line says what the reader can do, for the prose round that comes later.

**1. Start**
- 1.1 *Install and routes*: add Flow and know which of the six routes to import (F47; only `.`, `/r`, `/t` until
  @task.V3.T50 passes).
- 1.2 *A first machine and app*: define a machine, put it in an app and send it an event (F1, F11, F12).
- 1.3 *A first Story*: run the machine under a Story and check it (F28).

**2. Machines**
- 2.1 *Memory fields*: declare typed memory with initial, input, private and optional values (F1).
- 2.2 *States and transitions*: nest states, enter and exit, and move on events (F2).
- 2.3 *Events and emits*: declare events with payloads, internal events and emitted events (F3).
- 2.4 *Guards and deny*: refuse a transition with a reason (F4).
- 2.5 *Timers and schedules*: start, cancel and fire a timer from a state (F5).
- 2.6 *Operation endings*: map success, failure, notSent and unknown onto events (F6).
- 2.7 *Context between machines*: read a parent's or a sibling's slot (F7).
- 2.8 *Fragments*: reuse a trait or a subroutine across machines (F8).
- 2.9 *Rules*: name what must always hold, in a machine (F9).
- 2.10 *The snapshot*: read a machine's current state and memory (F10).

**3. Runtime**
- 3.1 *App and setup*: list machines, ports and layers, and start a Runtime (F11).
- 3.2 *Actors and send*: address an actor by ref and send it (F12).
- 3.3 *Lifecycle and disposal*: stop a Runtime and see what was left unsettled (F13).

**4. Data**
- 4.1 *Reads*: declare a resource and read it into a machine (F14).
- 4.2 *Writes and lanes*: declare a transaction and choose latest, serialize or cancel (F15).
- 4.3 *Honest endings*: tell a failed write from one that may have been sent (F16).
- 4.4 *Streams*: subscribe to a live feed with reconnects (F17).
- 4.5 *A shared connection*: serve several streams from one socket (F18).
- 4.6 *Entities and domains*: keep records coherent across reads (F19; see Q6, partly built).

**5. Persistence**
- 5.1 *Persist a machine*: choose what survives reload and where it is stored (F20).
- 5.2 *Restore after reload*: boot with saved state, owed endings and a forget (F21).
- 5.3 *A custom store*: write a Store and check it against the contract (F22).

**6. Server and lazy loading**
- 6.1 *Dehydrate on the server*: capture a request's data safely (F24).
- 6.2 *Hydrate on the client*: wrap a subtree in `Hydrate` (F24).
- 6.3 *Lazy features*: list a machine as `{ id, load }` and adopt it later (F25).

**7. React**
- 7.1 *Provider and actors*: mount a Runtime and attach an actor to a component (F26).
- 7.2 *Views*: select a consistent view and show a time (F26).
- 7.3 *Emits in components*: react to an emitted event (F26, F3).
- 7.4 *The UI bridge*: spread `handle` on elements so their events become sends (F27; partly built).

**8. Testing**
- 8.1 *Stories*: script a run with send, advance, checkpoint and ensure (F28).
- 8.2 *Fakes*: stand in for a server with `Fake` and fake streams (F29).
- 8.3 *Reload, hydrate and tabs*: restore a Story mid-run (F30, F23).
- 8.4 *Judging with rules*: run every Story under rules and read rule coverage (F31, F9).
- 8.5 *Generated and property tests*: draw runs from a seed and replay a failure (F32; example gap).
- 8.6 *Story playback*: play a Story over the app's screens (F33; partly built).
- 8.7 *Samples and trace data*: take samples and read a run as data (F35).

**9. Inspect and command line**
- 9.1 *Inspect an app*: read structure without running (F36).
- 9.2 *Inspect a Runtime*: read a live cut and attach an inspector (F36).
- 9.3 *Sensitive values*: keep a card out of every output (F37).
- 9.4 *flow check*: check an app from the shell (F39, F43).
- 9.5 *flow explain and graph*: explain an element and draw the graph (F40).
- 9.6 *flow story*: list, describe and run a Story (F41).
- 9.7 *flow trace*: filter a trace by step, actor or issue (F42).

**10. Errors**
- 10.1 *FlowError and Diagnostic*: catch a failure and print it safely (F45, F48).
- 10.2 *Error code catalog*: look up a code and its fix (F46; generated).

**11. API reference** (generated): one section per route, 6 routes, from doc comments; plus *flow --help* (generated).

Planned features have no page: F34 (render step), F38 (debugger), F44 (CLI for people). Page count by section:
3 + 10 + 3 + 6 + 3 + 3 + 4 + 7 + 7 + 2 = 48; only 10.2 is generated, so 47 are written.

### Examples per page

Each example is 10 to 40 lines, imports `flow-state` (or a route), type-checks and runs as shown. Names are file names
under `apps/docs/examples/` (proposed). Source is the fixture in Table B, cut down.

| page       | examples (name: features)                                    | source                                                          |
| ---------- | ------------------------------------------------------------ | --------------------------------------------------------------- |
| 1.2        | `first-machine`: F1, F2, F11, F12                            | `cells/app.ts`, `sign-in/machines/sign-in.ts`                   |
| 1.3        | `first-story`: F28                                           | `sign-in/stories/usual.ts`                                      |
| 2.1        | `memory-fields`: F1 (initial, input, private, optional)      | `sign-in/machines/sign-in.ts`                                   |
| 2.2        | `nested-states`: F2                                          | `player/machines/player.ts`                                     |
| 2.3        | `events-and-emits`: F3                                       | `sign-in/machines/sign-in.ts`                                   |
| 2.4        | `deny-a-move`: F4                                            | `shop/machines/checkout-flow.ts`                                |
| 2.5        | `cooldown-timer`: F5, F2                                     | `sign-in/machines/sign-in.ts`, `player/machines/sleep-timer.ts` |
| 2.6        | `operation-endings`: F6, F16                                 | `sign-in/machines/sign-in.ts`                                   |
| 2.7        | `context-slot`: F7                                           | `home/machines/room.ts`                                         |
| 2.8        | `trait`, `subroutine`: F8                                    | `shop/machines/card-form.ts`, `kanban/machines/menu-action.ts`  |
| 2.9        | `machine-rules`: F9                                          | `number-input/machines/stepper.ts`                              |
| 2.10       | `read-snapshot`: F10                                         | `session/mail-dom.ts`                                           |
| 3.x        | `app-setup`, `send-by-ref`, `dispose-runtime`: F11, F12, F13 | `shop/app.ts`, `shop/stories/cleanups.ts`                       |
| 4.1        | `read-a-resource`: F14                                       | `search/operations/reads.ts`                                    |
| 4.2        | `latest-lane`, `serialize-lane`: F15                         | `lanes/machines/pushes.ts`                                      |
| 4.3        | `unsure-deposit`: F16, F6                                    | `transfers/machines/deposit.ts`                                 |
| 4.4        | `live-feed`: F17                                             | `chat/streams/chat-streams.ts`                                  |
| 4.5        | `one-socket`: F18, F17                                       | `kanban/streams/board-socket.ts`                                |
| 4.6        | `statement-domain`: F19 (after Q6)                           | `transfers/domain/statement-domain.ts`                          |
| 5.1        | `persist-cart`: F20                                          | `cells/app.ts`, `cells/machines/cells.ts`                       |
| 5.2        | `restore-and-forget`: F21                                    | `shop/stories/storage.ts`                                       |
| 5.3        | `custom-store`: F22                                          | **gap** (cut from `src/host/store.ts` contract)                 |
| 6.1, 6.2   | `dehydrate-request`, `hydrate-subtree`: F24                  | `home/stories/hydration.ts`, `search/search-page-view.tsx`      |
| 6.3        | `lazy-feature`: F25                                          | `kanban/stories/lazy-detail.ts`                                 |
| 7.1, 7.2   | `provider`, `use-view`, `use-now`: F26                       | `kanban/board-view.tsx`, `sign-in/sign-in-view.tsx`             |
| 7.3        | `on-emit`: F26, F3                                           | `number-input/line-stepper.tsx`                                 |
| 7.4        | `handle-props`: F27                                          | `number-input/presented-stepper.tsx`                            |
| 8.1        | `usual-story`: F28                                           | `sign-in/stories/usual.ts`                                      |
| 8.2        | `fake-server`, `fake-stream`: F29                            | `sign-in/server/layer.ts`, `chat/streams/chat-streams.ts`       |
| 8.3        | `reload-step`, `hydrate-step`, `second-tab`: F30, F23        | `shop/stories/hydration.ts`, `shop/stories/tabs.ts`             |
| 8.4        | `story-rules`: F31; `rule-coverage` is a **gap**             | `fixtures/rules.ts`                                             |
| 8.5        | `property-test`: F32                                         | **gap**                                                         |
| 8.6        | `presentation`: F33                                          | `session/presentations/header.ts`                               |
| 8.7        | `samples`, `trace-view`: F35                                 | `sign-in/stories/samples.ts`                                    |
| 9.1, 9.2   | `inspect-app`, `inspect-runtime`: F36                        | `shop/inspection.ts`                                            |
| 9.3        | `redacted-card`: F37                                         | `shop/inspection.ts`                                            |
| 9.4 to 9.7 | shell blocks: F39 to F43, with output pasted from a real run | commands against `shop`, `sign-in`                              |
| 10.1       | `catch-flow-error`: F45, F48                                 | **gap** (cut from `shop/stories/findings.ts`)                   |

### Generated versus written

| what                         | comes from                                         | how it stays true                             |
| ---------------------------- | -------------------------------------------------- | --------------------------------------------- |
| API reference, six routes    | doc comments on each route's exports               | freshness gate; no comment fails              |
| Error-code catalog (F46)     | `core/catalog.ts` rows and each code's help        | generator (@task.V3.T33); freshness gate      |
| CLI help (F39 to F43)        | the `flow` runner's `--help` per command           | snapshot of the output, same gate             |
| Concept pages 1 to 10        | hand-written: title plus examples now, prose later | `npm pack` example type-check and run         |
| Mermaid in `flow graph` page | `flow graph --format mermaid` output               | render check with `pele` (decided 2026-11-29) |

### Gaps

- **No fixture to cut from:** F22 (custom store), F32 (property tests), F31's `ruleCoverage`, F43 (`flow.config.ts`),
  F47 (packed consumer), F48 (safe output). Each needs a new, small example written for the docs.
- **Planned, not documented:** F34 (@task.V3.T177), F38 (@task.V3.T157 to @task.V3.T163), F44 (@task.V3.T31).
- **Partly built, document only the built part:** F19 (entity redesign, @task.V3.T171, deferred), F23 (real Web Lock,
  @task.V3.T27), F27 and F33 (@task.V3.T108 in review), F47 (@task.V3.T50).
- **Every example:** fixtures import by relative path into `src/`; a docs example imports `flow-state`. The
  `npm pack` check is what proves the rewrite.
- **Not checked:** the Next host proofs for F24 (@task.V3.T116) live outside `fixtures/`; the sidecar's fixture
  survey was spot-checked by grep, not read file by file.

## Questions

**Q1. Where do Stories and testing sit?**
- A (recommended): one *Testing* section after React (8.x above); feature pages link to it and carry no test code.
- B: every feature page ends with a "Test it" example; no Testing section.
- C: both: the section, plus a short "Test it" example on the pages for F6, F15, F17 and F24.

**Q2. Does the CLI get its own section?**
- A (recommended): yes, section 9 holds inspect and the command line as two groups; each command is one page.
- B: fold the commands into Inspect, one page for all four.
- C: put the commands in Testing, since `flow story` and `flow trace` run Stories.

**Q3. What about planned features (F34, F38, F44)?**
- A (recommended): no page; they enter the docs when built.
- B: a stub page titled with "planned" and no examples.
- C: one "Roadmap" page listing them by title.

**Q4. Where do examples come from?**
- A (recommended): hand-written, simpler copies in `apps/docs/examples/`, imports of `flow-state`, checked by the
  `npm pack` example check; fixtures are the source to cut from (the user's 2026-11-29 rule).
- B: region markers in the fixtures, extracted at docs build, one source of truth.
- C: A, plus a drift check that fails when a fixture an example was cut from changes shape.

**Q5. Page granularity?**
- A (recommended): one page per feature, about 46 pages, as Effect's `ai-docs` has one file per topic.
- B: one page per section (10 pages), many examples each.
- C: A for sections 2 to 5, B for the rest.

**Q6. Entities (F19, @task.V3.T171 deferred) before the redesign?**
- A (recommended): hold page 4.6 until @task.V3.T171; the freshness gate would fail on a surface about to change.
- B: write it now with the current surface, and rewrite it after the redesign.
- C: document only `entity` and `read`, leave domains out.

**Q7. How much doc-comment work before the reference is useful?**
- A (recommended): adopt Effect's tags (`@since`, `@category`, `@example`) on exported API, and make a missing
  doc comment a docs-freshness failure.
- B: keep the current comment shape; the reference is a plain signature list.
- C: A for `.`, `/react`, `/testing` now; the other three routes later.
