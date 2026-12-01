---
page docs-site-plan
description Revised site plan, complete feature matrix (F1-F65), 24 un-smooshed guide pages, real-machine interactive diagrams, and concept-grouped API references.
---
# Flow State documentation: complete feature matrix and site plan

**Bottom line:** the Flow State docs site consists of **24 authored MDX guide pages** across 4 progressive groups
(**Start Here**, **Core Concepts**, **Verification**, **Production**) plus **15 concept-grouped API Reference pages**
under `/reference/*` modeled after Effect v4's API reference (`effect.website/docs/v4/api`). The generated `/errors`
74-code catalog page is removed; users rely on the practical **Errors** guide and `npx flow explain <Code>`. Every
built feature in F1–F65 has one dedicated page with no smooshed multi-concept dumps, every sidebar title fits on one
line inside the `240px` sidebar (`<= 19` chars), every concept page opens with an interactive diagram built from
actual `flow-state` machines right after its first paragraph, and every CLI terminal output sits inside a collapsible
`<details>` block.

**Audience & rubric:** TypeScript + React developers with basic Effect (`Schema`, `Effect`, `Layer`) familiarity,
judged against @page.docs-rubric (fresh-eyes clarity, React-first flow, plain-English prose without API soup, short
highlighted code blocks, 100% real v3 APIs, and blind Hydrogen comprehension interviews).

---

## Part 1: Architectural Overhaul & Quality Standards

### 1.1 Un-Smooshing & Sidebar Width Budget

`apps/docs/src/pages/_root.css` fixes `--vocs-spacing-sidebar: 240px` at `14.875px` item text (`0.875rem` of `17px`)
with italic serif section headers (`0.9375rem`). Previously, 7+ sidebar items exceeded 24–37 characters and wrapped
across multiple lines (`Static Analysis, Inspection & the CLI`, `Persistence, Reload & Second Tabs`,
`Guards, Schedules & Invariants`, `Composition: Fragments & Context`, `Testing, Rules & Property Runs`,
`Server Rendering & Lazy Features`, `Presentations & the UI Bridge`), while distinct topics were compressed into one
page and advanced options from `fixtures/` and `tests/` were omitted.

Rules enforced across `apps/docs/vocs.config.ts`:
- **One concept per page:** every major concept gets its own deep guide (`Guards`, `Schedules`, `Rules`, `Traits`,
  `Subroutines`, `Context`, `Inspection`, `CLI`, `Privacy & Redaction`, `Presentations`, `Entities & Domains`,
  `Server Rendering`, `Lazy Loading`).
- **Short sidebar labels:** group headers `<= 13` characters (`Start Here`, `Core Concepts`, `Verification`,
  `Production`, `API Reference`); guide titles `<= 19` characters; API sub-pages `<= 18` characters.
- **No `/errors` route:** remove `/errors` from `apps/docs/vocs.config.ts`, stop emitting `errors.md` in
  `apps/docs/scripts/generate.ts` and `apps/docs/scripts/site.ts`, delete `apps/docs/scripts/errors.ts` and
  `apps/docs/generated/errors.md` / `apps/docs/src/pages/errors.md`, and replace all `/errors` links with
  [Errors](/production/errors) plus `npx flow explain <Code>`.

### 1.2 Real-Machine Interactive Diagrams (`visual-effect` Architecture)

Previously, 9 of 16 `.mdx` guides had zero diagrams, only 1 (`fragments-and-context.mdx`) placed a figure near the
top, and **0 of 10** components under `apps/docs/src/components/` imported from `flow-state*`—they ran disconnected
`useState` toy reducers instead of real Flow State runtimes.

Modeled on Kit Langton's `visual-effect` (`https://effect.kitlangton.com/`, `https://github.com/kitlangton/visual-effect`):
1. **Top-of-page placement:** every guide places its primary interactive diagram (or architecture/flow figure)
   **immediately after the opening hook paragraph**, before the first `##` section or dense prose.
2. **Backed by real `flow-state` machines:** interactive components run real `definition`, `machine`, `app`,
   `runtimeSetup`, `Fake.server` / `Fake.stream`, `layerMemory`, `Story`, `inspect(runtime)` (`RuntimeCut`), and
   `attachInspector` (`InspectorBuffer`) inside `<FlowProvider>` (using the `flow-state*` aliases already configured in
   `apps/docs/tsconfig.json`).
3. **Shared visual grammar (`apps/docs/src/components/diagram-stage.tsx`):**
   - **Synced TypeScript code panel:** renders the exact minimal machine/contract snippet beside the canvas, moving line
     highlights in lockstep with the active transition, lane policy, schedule, guard refusal, or honest outcome.
   - **Playback + perturbation controls:** `▶ Play` / `❚❚ Pause` / `← Step` / `Step →` / `↺ Reset` for guided
     scenarios, alongside live trigger buttons (`⚡ Send`, fault switches, virtual-clock `Advance`) that mutate the
     real `Runtime`.
   - **Drafting-sheet semantics (`_root.css`):** sharp 0-radius geometry using `--fs-mark` (active/in-flight), `--fs-ok`
     (confirmed truth), `--fs-warn` (queued / held / `unknown` / `notSent`), `--fs-err` (cancelled / interrupted /
     denied), respecting `prefers-reduced-motion`.

#### Flagship Redesign: `Concurrency Lanes & Honest Endings` (`<ConcurrencyDemo />`)

Replaces the fake reducer in `apps/docs/src/components/concurrency-demo.tsx` (which ignored the `"latest"` lane,
collapsed attempts into a static single box, and had a `"Send deposit"` copy bug) with a real `DepositMachine` +
`deposit` `transaction` + `Bank` `Fake.server` + `inspect(runtime)` `RuntimeCut` visualizer:
- **All 4 concurrency lanes:** `"reject"`, `"latest"`, `"serialize"`, `"cancel"` (matching `src/contract.ts`).
- **3-track spatial swimlane stage:**
  - **Track 1 — Client Machine (`DepositMachine`):** current state pill (`READY`, `SENDING`, `CHECKING`, `DONE`),
    snapshot `actions`, and live synced line highlight on `concurrency: "..."` and `unknown: E.Unsure`.
  - **Track 2 — Runtime Write Lane Timeline:** horizontal attempt bars rendered directly from `RuntimeCut.lanes`—showing
    `#2` bouncing immediately as `notSent` (`reject`), collapsing pending intent into the latest queued slot (`latest`),
    waiting in FIFO order (`serialize`), or firing a visible `--fs-err` interruption pulse across `#1` (`cancel`).
  - **Track 3 — Server Truth (`Bank.truth`):** live `$0.00 → $5.00` balance alongside wire packet motion; when
    `Drop response ON` activates `Bank.deposit.drop({ at: "response" })`, the request reaches Server (`$5.00`, green
    `--fs-ok`) while the ACK packet breaks mid-wire (`--fs-warn`), moving Client honestly to `CHECKING` (`Held` lane)
    without double-charging.
- **Guided + manual modes:** `▶ Double-click demo` and `▶ Dropped response demo` presets with `Play / Pause / Step`,
  plus manual `⚡ Deposit $5`, `Server 200 OK`, `Drop response` toggle, and `Reset`.

### 1.3 Collapsible `<details>` CLI Outputs & CSS Support

Every page displaying terminal or JSON output from `flow` commands (`Getting Started`, `What is Flow State?`, `CLI`,
`Inspection`, `Guards`, `Errors`) keeps the runnable shell command visible in a short ` ```sh ` block and places the
captured output inside a collapsed `<details>` disclosure immediately below it:

```html
<details>
  <summary>Output: flow check --all (3 apps verified)</summary>
  ...
</details>
```

Add clean drafting-sheet rules for `details` / `summary` in `apps/docs/src/pages/_root.css` (monospace summary bar,
hairline `--fs-rule` border, `var(--fs-paper-deep)` background, crisp open/closed marker).

### 1.4 Cross-Linking & Pipeline Alignment

- **Cross-links everywhere:** every guide links **inline** whenever mentioning another concept, includes a `## Related
  guides` section at the bottom, and links directly to its owning `/reference/*` page(s) (previously 14 of 16 guides
  had zero `/reference/*` links and nearly zero inline cross-links).
- **Executable proof wiring:** `apps/docs/prove/examples.test.ts` and `apps/docs/prove/prove.ts` remain green on every
  slice. New/split pages correspond to dedicated executable proof modules under `apps/docs/examples/` (expanding the
  existing `01-start`..`10-errors` layout to match every new guide page).
- **Mermaid render gate:** when Mermaid diagrams are emitted (e.g., static architecture previews), `apps/docs/scripts/build.ts`
  checks them with `pele` per @task.V3.T33.

---

## Part 2: Complete Feature Matrix (F1–F65)

Every public API in `packages/flow-state-v3/src/` (`package.json` routes `.`, `./react`, `./testing`, `./inspect`,
`./persistence`, `./server`, and `flow` CLI) and every pattern exercised across `fixtures/` and `tests/` maps to one
home guide, one API reference page, a diagram/UI plan, and an executable proof file.

| ID  | Feature                                                                                                                                                                                 | Status                           | Home Guide                   | API Reference                                          | Diagram / UI                | Proof File                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------- | ------------------------------------------------------ | --------------------------- | -------------------------------------------------- |
| F1  | `definition`, `machine`, typed memory (`initial`, `input`, `optional`)                                                                                                                  | built                            | `/concepts/machines`         | `/reference/core/machines`                             | `<MachineStepper />`        | `02-machines/01-memory-and-states.ts`              |
| F2  | Nested states, `history`, `target: "self"`, `Flow.entry` / `Flow.exit`, `S.X.is`                                                                                                        | built                            | `/concepts/machines`         | `/reference/core/machines`                             | `<MachineStepper />`        | `02-machines/01-memory-and-states.ts`              |
| F3  | `events`, `internalEvents`, `emits` (`E.X.from`), `Snapshot` (`operations`, `schedules`, `issues`)                                                                                      | built                            | `/concepts/machines`         | `/reference/core/machines`                             | `<MachineStepper />`        | `02-machines/01-memory-and-states.ts`              |
| F4  | `app(...)` static graph & identity checks                                                                                                                                               | built                            | `/concepts/app-and-runtime`  | `/reference/core/runtime`                              | `<RuntimeLifecycleDemo />`  | `03-runtime/01-app-and-runtime.ts`                 |
| F5  | `actorRef` (input-keyed & singleton), `runtimeSetup` + Effect `Layer`                                                                                                                   | built                            | `/concepts/app-and-runtime`  | `/reference/core/runtime`                              | `<RuntimeLifecycleDemo />`  | `03-runtime/01-app-and-runtime.ts`                 |
| F6  | Runtime lifecycle (`construct`, `ready`, `ensureActor`, `createActor`, `dispose`, `unsettledWrites`, `RuntimeDefaults`)                                                                 | built                            | `/concepts/app-and-runtime`  | `/reference/core/runtime`                              | `<RuntimeLifecycleDemo />`  | `03-runtime/01-app-and-runtime.ts`                 |
| F7  | `<FlowProvider>` (`setup`, `runtime`, `surface`), `useActorByRef` (ensure / observe / `null`)                                                                                           | built                            | `/concepts/react`            | `/reference/react`                                     | `<ReactBridgeDemo />`       | `07-react/01-provider-and-views.tsx`               |
| F8  | `useActor` (`input`, reactive `props`, `onProps`, `P.prop.change`), `useView`, `useOnEmit`, `useNow`                                                                                    | built                            | `/concepts/react`            | `/reference/react`                                     | `<ReactBridgeDemo />`       | `07-react/02-emits-handles-and-time.tsx`           |
| F9  | `resource` reads (`staleTime`, `gcTime`, `persist`, `output`, `set`, `update`, `refetch`, `invalidate`, `subscribe`, `ReadRow`)                                                         | built                            | `/concepts/operations`       | `/reference/core/contracts`                            | `<ConcurrencyDemo />`       | `04-data/01-reads-and-writes.ts`                   |
| F10 | `transaction` writes & all 4 lanes (`reject`, `latest`, `serialize`, `cancel`)                                                                                                          | built                            | `/concepts/operations`       | `/reference/core/contracts`                            | `<ConcurrencyDemo />`       | `04-data/01-reads-and-writes.ts`                   |
| F11 | `attempt` metadata, `idempotency`, `basedOn`, `progress`, `guarded`, `optimistic`, `retry`, `cancel` (`onDispose`)                                                                      | built                            | `/concepts/operations`       | `/reference/core/contracts`                            | `<ConcurrencyDemo />`       | `04-data/01-reads-and-writes.ts`                   |
| F12 | Honest endings (`Outcome.success`, `Outcome.failure`, `Outcome.unknown`, `Flow.uncertain`, `Flow.NotSent`, `Flow.ignore`)                                                               | built                            | `/concepts/operations`       | `/reference/core/contracts`                            | `<ConcurrencyDemo />`       | `04-data/01-reads-and-writes.ts`                   |
| F13 | `stream` (`"latest"` vs `"every"`), `activities`, `subscribe.each`, `when`, `O.x.refetch`                                                                                               | built                            | `/concepts/streams`          | `/reference/core/contracts`                            | `<MultiplexHubDiagram />`   | `04-data/02-streams.ts`                            |
| F14 | Positioned `"every"` streams (`position`, `catchUp`, `fills`, `Feed.more`/`done`/`gone`, `O.x.bookmark`, `reconnect`, `idleTime`)                                                       | built                            | `/concepts/streams`          | `/reference/core/contracts`                            | `<MultiplexHubDiagram />`   | `04-data/02-streams.ts`                            |
| F15 | `Feed.MultiplexHub`, `Feed.multiplex`, `Feed.live`, `Feed.ping`, `Feed.down`, `Feed.callback`, `FeedFailure`                                                                            | built                            | `/concepts/streams`          | `/reference/core/contracts`                            | `<MultiplexHubDiagram />`   | `04-data/02-streams.ts`                            |
| F16 | Normalized `entity` (`.order`, `.patch`, `.delete`, `.delta`, `.row`, `.get`)                                                                                                           | built *(evolving @task.V3.T171)* | `/concepts/domains`          | `/reference/core/domains`                              | `<DomainStoreDemo />`       | `04-data/03-entities-and-domains.ts`               |
| F17 | `domain` (`read`, `write`, `listen`, `basedOn`, `predicts`, `confirms`, `more`, `get`), 14 `where` combinators                                                                          | built *(evolving @task.V3.T171)* | `/concepts/domains`          | `/reference/core/domains`                              | `<DomainStoreDemo />`       | `04-data/03-entities-and-domains.ts`               |
| F18 | Guards & `deny("Reason")`, ordered multi-branch transitions                                                                                                                             | built                            | `/concepts/guards`           | `/reference/core/machines`                             | `<GuardFlowDemo />`         | `02-machines/02-guards.ts`                         |
| F19 | Operation guards (`O.x.idle`, `O.x.retryable`), `Flow.guard`, previewing with `check(snapshot, event)` & `GuardOutcome`                                                                 | built                            | `/concepts/guards`           | `/reference/core/runtime`                              | `<GuardFlowDemo />`         | `02-machines/02-guards.ts`                         |
| F20 | `schedules`, auto-cancel on exit, `armOn` (`Flow.entry`), `disarmOn`, `restartOn`                                                                                                       | built                            | `/concepts/schedules`        | `/reference/core/machines`                             | `<ScheduleTimelineDemo />`  | `02-machines/03-schedules.ts`                      |
| F21 | Keyed schedules (`{ key, keys }`), `{ pausedBy, paused }`, dynamic duration functions, `Effect.Schedule`                                                                                | built                            | `/concepts/schedules`        | `/reference/core/machines`                             | `<ScheduleTimelineDemo />`  | `02-machines/03-schedules.ts`                      |
| F22 | `.rules({ invariants, turns, terminals })`, state-scoped `{ in: S.X, check }`, standalone `rules(...)`, `RuleToken`                                                                     | built                            | `/concepts/rules`            | `/reference/core/machines`                             | `<RuleMonitorDemo />`       | `02-machines/04-rules.ts`                          |
| F23 | `trait` composition, `hostEvents`, `Flow.state(..., { traits })`, recursive traits-in-traits                                                                                            | built                            | `/concepts/traits`           | `/reference/core/machines`                             | `<TraitsDemo />`            | `02-machines/05-traits.ts`                         |
| F24 | `.each({ of, by, max })`, `.resumable()`, `.resetOn`, fragment `input`, `Flow.callback`/`notify`, `Flow.guard`, `whenAbandoned`                                                         | built                            | `/concepts/traits`           | `/reference/core/machines`                             | `<TraitsDemo />`            | `02-machines/05-traits.ts`                         |
| F25 | `subroutine`, `Flow.exit`, `raise`, exhaustive exit mapping, nested subroutines + traits                                                                                                | built                            | `/concepts/subroutines`      | `/reference/core/machines`                             | `<SubroutineDemo />`        | `02-machines/06-subroutines.ts`                    |
| F26 | `Flow.context` (direct & derived `reads`/`select`), app + `actorRef` wiring, `onContext` reactions                                                                                      | built                            | `/concepts/context`          | `/reference/core/machines`                             | `<ThemeContextDemo />`      | `02-machines/07-context.ts`                        |
| F27 | Inter-actor `send(to, event)`, cycle-safe `Machine<typeof D>`, `loopGuard`                                                                                                              | built                            | `/concepts/context`          | `/reference/core/machines`                             | `<ThemeContextDemo />`      | `02-machines/07-context.ts`                        |
| F28 | Inert Stories (`Story.app`, `Story.machine`, `Story.fragment`) & step DSL (`ensure`, `create`, `send`, `advance`, `together`, `checkpoint`, `render`, `detach`, `dispose`)              | built                            | `/tooling/stories-and-fakes` | `/reference/testing/stories`                           | `<StoryTimelineDemo />`     | `08-testing/01-stories-and-fakes.ts`               |
| F29 | `Fake.server`, `Fake.call`, `Fake.control`, `Fake.http`, `Fake.world` (`hold`, `release`, `drop`, `lose`, `late`, `never`, `duplicate`, `refuse`, `close`, `cleanup`, `idempotencyKey`) | built                            | `/tooling/stories-and-fakes` | `/reference/testing/fakes`                             | `<StoryTimelineDemo />`     | `08-testing/01-stories-and-fakes.ts`               |
| F30 | `Fake.stream` (`live`, `emit`, `ping`, `down`, `fail`, `close`, `catchUpPage`, `ignoreAbort`), `Fake.network`, `Fake.storage`, `Fake.locks`                                             | built                            | `/tooling/stories-and-fakes` | `/reference/testing/fakes`                             | `<StoryTimelineDemo />`     | `08-testing/01-stories-and-fakes.ts`               |
| F31 | Rule enforcement (`StoryFailed`, `verdictOf`, `expectBroken`, `off`), `ruleCoverage`, `storyCompiled`, `buildRunIndex`                                                                  | built                            | `/tooling/testing`           | `/reference/testing/property`                          | `<PropertySweepDemo />`     | `08-testing/03-rules-generated-runs-and-traces.ts` |
| F32 | Property tests (`samplesOf`, `generate`, `profileTables`, `propertyTest`, `PropertyTestFailed`, `print`), `pairSweep` (`FAULTS`, `PHASES`)                                              | built                            | `/tooling/testing`           | `/reference/testing/property`                          | `<PropertySweepDemo />`     | `08-testing/03-rules-generated-runs-and-traces.ts` |
| F33 | Programmatic Story assertions (`traceView`, `evidenceOf`, `turnsOf`, `publishedOf`, `recordLiterals`, `writerDecodes`, `Horizon`)                                                       | built                            | `/tooling/testing`           | `/reference/testing/playback`                          | `<PropertySweepDemo />`     | `08-testing/03-rules-generated-runs-and-traces.ts` |
| F34 | `definePresentation` (`Scene`, `pacing`, `play`, `StoryPlayer`, `StoryFrame`, `frameSurface`, `observe`, `onReport`)                                                                    | built                            | `/tooling/presentations`     | `/reference/testing/playback`                          | `<PresentationDemo />`      | `08-testing/04-presentations.tsx`                  |
| F35 | React UI bridge (`handle`, `handle.declare`, `handle.callback`, `handle.useCallback`, `handle.skip`, `handle.presenting`) & DOM `connect` / `connect.all`                               | built                            | `/tooling/presentations`     | `/reference/react`, `/reference/core/rows-and-dom`     | `<PresentationDemo />`      | `08-testing/04-presentations.tsx`                  |
| F36 | Static & live inspection (`inspect(app)` → `Model`, `render`, `inspect(runtime)` → `RuntimeCut`, `attachInspector` callback & `InspectorBuffer`)                                        | built                            | `/tooling/inspection`        | `/reference/inspect`                                   | `<InspectorLiveDemo />`     | `09-inspect/01-inspect-and-traces.ts`              |
| F37 | Trace artifact APIs (`trace.export`, `import`, `sections`, `summary`, `compare`, `coverage`)                                                                                            | built                            | `/tooling/inspection`        | `/reference/inspect`                                   | `<InspectorLiveDemo />`     | `09-inspect/01-inspect-and-traces.ts`              |
| F38 | `flow.config.ts` (`defineConfig`: `apps`, `stories`, `silence`, `digestKey`), `--format json` & exit codes                                                                              | built                            | `/tooling/cli`               | `/reference/testing/stories`                           | `<CliExplorerDemo />`       | `09-inspect/02-command-line.ts`                    |
| F39 | CLI suite (`flow check`, `explain`, `graph`, `story list/describe/run`, `trace` live + artifact query flags)                                                                            | built                            | `/tooling/cli`               | `/reference/inspect`                                   | `<CliExplorerDemo />`       | `09-inspect/02-command-line.ts`                    |
| F40 | Privacy & redaction (`Schema.Redacted`, `{ sensitive: true }`, `Flow.private` on memory & events, `digestKey` HMAC, `render`/`renderAll`)                                               | built                            | `/tooling/privacy`           | `/reference/inspect`, `/reference/core/errors`         | `<RedactionBoundaryDemo />` | `09-inspect/03-privacy-and-redaction.ts`           |
| F41 | Opt-in persistence (`persist: true`, `layerIndexedDb({ database })`, `layerMemory`, `scope`, `captureMs`, `dispose({ forget: true })`)                                                  | built                            | `/production/persistence`    | `/reference/persistence`                               | `<PersistenceTabsDemo />`   | `05-persistence/01-persist-and-restore.ts`         |
| F42 | Reload recovery (`Restored`, `lostAcked`), quarantine & releases, multi-tab locks (`Tab`, `openTab`, `closeTab`, `inTab`, `forkReloads`, `hide`/`show`/`freeze`/`resume`)               | built *(evolving @task.V3.T27)*  | `/production/persistence`    | `/reference/persistence`, `/reference/testing/stories` | `<PersistenceTabsDemo />`   | `08-testing/02-reloads-hydration-and-tabs.ts`      |
| F43 | `StorageFailure` (`quota`, `closed`, `aborted`, `fenced`, `failed`), `Fake.storage`, custom `Store` / `StoreScope` & `storeContract`                                                    | built                            | `/production/persistence`    | `/reference/persistence`, `/reference/testing/stories` | `<PersistenceTabsDemo />`   | `05-persistence/01-persist-and-restore.ts`         |
| F44 | SSR (`dehydrate`, `Hydration`, `<Hydrate>`, multi-`<Hydrate>` sharing, `payload.omitted`, `.dehydrate()`, `.hydrate()`, error cases)                                                    | built                            | `/production/ssr`            | `/reference/server`, `/reference/react`                | `<HydrationFlowDemo />`     | `06-server/01-dehydrate-and-hydrate.tsx`           |
| F45 | Code-splitting lazy machines (`{ id, load }`, lazy `context`, `lazyLoadTimeout`, static-graph visibility)                                                                               | built                            | `/production/lazy`           | `/reference/core/runtime`                              | `<LazyLoadDemo />`          | `06-server/02-lazy-machines.ts`                    |
| F46 | Boundary errors (`FlowError`, `Diagnostic`, `Code`, `Classification`, boot failures, `render`/`renderAll`, `flow explain <Code>`)                                                       | built                            | `/production/errors`         | `/reference/core/errors`                               | `<ErrorBoundaryDemo />`     | `10-errors/01-flow-errors-and-diagnostics.ts`      |
| F47 | Install, peer requirements, 6 package entry points (`flow-state/*`)                                                                                                                     | built                            | `/getting-started`           | `/reference`                                           | `<FirstBookmarkDemo />`     | `01-start/03-getting-started.tsx`                  |
| F48 | React `render()` step in Stories (`Story.render`, `Story.machine.render`, `Heard` / `Commit` / `SelectorThrow`, React rules)                                                            | built (@task.V3.T177)            | `/tooling/testing`           | `/reference/testing/stories`                           | `<PropertySweepDemo />`     | `08-testing/04-presentations.tsx`                  |

*(Plus F49–F65 detail flags inside the tables above—e.g. F49 `surfaceOf` (`core`), F50 `Tab` visibility transitions (`persistence`), F51 `Story.fragment` (`traits`/`subroutines`), F52 `Story.machine` (`stories-and-fakes`), F53 `Fake.network`/`Fake.locks` (`stories-and-fakes`), F54 `pairSweep` (`testing`), F55 DOM `connect` (`presentations`), F56 `trace.compare`/`summary`/`coverage` (`inspection`), F57 `flow trace` artifact query flags (`cli`), F58 `check(snapshot, event)` (`guards`), F59 keyed & paused schedules (`schedules`), F60 state-scoped `invariants` & `terminals` (`rules`), F61 `.each` / `.resumable()` / `.resetOn` (`traits`/`subroutines`), F62 `Flow.callback` / `Flow.guard` (`traits`), F63 `onContext` / `send` (`context`), F64 `onProps` / `P.prop.change` (`react`), F65 `RuntimeDefaults` (`app-and-runtime`).)*

---

## Part 3: Complete Guide Site Outline (24 Pages Across 4 Groups)

Every page follows @page.docs-rubric: open with a sharp 1-paragraph problem/thesis hook, **place the interactive
`flow-state` diagram immediately below paragraph 1** (with synced code), teach with `<= 22`-line human-written snippets,
link inline and at the footer to related guides and `/reference/*` pages, and wrap CLI outputs in `<details>`.

### Group 1: `Start Here` (10 chars)

1. **`What is Flow State?`** [19 chars] (`/` — `apps/docs/src/pages/index.mdx`, proof `01-start/02-bank-walkthrough.tsx`)
   - **Top Diagram (after paragraph 1):** `<BankOverviewDemo />` (upgraded compact interactive Bank Deposit machine
     running real `DepositMachine` + `Bank` `Fake.server` showing click -> write lane -> server truth -> UI state,
     replacing wall-of-text delay before visuals).
   - **Sections:**
     1. Thesis: local-first React co-framework built on Effect; the 4 pillars (static graph, fragments, invariants,
        inert Stories).
     2. Progressive **Bank Deposit** walkthrough (with inline links to every concept guide!): machine + nested states →
        `resource` / `transaction` / `stream` + `Outcome` + `actions` / `activities` → `Guards` + `Schedules` +
        `Rules` → `Traits` + `Subroutines` (`<FragmentsDiagram />` & `<RecursiveFragmentsDiagram />` interactive
        upgrades) → `Context` (`Theme`) → `React` local actors → `Stories & Fakes` → `Testing` (`ruleCoverage`,
        `propertyTest`) → `Presentations` → `CLI` (`flow check`, `flow explain`, `flow story run` outputs inside
        **collapsible `<details>` blocks**) → Production summary (`Persistence`, `Server Rendering`, `Lazy Loading`,
        `Errors`).
   - **Cross-links:** inline links from every walkthrough subsection to its deep guide; footer map to all 24 guides +
     `/reference`.

2. **`Getting Started`** [15 chars] (`/getting-started` — `getting-started.mdx`, proof `01-start/03-getting-started.tsx`)
   - **Top Diagram (after paragraph 1):** `<FirstBookmarkDemo />` (interactive real `BookmarkMachine` + `Fake.server` +
     synced code showing the 5-minute save button, double-click `notSent`, and dropped-connection `CHECKING` state).
   - **Sections:** Install & peer requirements (Node 22+, TS 5.5+, Effect 4.1+, React 18.3+/19) → Step 1: Effect service
     & `transaction` → Step 2: `definition` & `machine` → Step 3: `app`, `runtimeSetup`, `<FlowProvider>` & React UI →
     Step 4: deterministic `Story.app` with `Fake.server` → Step 5: `flow.config.ts` & `npx flow check` (with
     **`<details>` output block**) + compact 6-route package entry-point table linking directly to `/reference/*`.
   - **Cross-links:** `/concepts/machines`, `/concepts/react`, `/concepts/operations`, `/tooling/stories-and-fakes`,
     `/tooling/cli`, `/reference` (`core`, `react`, `testing`, `inspect`, `persistence`, `server`).

---

### Group 2: `Core Concepts` (13 chars)

3. **`Machines`** [8 chars] (`/concepts/machines` — `concepts/machines.mdx`, proof `02-machines/01-memory-and-states.ts`)
   - **Top Diagram (after paragraph 1):** `<MachineStepper />` (rewritten on real `PlayerMachine` + `inspect(runtime)`
     with synced code highlights, `Play / Pause / Step / Reset`, and interactive `Play`, `Pause`, `Resume`, `Stop`
     triggers proving `S.ON.history`).
   - **Sections:** `definition` vs `machine` (why data precedes transitions) → Typed memory (`Flow.initial`, `Flow.input`,
     `Flow.optional`, `Flow.private` preview) → Nested states, `S.X.history`, `target: "self"`, `Flow.entry` /
     `Flow.exit`, `S.X.is(snap)` / `S.X.child(snap)` → `events`, `internalEvents`, `emits` (`E.X.from`) → `Snapshot`
     surface (`state`, `memory`, `operations`, `schedules`, `issues`, `lifecycle`, `props` overview) & `getSnapshot()`.
   - **Cross-links:** `/concepts/app-and-runtime`, `/concepts/react`, `/concepts/guards`, `/concepts/schedules`,
     `/tooling/privacy`, `/reference/core/machines`.

4. **`App & Runtime`** [13 chars] (`/concepts/app-and-runtime` — `concepts/app-and-runtime.mdx`, proof `03-runtime/01-app-and-runtime.ts`)
   - **Top Diagram (after paragraph 1):** `<RuntimeLifecycleDemo />` (real `app` + `runtimeSetup` showing actor creation,
     `uses` reference counting, `freeGrace`, `dispose`, and `unsettledWrites()` live from `RuntimeCut`).
   - **Sections:** Compiling machines into `app(...)` (uniqueness checks, static graph) → Addressing actors with
     `actorRef` (input-keyed vs singleton literal, `PropsOnSharedActor` prevention) → `runtimeSetup` + Effect `Layer`
     services + `RuntimeDefaults` (`freeGrace`, `disposalBound`, `loopGuard`, `turnStorm`, `slowWorkBudget`) →
     Imperative lifecycle (`construct`, `ready`, `ensureActor`, `createActor`, `disposeActor`, `runPromise`, `dispose`,
     `unsettledWrites`) → `surfaceOf(runtime)` & read-only `check(snapshot, event)`.
   - **Cross-links:** `/concepts/react`, `/concepts/context`, `/production/lazy`, `/production/errors`,
     `/tooling/inspection`, `/reference/core/runtime`.

5. **`React`** [5 chars] (`/concepts/react` — `concepts/react.mdx`, proof `07-react/01-provider-and-views.tsx`, `07-react/02-emits-handles-and-time.tsx`)
   - **Top Diagram (after paragraph 1):** `<ReactBridgeDemo />` (real `<FlowProvider>` + `useActor` local `.map()`
     preset buttons + shared `useActorByRef` balance header + emit pulse indicator synced to code).
   - **Sections:** Hosting a Runtime with `<FlowProvider>` (`setup` | `runtime` | `surface`) → `useActorByRef` (ensure
     `{}` vs observe-only `undefined` vs `null`) → `useActor(Machine, { input, props })` + reactive `onProps` /
     `P.prop.change(...)` + `localActor.setProps` → Atomic tear-free selectors (`useView`) → One-shot pulses
     (`useOnEmit`, including `.each` copy handlers) → Synced clock (`useNow`).
   - **Cross-links:** `/concepts/machines`, `/concepts/app-and-runtime`, `/tooling/presentations` (`handle`),
     `/production/ssr` (`<Hydrate>`), `/reference/react`.

6. **`Reads & Writes`** [14 chars] (`/concepts/operations` — `concepts/operations.mdx`, proof `04-data/01-reads-and-writes.ts`)
   - **Top Diagram (after paragraph 1):** **Remade `<ConcurrencyDemo />`** (Part 1.2 specification: real `DepositMachine`
     + `transaction` + `Fake.server` + `RuntimeCut`, all 4 lanes `reject | latest | serialize | cancel`, spatial attempt
     timeline, dropped-response wire animation, synced code highlight, `Play / Pause / Step / Reset`).
   - **Sections:** Operations, Outcomes, Actions separation → **`resource` reads:** `input`, `key`, `staleTime`,
     `gcTime`, `persist`, `output`, `O.x.lookup`, `O.x.refetch`, `O.x.invalidate`, `O.x.cancel`, `O.x.subscribe`
     (`{ when, placeholder }`, `subscribe.each`), `resource.set`/`update`/`O.x.clear`, `ReadRow` → **`transaction`
     writes:** all 4 concurrency lanes (`"reject"`, `"latest"`, `"serialize"`, `"cancel"`), `attempt.id` / `retryCount` /
     `mayHaveApplied`, `basedOn`, `idempotency`, `progress`, `guarded`, `O.x.commit(..., { optimistic })`, `O.x.retry`,
     `O.x.cancel(..., { attempt, onDispose })`, `WriteOptions.writes` → **Honest endings:** `Outcome.success` /
     `failure` / `unknown`, `Flow.uncertain`, `Flow.Unknown` reasons, `notSent` (`Flow.NotSent`), `Flow.ignore`.
   - **Cross-links:** `/concepts/streams`, `/concepts/domains`, `/concepts/guards` (`O.x.idle`, `O.x.retryable`),
     `/production/persistence`, `/tooling/stories-and-fakes`, `/reference/core/contracts`, `/reference/core/rows-and-dom`.

7. **`Streams`** [7 chars] (`/concepts/streams` — `concepts/streams.mdx`, proof `04-data/02-streams.ts`)
   - **Top Diagram (after paragraph 1):** `<MultiplexHubDiagram />` (upgraded to run real `stream` + `Feed.multiplex` +
     `Fake.stream` + `TickerMachine`, showing socket ref-count, `"latest"` coalescing vs `"every"` ordered log, and
     disconnect/reconnect transitions synced to code).
   - **Sections:** `stream` contract (`"latest"` vs `"every"`) → State-scoped `activities` (`O.x.subscribe`,
     `subscribe.each`, `when` returning `undefined`, `value:` outcome mapper) → Positioned `"every"` streams (`position`,
     `catchUp`, `fills`, `Feed.more` / `Feed.done` / `Feed.gone`, `pages:` & `missed:` handlers, `O.x.bookmark`,
     `O.x.refetch`) → Reconnects & heartbeats (`reconnect: { while, schedule }`, `idleTime`, `Closed`, `Silent`,
     `Flapping`, `Defect`, `Interrupted`, `FeedFailure`) → Sharing one socket (`Feed.MultiplexHub`, `Feed.multiplex`,
     `emit.live({ head }, key)`, `Feed.live`, `Feed.ping`, `Feed.down`, `Feed.callback`) → Testing with `Fake.stream`.
   - **Cross-links:** `/concepts/operations`, `/concepts/domains` (`listen`), `/tooling/stories-and-fakes`,
     `/reference/core/contracts`.

8. **`Entities & Domains`** [18 chars] (`/concepts/domains` — `concepts/domains.mdx`, proof `04-data/03-entities-and-domains.ts`)
   - *(Note: explicitly marks alignment with ongoing @task.V3.T171 entity-store work.)*
   - **Top Diagram (after paragraph 1):** `<DomainStoreDemo />` (real `Entity` + `domain` + `read` + `write` + `listen`
     machine showing normalized entity records, optimistic `predicts` badge, confirmed server truth, and invalidation /
     `unaffectedBy` across two list queries).
   - **Sections:** Declaring `entity({ id, fields, primaryKey, version? }).order(...)` (`Record`, `Key`, `patch`,
     `delete`, `delta`, `row`, `get`, `match`) → Building a `domain(id, entries)` (`read().one()`, `.list()`,
     `.where()`, `.orderBy()`, `.pagedBy()`, `.unordered()`, `.unaffectedBy()`, `.ignoring()`, `.derivedFrom()`) → Query
     combinators (`and`, `or`, `not`, `eq`, `gt`, `gte`, `lt`, `lte`, `between`, `contains`, `oneOf`, `overlaps`,
     `serverMatches`, `isNull`) → Optimistic writes (`write().one()`, `.list()`, `.confirms()`, `.predicts()`, `basedOn`)
     & live updates (`listen(stream).as([Entity], fn).covers(...)`) → Reading results & pagination (`Domain.entry.get`,
     `O.Domain.entry.more`, `RuntimeDefaults.repairSlots`, `entityGcTime`).
   - **Cross-links:** `/concepts/operations`, `/concepts/streams`, `/tooling/cli` (`flow trace --read` / `--entity`),
     `/reference/core/domains`.

9. **`Guards`** [6 chars] (`/concepts/guards` — `concepts/guards.mdx`, proof `02-machines/02-guards.ts`)
   - **Top Diagram (after paragraph 1):** `<GuardFlowDemo />` (real `DoorMachine` / `Checkout` with multi-branch guard
     array, synced code highlighting failing vs passing branch, live `check(snapshot, event)` preview pill, and emitted
     refusal trace `"WrongCode"`).
   - **Sections:** Named refusals with `deny("Reason")` vs silent booleans → Ordered multi-branch candidate transitions →
     Reading `event`, `memory`, `context`, and `props` in guards → Operation lane guards (`O.x.idle`,
     `O.x.retryable(sel, { times })`) → Reusable guard ports in fragments (`Flow.guard` + `guards`) → Previewing
     eligibility without mutating state (`check(snapshot, event)` + `GuardOutcome`) → Reading guard denials in
     `flow trace` (with `<details>` sample) & `traceView`.
   - **Cross-links:** `/concepts/machines`, `/concepts/operations`, `/concepts/traits` (`Flow.guard`), `/tooling/cli`,
     `/reference/core/machines`, `/reference/core/runtime`.

10. **`Schedules`** [9 chars] (`/concepts/schedules` — `concepts/schedules.mdx`, proof `02-machines/03-schedules.ts`)
    - **Top Diagram (after paragraph 1):** `<ScheduleTimelineDemo />` (upgraded to a real `flow-state` `Debounce` +
      `Cooldown` + keyed-timer machine on virtual clock, syncing `armOn`, `disarmOn`, `restartOn`, `pausedBy`, and
      `RuntimeCut.timers` with highlighted code + `Play / Pause / Step / Advance`).
    - **Sections:** State-scoped declarative `schedules` & automatic exit cancellation → Lifecycle triggers: `armOn`
      (including `Flow.entry`), `disarmOn`, `restartOn` (keyed value-change restarts) → Dynamic schedule computation
      (`schedule: ({ memory, now }) => ...`) & multi-step `Effect.Schedule` (`ScheduleMetadata`) → Keyed multi-item
      schedules (`{ key, keys }`) & pause conditions (`{ pausedBy, paused }`) → Reading active timers in
      `snapshot.schedules` and `useNow` → Deterministic testing (`advance(dur)`, `{ to }`, `{ next }`,
      `{ suspended: true }`).
    - **Cross-links:** `/concepts/machines`, `/concepts/react` (`useNow`), `/concepts/traits`,
      `/tooling/stories-and-fakes`, `/reference/core/machines`.

11. **`Rules`** [5 chars] (`/concepts/rules` — `concepts/rules.mdx`, proof `02-machines/04-rules.ts`)
    - **Top Diagram (after paragraph 1):** `<RuleMonitorDemo />` (real `MeterMachine` with `.rules({ invariants, turns,
      terminals })` where sending valid vs intentionally buggy events shows live per-turn rule evaluation green/red +
      synced rule code).
    - **Sections:** Invariant-driven development philosophy → Attaching `.rules({ invariants, turns, terminals })` to a
      machine → State-scoped invariants (`{ in: S.X, check }`) & `terminals` → Turn rules (`turn({ on, check })` reading
      `before`, `after`, `event`) → Standalone `rules(Definition, ...)` & fragment `.rules(...)` → `RuleToken`
      (`Machine.rules.<Name>`) ownership & `runRules` across apps (connecting directly to automatic enforcement,
      `expectBroken`, and `ruleCoverage` in Testing).
    - **Cross-links:** `/concepts/machines`, `/concepts/traits`, `/tooling/testing`, `/reference/core/machines`.

12. **`Traits`** [6 chars] (`/concepts/traits` — `concepts/traits.mdx`, proof `02-machines/05-traits.ts`)
    - **Top Diagram (after paragraph 1):** `<TraitsDemo />` (interactive real `trait` composition diagram upgrading
      `FragmentsDiagram` so the user types/clicks inside the host, watches `hostEvents` enter `Debounce` /
      `RetryCooldown`, sees `.each(...)` keyed isolation, and watches `callbacks.notify` fire into the host).
    - **Sections:** What a `trait` is (isolated memory, schedules, operations, guards—zero top-level states) →
      `hostEvents`, `traits: { slot: MyTrait }`, and state-scoped traits (`Flow.state(children, { traits })`) →
      Multi-instance keyed collections (`.each({ of, by, max })`) → Lifetime control (`.resumable()` vs
      `.resetOn(schema)`, fragment `input`, `whenAbandoned`, `onDispose: false`) → Communication ports (`Flow.callback`
      + `callbacks` + `notify`, `Flow.guard` + `guards`) → Recursive traits-in-traits & fragment `.rules(...)` → Unit
      testing with `Story.fragment`.
    - **Cross-links:** `/concepts/subroutines`, `/concepts/context`, `/concepts/schedules`, `/tooling/stories-and-fakes`,
      `/reference/core/machines`.

13. **`Subroutines`** [11 chars] (`/concepts/subroutines` — `concepts/subroutines.mdx`, proof `02-machines/06-subroutines.ts`)
    - **Top Diagram (after paragraph 1):** `<SubroutineDemo />` (interactive real `VerifyCode` subroutine mounted inside
      `PaymentMachine`: step through `raise`, watch nested `RetryCooldown` trait + `AWAITING → CHECKING → LOCKED`, and
      see typed `exits.Verified` / `exits.Locked` return to the host with synced code highlights).
    - **Sections:** Encapsulated mini-machines (`subroutine`, string `default`, `states`, `hostEvents`) → Typed exit
      contracts (`Flow.exit({...})`, `exits.X.from(...)`) → Mounting as a host state (`{ VERIFYING: VerifyCode }`),
      forwarding events with `raise`, and exhaustive host exit mapping → `.each(...)`, `.resumable()` /
      `.resetOn(schema)`, `whenAbandoned`, `Flow.callback` / `Flow.guard` → Recursive subroutines-in-subroutines &
      traits-in-subroutines compiling flat into one graph (`<RecursiveFragmentsDiagram />` interactive upgrade) → Testing
      in isolation with `Story.fragment`.
    - **Cross-links:** `/concepts/traits`, `/concepts/context`, `/tooling/inspection`, `/tooling/stories-and-fakes`,
      `/reference/core/machines`.

14. **`Context`** [7 chars] (`/concepts/context` — `concepts/context.mdx`, proof `02-machines/07-context.ts`)
    - **Top Diagram (after paragraph 1):** `<ThemeContextDemo />` (upgraded to real `ThemeMachine` + `DepositMachine` +
      `app` wiring using design-system tokens, showing direct `mode`, derived `isDark`, `onContext` propagation, and
      synced code highlights).
    - **Sections:** Inter-machine reads vs intra-machine fragments → Direct reads (`Parent.state`, `Parent.S.STATE`,
      `Parent.M.<field>`) vs derived selectors (`reads` + `select`) → Wiring once in `app(...)` and per-actor overrides
      in `actorRef(M, name, { context })` → Reactive reactions (`onContext: [C.slot.change({ when, event })]`) →
      Inter-actor `send(to, event)` escape hatch (cycle-safe `Machine<typeof D>` type annotation, `loopGuard` limit,
      `SendTargetAbsent` evidence) → Testing with `Story.machine`'s `.setContext(...)`.
    - **Cross-links:** `/concepts/app-and-runtime`, `/concepts/traits`, `/concepts/subroutines`,
      `/tooling/stories-and-fakes`, `/reference/core/machines`.

---

### Group 3: `Verification` (12 chars)

15. **`Stories & Fakes`** [15 chars] (`/tooling/stories-and-fakes` — `tooling/stories-and-fakes.mdx`, proof `08-testing/01-stories-and-fakes.ts`)
    - **Top Diagram (after paragraph 1):** `<StoryTimelineDemo />` (interactive real `Story.app` execution timeline
      stepping through `.ensure`, `.world(Bank.deposit.drop(...))`, `.send`, `.advance`, and `.checkpoint` with synced
      Story code + live `Fake.server` `truth` vs actor snapshot).
    - **Sections:** Why Stories are inert data (`Story.app`, `Story.machine`, `Story.fragment`) → Core step alphabet
      (`ensure`, `create`, `send`, `advance` including `{ to }`, `{ next }`, `{ suspended: true }`, `together`,
      `checkpoint` with `{ at: { settled } }`, `props`, `setContext`, `emits`, `detach`, `dispose({ how: "forget" })`) →
      `Fake.server` + `Fake.call` + `Fake.control` + `Fake.http` + `.world(...)` (`hold`, `release`, `drop`, `lose`,
      `late`, `never`, `duplicate`, `refuse`, `close`, `cleanup`, `idempotencyKey`) → `Fake.stream` (`live`, `emit`,
      `ping`, `down`, `fail`, `close`, `catchUpPage`, `ignoreAbort`) + `Fake.network` + `Fake.storage` + `Fake.locks`.
    - **Cross-links:** `/tooling/testing`, `/tooling/presentations`, `/concepts/operations`, `/concepts/streams`,
      `/production/persistence`, `/reference/testing/stories`, `/reference/testing/fakes`.

16. **`Testing`** [7 chars] (`/tooling/testing` — `tooling/testing.mdx`, proof `08-testing/03-rules-generated-runs-and-traces.ts`)
    - **Top Diagram (after paragraph 1):** `<PropertySweepDemo />` (interactive real `samplesOf` + `propertyTest`
      runner across seeds showing generated steps, rule checks, `ruleCoverage` meter, and `print(...)` copyable Story
      output).
    - **Sections:** Running Stories (`await story.run()`) & asserting checkpoints (`.read(actor)`, `.read(Server)`) →
      Automatic rule enforcement (`StoryFailed`, `verdictOf`, `.rules({ expectBroken, off })`, `ruleCoverage`,
      `storyCompiled`, `buildRunIndex`) → Seeded property testing (`samplesOf`, `generate`, `profileTables`,
      `propertyTest`, `PropertyTestFailed`, `quietWithin`, `print`) → Pair-wise fault matrices (`pairSweep`, `FAULTS`,
      `PHASES`) → UI assertions in Stories (`Story.render` + `Heard` evidence from @task.V3.T177) → Programmatic
      traces (`traceView` options, `evidenceOf`, `turnsOf`, `publishedOf`, `recordLiterals`, `writerDecodes`).
    - **Cross-links:** `/concepts/rules`, `/tooling/stories-and-fakes`, `/tooling/inspection`, `/tooling/cli`,
      `/reference/testing/property`, `/reference/testing/playback`.

17. **`Presentations`** [13 chars] (`/tooling/presentations` — `tooling/presentations.mdx`, proof `08-testing/04-presentations.tsx`)
    - **Top Diagram (after paragraph 1):** `<PresentationDemo />` (upgraded to real `StoryPlayer` + `definePresentation`
      + `StoryFrame` + `frameSurface` + React `handle`, preserving 3-pane synced Story line + spotlighted React UI +
      Fake server truth).
    - **Sections:** Pairing existing Stories with scenes (`definePresentation`, `Scene` `{ at, caption, hold, route }`,
      `pacing` `{ speed, maxWait, minDwell }`) → Driving playback (`play`, `StoryPlayer`, `StoryFrame`, `frameSurface`,
      `observe`, `onReport`, `PlaybackCode`, `GapCause`) → React UI bridge (`handle` multi-prop & `{ send, also }` &
      `E.X.from`, `handle.declare`, `handle.callback`, `handle.useCallback`, `handle.skip`, `handle.presenting`,
      `handle(null, ...)`) → Framework-agnostic DOM bridge (`connect`, `connect.all`, DOM `handle` from `flow-state`).
    - **Cross-links:** `/tooling/stories-and-fakes`, `/concepts/react`, `/reference/testing/playback`,
      `/reference/react`, `/reference/core/rows-and-dom`.

18. **`Inspection`** [10 chars] (`/tooling/inspection` — `tooling/inspection.mdx`, proof `09-inspect/01-inspect-and-traces.ts`)
    - **Top Diagram (after paragraph 1):** `<InspectorLiveDemo />` (real `inspect(app)` static graph tab + live
      `inspect(runtime)` `RuntimeCut` lanes/timers/actors tab + live `attachInspector` `InspectorBuffer` stream synced
      with actions).
    - **Sections:** Zero-execution static graph (`inspect(app)` → `Model`, `render(model, "text" | "json" | "mermaid")`)
      → Synchronous runtime snapshot (`inspect(runtime)` → `RuntimeCut`: actors, lanes, owed endings, timers, uses, lazy
      entries, lifecycle) → Live evidence stream (`attachInspector(runtime, callback)` & `{ capacity }` bounded
      `InspectorBuffer`, `drain`, `clear`, `dispose`, `Origin` records from `handle`) → Trace artifact tools
      (`trace.export`, `trace.import`, `trace.sections`, `trace.summary`, `trace.compare`, `trace.coverage`).
    - **Cross-links:** `/tooling/cli`, `/tooling/privacy`, `/tooling/testing`, `/concepts/app-and-runtime`,
      `/reference/inspect`.

19. **`CLI`** [3 chars] (`/tooling/cli` — `tooling/cli.mdx`, proof `09-inspect/02-command-line.ts`)
    - **Top Diagram (after paragraph 1):** `<CliExplorerDemo />` (interactive command-switch widget running over real
      `flow` models/traces—pick `check`, `explain`, `graph`, `story run`, `trace --issues` and see flags + formatted
      human output & v1 JSON envelope side-by-side).
    - **Sections:** Configuring `flow.config.ts` (`defineConfig`: `apps`, `stories`, `silence`, `digestKey`) → Global
      flags & CI contract (`--project-root`, `--app`, `--format text|json` v1 envelopes, exit codes `0 | 1 | 2`) →
      Command guide with runnable examples and **`<details>` collapsible terminal & JSON outputs** for: `flow check
      [--all]`, `flow explain <operand...>` (codes, check reasons, machine, state+event), `flow graph [machine]
      [--format text|json|mermaid]`, `flow story list [--coverage]`, `flow story describe`, `flow story run
      [--trace-output] [--overwrite]`, `flow trace <story|artifact> [--step] [--actor] [--issues] [--all] [--full]
      [--limit] [--at] [--view text|story] [--attempt] [--read] [--entity] [--sequence]`.
    - **Cross-links:** `/tooling/inspection`, `/tooling/stories-and-fakes`, `/tooling/privacy`, `/production/errors`,
      `/reference/testing/stories`, `/reference/inspect`.

20. **`Privacy & Redaction`** [19 chars] (`/tooling/privacy` — `tooling/privacy.mdx`, proof `09-inspect/03-privacy-and-redaction.ts`)
    - **Top Diagram (after paragraph 1):** `<RedactionBoundaryDemo />` (real machine holding `Schema.Redacted`,
      `{ sensitive: true }`, and `Flow.private` fields, displaying live comparison of: Inside Machine vs React `useView`
      vs `traceView` / `attachInspector` `hmac:` digest vs SSR `dehydrate` `payload.omitted`).
    - **Sections:** Choosing the right protection (`Schema.Redacted` vs `.annotate({ sensitive: true })` vs
      `Flow.private` on memory and event fields) → HMAC digests in traces & inspector (`digestKey` in `flow.config.ts` /
      `runtimeSetup`, `hmac:<64-hex>` JSON vs `#xxxx` CLI short digest) → Automatic omission during SSR `dehydrate`
      (`payload.omitted`) → Safe diagnostic formatting (`render` / `renderAll` bidi & control-char escaping, stripping
      raw `FlowError.cause`).
    - **Cross-links:** `/concepts/machines`, `/tooling/inspection`, `/tooling/cli`, `/production/ssr`,
      `/production/errors`, `/reference/inspect`, `/reference/core/errors`.

---

### Group 4: `Production` (10 chars)

21. **`Persistence`** [11 chars] (`/production/persistence` — `production/persistence.mdx`, proof `05-persistence/01-persist-and-restore.ts`, `08-testing/02-reloads-hydration-and-tabs.ts`)
    - *(Note: multi-tab takeover evolution tracks @task.V3.T27.)*
    - **Top Diagram (after paragraph 1):** `<PersistenceTabsDemo />` (upgraded to two live real `flow-state` `Runtime`
      instances over a shared `layerMemory()` store + `Fake.storage`, making Tab 2 interactive alongside Tab 1, reload,
      in-flight recovery, and `dispose({ forget: true })`).
    - **Sections:** Opt-in durability (`persist: true` on machines & `resource`, `layerIndexedDb({ database? })`,
      `layerMemory()`, `scope`, `persistence: { captureMs }`) → Logout & wiping (`dispose({ forget: true })`) → Reload
      recovery & owed endings (`Restored`, `lostAcked`, `.reload({ inflight, reattach, hide, lostAcked })`, quarantine &
      release stamps for evolved schemas) → Multi-tab fencing & Navigator Locks (`Tab`, `.openTab`, `.closeTab`,
      `.inTab`, `forkReloads`, `.hide` / `.show` / `.freeze` / `.resume`) → `StorageFailure` (`quota | closed | aborted |
      fenced | failed`), `Fake.storage` controls, custom `Store` / `StoreScope` & `storeContract`.
    - **Cross-links:** `/concepts/operations`, `/production/ssr`, `/tooling/stories-and-fakes`, `/production/errors`,
      `/reference/persistence`, `/reference/testing/stories`.

22. **`Server Rendering`** [16 chars] (`/production/ssr` — `production/ssr.mdx`, proof `06-server/01-dehydrate-and-hydrate.tsx`)
    - **Top Diagram (after paragraph 1):** `<HydrationFlowDemo />` (real server `dehydrate` → JSON `Hydration` envelope →
      client `<FlowProvider><Hydrate>` timeline showing zero-flash initial render and `payload.omitted` stripping
      sensitive actors).
    - **Sections:** Server capture (`dehydrate(setup, prepare, { within, inspector? })`, `Hydration<typeof app>`) →
      Client `<Hydrate payload={payload}>` inside `<FlowProvider>` (React request cache, multi-`<Hydrate>` sharing per
      request) → Next.js App Router boundary recipe → Security omission (`payload.omitted` for `Schema.Redacted` /
      `{ sensitive: true }`) → Boundary errors (`DehydratePersistentSetup`, `DehydrateUnsettled`,
      `HydrateOutsideProvider`, `HydrationCrossRequest`) → Testing SSR in Stories (`.dehydrate()` & `.hydrate()`).
    - **Cross-links:** `/concepts/react`, `/tooling/privacy`, `/production/persistence`, `/production/lazy`,
      `/tooling/stories-and-fakes`, `/reference/server`, `/reference/react`.

23. **`Lazy Loading`** [12 chars] (`/production/lazy` — `production/lazy.mdx`, proof `06-server/02-lazy-machines.ts`)
    - **Top Diagram (after paragraph 1):** `<LazyLoadDemo />` (real `app` with `{ id, load }` lazy entry showing static
      graph visibility before load, deferred bundle import on `useActorByRef` / `ensureActor`, and `lazyLoadTimeout`).
    - **Sections:** Splitting features with `{ id, load }` in `app(...)` → Wiring `context` onto lazy entries → Triggering
      loads cleanly (`useActorByRef`, `ensureActor`, Story `.ensure`) & `RuntimeDefaults.lazyLoadTimeout` → Why lazy
      entries remain visible to static analysis (`flow check`, `flow graph`, `inspect(app)`).
    - **Cross-links:** `/concepts/app-and-runtime`, `/production/ssr`, `/tooling/inspection`, `/tooling/cli`,
      `/reference/core/runtime`.

24. **`Errors`** [6 chars] (`/production/errors` — `production/errors.mdx`, proof `10-errors/01-flow-errors-and-diagnostics.ts`)
    - **Top Diagram (after paragraph 1):** `<ErrorBoundaryDemo />` (interactive real boundary flow contrasting an
      expected `Outcome.failure` domain state vs a caught `FlowError` `SchemaValidation` / `Layer` boot defect formatted
      via `renderAll` and explained via `flow explain`).
    - **Sections:** Expected `Outcome` failures vs boundary `FlowError` & `Diagnostic` (`code`, `classification`, `path`,
      `details`) → Catching Schema validation errors at untyped boundaries → Handling Effect `Layer` boot failures on
      `runtime.ready()` → Safe log formatting with `render` & `renderAll` → Looking up any error code in your terminal
      with `npx flow explain <Code>` (with **`<details>` sample output**; no `/errors` web page).
    - **Cross-links:** `/concepts/operations`, `/concepts/app-and-runtime`, `/tooling/privacy`, `/tooling/cli`,
      `/reference/core/errors`.

---

## Part 4: Concept-Grouped API Reference (`effect.website/docs/v4/api` Model)

### 4.1 Fixing `apps/docs/scripts/reference.ts` & Doc Comments

Current `reference.ts` dumps raw `export` statements onto 6 flat monolithic pages (up to 699 lines) and misses core
TypeScript reference capabilities. Refactor `reference.ts` + `generate.ts` + `site.ts`:
1. **Include all 238 omitted type exports & merged namespaces:** extract `TSTypeAliasDeclaration`,
   `TSInterfaceDeclaration`, `TSEnumDeclaration`, and `TSModuleDeclaration` (`Flow.*`, `Feed.*`) alongside value
   exports (`valueExportsOf` previously skipped `exportKind === "type"`).
2. **Emit TypeScript signatures:** extract formatted `**Signature**` TypeScript blocks per export from source AST /
   compiled `.d.mts` declarations (`vp pack --dts`), including overloads (`useActor`, `useActorByRef`, `inspect`).
3. **Accurate `kindOf` badges:** detect `door(...)`, `builder(...)`, `entry(...)`, `Object.assign(...)` callables as
   `function` / `namespace` instead of mislabeling 30+ factory functions as `*const*`.
4. **Parse JSDoc tags cleanly:** turn `@example` blocks into `#### Example` sections (eliminating raw `@example` text in
   generated Markdown), group by `@category` (falling back to a typed concept map), render `@throws`, `@see`, `@since`,
   `@deprecated`, and hide `@internal` / `@ignore`.
5. **Resolve cross-links:** rewrite `{@link Symbol}` into real Vocs links (`/reference/...#symbol`) across concept pages.
6. **Remove stale source comments:** clean stale doc-comment claims (e.g., `src/host/inspect.ts:180`,
   `src/host/testing/index.ts:1-4`) during the doc-comment pass.

### 4.2 Per-Symbol Template (Effect v4 `Printer.ts` Structure)

Every concept API reference page follows one consistent structure:
1. `# <Concept Title>` + ``import { ... } from "<package-route>"`` + overview + link back to the owning Guide page.
2. `## <Category>` sections (`Constructors`, `Combinators`, `Components & Hooks`, `Models & Types`, `Errors`,
   `Constants`).
3. Per export (`### <Symbol>`): kind badge + description (`When to use`, `Details`, `Gotchas`) → `#### Example` blocks →
   `**Signature**` TS fence → nested sub-members (`Flow.*`, `Outcome.*`, `Feed.*`, `handle.*`, `Story.*`, `Fake.*`,
   `trace.*`) → `See also` cross-links.

### 4.3 Concept-Grouped Reference Pages (15 Pages, All Titles `<= 18` Chars)

Sidebar group **`API Reference`** (13 chars):
1. **`Overview`** (`/reference`) — 6 package import routes, concept index, and guide-to-API map.
2. **Core (`flow-state`) — 6 concept pages** (replacing 1 monolithic 621-line `core.md`):
   - `Machines` (`/reference/core/machines`) — `definition`, `machine`, `subroutine`, `trait`, `rules`, `Flow` (`Flow.*`
     & namespace types), `send`, `deny` + machine/fragment/rule/definition types (`Definition`, `Machine`, `Subroutine`,
     `Trait`, `Placed`, `EachOf`, `RuleToken`, `Denial`, `ScheduleDecl`).
   - `Contracts & Feeds` (`/reference/core/contracts`) — `resource`, `transaction`, `stream`, `Outcome`, `Feed`
     (`Feed.*` & namespace types), `OutcomeFailure`, `OutcomeUnknown` + `Resource`, `Transaction`, `StreamContract`,
     `Ending`, `UnknownEnding`, `WriteOptions`, `PersistOptions`, `Attempt`, `Multiplex*`, `Reconnect*`.
   - `Entities & Domains` (`/reference/core/domains`) — `entity`, `domain`, `read`, `write`, `listen`, 14 `where`
     combinators (`and`..`serverMatches`) + `Entity`, `EntityOrder`, `EntitySnapshot`, `EntityView`, `Domain`,
     `AnswerView`, `WhereExpr`.
   - `Runtime & Actors` (`/reference/core/runtime`) — `app`, `runtimeSetup`, `actorRef`, `check`, `RuntimeDefaults`,
     `surfaceOf` + `App`, `AppEntry`, `LazyEntry`, `RuntimeSetup`, `Runtime`, `ActorRef`, `Actor`, `LocalActor`,
     `Snapshot`, `Timers`, `Unsettled`.
   - `Rows & DOM Bridge` (`/reference/core/rows-and-dom`) — `ReadRow`, `GuardOutcome`, `FeedFailure`, `handle`,
     `connect`, `connect.all` + `WriteRow`, `StreamRow`, `Surface`, `Origin`, `Connectable`, `DomRows`, `DomUser`.
   - `Errors` (`/reference/core/errors`) — `FlowError`, `Diagnostic`, `render`, `renderAll` + `Code`, `Classification`,
     `Format` (cross-links `npx flow explain <Code>`).
3. **`React`** (`/reference/react`) — `FlowProvider`, `Hydrate`, `useActorByRef`, `useActor`, `useView`, `useOnEmit`,
   `useNow`, `handle` (`handle.*`), plus all 6 React prop/option types.
4. **Testing (`flow-state/testing`) — 4 concept pages** (replacing 1 monolithic 699-line `testing.md`):
   - `Stories & Config` (`/reference/testing/stories`) — `Story` (`Story.app`, `Story.machine`, `Story.fragment`),
     `Step`, `Tab`, `forkReloads`, `defineConfig`, `storeContract` + run/config/step types & Story error classes.
   - `Fakes & Faults` (`/reference/testing/fakes`) — `Fake` (`server`, `call`, `control`, `http`, `world`, `storage`,
     `locks`, `network`, `stream`), `FakeLost`, `FakeRefused`, `FakeClosed`, `FakeCleanup*`, `HOST_EVENTS`,
     `MUTATION_KINDS` + endpoint/world types.
   - `Property & Sweeps` (`/reference/testing/property`) — `samplesOf`, `generate`, `propertyTest`,
     `PropertyTestFailed`, `print`, `profileTables`, `pairSweep`, `FAULTS`, `PHASES`, `ruleCoverage`, `verdictOf`,
     `StoryFailed`, `storyCompiled`, `buildRunIndex`, `Horizon`, `recordLiterals`, `writerDecodes`.
   - `Traces & Playback` (`/reference/testing/playback`) — `traceView`, `evidenceOf`, `turnsOf`, `publishedOf`,
     `definePresentation`, `play`, `StoryPlayer`, `StoryFrame`, `frameSurface`, `observe` + TraceView/Playback types.
5. **`Inspect`** (`/reference/inspect`) — `inspect`, `Model`, `render`, `attachInspector`, `trace` (`export`, `import`,
   `sections`, `summary`, `compare`, `coverage`) + `RuntimeCut`, `InspectorBuffer`, `Evidence`, `TraceTools` types.
6. **`Persistence`** (`/reference/persistence`) — `Store`, `StoreScope`, `StorageFailure`, `StoreWrite`,
   `layerIndexedDb`, `layerMemory`.
7. **`Server`** (`/reference/server`) — `dehydrate`, `DehydrateOptions`, `Hydration`.

---

## Part 5: Real-Machine Interactive Diagram Catalog (`apps/docs/src/components/`)

Every diagram component under `apps/docs/src/components/` builds on a shared `DiagramStage` + `SyncedCodePanel` +
`PlaybackControls` harness driven by real `flow-state` machines:

| Component                                                             | Target Page(s)                                                 | Real `flow-state` Machine(s) & APIs Used                                                                                |
| --------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `<BankOverviewDemo />` *(new)*                                        | `/`                                                            | Compact `DepositMachine` + `Fake.server` + `RuntimeCut` preview                                                         |
| `<FragmentsDiagram />` & `<RecursiveFragmentsDiagram />` *(upgraded)* | `/` (interactive), `/concepts/traits`, `/concepts/subroutines` | Live `Traits` & `Subroutines` composition tree driven by host events + `raise` + `exits`                                |
| `<FirstBookmarkDemo />` *(new)*                                       | `/getting-started`                                             | Real `BookmarkMachine` + `saveBookmark` + `Fake.server` (`hold`/`drop`)                                                 |
| `<MachineStepper />` *(upgraded)*                                     | `/concepts/machines`                                           | Real `PlayerMachine` + `inspect(runtime)` replacing hand-rolled `step` reducer                                          |
| `<RuntimeLifecycleDemo />` *(new)*                                    | `/concepts/app-and-runtime`                                    | Real `RoomMachine` + `freeGrace` timer + `RuntimeCut` uses/unsettled writes                                             |
| `<ReactBridgeDemo />` *(new)*                                         | `/concepts/react`                                              | Real `<FlowProvider>` + `useActor` local presets + `useActorByRef` + `useOnEmit`                                        |
| `<ConcurrencyDemo />` *(remade)*                                      | `/concepts/operations`                                         | Real `DepositMachine` + 4-lane `transaction` (`reject`, `latest`, `serialize`, `cancel`) + `Fake.server` + `RuntimeCut` |
| `<MultiplexHubDiagram />` *(upgraded)*                                | `/concepts/streams`                                            | Real `TickerMachine` + `Feed.multiplex` + `Fake.stream` (`live`, `emit`, `fail`)                                        |
| `<DomainStoreDemo />` *(new)*                                         | `/concepts/domains`                                            | Real `Entity` + `domain` (`read`, `write`, `listen`, optimistic `predicts`)                                             |
| `<GuardFlowDemo />` *(new)*                                           | `/concepts/guards`                                             | Real `DoorMachine` + multi-branch guards + `check(snapshot, event)` + `traceView` denials                               |
| `<ScheduleTimelineDemo />` *(upgraded)*                               | `/concepts/schedules`                                          | Real `armOn` / `disarmOn` / `restartOn` / keyed schedule machines + virtual clock                                       |
| `<RuleMonitorDemo />` *(new)*                                         | `/concepts/rules`                                              | Real `MeterMachine` + `.rules({ invariants, turns })` live verdict strip                                                |
| `<TraitsDemo />` *(new)*                                              | `/concepts/traits`                                             | Real `Debounce` + `.each()` keyed traits + `Flow.callback` / `Flow.guard`                                               |
| `<SubroutineDemo />` *(new)*                                          | `/concepts/subroutines`                                        | Real `VerifyCode` subroutine + nested `RetryCooldown` trait + `raise` / `exits`                                         |
| `<ThemeContextDemo />` *(upgraded)*                                   | `/concepts/context`                                            | Real `ThemeMachine` + `DepositMachine` + `Flow.context` + `onContext`                                                   |
| `<StoryTimelineDemo />` *(new)*                                       | `/tooling/stories-and-fakes`                                   | Real `Story.app` runner + virtual clock stepper + `Fake.server` `truth`                                                 |
| `<PropertySweepDemo />` *(new)*                                       | `/tooling/testing`                                             | Real `samplesOf` + `propertyTest` seeded trace + `ruleCoverage` + `print`                                               |
| `<PresentationDemo />` *(upgraded)*                                   | `/tooling/presentations`                                       | Real `StoryPlayer` + `definePresentation` + `StoryFrame` + `handle`                                                     |
| `<InspectorLiveDemo />` *(new)*                                       | `/tooling/inspection`                                          | Real `inspect(app)` `Model` + `inspect(runtime)` `RuntimeCut` + `InspectorBuffer`                                       |
| `<CliExplorerDemo />` *(new)*                                         | `/tooling/cli`                                                 | Interactive `flow` command runner over real `Model` & `Trace` projections                                               |
| `<RedactionBoundaryDemo />` *(new)*                                   | `/tooling/privacy`                                             | Real `CardEntry` (`Schema.Redacted`, `{ sensitive: true }`, `Flow.private`) vs `traceView` / SSR                        |
| `<PersistenceTabsDemo />` *(upgraded)*                                | `/production/persistence`                                      | Two interactive `Runtime` tabs over `layerMemory()` + `Fake.storage` + `dispose({ forget: true })`                      |
| `<HydrationFlowDemo />` *(new)*                                       | `/production/ssr`                                              | Real `dehydrate` → `Hydration` JSON (`omitted`) → `<Hydrate>` client mount                                              |
| `<LazyLoadDemo />` *(new)*                                            | `/production/lazy`                                             | Real lazy `{ id, load }` entry showing static `Model` vs deferred chunk load                                            |
| `<ErrorBoundaryDemo />` *(new)*                                       | `/production/errors`                                           | Real `Outcome.failure` vs caught `FlowError` `SchemaValidation` formatted with `renderAll`                              |
