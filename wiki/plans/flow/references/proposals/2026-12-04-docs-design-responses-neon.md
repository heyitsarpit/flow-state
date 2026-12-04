---
proposal docs-design-responses-neon
status merged user 2026-12-04 [@page.docs-site-plan]
    proposed 2026-12-04
description Independent Docs Architect design responses (Q1-Q6) for Flow State's dual human and AI docs rebuild.
---
# Docs architecture responses: human-first visual clarity and AI-complete context

**Bottom line:** Rebuild Flow State's docs around one cohesive actor-loop mental model, 3-second single-gesture
interactive diagrams backed by real browser-safe runtimes, **22 focused guide chapters** (cutting artificial thin tabs
in @page.docs-site-plan), a **hybrid Anchor + 1-Domain-Per-Page example system**, and a **Dual-Layer Page Anatomy**
pairing `react.dev/learn` warmth for humans with upfront contracts, explicit invariants, and collapsible runnable proofs
for AI agents.

---

## Q1. Radical simplicity for interactive illustrations

### Why the current real-machine demos fail the 3-second test

Although the current components under `apps/docs/src/components/` already run real `flow-state` actors
(`machine-stepper.tsx`, `concurrency-demo.tsx`, `theme-context-demo.tsx`, `multiplex-hub-diagram.tsx`,
`schedule-timeline-demo.tsx`, `persistence-tabs-demo.tsx`)—contradicting @page.docs-site-plan's claim that zero
components import `flow-state`—every card renders a **7-zone telemetry dashboard** via `DiagramCard`
(`apps/docs/src/components/diagram-kit.tsx:52-92`):

1. **Too many stacked zones and duplicated data:** A card stacks Header + Summary -> 1–3 Control Rows -> `StateTile`
   KPI grid -> `DiagramLegend` -> SVG/Log/Timeline -> 4–8 line `CodeStrip` -> 3-line `figcaption`.
   - `MultiplexHubDiagram` (`multiplex-hub-diagram.tsx:117-198`) draws **4 `StateTile`s AND 4 identical SVG boxes**
     (8 boxes for 4 entities) while drawing two separate `sub TEA` edges that make multiplexing look like *two*
     separate subscriptions.
   - `MachineStepper` (`machine-stepper.tsx:252-317`) repeats `snapshot.state` 4× and `S.ON.history` 3×, mixes
     `--fs-ink` active SVG fill against `mark`/`warn` `StateTile` tones, and injects a floating `[H]` router box with
     crossing dashed lines.
   - `ThemeContextDemo` (`theme-context-demo.tsx:163-305`) repeats `mode`/`system`/`isDark` 4×, pulses synchronous
     context edges infinitely (`pulse` at `:200,210`), and styles a static `<span>` (`Confirm transfer` at `:291-302`)
     like a primary button.
2. **Operators instead of learners:** `ConcurrencyDemo` (`concurrency-demo.tsx:249-306`) puts **9 buttons across 3
   rows** above the stage (`reject/serialize/cancel/latest`, `Send`, `Rapid ×3`, `200 OK`, `422 Declined`, `Drop ACK`)
   plus raw `WriteRow` dumps (`pending: true · waiting: false · outstanding: 1`, `concurrency-machine.ts:380-391`)
   and an `AttemptLogList`. Readers must manually play the backend server just to see `"reject"` block a second click.
3. **Half-broken legends and shadow state:** `DiagramLegend` (`diagram-kit.tsx:221-235`) defines only 3 swatches
   (`Active state`, `State`, `Event`) while ignoring `ok`/`warn`/`err`, dashed strokes, `[H]`, and pulsing lines—and
   renders inside `ThemeContextDemo` where those SVG node swatches never appear. Meanwhile, `ScheduleTimelineDemo`
   (`schedule-timeline-demo.tsx:88-123`) shadow-tracks timeline pills in React `useState` and squashes overlapping bars
   into one 46px track.

### What belongs on screen vs. what gets ruthlessly cut

Every interactive illustration obeys a **3-Zone / 1-Gesture Budget**:

- **Keep on screen:**
  1. **One primary trigger** (or 1 scenario switcher + 1 primary action button) delivering the insight in one click with
     auto-paced ~700–900ms simulated network/clock timing.
  2. **One spatial mechanism canvas** where geometry *is* the state (`Client -> Wire -> Server` or
     `Parent -> Children`).
  3. **2–3 live focal lines of exact TypeScript** (only the active clause changing behavior, e.g.
     `concurrency: "reject"` + `unknown: E.Unsure`, never an 8-line pseudo-comment strip like
     `concurrency-machine.ts:425-435`).
- **Ruthlessly cut:**
  - Delete `DiagramLegend` (`diagram-kit.tsx:221-235`) permanently.
  - Delete all `StateTile` KPI grids whenever the spatial stage already shows those objects.
  - Delete raw `WriteRow` flags (`pending`/`waiting`/`outstanding`), trail strings, and manual server-RPC buttons
    (`200 OK`, `422 Declined`) from primary stages.
  - Delete header summary sentences that repeat what the visual shows, and replace `"↻"` as the `done` glyph
    (`diagram-kit.tsx:28`, which reads as retry/reload) with `"✓"`.

### Visual grammar without a legend (State, Event, Network/Time, Outcome)

Reserve **shape and spatial axis** for category structure, and reserve **color** solely for live execution/outcomes:

- **State -> Grounded Box & Containment:** Sharp `0px` box with uppercase mono label (`READY`, `ON > PAUSED`). Active
  state gets a bold accent border + subtle wash; nested states sit physically *inside* their parent box. Containment
  reads instantaneously with zero legend.
- **Event -> Clickable Verb Pill / Moving Dot:** Imperative verb labels (`Pay $5`, `Pause`) sit directly on triggers
  or arrows and launch a crisp dot along the edge when clicked. The button *is* the event.
- **Network / Time -> Horizontal Distance & Draining Bar:** Left = Client, center gap = Wire/Queue, right = Server;
  Schedules = horizontal countdown bar inside the owning state box. Left-to-right flight universally reads as network
  latency; a draining bar universally reads as a timer.
- **Outcome -> Terminal Stamp + Semantic Ink:** Green + `✓` (`Saved`, `$5`), red + `✕` (`Declined`, `Cancelled`),
  amber + `?` or `⊘` (`Unknown`, `notSent`) placed directly where the wire or timer lands.

### Concrete redesign sketches (3 elements, 1 interaction)

#### Sketch 1: Concurrency Lanes & Honest Endings (`<ConcurrencyDemo />`)

- **Cut:** 3 `StateTile`s, `AttemptLogList`, 3 manual `Server response` buttons (`200 OK`, `422`, `Drop ACK`), header
  summary sentence, and 8-line pseudo-code `CodeStrip`.
- **The 3 visual elements:**
  1. **Left — Client Node (`Deposit`):** Box showing active state (`READY` / `SENDING` / `DONE` / `CHECKING`) and **1
     primary button: `Pay $5`** (clicking twice fast triggers concurrency; a single `Drop reply` switch beside the
     4-pill lane selector `reject | serialize | cancel | latest` toggles dropped-ACK mode).
  2. **Center — Wire & Lane Track:** Horizontal 2-slot swimlane spanning Client -> Server with auto-paced ~900ms
     flight:
     - `reject`: `#2` hits an amber `⊘ notSent` bumper at the left edge—never enters the wire.
     - `serialize`: `#2` waits in a `queued` pocket on the left, then crosses after `#1` returns.
     - `cancel`: `#2` snaps `#1` mid-wire (`✕ cancelled` red break) and crosses immediately.
     - `latest`: `#2` waits, and a fast `#3` replaces `#2` in-place (`superseded`).
     - `Drop reply` ON: `#1` reaches Server cleanly, then the return wire breaks mid-air (`? ACK lost`), landing
       Client in amber `CHECKING`.
  3. **Right — Server Box (`Bank`):** Displays `$0` -> `$5` (`✓ +$5` flash on commit), proving visually that on
     `Drop reply`, Server *is* `$5` while Client stays honestly in `CHECKING`.
- **The 1 interaction:** Click **`Pay $5` twice** (or once with `Drop reply` toggled); 2 live lines underneath
  highlight `concurrency: "..."` and the triggered outcome (`notSent` or `unknown`).

```text
[ reject | serialize | cancel | latest ]   [ ] Drop reply   (Reset)

+-------------------+     #1 =====(900ms)===>     +-------------+
| Deposit: CHECKING |  <--/-- ? ACK lost          | Bank:  $5   |
|   [ ⚡ Pay $5 ]   |  (#2 ⊘ notSent at door)     |  ✓ +$5 saved|
+-------------------+                             +-------------+
  concurrency: "reject"
  unknown: E.Unsure   // ACK lost -> CHECKING (not FAILED)
```

#### Sketch 2: Machines / Nested History (`<MachineStepper />`)

- **Cut:** Both `StateTile`s, `DiagramLegend`, `[H]` intermediate box + double dashed crossings, header summary, and
  8-line `CodeStrip`.
- **The 3 visual elements:**
  1. **Left — `OFF` Box** (`Play` and `Resume` arrows leave its right edge).
  2. **Right — `ON` Container Box** enclosing **`PLAYING`** and **`PAUSED`**. Once `ON` is exited via `Stop`, the
     last-active child retains an amber corner bookmark dot (`last`)—eliminating the `[H]` router box.
  3. **Live Focal Clause (2 lines below):** Shows only the last matched transition (`Stop: S.OFF` or `Resume:
     S.ON.history`).
- **The 1 interaction:** **Click directly on outgoing transition pills** (`Play()`, `Pause()`, `Stop()`, `Resume()`),
  or click **`▶ Demo history`** to step `Play -> Pause -> Stop -> Resume` at 700ms per step and watch the animated dot
  jump past `PLAYING` straight into the bookmarked `PAUSED` box.

#### Sketch 3: Shared WebSocket Multiplexing (`<MultiplexHubDiagram />`)

- **Cut:** All 4 duplicated `StateTile`s, `DiagramLegend`, duplicate `sub TEA` edges
  (`multiplex-hub-diagram.tsx:173-182`), and manual `Emit tick` button.
- **The 3 visual elements:**
  1. **Left — 3 Compact Actor Switches:** `Widget A (TEA · $4.10)`, `Widget B (TEA · $4.10)`,
     `Widget C (OAT · $2.85)`—each switch toggles `Watch` / `Stop` directly and renders its live price inline.
  2. **Center — Key Fan-In Bus:** `Widget A` and `Widget B` visibly *merge into one single `TEA` pipe* (`1 key
     subscription`), while `Widget C` takes a parallel `OAT` lane into the hub.
  3. **Right — 1 Shared Socket (`WebSocket OPEN / CLOSED`):** Emits subtle automatic ticks every 1.2s while open (plus
     one `Drop socket` fault toggle) and shuts immediately (`CLOSED`, `linger: 0`) when the last switch turns off.
- **The 1 interaction:** **Toggle `Widget B (TEA)` ON/OFF** to watch `TEA` remain subscribed on 1 socket (`connects: 1`)
  until *both* `TEA` widgets close, then toggle `Widget C` off to close the socket.

---

## Q2. The unifying mental model and narrative spine

### Rejecting the "XState + TanStack Query + Effect bolted together" trap

`apps/docs/src/pages/index.mdx:6-24` opens by calling Flow State *"a local-first co-framework for React, built on
Effect"* backed by four compiler abstractions (*"one compiled graph"*, *"composition without losing features"*,
*"invariant-driven development"*, *"one script"*). To a skeptical React + TanStack Query + Zustand engineer, that reads
like architecture ceremony solving problems they don't feel.

**The unifying thesis:**

> **Your React app doesn't have two separate state problems (UI store + query cache). It has one lifecycle problem:
> user intent colliding with unreliable network and time.**

Why Zustand + TanStack Query breaks down at the boundary:
- **Zustand** manages synchronous state with zero awareness of in-flight writes, double-click races, cancellation, or
  dropped ACKs.
- **TanStack Query** isolates each query/mutation (`isPending`, `isError`) outside your screen state, forcing developers
  to write `useEffect` glue, `isSubmitting` refs, leaked `setTimeout`s, and `catch` blocks that lie (*"Payment failed,
  try again!"* after the server already charged the card and Wi-Fi dropped the 200 OK).

**Flow State's single unifying loop:**
**`Event (Intent) -> Guard -> State + Keyed Work (Reads / Writes / Streams / Timers) -> Honest Ending -> Next State`**

Every capability flows naturally from that one loop:
- **Why `definition` + `machine` + `transaction`/`resource` live together:** Concurrent clicks hit a deterministic
  **lane** (`reject`, `latest`, `serialize`, `cancel`), and every ending—including `notSent` (blocked click) and
  `unknown` (lost ACK)—re-enters the machine as a typed event.
- **Why `traits`, `subroutines`, and `Flow.context`:** Big workflows split without breaking the loop or hiding timers
  inside arbitrary hooks.
- **Why `Fake.server`, inert `Story`, `.rules()`, and `flow` CLI:** Once I/O and timers live inside the Runtime instead
  of `useEffect`/`fetch`, scenarios become plain data that execute in 1ms with simulated dropped ACKs, verify invariants
  automatically, replay over live React UI, and inspect statically in CI.

### Reader capability progression

1. **After `/` (`What is Flow State?`):** The reader spots the three hidden lies in hook-based apps (double-submit
   races, `useEffect` timer leaks, dropped-ACK lies), sees the 3-piece Flow State loop (`transaction` + `machine` +
   `useView`) handle a Deposit in ~160 total lines, and sees one inert `Story` prove `CHECKING` deterministically.
2. **After `/getting-started`:** The reader can build and run one working React + network feature (`Deposit` button),
   block double-clicks (`notSent`), show an honest `CHECKING` state on dropped responses, write a deterministic `Story`
   with `Fake.server.drop({ at: "response" })`, and verify it with `npx flow check`.
3. **After `Core Concepts`:** The reader can architect multi-screen React flows with nested states + `history`, keyed
   reads (`resource`), 4-lane writes (`transaction`), shared WebSocket streams (`stream` + `Feed.multiplex`), normalized
   entity caches (`entity` + `domain`), named guard refusals (`deny`), declarative timers (`schedules`), machine rules
   (`.rules`), reusable `fragments`, and cross-machine `Flow.context`.

### Load-bearing early vs. held back

- **Load-bearing in `/` and `/getting-started`:** (1) `definition` + `machine` (states, memory, `events` vs
  `internalEvents`), (2) one `transaction` with concurrency lane + `Outcome.success/failure/unknown` + `Flow.uncertain`,
  (3) React wiring (`<FlowProvider>`, `useActorByRef`, `useView`), and (4) `Story` + `Fake.server` testing the dropped
  ACK.
- **Held back until earned:** static-graph / AI-agent pitch (let `flow check` earn it once an app exists; cut `"truth
  is a compilation target"` jargon from `/`), `useActor` local `props`/`emits`/`useNow` and keyed `actorRef` inputs,
  `trait`/`subroutine`/recursive fragments/`Flow.context` (defer to `Fragments` & `Context`), `resource` cache tuning,
  `stream`/`Feed.multiplex`, `entity`/`domain`, `propertyTest`/`pairSweep`, `definePresentation`/`handle`,
  `Flow.private`/`digestKey`, multi-tab persistence, SSR `dehydrate`, and `FlowError`.

### Serving AI agents simultaneously without burying humans

Because AI agents read individual docs pages directly:
- **Explicit local anchors everywhere:** Open `/` and `/getting-started` with crisp architectural boundaries (*what
  Flow State owns vs. Effect services vs. React components*), and place a compact **`At a glance: Entrypoints & Rules`**
  strip near the top of every guide stating exact import paths (`flow-state` vs `flow-state/react` vs
  `flow-state/testing`) and compiler/runtime invariants (`useActor` machines require registration in
  `app({ machines })`, `resource` failures require `Defect` and `Interrupted`, `Flow.uncertain` required on `unknown`
  endings).
- **Folded complete code + AI routes:** Pair human-paced 15-line snippets with collapsed `<details>` full runnable files
  (read linearly in raw `.md` by AIs, collapsed cleanly for humans) plus generated `/llms.txt` and `/llms-full.txt`.

---

## Q3. Page composition and split granularity (24 guides vs. fewer chapters)

### Audit of @page.docs-site-plan's 24-guide split

@page.docs-site-plan expanded the 16 live guides (`apps/docs/vocs.config.ts:9-45`) to 24 using a mechanical
one-feature-cluster-per-page rule (`F1–F65`). Some splits clarify real workflows; two create thin tabs.

#### Specific audits

1. **`Reads & Writes` (`/concepts/operations`) — KEEP TOGETHER (do not split Reads from Writes):**
   - `resource` reads, `transaction` writes, and `Outcome` endings share one pipeline (`Service -> Contract ->
     .outcomes() -> O.x action -> Machine Event`). Splitting them would duplicate that bridge twice while weakening
     the contrast between cached reads (`staleTime`/`gcTime`) and 4-lane concurrent writes
     (`reject`/`latest`/`serialize`/`cancel`).
   - *Critical drift fixed:* Live `apps/docs/src/pages/concepts/operations.mdx:96` says **"three concurrency lanes"**,
     omitting `"latest"` even though `<ConcurrencyDemo />` (`concurrency-demo.tsx:254-259`, `concurrency-machine.ts:15`)
     already runs all 4. Meanwhile, `Streams` (`activities`, `Feed.multiplex`) and `Entities & Domains` (`entity`,
     `domain`, `where`) genuinely belong on separate pages due to distinct lifecycles.
2. **`Lazy Loading` (`/production/lazy`) — CUT AS STANDALONE PAGE; FOLD INTO `App & Runtime`:**
   - Verified in `apps/docs/examples/06-server/02-lazy-machines.ts` (77 lines total including assertions) and
     `ssr-and-lazy.mdx:87-108`: Lazy Loading is one `{ id, load }` `AppEntry` inside `app({ machines })` plus lazy
     `context` and `RuntimeDefaults.lazyLoadTimeout`. Making it a standalone Production page creates a thin 50-line tab.
     Because `LazyEntry` lives on `app(...)` (`packages/flow-state-v3/src/index.ts:148-149`), it belongs as a dedicated
     section inside **`App & Runtime`** (cross-linked from `Server Rendering`).
3. **`Privacy & Redaction` -> MOVE TO `Production` AS `Privacy`:**
   - **Keep dedicated (do not fold back into Inspection):** Secrets handling is currently split across 4 pages
     (`machines.mdx:51`, `inspection-and-cli.mdx:48-77`, `ssr-and-lazy.mdx:56`, `errors.mdx:57`), hiding the cohesive
     boundary story (`Flow.private`, `Schema.Redacted`, `.annotate({ sensitive: true })`, `digestKey` HMAC, SSR
     `payload.omitted`, and `renderAll`).
   - **Move group + trim title:** Move from `Verification` to **`Production`** (where teams audit secrets before launch)
     and shorten `Privacy & Redaction` (19 chars) to **`Privacy`** (7 chars).
4. **`Errors` (`/production/errors`) — KEEP, AND DEEPEN:**
   - Removing the 74-code generated `/errors` catalog (`docs-site-plan.md:9-10`) was right, but live `errors.mdx` is a
     thin 64-line stub. Keep **`Errors`** (6 chars) in `Production` and expand it with `Outcome` vs `FlowError` boundary
     taxonomy, Schema validation recovery, `Layer` boot errors, safe `renderAll` formatting, and a top-10
     troubleshooting cookbook backed by `npx flow explain <Code>`.

#### Additional split judgments & reference route sync

- **Merge `Traits` + `Subroutines` -> `Fragments` (`/concepts/fragments`, 9 chars):** Readers face one architectural
  question (*"Should this reusable logic be a Trait or a Subroutine?"*), and both share `.each`, `.resumable()`,
  `.resetOn`, `Flow.callback`, `Flow.guard`, `whenAbandoned`, and `Story.fragment`. Combining them into **`Fragments`**
  avoids duplicating lifecycle rules across two pages, while splitting **`Context`** out cleanly separates intra-actor
  composition from inter-actor hierarchy & `send`.
- **Keep `Guards`, `Schedules`, and `Rules` separate:** Live `guards-schedules-rules.mdx` crammed 6 unrelated domains
  into 175 lines. Separating `deny()`/`check()` (`Guards`), declarative/keyed timers (`Schedules`), and `.rules()`
  invariants (`Rules`) makes each page clear and searchable.
- **Keep `CLI` and `Inspection` separate:** Every user and AI agent uses `CLI` (`flow.config.ts`, `check`, `explain`,
  `story`, `trace --issues`, `--format json`) on Day 1, while `inspect(app)` / `attachInspector` / `trace.*` serve
  advanced tooling builders.
- **Sync `apps/docs/scripts/reference.ts` routes & title budgets:** @page.docs-site-plan (`:529-558`) uses nested
  `/reference/core/machines` paths, whereas `apps/docs/scripts/reference.ts:94-619` generates flat `/reference/core-*`
  routes. Keep the flat routes, fix `reference.ts:330` `"Errors & Diagnostics"` (20 chars -> exceeds 18-char API limit!)
  to `"Errors"` (6 chars), shorten `"Operations & Feeds"` -> `"Operations"` and `"Rows & DOM Bridge"` -> `"Rows & DOM"`,
  and update stale `guideLink` entries (`:197,505,628,704`).

### Final proposed sidebar (22 guides + 15 API pages; zero wraps at 240px)

Every group header (`<= 13` chars) and sidebar item (`<= 19` chars; almost all `<= 16`) fits on one line at `14.875px`
inside `--vocs-spacing-sidebar: 240px` (`apps/docs/src/pages/_root.css:91,502`):

- **`Start Here`** (10)
  - `What is Flow State?` (19) — `/`
  - `Getting Started` (15) — `/getting-started`
- **`Core Concepts`** (13)
  - `Machines` (8) — `/concepts/machines`
  - `App & Runtime` (13) — `/concepts/app-and-runtime` *(includes lazy `{ id, load }`)*
  - `React` (5) — `/concepts/react`
  - `Reads & Writes` (14) — `/concepts/operations` *(includes all 4 concurrency lanes)*
  - `Streams` (7) — `/concepts/streams`
  - `Entities & Domains` (18) — `/concepts/domains`
  - `Guards` (6) — `/concepts/guards`
  - `Schedules` (9) — `/concepts/schedules`
  - `Rules` (5) — `/concepts/rules`
  - `Fragments` (9) — `/concepts/fragments` *(unifies Traits & Subroutines)*
  - `Context` (7) — `/concepts/context`
- **`Verification`** (12)
  - `Stories & Fakes` (15) — `/tooling/stories-and-fakes`
  - `Testing` (7) — `/tooling/testing`
  - `Presentations` (13) — `/tooling/presentations`
  - `CLI` (3) — `/tooling/cli`
  - `Inspection` (10) — `/tooling/inspection`
- **`Production`** (10)
  - `Persistence` (11) — `/production/persistence`
  - `Server Rendering` (16) — `/production/ssr`
  - `Privacy` (7) — `/production/privacy`
  - `Errors` (6) — `/production/errors`
- **`API Reference`** (13) — `/reference`, `Core` (`Machines`, `Operations`, `Domains`, `Runtime & Actors`,
  `Rows & DOM`, `Errors`), `React`, `Testing` (`Stories & Config`, `Fakes & Faults`, `Property & Sweeps`,
  `Traces & Playback`), `Inspect`, `Persistence`, `Server`

---

## Q4. Running example strategy

### Diagnosing today's domain whiplash

Live docs currently get the worst of both worlds:
- `index.mdx` evolves **Bank Deposit** (`01-start/02-bank-walkthrough.tsx`) across 784 lines, then `getting-started.mdx`
  resets immediately to **Bookmark** (`Bookmarks/Bookmark`).
- Core pages reset domains up to **6 times inside one page** (`guards-schedules-rules.mdx`: `Door` -> `VerifyCode` ->
  `Toast` -> `RetryCooldown` -> `Debounce` -> `Meter`; `machines.mdx`: `Session` -> `Player` -> `Cart` -> `Player`),
  contradict earlier schemas (`shop/Cart` uses `memory: { items }` in `machines.mdx:116` vs `memory: { skus }` in
  `persistence.mdx:27`), or leak broken cross-page assumptions (`stories-and-fakes.mdx:62` calls `Account.E.Deposit`
  when `index.mdx` used `Deposit.E.Send`; `fragments-and-context.mdx:106,144` omits `Deposit` and cites undefined
  `Account.M.who`).

At the same time, forcing *every* advanced concept onto one giant continuous app harms search and AI landing pages: a
developer Googling `"Flow State debounce"` or `"Flow State WebSocket multiplex"` lands directly on `/concepts/schedules`
or `/concepts/streams` and needs an immediately understandable, self-contained example.

### Recommended strategy: Hybrid "Anchor Spine + One Self-Contained Domain Per Page"

1. **Anchor Domain (`Bank Deposit`) across the Onboarding & Core Reliability Spine:**
   - Keep **Bank Deposit (`Deposit`)** across `/` (`What is Flow State?`), `/getting-started` (replacing `Bookmark` so
     onboarding never resets domains), `/concepts/operations` (`Reads & Writes`), and `/tooling/stories-and-fakes`
     (plus `CardEntry` as the payment step in `Privacy`).
   - *Why `Deposit` over `Bookmark`:* Losing an ACK on a `$5` deposit makes `"why CHECKING instead of FAILED"`
     viscerally obvious in 2 seconds. Keep `Getting Started`'s `Deposit` minimal (4 flat states `READY`, `SENDING`,
     `DONE`, `CHECKING`—no nested states, streams, or traits).
2. **One Purpose-Built, Self-Contained Domain Per Specialized Guide:**
   - Keep **at most one primary domain per guide page** (or two explicitly contrasted actors like `Cart` + `Search`),
     chosen for maximum 3-second domain fit:
     - `Machines`: **Media Player (`Player`)** (`OFF`, `ON.{PLAYING, PAUSED}`, `S.ON.history`, `emits`, `memory`—drop
       `Session` and `Cart`).
     - `App & Runtime`: **Office Rooms (`Room`)** + lazy `DirectoryPanel`.
     - `React`: **Quick Presets (`QuickPreset`)** (`useActor` + `props` + `useOnEmit` + `useNow`).
     - `Streams`: **Live Ticker (`Ticker` + `Feed.multiplex`)** + **Chat Feed** (`"every"` catch-up).
     - `Entities & Domains`: **Issue Tracker (`Issue` entity + `Inbox` domain)**.
     - `Guards`: **Transfer / Door Gate**; `Schedules`: **Search Debounce & Retry Cooldown**; `Rules`: **Meter**.
     - `Fragments`: **`VerifyCode` + `Debounce` / `RetryCooldown`** mounted into an explicit 12-line `Deposit` snippet
       right on that page.
     - `Context`: **`Theme` -> `Deposit`**; `Persistence`: **`Cart` (`persist: true`) + `Search` (ephemeral)**.
3. **Zero Hidden Cross-Page Imports (Human Search + AI Isolation Rule):**
   - Every guide page must explain and compile in isolation. Never assume a type or symbol declared on another page
     without showing its concise definition inline (and providing the complete runnable module inside `<details>`).

---

## Q5. Tone, exposition, and handling Effect v4 friction

### Voice and code-exposition rules (`react.dev/learn` warmth + deep edge cases)

1. **Bug before mechanism, UI outcome before compiler theory:** Open every section with the real UI failure (double
   click, stale search result, leaked timeout, tab overwrite). Earn internal terms like `"lane"` (*"a per-key gate that
   keeps concurrent clicks on the same item from colliding"*) before referencing `WriteRow` or `flow check`.
2. **Eliminate Plan/Spec jargon and boilerplate apologies:** Purge internal phrasing (`"owed ending"` in
   `persistence.mdx:95`, `"Effect's error channel"` in `errors.mdx:34`, `"AI coding agents"` pitch in `index.mdx:720`)
   and repeated inline apologies for `{}` (`useActorByRef(ref, {})` apologized on 3 separate pages) and `runRules: []`.
3. **Human-formatted `<= 20`-line blocks with explicit imports:** Teach one idea per block using `// [!code hl]` and
   full English identifiers (`snapshot`, `bookmark`, `error`, `balance`), never test-golf abbreviations (`b`, `e`, `m`)
   or pseudo-comment stubs (`// notSent: E.Busy` in `concurrency-machine.ts:425`). Always include exact `import` lines
   on each section's first block so humans and AI agents never guess package subpaths (`flow-state` vs
   `flow-state/react` vs `flow-state/testing` vs `effect`).

### Handling Effect v4 friction (Three-Tier Exposure Matrix)

Drop the prerequisite banner (`"Assumes familiarity with Effect's Schema, Effect, and Layer"`, `index.mdx:10`,
`getting-started.mdx:5`) that alienates React developers before line 15. Instead:

- **Tier 1 — Inline 1-phrase teaching (Zero Effect detour):**
  - `Schema.Struct` / `String` / `Literals`: frame simply as *"runtime-validated TypeScript types (like Zod)"*.
  - `Context.Service` + `Layer.succeed`: frame as *"a typed dependency slot so tests swap `fetch` in 1 line"*.
  - `Duration.Input`: **standardize early guides on string durations (`"3 seconds"`, `"300 millis"`)** instead of
    `Duration.seconds(3)` (`index.mdx:298`) to eliminate an unnecessary `effect` import; cover `Effect.Schedule` inside
    `Schedules`.
  - `transaction.commit`: rely on automatic Effect lifting (`Effect.catchTag("NoResponse", Outcome.unknown)`, as in
    `operations.mdx:144`) instead of verbose `Effect.flatMap(Outcome.success)` wrappers in intro pages.
- **Tier 2 — Collapsed `<details summary="Effect note: ...">` glosses:**
  - `Schema.TaggedError`, `Effect.tryPromise`, `Layer.effect`, `Exit.succeed` (`Fake.call`), `Schema.Option`,
    `Schema.Redacted`, and `Schema.withDecodingDefaultKey(Effect.succeed(...))` (`react.mdx:59-60`). Keep the snippet
    concise with a 1-line inline comment (`// default value when omitted`) and tuck the Effect mechanics into
    `<details>` so React novices aren't stalled while AI agents still read exact semantics.
- **Tier 3 — Defer to specialized guides:**
  - `Effect.gen` + `Effect.acquireRelease` + `Stream.service` (`Streams`), `Effect.flip` / `Cause` (`Errors`),
    `Data.TaggedEnum` (`Guards`/`Inspection`), and non-React `runtime.ready()` / `dispose()` (`App & Runtime`). Keep
    React apps inside `<FlowProvider>`, which hides `Effect` fibers and `Scope` completely.

### Dual-Audience Page Anatomy (Cohesive without feeling robotic)

Replace the identical `"In this guide, you will learn:"` 4-bullet checklist cloned across all 14 live guides
(`machines.mdx:7`..`errors.mdx:8`) with a consistent **5-part rhythm** serving humans visually and AI agents completely:

1. **Mental-Model Hook (1 crisp paragraph, zero bullet boilerplate):** States the real UI problem, the Flow State
   abstraction, and the owning package route.
2. **3-Second Interactive Illustration (right after paragraph 1):** 3-element, 1-click real-machine visual.
3. **Upfront Context & Rules Strip (`<details summary="At a glance: imports, Effect seam & invariants">` or short box on
   dense pages):** Explicit package entrypoints, Effect types used, and non-negotiable compiler/runtime rules
   (`useActor` machines must sit in `app({ machines })`; `Flow.uncertain` required on `unknown` outcomes;
   `Defect`/`Interrupted` required on reads/streams) so AI readers get upfront ground truth without cluttering human
   onboarding.
4. **Progressive Narrative Walkthrough (`##` sections):** 2–4 problem-driven sections (`Why -> Minimal Code -> Edge
   Case -> UI/Test Result`) with `~10–20` line blocks, `<details>` for CLI outputs, and focused `<Callout>` traps.
5. **Complete Runnable File (`<details summary="Full runnable file (all imports & types)">`) + Next & API Links:**
   Embeds the verified `apps/docs/examples/*` module verbatim for AI accuracy and human copy-paste, then hands off to
   1–2 next guides and the direct `/reference/*` page.

---

## Q6. Open floor: the biggest architectural blind spots

### 1. Single biggest blind spot: the `flow-state/testing` browser-bundle wall (`apps/docs/vite.config.ts:24-28`)

`apps/docs/vite.config.ts:24-28` explicitly hard-errors whenever any browser docs module imports `"flow-state/testing"`
because `render-mount.ts:2,147` dynamically pulls `happy-dom` and `story.ts` pulls Node/test-harness dependencies:

```ts
if (source === "flow-state/testing") {
  return this.error(
    `Browser docs modules must not import "flow-state/testing" (pulls happy-dom and top-level await)`
  );
}
```

Meanwhile, @page.docs-site-plan (`:53-55`, `:367-396`, `:589-591`) designs Part 5's entire interactive diagram suite
(`<StoryTimelineDemo />`, `<PropertySweepDemo />`, `<PresentationDemo />`, `<BankOverviewDemo />`,
`<ConcurrencyDemo />`, `<MultiplexHubDiagram />`) around running `Story`, `Fake.server`, `Fake.stream`, `StoryPlayer`,
`StoryFrame`, and `definePresentation` from `flow-state/testing` inside React browser components.

Because of that undocumented wall:
- `PresentationDemo` (`apps/docs/src/components/presentation-demo.tsx:41-64,364-378`) **silently fakes `Story` and
  `definePresentation`** with a static `SCENES` array and `window.setTimeout`.
- `ConcurrencyDemo` (`concurrency-machine.ts:199-375`) and `ScheduleTimelineDemo` (`schedule-timeline-demo.tsx:88-123`)
  invented **hundreds of lines of shadow React state and manual `Effect.callback` harnesses** instead of driving real
  browser-safe `Fake` / `Story` / `StoryPlayer` primitives.

**Highest-leverage fix:** Split a pure, zero-DOM-dependency **browser-safe playback & fake layer** (e.g.,
`flow-state/playback` or separating headless `Story`/`Fake`/`StoryPlayer` from `happy-dom` `Story.render()` and Node
`defineConfig`) so docs demos—and users' real browser playgrounds—execute genuine `Story`, `Fake`, and `StoryPlayer`
code live in React.

### 2. High-leverage companion gaps for Human & AI UX

1. **Inverted onboarding funnel (`index.mdx` 784 lines + `getting-started.mdx` Effect-before-UI):**
   - `apps/docs/src/pages/index.mdx` is 784 lines (`29.9 KB`), places zero interactive diagrams above the fold (only
     static SVGs at `:343-344`), and dumps every advanced feature (`VerifyCode`, `Flow.context`, `definePresentation`,
     `ruleCoverage`, SSR, Persistence) on page 1. Shrink `/` to ~160 lines: 1 thesis, 1 flagship interactive widget
     right under paragraph 1, a 3-step `Deposit` loop, and a structured capability map linking out.
   - `getting-started.mdx` forces 60 lines of `Schema.TaggedError`, `Context.Service`, and `Outcome.*` (Steps 1–2)
     before rendering a single `<button>` in Step 3 (`:178`). Flip the order: **render a working React `Deposit` machine
     in 20 lines first**, *then* wire the `transaction` + service seam, *then* prove the dropped ACK with `Fake.server`.
2. **Site-level AI navigation & API papercut cleanup:**
   - Vocs already styles `[data-v-copy-for-ai]` (`_root.css:298`), so pair it with generated **`/llms.txt`** (compact
     task-to-guide + CLI router) and **`/llms-full.txt`** (clean Markdown corpus stripped of JSX widgets), and ensure
     every guide's snippets + `<details>` runnable files come straight from `nub run test:docs-packed`.
   - Fix two tiny API papercuts exposed across every guide: add an ergonomic React prop default helper (replacing
     `Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0)))`) and make `runRules` optional in
     `Story.app(...)` so every example drops dead boilerplate.
