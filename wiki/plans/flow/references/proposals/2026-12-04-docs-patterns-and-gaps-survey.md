---
proposal docs-patterns-and-gaps-survey
status superseded user 2026-12-05 [@proposal.docs-polish-plan]
    proposed 2026-12-04
description Survey of fixture patterns, wiki conventions, API/doc gaps, and Hydrogen opinions for the docs rebuild.
---
# Docs Patterns, Conventions & Missing-APIs Survey (2026-12-04)

**Bottom line:** the current 25 guides teach isolated Bank Deposit fragments well, yet leave a wide gap between
tutorials and real multi-screen React + TypeScript apps. Across `packages/flow-state-v3/fixtures/`,
`wiki/conventions/`, `packages/flow-state-v3/src/`, and `apps/docs/src/pages/`, four parallel Hydrogen audits
(verified directly against source) surfaced five high-leverage gaps:

1. **Missing ownership & React ergonomics:** core rules from `wiki/conventions/` (`where-a-value-lives`,
   `interaction-state`, `controlled-values`, `view-commands`, `what-an-ending-knows`, `public-types` PT3) and fixture
   patterns (observer vs holder `useActorByRef`, controlled-draft `handle` with `also` / `.from => null`, `rowStatus`
   over `WriteRow`, shared pure selectors) are absent or contradicted.
2. **Broken "closed-loop" network types:** guides leave `CHECKING: {}` as a dead end and omit per-tag
   `unknown: { ..., otherwise }`, `MapperContext` (`{ input, attempt, progress, key }`), `O.<op>.get` on
   `WriteRow`/`StreamRow`, `outcomes(..., { writes })`, real `HttpClient`/`EventSource`/`WebSocket` adapters, and
   `updateMemory`-before-`actions` staging.
3. **Buried daily modifiers:** `subscribe(..., { when })`, `{ placeholder }`, `Flow.guard` / `Flow.optional` /
   `Flow.state` / `Flow.ignore` / `Flow.NotSent` / `Flow.Unknown`, nested `useOnEmit`, `.resetOn`, `.resumable()`, and
   `NotSent` `"Rejected"` filtering sit unshown or in 1-word prose hints.
4. **Trap doors & wrong/stale Reference contracts:** `Story.machine`'s `context` / `.setContext()` and
   `advance({ next: { key } })` compile yet throw `"is not built"` at runtime; `reference/core-dom.md` prints fictional
   `FeedFailure` and `WriteRow` short signatures; `machines/guards.mdx` has a live `GuardOutcome.$is` bug that
   re-enables buttons during `SENDING`.
5. **Stale convention Status sections:** five files in `wiki/conventions/` still mark `props`, `emits`, `onProps`,
   `useOnEmit`, and `MapperContext` `{ input, attempt }` as "not built", even though all are shipped in v3.

---

## 1. Real Coding Patterns from Fixtures Missing in Guides

Verified across `packages/flow-state-v3/fixtures/` (`transfers/`, `kanban/`, `chat/`, `shop/`, `session/`,
`sign-in/`, `number-input/`, `search/`, `command-palette/`, `draft/`, `services/`):

### Project Layout, Adapters & Streaming

- **Layered vertical-slice layout** (`transfers/services.ts:6-73`, `transfers/app.ts:68-251`,
  `transfers/grown-app.ts:19-41`): splits `services.ts`, `adapters/`, `operations/`, `machines/`, `domain/`,
  `streams/`, `server/`, and incremental `app.ts`. Docs only show a 2-file toy layout (`getting-started.mdx:297-305`);
  teach the real layout in `app-and-runtime.mdx`.
- **Production `HttpClient` adapters** (`transfers/adapters/bank.ts:18-53`, `transfers/adapters/accounts.ts:18-84`,
  `kanban/domain/cards-adapter.ts:32-122`): use `HttpClientRequest.prependUrl`, `Idempotency-Key`, `ifMatch`,
  `HttpClientResponse.matchStatus`, `schemaBodyJson`, and `Effect.catchTags`. Guides only show raw `fetch`; add a
  realistic adapter to `effect-basics.mdx` and `network/writes.mdx`.
- **Real `EventSource` & `WebSocket` stream layers** (`transfers/streams/notifications.ts:92-197`,
  `kanban/streams/board-socket.ts:52-111`): full `Feed.callback` (`Effect.acquireRelease`, `Queue.offerUnsafe`,
  `Feed.more`/`done`/`gone`) and `Feed.multiplex` (`activeKeys`/`add`/`remove`, `emit.live`/`to`/`fail`).
  `network/streams.mdx:179` stubs `connectMarketSocket`; show real wiring there.

### Operations, Write Lanes & Machine Idioms

- **`WriteRow` UI status & schedule pausing** (`services/shared/row-status.ts:10-28`,
  `shop/checkout-view.tsx:133-141`, `kanban/machines/toaster.ts:528-531`): reads `Def.O.<op>.get(s.operations, key)`
  into `"Idle" | "Pending" | "Uncertain" | "Waiting" | "Done"`, and pauses timers via `schedules.paused` reading
  `row.pending`. Absent from `writes.mdx`, `schedules.mdx`, and `react.mdx`.
- **`attempt.mayHaveApplied`, `onTheWire`, `Effect.timeoutOrElse`** (`services/shop/operations/writes.ts:17-50`,
  `transfers/operations/writes.ts:17-20`): keeps uninterruptible wire requests alive via `forkDetach` + `Fiber.join`
  and promotes `IntentBusy` to `Outcome.success` on retry. Missing in `network/writes.mdx:189-219`.
- **Post-success `outcomes(..., { writes })`** (`draft/machines/document.ts:59-76`,
  `session/machines/shell.ts:42-55, 77-90`): updates cached `resource` entries on confirmed success across multiple
  keys, paired with call-site `optimistic`. Missing in `network/reads.mdx` and `network/writes.mdx`.
- **`NotSent` `"Rejected"` absorption & recovery out of `UNSURE`** (`services/shop/machines/pay.ts:325-360`,
  `sign-in/machines/session.ts:205-211`): absorbs `"Rejected"` double-clicks silently while surfacing `"NoPersistence"`
  / `"Restored"`, and exits `UNSURE` via polling (`armOn: [Flow.entry, E.CheckTick]` + `O.pay.idle`). Guides treat all
  `notSent` as `S.SENDING` and leave `CHECKING: {}` as a dead end; fix in `writes.mdx` and `schedules.mdx`.
- **No entry actions -> `Open` event vs `subscribe(..., { when })`** (`chat/machines/thread.ts:199-200, 283-290`,
  `kanban/machines/board.ts:180-182`): explicit `Open` triggers one-shot initial reads while `activities` uses
  `subscribe(..., { when })`. Absent in `states-and-events.mdx` and `reads.mdx`.
- **`Entity`/`Domain` combinators & `.Type` typing** (`kanban/domain/cards-domain.ts:131-152`,
  `transfers/domain/statement-domain.ts:147-168, 211`, `shop/machines/cart.ts:69, 191-193`): uses `.derivedFrom`,
  `.unordered()`, `overlaps`, `oneOf`, `not(contains(...))`, `Struct.omit`, and `Def.Memory.Type`/`Def.E.x.Type`.
  Only name-dropped in `network/domains.mdx:173-177`; helper `.Type` typing is omitted across guides.
- **Deep privacy redaction** (`shop/wallet.ts:13-46, 187-274`, `transfers/inspection.ts:6-23`): marks nested
  `Schema.Class`, `Option`, `ReadonlyMap`/`Set`, and `Record(SecretKey, ...)` values. `production/privacy.mdx:43-52`
  only shows flat fields.

### React & DOM Patterns

- **`useActorByRef(ref)` observer vs `(ref, {})` holder** (`session/billing-view.tsx:19-56`,
  `number-input/order-view.tsx:174-203`, `shop/header-view.tsx:74-78`): peeking views omit `{}` so they avoid booting
  lazy `{ id, load }` modules or holding `use` refcounts. Rationale missing in `react.mdx:51-52` and
  `app-and-runtime.mdx:147-169`.
- **Controlled-draft `handle` patterns** (`number-input/order-view.tsx:89-106, 144-148`,
  `number-input/presented-stepper.tsx:24-65`, `shop/quantity-box.tsx:21-27`): local `draft ?? String(quantity)` via
  `onFocus`/`onChange`/`onBlur` `also`, `.from => null` to ignore non-matching keys/inputs, `handle.declare`, and
  `handle.callback`. Absent from `apps/react.mdx` and `testing/presentations.mdx`.
- **Shared `(props, memory)` helpers & default resets** (`command-palette/machines/menu.ts:49-60` + `menu-view.tsx:31`,
  `number-input/line-stepper.tsx:27-38`): reuses pure helpers in guards and `useView`, and omits optional `props` to
  restore Schema defaults (`apps/react.mdx:237-241` frames this only as a pitfall).
- **Nested `useOnEmit`, DOM `connect`, and `useView` selector identity** (`sign-in/reauth-view.tsx:27-30`,
  `kanban/board-view.tsx:23-25`, `session/mail-dom.ts:26-159`, `search/page-boundary.tsx:9-112`): covers subroutine &
  `.each` `{ keys }` emit handlers, headless DOM `connect`, and module-level selectors under Error Boundaries.

---

## 2. Existing `wiki/conventions/` Audit & Proposed Additions

### 2A. All 14 Existing Files in `wiki/conventions/`

- **`README.md` (Internal):** meta-index (`3-5`) stating docs rebuild from conventions once APIs ship.
- **`where-a-value-lives.md` (Public — Partial):** in `thinking-in-states.mdx`, `react.mdx`, `states-and-events.mdx`.
  Missing 4-step decision test, table (`80-86`), R2/R3/R5/R6, keyed remount on `input`, and local-never-persists. Status
  (`98-101`) is stale.
- **`interaction-state.md` (Public — Missing):** 4-tier split (`refs` / local actor / state trait / single machine
  event) is absent from `react.mdx`, `thinking-in-states.mdx`, and `fragments.mdx`.
- **`view-commands.md` (Public — Partial):** `react.mdx` shows `useOnEmit`, but misses request-nonce anti-pattern,
  fragment/`.each` `useOnEmit`, `actor.onEmit`, commit/discard rules, and gesture-gated APIs. Status (`70-73`) stale.
- **`controlled-values.md` (Public — Partial):** `react.mdx` misses `memory`+`Set` anti-pattern and "emit intent
  (`by`), not `props.value + by`" (`42-43`). Status (`50-53`) stale.
- **`app-actions.md` (Public — Taught):** in `effect-basics.mdx`, `app-and-runtime.mdx`, `getting-started.mdx`.
  Minor gap: omits "two instances needing different actions = two factory calls" (`50-51`).
- **`what-an-ending-knows.md` (Public — Missing):** `network/writes.mdx` never teaches call-start `input` vs live
  `props`/`memory` across reloads. Status (`55-59`) stale (`MapperContext` is built).
- **`reusable-primitives.md` (Public lib authors — Missing):** `menu({ id, act })` factory keeping `R` and literal
  `Id` is absent from `fragments.mdx` and `react.mdx`. Status (`91-96`) stale.
- **`cross-tab-bridge.md` (Public v1 recipe — Missing):** `persistence.mdx:97-126` explains Tab 2 limits without the
  `onEmit` -> `BroadcastChannel` -> `Schema`-decoded `Synced` bridge recipe. Status (`47-50`) stale on emits.
- **`fixtures.md` (Split — Partial):** internal runner/codes (`98-201`) stay internal; style & layout (`47-94`: inline
  bodies, `satisfies Record` over variant factories, module layout) belong in `getting-started.mdx` and
  `app-and-runtime.mdx`.
- **`fixture-catalog.md` & `bench.md` (Internal):** contributor checklists (`context` forms summary in
  `fixture-catalog.md:129-139` is already in `apps/context.mdx`).
- **`boundaries.md` (Split — Partial):** internal `door`/`WeakMap`/census stay internal; public rule "decode untrusted
  edge data once via `Schema`" is violated by raw `fetch` snippets in `getting-started.mdx` and `effect-basics.mdx`.
- **`public-types.md` (Split — Missing):** PT1–PT2, PT4–PT8 are internal; **PT3** (`Def.Memory.Type`, `E.X.Type`,
  `BodyTokens`) is never taught publicly, and `apps/react.mdx:125` violates it by hand-typing `props`.

Also missing from `thinking-in-states.mdx` relative to `skill:state-modeling` (`references/flow-state.md`):
- **Turn order & staging (`flow-state.md:42-43`):** `updateMemory` runs *before* `actions`, so clearing `draft` on
  `Send` zeroes it before `O.x.commit` reads `memory`; stage into `pendingBody` first.
- **Writes outlive states & sinking late endings (`flow-state.md:44-47`):** Leaving a state cancels timers/activities
  only; in-flight writes still land and need `{}` sinks in the destination state.
- **`onContext` fires on changes only (`flow-state.md:40-41`):** Initial states and `.history` targets must check
  `context` explicitly in guards.
- **No parallel regions (`flow-state.md:34`)** and **6 of 9 Red Flags (`flow-state.md:85-100`)** omitted.

### 2B. Nine Recommended New Conventions for `wiki/conventions/`

1. **`honest-endings.md`** -> `network/writes.mdx`, `thinking-in-states.mdx`: `TaggedError` (`Outcome.failure`) vs
   transport drops (`Outcome.unknown` -> `Flow.uncertain`), per-tag `unknown` records, `NotSent` `"Rejected"`
   filtering, cancelling vs holding uncertain lanes, `Flow.ignore`.
2. **`memory-staging-and-turns.md`** -> `thinking-in-states.mdx`, `machines/states-and-events.mdx`:
   `updateMemory`-before-`actions` staging, never copying `resource`/`entity` records into `memory`, `Schema.Option`
   over magic `""`.
3. **`interruptions-and-lifetimes.md`** -> `network/writes.mdx`, `machines/schedules.mdx`, `machines/fragments.mdx`:
   writes outlive states while schedules/activities die on exit, State × Interruption matrix + `{}` late sinks,
   `O.x.cancel(key, { attempt })`, `whenAbandoned`, safe `.history` boundaries.
4. **`service-adapters.md`** -> `effect-basics.mdx`, `apps/app-and-runtime.mdx`: `HttpClient` + `matchStatus` +
   `schemaBodyJson` + `Idempotency-Key`/`If-Match` at the `Layer` edge; `Effect.acquireRelease` + `onTheWire` +
   `Effect.timeoutOrElse`.
5. **`streams-and-multiplexing.md`** -> `network/streams.mdx`: `"latest"` vs `"every"` + `position` + `catchUp`,
   `reconnect` + `idleTime` pairing, `Feed.live`/`ping`/`down`, `Feed.MultiplexHub` + `Feed.multiplex`.
6. **`domains-and-entities.md`** -> `network/domains.mdx`, `thinking-in-states.mdx`: `resource` vs `entity+domain` vs
   keyed `actorRef`, server-owned record status (`archived`) on `entity`, `predicts`/`confirms`, `Entity.order` vs
   `.unordered()` + `serverMatches`, @task.V3.T171 experimental caveat.
7. **`react-views.md`** -> `apps/react.mdx`, `machines/guards.mdx`: observer vs holder `useActorByRef`, controlled
   `draft` with `handle`, `check(snapshot, event)` handling `"Unhandled"`, stable `useView` selectors, `useNow`, nested
   `useOnEmit`, `.annotate({ sensitive: true })`.
8. **`rules-and-testing.md`** -> `testing/stories-and-fakes.mdx`, `testing/testing.mdx`: writing `.rules` for
   state-bound memory, `expectBroken` + `ruleCoverage`, driving endings through `Fake.server` + `Layer`, testing
   `drop({ at: "response" })` and `Story.render`.
9. **`project-layout.md`** -> `getting-started.mdx`, `apps/app-and-runtime.mdx`: public vertical-slice layout from
   `fixtures.md`, inline bodies, `satisfies Record` instead of variant factories, `.Type` helpers (PT3), lazy
   `{ id, load }` boundaries.

---

## 3. Missing, Buried, and Stale APIs / Modifiers (`src/` vs `apps/docs/`)

### 3A. Verified Trap Doors, Wrong Signatures & Doc Contradictions (Fix Immediately)

- **Unbuilt-yet-typed Story APIs throwing `defect`:**
  - `packages/flow-state-v3/src/host/testing/machine-story.ts:94-98, 130, 189-191`: `Story.machine` requires `context`
    on `MachineOptions` when a machine has context slots and exports `setContext`, yet both unconditionally call
    `defect("Story.machine's context option is not built")` / `defect("Story.machine's setContext is not built")`.
    `apps/docs/src/pages/reference/testing-stories.md:543, 559, 916-927` documents them with zero caveat.
  - `packages/flow-state-v3/src/host/testing/story.ts:451, 755`: `DeadlineAddress.key` is public, yet
    `advance({ next: { key } })` throws `defect("advance({ next: { key } }) is not built")`.
    `reference/testing-stories.md:1057-1069` omits this limit.
- **Wrong handwritten short signatures in `apps/docs/src/pages/reference/core-dom.md`:**
  - `FeedFailure` (`core-dom.md:153-158`) invents `Unproven | Lost | Reset | Disconnected`, contradicting its own Full
    TS signature (`166-174`) and `src/core/rows.ts:77-84` (`Closed | Silent | Flapping | Defect | Interrupted`).
  - `WriteRow` (`core-dom.md:283-290`) invents `_tag: "Idle" | "InFlight" | ...` / `attemptId` / `data` / `error`,
    contradicting its own Details (`276-278`), Full TS (`295-320`), and `src/core/rows.ts:166-197`.
- **Broken React guard snippet (`apps/docs/src/pages/machines/guards.mdx:143-147`):**
  - Checks `GuardOutcome.$is("Denied")(outcome)` for `disabled={denied}`; when `Deposit` is in `"SENDING"` and `Send`
    is `"Unhandled"`, `denied` evaluates to `false` and **re-enables the deposit button**. Must check
    `!GuardOutcome.$is("Allowed")(outcome)`.
- **Invalid `runtime.ensureActor` second arg (`apps/docs/src/pages/machines/states-and-events.mdx:141, 150`):**
  - Calls `actorRef(PlayerMachine, "main")` and `runtime.ensureActor(playerActor, { input: { trackId: "track-1" } })`.
    Source `src/host/runtime.ts:175` takes 1 arg; `input` goes on `actorRef(PlayerMachine, { trackId: "track-1" })`.
- **Broken JSDoc (`src/derive.ts:290` & `reference/core-machines.md:597`):** writes `Flow.BodyTokens<typeof Pay>`, but
  `BodyTokens` is a root export (`src/index.ts:114`), not a `Flow` member (`src/flow.ts:411-484` has 14 runtime
  members: 12 markers/builders + `NotSent` + `Unknown`).
- **Stale `inspect` & `Flow.Unknown` counts:**
  - `src/host/inspect.ts:53-54` & `reference/inspect.md:32-33` still state `"reading an app is not built"` though `57`
    implements `modelOf(subject, ...)`.
  - `src/flow.ts:471` & `reference/core-machines.md:307` state `"The eight ways..."`, whereas `Flow.Unknown` has **9**
    variants (`src/flow.ts:373-386`).
- **Root barrel (`src/index.ts`) mismatches vs `reference/core-operations.md`:**
  - `OutcomeFailure` and `OutcomeUnknown` are exported as `type` only (`src/index.ts:126`), yet
    `reference/core-operations.md:385-413` documents them as `declare class` under `"flow-state"`. `tagOf`
    (`src/flow.ts:530`) is omitted from `src/index.ts` and all docs.
- **Additional guide inaccuracies verified:** `thinking-in-states.mdx:154` cites non-existent `"OPEN"` state (code on
  `137` uses `"EDITING"`); `testing/stories-and-fakes.mdx:41` uses `new Error("lost")` instead of `Schema.TaggedError`;
  `network/writes.mdx:209` returns raw `BankApi.use(...)` instead of `Outcome.*`; `network/streams.mdx:104-107` omits
  required `FeedFailure` tags on `quoteFeed`; `network/domains.mdx:131` omits `.one(Transfer)` shown at `288`;
  `index.mdx` breaks Deposit continuity across sections (`31-43`, `80-86`, `118-129`, `144-153`, `343`).
- **Reference coverage omissions:** `core-machines.md` omits `Flow.NotSent`/`Flow.Unknown` runtime Schema values from
  short sig (`157-181`), `Definition.Emits`/`Props` from Details (`442-444`), `exits`/inherited Schemas from `Trait`
  short sig (`783-796`), and dedicated entries for `ScheduleMetadata`, `ScheduleBodyOf`, `AlternativeConfig`,
  `EmitArg`, `S.X.is`/`S.X.child`/`S.root.child`, and `WriteHandle`. `core-runtime.md:106-139` omits `streamBatchYield`
  and `streamIdleGrace`. `core-dom.md` lacks a `connect` code example.

### 3B. Essential Buried / Missing APIs to Promote to Guides

- **Writes & Operations (`network/writes.mdx`, `network/reads.mdx`):** per-tag `unknown: { Outcome, StillUnknown,
  Defect, Cancelled, ..., otherwise }` (`src/contract-types.ts:105-120`); `MapperContext` (`{ input, attempt,
  progress, key }`) + `tx.Attempt` Schema (`contract-types.ts:352-357`); `transaction.outcomes(..., { writes })`
  (`contract.ts:363, 396`); `WriteRow` / `StreamRow` inspection via `O.x.get` + `O.x.idle` (`core/rows.ts:94-197`,
  `handle-types.ts:66-80`); `PlacedContext` `{ placeholder }` (`contract-reads.ts:44`); `O.x.subscribe(..., { when })`,
  `O.x.subscribe.each`, `O.x.cancel({ onDispose: false })`, `Flow.ignore`.
- **Machines & Fragments (`machines/*.mdx`):** `Flow.NotSent` & `Flow.Unknown` Schemas; `Flow.guard`, `Flow.optional`,
  `Flow.state`, `Flow.entry`; `S.X.is` in guards; `C.slot.change` / `P.prop.change` `(current, previous, { memory })`;
  `.each`, `.resumable()`, `.resetOn`, `callbacks` + `notify`, `whenAbandoned`, fragment `.rules`.
- **Streams (`network/streams.mdx`):** `Feed.live({ head, restartAt })`, `Feed.ping`, `Feed.down(reason)`,
  `reconnect.while`.
- **React & Runtime (`apps/*.mdx`, `testing/*.mdx`):** `Runtime.disposeActor`, `Runtime.runPromise`,
  `LocalActor.setProps`, `Actor.onEmit`, `handle(null, ...)`, `FlowProvider` `runtime`/`surface` props, `forkReloads`,
  `Fake.http`, `Fake.storage.*`, `Fake.locks.*`.

### 3C. Keep in Reference Only (Pointer from Guides)

- `ScheduleMetadata` internals, `now` in `updateMemory`/`schedule`, `S.X.child`/`S.root.child`, `BodyTokens`
  (`states-and-events.mdx` link + fixed `core-machines.md`), `connect` / `connect.all` / `surfaceOf` (show 1 example
  in `core-dom.md`), `recordLiterals`, `writerDecodes`, `MUTATION_KINDS`, `HOST_EVENTS`, `Fake.storage.mutate`/`put`,
  `generate`, `profileTables`, `pairSweep`, `verdictOf`, `storyCompiled`, `buildRunIndex`, `traceView` `{ full }`.

---

## 4. Reader Journey Gaps & Cross-Page Handoffs (Angle 4)

Reading all 25 guides end-to-end as a fresh React/TS developer highlights six major structural disconnects:

1. **No clear boundary between React `useState` and Flow `memory`:** `thinking-in-states.mdx:131-150` and
   `schedules.mdx:237-248` pull raw typing drafts into `memory` while omitting the `<input>` JSX; readers don't know
   whether every keystroke belongs in Flow or when `useState` / `draft ?? ...` stays in React.
2. **Contradictory read consumption (`memory` vs `O.<read>.get`):** `network/reads.mdx:151` copies `balanceCents` into
   `memory`, while `178-184` updates the cache via `accountBalance.update` and `210-219` projects from
   `Deposit.O.balance.get(snap.operations, main)`. Readers aren't told which pattern wins when optimistic updates apply.
3. **Dynamic route `actorRef` & cross-actor wiring:** Every guide shows module-constant `actorRef(M, "main")`. Route
   params (`/accounts/:id`), structural identity vs memoization, parent/child commands without hardcoding singleton refs
   (`apps/context.mdx:158` hardcodes `mainTheme`), and reading/sending into mounted `subroutine` states (`VERIFYING`)
   are unanswered.
4. **Effect `Layer` & `Story` `fixtures` mechanics:** Guides don't explain `Layer.mergeAll`, `commit` return consistency
   (`Outcome.success` vs raw `Effect`), or whether `Story` `fixtures` replace vs override `setup.services` (note
   `persistence.mdx:117` passes `fixtures: []` alongside `testSetup` carrying `layerMemory()`, while
   `testing/testing.mdx:120-124` passes `bankSetup` carrying `BankLive` into `.render(<FlowProvider setup={bankSetup}>)`
   inside a `BankFake` Story with zero explanation).
5. **Lazy `{ id, load }` + `actorRef` paradox & SSR + Persistence precedence:** `apps/app-and-runtime.mdx:160-164` shows
   lazy machine loading, yet calling `actorRef(VerifyPanelMachine, ...)` eagerly imports `VerifyPanelMachine`, and
   `useActorByRef` loading state isn't explained. `production/ssr.mdx:127` doesn't state what happens when `<Hydrate>`
   meets older IndexedDB state.
6. **Premature `noUnhandled` `Rule` boilerplate:** Five early pages repeat an unexplained 12-line `noUnhandled` stub
   (`index.mdx:346`, `getting-started.mdx:257`, `schedules.mdx:221`, `rules.mdx:91`, `fragments.mdx:153`) with internal
   `tab: { name: "main", open: 1 }` fields and conflicting CLI counts (`index.mdx:416` vs `testing/cli.mdx:19`).

---

## 5. Hydrogen Sidecar Opinions

Each Hydrogen sidecar contributed an independent TypeScript + React developer assessment of what matters most to teach:

- **Sidecar 1 (Fixtures Deep Dive) — Ergonomic React & Real-World Network Patterns:**
  - *Highest-leverage omissions:* (1) **Observer vs Holder `useActorByRef`** (`ref` vs `(ref, {})`) so views peek at
    hydrated/shared actors without triggering lazy loads or hijacking actor lifetime; (2) the **controlled-draft
    `handle` idiom** (`draft ?? String(val)` + `onFocus`/`onChange`/`onBlur` `also` + `.from => null`) to break the
    `useEffect` habit on real forms; (3) **`rowStatus` (`Def.O.<write>.get`)** so lists show per-row spinners, retries,
    and uncertain states without inflating machine `states`; (4) **shared pure `(props, memory)` projection helpers**
    used identically in machine guards and `useView` (plus module-level selector identity under Error Boundaries);
    (5) **`NotSent` `"Rejected"` absorption**, **`onTheWire` + `attempt.mayHaveApplied`**, real
    `HttpClient`/`EventSource`/`WebSocket` adapters, and stating explicitly that machines have **no entry actions**
    (use `Open` event or `activities`).
- **Sidecar 2 (Existing Conventions Deep Dive) — Modeling Spine & Anti-Patterns:**
  - *Bug-preventing conventions first:* `where-a-value-lives.md` (4-question test + R1–R6 + local-never-persists),
    `controlled-values.md` (emit intent delta `by`, never `props.value + by`), `view-commands.md` (`emits` over
    `focusRequestId` counters), `what-an-ending-knows.md`, `interaction-state.md` (4-tier frame-rate vs milestone vs
    trait split), and `updateMemory`-before-`actions` staging (`pendingBody`).
  - *Unintuitive without teaching:* `actorRef` refusing `props`, `onContext` firing only on changes (not initial boot),
    writes outliving states (requiring `{}` sinks for late endings), and **PT3 (`typeof Def.Memory.Type`,
    `BodyTokens`)** so TS devs stop authoring duplicate interfaces. Keep `reusable-primitives.md` clearly scoped to
    component-library authors so app developers don't over-abstract into factories.
- **Sidecar 3 (Missing APIs & Modifiers Audit) — Flow's Closed-Loop Type Thread:**
  - *Single biggest missing thread:* show how Flow's types form one unbroken 4-step pipeline across files:
    `transaction` (`progress`, `attempt.mayHaveApplied`) -> `operations` (`MapperContext` `{ attempt }`, per-tag
    `UnknownRecord` + `otherwise`, `WriteOptions.writes`) -> `machine` (`O.x.cancel({ attempt })`,
    `O.x.subscribe(..., { when })`, `{ placeholder }`) -> `React` (`O.x.get(snap.operations)` / `WriteRow` &
    `StreamRow`).
  - *Trust fixes:* fix `WriteRow`/`FeedFailure` in `core-dom.md`, promote `Flow.guard` + `Flow.callback` + `.each` so
    fragments work beyond trivial timers, and immediately resolve or loudly mark the unbuilt `Story.machine`
    `context`/`setContext` and `advance({ next: { key } })` trap doors.
- **Sidecar 4 (Hydrogen Reader) — Bridging the "Form & Real App" Chasm:**
  - *Where fresh TS/React readers stall:* the pitch (`Outcome.unknown`, double-click safety, `Fake.server`) lands
    immediately, *then* momentum stalls on everyday app questions: **"What stays in React `useState` vs enters Flow?"**
    (needs a crisp Rule of 3 + one complete controlled multi-field `<form>` example), **one realistic multi-file `src/`
    architecture** (with dynamic `/accounts/:id` `actorRef` usage and `Layer.mergeAll`), **actually leaving
    `"CHECKING"`** via reconciliation + `WriteRow` + `check` (fixed for `"Unhandled"`), **one compact token map**
    (`Def.*` static vs `({ S, E, O, C, P, emits })` builder vs `Snapshot`), and **cutting the scary `noUnhandled`
    boilerplate** from early tutorials.

---

## 6. Verification Notes & Recommended Wave Order

All key citations above were re-verified directly against `packages/flow-state-v3/src/` (`flow.ts`, `contract-types.ts`,
`core/ending-mapping.ts`, `core/rows.ts`, `host/check.ts`, `host/inspect.ts`, `host/testing/machine-story.ts`,
`host/testing/story.ts`, `react/index.ts`, `derive.ts`), `fixtures/` (`services/shared/row-status.ts`, `transfers/`,
`services/shop/`, `kanban/`, `number-input/`), `wiki/conventions/`, and `apps/docs/src/pages/` (`index.mdx`,
`getting-started.mdx`, `thinking-in-states.mdx`, `machines/guards.mdx`, `machines/states-and-events.mdx`,
`machines/fragments.mdx`, `network/reads.mdx`, `network/writes.mdx`, `network/streams.mdx`, `network/domains.mdx`,
`apps/react.mdx`, `testing/testing.mdx`, `testing/stories-and-fakes.mdx`, `production/persistence.mdx`,
`reference/core-dom.md`).

- **Wave 1 (Trust & Bug Fixes):** fix `core-dom.md` (`WriteRow`, `FeedFailure`), `guards.mdx` (`!Allowed`),
  `states-and-events.mdx` (`actorRef` input), `thinking-in-states.mdx` (`"EDITING"`), `stories-and-fakes.mdx` (`lost`),
  `index.mdx` Deposit continuity, `Flow.BodyTokens` JSDoc, `inspect` gotcha, `Flow.Unknown` count (`9`), and
  document/gate unbuilt `Story.machine` `context`/`setContext` + `advance({ next: { key } })`.
- **Wave 2 (Conventions & Core Mental Models):** update stale `Status` lines in `wiki/conventions/`, author the 9 new
  convention pages (or merge key rules), and weave `where-a-value-lives`, `interaction-state`, `controlled-values`,
  `view-commands`, `what-an-ending-knows`, staging, and PT3 directly into `thinking-in-states.mdx`, `react.mdx`, and
  `writes.mdx`.
- **Wave 3 (Closed-Loop Depth & Real Adapters):** close the `CHECKING` loop, promote per-tag `unknown`,
  `MapperContext`, `WriteRow`/`rowStatus`, `outcomes({ writes })`, `subscribe(..., { when })` / `.each` /
  `placeholder`, `useActorByRef` observer vs holder, controlled-draft `handle`, `Flow.guard`/`callback`, and real
  `HttpClient` / `EventSource` / `WebSocket` adapters.
