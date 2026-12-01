---
page docs-site-plan
description Complete feature matrix (F1-F48) and page-by-page outline for the Flow State documentation site, guides, React examples, and references.
---
# Flow State documentation: complete feature matrix and site outline

**Bottom line:** the Flow State docs site consists of **16 authored MDX guide pages** across 4 progressive groups
(**Start Here**, **Core Concepts**, **Verification & Tooling**, **Production & Operations**), plus the generated
**Error Code Catalog** (`/errors`) and **6 generated API Reference pages** (`/reference/*`). Every built feature in
F1–F48 has one clear home page, every guide is backed by compiling, executed examples under `apps/docs/examples/`, and
React components (both proven examples and interactive MDX demos) appear wherever UI makes the concept concrete.

**Audience & rubric:** TypeScript + React developers with basic Effect (`Schema`, `Effect`, `Layer`) familiarity,
judged against @page.docs-rubric (fresh-eyes clarity, React-first flow, plain-English prose without API soup, short
highlighted code blocks, 100% real v3 APIs, and blind Hydrogen comprehension interviews).

**Pipeline wiring:** `apps/docs/scripts/site.ts` preserves hand-authored `.mdx` pages and emits only generated
`errors.md` and `reference/*.md` once the MDX guides replace legacy `*Prose: TBD*` stubs (`pagesOf()` stays intact for
`prove/examples.test.ts` and `prove/packed-run.ts`). `apps/docs/vocs.config.ts` and `index.mdx` links update slice by
slice as each guide lands.

## Part 1: Complete Feature Matrix (F1–F48)

| ID | Feature | Status | Home Page | React UI? | Proof File |
| --- | --- | --- | --- | --- | --- |
| F1 | Define a machine & typed memory | built | `/concepts/machines` | yes | `02-machines/01-memory-and-states.tsx` |
| F2 | States, nesting, history, entry/exit | built | `/concepts/machines` | yes | `02-machines/01-memory-and-states.tsx` |
| F3 | Events, payloads, internal events, emits | built | `/concepts/machines` | yes | `02-machines/01-memory-and-states.tsx` |
| F4 | Guards & `deny` | built | `/concepts/guards-schedules-rules` | yes | `02-machines/02-events-guards-and-timers.tsx` |
| F5 | Timers & `schedules` | built | `/concepts/guards-schedules-rules` | yes | `02-machines/02-events-guards-and-timers.tsx` |
| F6 | Operation endings in a machine | built | `/concepts/operations` | yes | `04-data/01-reads-and-writes.tsx` |
| F7 | Context hierarchy (`Flow.context`) | built | `/concepts/fragments-and-context` | yes | `02-machines/03-context-fragments-and-rules.tsx` |
| F8 | Fragments (`trait` & `subroutine`) | built | `/concepts/fragments-and-context` | diagram | `02-machines/03-context-fragments-and-rules.tsx` |
| F9 | Rules (`invariants`, `turns`) | built | `/concepts/guards-schedules-rules` | no | `02-machines/03-context-fragments-and-rules.tsx` |
| F10 | Snapshot & Surface | built | `/concepts/machines` | yes | `02-machines/01-memory-and-states.tsx` |
| F11 | App & `runtimeSetup` + `Layer` services | built | `/concepts/app-and-runtime` | yes | `03-runtime/01-app-and-runtime.tsx` |
| F12 | Actors, `actorRef`, `send` | built | `/concepts/app-and-runtime` | yes | `03-runtime/01-app-and-runtime.tsx` |
| F13 | Lifecycle, `dispose`, `Unsettled` | built | `/concepts/app-and-runtime` | no | `03-runtime/01-app-and-runtime.tsx` |
| F14 | Reads (`resource`) | built | `/concepts/operations` | yes | `04-data/01-reads-and-writes.tsx` |
| F15 | Writes & lanes (`transaction`) | built | `/concepts/operations` | yes | `04-data/01-reads-and-writes.tsx` |
| F16 | Honest endings (`Outcome.*`, `uncertain`) | built | `/concepts/operations` | yes | `04-data/01-reads-and-writes.tsx` |
| F17 | Live feeds (`stream`) | built | `/concepts/streams` | yes | `04-data/02-streams.tsx` |
| F18 | Shared socket (`MultiplexHub`) | built | `/concepts/streams` | no | `04-data/02-streams.tsx` |
| F19 | Entities & domains | held | *(deferred to @task.V3.T171)* | — | — |
| F20 | Persist across reload (`persist: true`) | built | `/production/persistence` | yes | `05-persistence/01-persist-and-restore.tsx` |
| F21 | Restore, owed endings, `forget` | built | `/production/persistence` | no | `05-persistence/01-persist-and-restore.tsx` |
| F22 | Custom `Store` & `storeContract` | built | `/production/persistence` | no | `05-persistence/01-persist-and-restore.tsx` |
| F23 | Second tab isolation | partly | `/production/persistence` | no | `08-testing/02-reloads-hydration-and-tabs.ts` |
| F24 | SSR `dehydrate` & `<Hydrate>` | built | `/production/ssr-and-lazy` | yes | `06-server/01-dehydrate-and-hydrate.tsx` |
| F25 | Lazy features (`{ id, load }`) | built | `/production/ssr-and-lazy` | yes | `06-server/02-lazy-machines.tsx` |
| F26 | React hooks & views | built | `/concepts/react` | yes | `07-react/01-provider-and-views.tsx`, `07-react/02-emits-handles-and-time.tsx` |
| F27 | UI bridge (`handle`, `handle.declare`) | built | `/tooling/presentations` | yes | `08-testing/04-presentations.tsx` |
| F28 | Inert Stories (`Story.app`, steps) | built | `/tooling/stories-and-fakes` | no | `08-testing/01-stories-and-fakes.ts` |
| F29 | Fakes (`Fake.server`, `Fake.stream`) | built | `/tooling/stories-and-fakes` | no | `08-testing/01-stories-and-fakes.ts` |
| F30 | Reload, hydrate, `openTab` in Stories | built | `/production/persistence` | no | `08-testing/02-reloads-hydration-and-tabs.ts` |
| F31 | Judging Stories with `rules` & coverage | built | `/tooling/testing-and-invariants` | no | `08-testing/03-rules-generated-runs-and-traces.ts` |
| F32 | Seeded property tests & `print` | built | `/tooling/testing-and-invariants` | no | `08-testing/03-rules-generated-runs-and-traces.ts` |
| F33 | Story playback (`definePresentation`) | built | `/tooling/presentations` | yes | `08-testing/04-presentations.tsx` |
| F34 | React `render()` step in Stories | planned | *(enters when @task.V3.T177 lands)* | — | — |
| F35 | Trace as data (`traceView`, `evidenceOf`) | built | `/tooling/testing-and-invariants` | no | `08-testing/03-rules-generated-runs-and-traces.ts` |
| F36 | Inspect app & live Runtime | built | `/tooling/inspection-and-cli` | no | `09-inspect/01-inspect-and-sensitive-values.ts` |
| F37 | Sensitive values (`Redacted`, `sensitive`) | built | `/tooling/inspection-and-cli` | no | `09-inspect/01-inspect-and-sensitive-values.ts` |
| F38 | Interactive debugger | planned | *(no page until built)* | — | — |
| F39 | `flow check` | built | `/tooling/inspection-and-cli` | no | `09-inspect/02-command-line.ts` |
| F40 | `flow explain` & `flow graph` | built | `/tooling/inspection-and-cli` | no | `09-inspect/02-command-line.ts` |
| F41 | `flow story` | built | `/tooling/inspection-and-cli` | no | `09-inspect/02-command-line.ts` |
| F42 | `flow trace` | built | `/tooling/inspection-and-cli` | no | `09-inspect/02-command-line.ts` |
| F43 | `flow.config.ts` & `--format json` | built | `/tooling/inspection-and-cli` | no | `09-inspect/02-command-line.ts` |
| F44 | CLI output for people | planned | *(no page until @task.V3.T31 lands)* | — | — |
| F45 | `FlowError` & `Diagnostic` | built | `/production/errors` | no | `10-errors/01-flow-errors-and-diagnostics.ts` |
| F46 | Error-code catalog | built | `/errors` (generated) | no | `generated/errors.md` |
| F47 | Install & package routes | built | `/getting-started` | no | `01-start/01-start.tsx` |
| F48 | Safe redacted failure rendering | built | `/production/errors` | no | `10-errors/01-flow-errors-and-diagnostics.ts` |

## Part 2: Complete Site Outline (Pages, Sections & Subsections)

### Group 1: Start Here

1. **What is Flow State?** (`/`, `apps/docs/src/pages/index.mdx`) — *built & proven*
   - Local-first React co-framework built on Effect; syncing network outcomes with UI state; progressive tour backed by
     `01-start/02-bank-walkthrough.tsx` (Machines + nested states -> Operations/Outcomes/Actions/Activities -> Guards ->
     Schedules -> Invariants -> Fragments + `<FragmentsDiagram />` + `<RecursiveFragmentsDiagram />` -> Context
     hierarchy with `Theme` -> React local actors -> Stories -> Fakes -> Testing -> Presentations + UI bridge -> CLI ->
     Also included).
2. **Getting Started** (`/getting-started`, `apps/docs/src/pages/getting-started.mdx`) — *F47*
   - **Prerequisites & install:** Node 22+, TypeScript, Effect 4.1+, React 18.3+ / 19.
   - **Build your first React + network feature:** define a small `Bookmark` (or `SaveNote`) machine with one write
     operation, wire `app(...)`, `runtimeSetup(...)`, and `<FlowProvider>` + `<SaveButton />` so the reader sees
     React + Effect + Flow State working together in 5 minutes.
   - **Run your first Story:** script a `Story.app(...)` with `Fake.server` and assert a checkpoint.
   - **Check from the CLI:** add `flow.config.ts`, run `flow check`, and see a compact package entry-point table at the
     end of the page.

### Group 2: Core Concepts

3. **Machines** (`/concepts/machines`, `apps/docs/src/pages/concepts/machines.mdx`) — *F1, F2, F3, F10*
   - **Definitions vs. compiled machines:** why structure is data (`definition`) and behavior compiles once (`machine`),
     with an interactive `<MachineStepper />` React widget (wired to `.fs-machine-*` styles).
   - **Typed memory fields:** `Flow.initial`, `Flow.input`, `Flow.private`, `Flow.optional`.
   - **Nested states & history:** hierarchical states (`{ ON: ["PLAYING", "PAUSED"] }`), `S.ON.history`, `Flow.entry` /
     `Flow.exit`, root vs. state `on` handlers.
   - **Events, internal events & emits:** user `events`, machine-only `internalEvents`, one-shot `emits` (`E.X.from`).
   - **Snapshots & React view:** reading `Snapshot` (`state`, `memory`) in a React player component and via `surfaceOf`.
4. **App & Runtime** (`/concepts/app-and-runtime`, `apps/docs/src/pages/concepts/app-and-runtime.mdx`) — *F11, F12, F13*
   - **Compiling an app (`app`):** wiring machines and context into one static graph before anything runs.
   - **Services as Effect Layers (`runtimeSetup`):** declaring dependencies so missing services fail at boot.
   - **Actors, refs & keyed instances:** `actorRef`, `ensureActor`, `send`, and rendering keyed actors in React.
   - **Lifecycle & disposal:** `runtime.ready()`, `runtime.dispose()`, and reporting `Unsettled` in-flight work.
5. **React** (`/concepts/react`, `apps/docs/src/pages/concepts/react.mdx`) — *F26*
   - **Hosting a Runtime (`FlowProvider`):** sharing one setup across a React tree.
   - **Shared vs. local actors (`useActorByRef` vs. `useActor`):** sharing a keyed `actorRef` vs. spawning a
     component-local actor with reactive `props` inside `.map(...)`.
   - **Consistent views (`useView`):** atomic, tear-free derived selectors.
   - **One-shot notifications (`useOnEmit`) & synced time (`useNow`):** keeping side effects and timers out of
     `useEffect`.
6. **Syncing Network Data** (`/concepts/operations`, `apps/docs/src/pages/concepts/operations.mdx`) — *F6, F14–F16*
   - **Operations, Outcomes & Actions:** why network work is declared outside the machine and routed back as typed
     events, with an interactive `<ConcurrencyDemo />` React widget.
   - **Reads (`resource`):** keyed cached lookups, triggering with `actions: [O.x.lookup(...)]`, rendering loading and
     results in React.
   - **Writes & concurrency lanes (`transaction`):** `serialize`, `cancel`, and `reject` lanes with a React save button
     example.
   - **Honest endings:** `Outcome.success`, `Outcome.failure`, `Outcome.unknown` -> `Flow.uncertain`, and automatic
     `notSent` from concurrency lanes.
7. **Streams & Shared Sockets** (`/concepts/streams`, `apps/docs/src/pages/concepts/streams.mdx`) — *F17, F18*
   - **Live feeds as Activities (`stream`):** attaching `activities: [O.x.subscribe(...)]` to a state's lifetime so enter
     subscribes and exit unsubscribes automatically.
   - **Delivery modes & reconnects:** `"latest"` vs. `"every"`, and handling `Closed` / `Defect` / `Interrupted` endings.
   - **Sharing one socket (`MultiplexHub`):** fanning out one WebSocket or SSE connection across many actors, rendered in
     a live React ticker badge.
8. **Guards, Schedules & Invariants** (`/concepts/guards-schedules-rules`,
   `apps/docs/src/pages/concepts/guards-schedules-rules.mdx`) — *F4, F5, F9*
   - **Guards & named refusals:** `deny("Reason")`, multi-branch transitions, reusable guard ports.
   - **Schedules & timers:** one-shot `Duration` timers, `armOn`, `restartOn` (selector restarts), auto-cancel on state
     exit, and a React countdown UI.
   - **Invariants & turn rules:** `.rules({ invariants, turns })` for invariant-driven development.
9. **Composition: Fragments & Context** (`/concepts/fragments-and-context`,
   `apps/docs/src/pages/concepts/fragments-and-context.mdx`) — *F7, F8*
   - **Two ways to compose:** inside a machine (Fragments) vs. across machines (Context), with `<FragmentsDiagram />`.
   - **Traits (`trait`):** generic reusable memory/schedules/guards (`Debounce`, `RetryCooldown`) mixed into hosts.
   - **Subroutines (`subroutine`):** encapsulated multi-step states (`VerifyCode`) with typed `Flow.exit(...)` outcomes
     and event forwarding (`raise`).
   - **Recursive composition:** traits embedding traits and subroutines embedding traits and subroutines to arbitrary
     depth, illustrated with `<RecursiveFragmentsDiagram />`.
   - **Machine hierarchy (`Flow.context`):** direct reads (`Flow.context(Theme.state)`) and derived selectors (`reads` +
     `select`), wired in `app(...)` and reflected in a React theme-aware component.

### Group 3: Verification & Tooling

10. **Stories & Fakes** (`/tooling/stories-and-fakes`, `apps/docs/src/pages/tooling/stories-and-fakes.mdx`) — *F28, F29*
    - **Why Stories are inert:** one declarative script for tests, CLI traces, and presentations.
    - **Scripting steps:** `ensure`, `send`, `advance`, and `checkpoint` on a deterministic virtual clock.
    - **Faking servers (`Fake.server`):** typed in-memory `truth`, `Fake.call`, `.world(...)` to hold, fail, or drop
      responses, and wiring via Effect `Layer`.
    - **Faking streams (`Fake.stream`):** pushing live frames, disconnects, and reconnects deterministically.
11. **Testing, Rules & Property Runs** (`/tooling/testing-and-invariants`,
    `apps/docs/src/pages/tooling/testing-and-invariants.mdx`) — *F31, F32, F35*
    - **Running Stories & asserting checkpoints:** reading actor snapshots and fake server truth.
    - **Automatic rule enforcement & `ruleCoverage`:** expecting intentional breaks (`expectBroken`) and measuring rule
      coverage.
    - **Seeded property tests:** `samplesOf`, `propertyTest`, and `print` to turn any failing seed into a Story.
    - **Traces as data:** `traceView` and `evidenceOf` for programmatic assertions.
12. **Presentations & the UI Bridge** (`/tooling/presentations`,
    `apps/docs/src/pages/tooling/presentations.mdx`) — *F27, F33*
    - **Playing Stories over real UI (`definePresentation`):** attaching scenes and captions to existing Stories, with
      an interactive `<PresentationDemo />` playback bar.
    - **The UI bridge (`handle`):** spreading `handle(actor, { onClick: ... })` on buttons/inputs so controls send typed
      events and stay discoverable during playback.
    - **Multi-event & composite controls (`handle.declare`):** wiring one element to multiple events or parent actors.
13. **Static Analysis, Inspection & the CLI** (`/tooling/inspection-and-cli`,
    `apps/docs/src/pages/tooling/inspection-and-cli.mdx`) — *F36, F37, F39–F43*
    - **Programmatic inspection:** `inspect(app)` (static model without running) and `attachInspector(runtime)` (live
      evidence buffer).
    - **Keeping sensitive data safe:** `Schema.Redacted`, `sensitive: true`, and `Flow.private` (omitted from SSR,
      digested in traces).
    - **Project config (`flow.config.ts`):** `defineConfig` and `--format json` for CI and AI agents.
    - **CLI reference with real outputs:** `flow check`, `flow explain`, `flow graph`, `flow story`, `flow trace`.

### Group 4: Production & Operations

14. **Persistence, Reload & Second Tabs** (`/production/persistence`,
    `apps/docs/src/pages/production/persistence.mdx`) — *F20–F23, F30*
    - **Opt-in durability (`persist: true`):** `layerIndexedDb()` in browsers and `layerMemory()` in tests, with a
      persisted React cart example.
    - **Reload, owed endings & `forget`:** recovering in-flight writes honestly and clearing state via
      `dispose({ forget: true })`.
    - **Custom `Store` & `storeContract`:** implementing `Store` and proving it against the contract test suite.
    - **Second-tab isolation & testing reloads in Stories:** `.reload()`, `.openTab()`, and `Fake.storage.hold`.
15. **Server Rendering & Lazy Features** (`/production/ssr-and-lazy`,
    `apps/docs/src/pages/production/ssr-and-lazy.mdx`) — *F24, F25*
    - **Server rendering (`dehydrate` & `<Hydrate>`):** capturing request data on the server, stripping sensitive
      fields automatically, testing hydration in Stories (`.hydrate()`), and wiring React / Next.js App Router trees.
    - **Lazy machines (`{ id, load }`):** code-splitting heavy features while keeping them visible in the static graph,
      with a lazy React panel example.
16. **Errors & Diagnostics** (`/production/errors`, `apps/docs/src/pages/production/errors.mdx`) — *F45, F48*
    - **`FlowError` & `Diagnostic`:** catching construction and runtime boundary failures with typed `Code` and
      `Classification`.
    - **Safe redacted rendering:** `render` / `renderAll` with redacted values, and linking to the generated
      [Error codes](/errors) catalog.

### Group 5: Generated References (existing & freshness-gated)

- `/errors` — Error Code Catalog (74 codes from `CATALOG`, F46).
- `/reference/core`, `/reference/react`, `/reference/testing`, `/reference/inspect`, `/reference/persistence`,
  `/reference/server` — 6 API Reference pages generated from source doc comments.
