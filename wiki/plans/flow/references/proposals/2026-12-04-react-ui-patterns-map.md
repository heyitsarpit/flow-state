---
proposal react-ui-patterns-map
status superseded user 2026-12-05 [@proposal.docs-polish-plan]
    proposed 2026-12-04
description Maps 22 common React UI patterns to verified Flow State v3 APIs, docs placement, and Hydrogen DX friction.
---

# React UI Patterns to Idiomatic Flow State Map

**Bottom line:** Maps **22 real-world React UI patterns** across four clusters to verified APIs in
`packages/flow-state-v3`, recommends exact placement across the 25 guides (@page.docs-site-plan), new Cookbook
recipes, and `wiki/conventions/`, and surfaces honest React DX friction found by 4 parallel Hydrogen investigations.

**Critical verification catch:** Five convention records (@convention.controlled-values,
@convention.where-a-value-lives, @convention.view-commands, @convention.reusable-primitives,
@convention.what-an-ending-knows) still state `props`, `emits`, `useOnEmit`, `onProps`, and `MapperContext` are "not
built." All five **are built and tested** in `packages/flow-state-v3/src/`. Conversely, normalized `entity`/`domain`
remains **experimental** (@task.V3.T171), and several convenience APIs React devs expect (a prop-default helper,
`useRuntime`, a public `SecondTabNoPersistence` hook, `useInfiniteQuery`-style `resource` concatenation, and
`EntityView` tagged outcomes) are **not built**.

---

## Cluster 1: Forms & Editing UX (Patterns 1–6)

### 1. Forms with async validation

- **Normal React & what breaks:** Field `useEffect` uniqueness checks race across keystrokes, lack request
  deduplication, and rely on `isSubmitting` booleans that allow double submits before re-render and lump network
  timeouts with `422` validation failures.
- **Idiomatic Flow State:** Model async uniqueness with a keyed `resource` (shared dedup + `staleTime`), triggered via
  `schedules` (`restartOn`) debounce or `O.check.lookup`, blocking empty/short inputs with `guard` (`deny("Reason")`)
  or `{ when }` rather than `resource.input` Schema checks (which trigger `Defect` / `InvalidInput` evidence on blank
  strings). Submit with `transaction` (`concurrency: "reject"`) mapping `Schema.TaggedError` field/business errors in
  `outcomes` (`success`, `failure`, `notSent`, `unknown`). Preview submit eligibility via `check(snapshot, event)`.
  Field error maps live in `memory` via `internalEvents`.
- **Operation status vs states:** `ReadRow` (`Pending` / `Ready` / `Failure`) suffices for a passive availability badge
  when submit does not depend on it. Dedicated states (`EDITING`, `SENDING`, `REFUSED`, `CHECKING`) are earned when
  submit legality changes, edits lock during submit, or `Flow.uncertain` needs reconciliation.
- **Docs placement:** **New Cookbook recipe (`Forms & Validation`)** + new @convention.where-a-value-lives companion
  `forms-and-drafts.md` teaching the **Hybrid RHF/TanStack rule** (keep synchronous field state/errors in React Hook
  Form when forms have 10+ fields; put Flow underneath for submit lanes, async checks, and uncertain recovery).

### 2. Dirty / unsaved state tracking

- **Normal React & what breaks:** Separate `isDirty` booleans drift from actual `draft` vs `saved` values on partial
  reset, optimistic rollback, or failed save clearing edits prematurely.
- **Idiomatic Flow State:** Store raw `draft` and committed `saved` (or `revision`) in `memory`; **derive** `isDirty` in
  selectors (`s.memory.draft !== s.memory.saved`) per R1 (@convention.where-a-value-lives). Because `updateMemory` only
  runs on accepted transitions, `memory.draft` naturally survives `failure`, `notSent`, and `unknown` endings
  (`Draft/Document`). Reset with an explicit `Reset` event, `trait.resetOn(Schema)`, or `Flow.state(..., { traits })`
  which drops transient fields on state exit (`interaction-state.md`).
- **Operation status vs states:** `WriteRow.pending` suffices if dirty state only toggles a disabled save button and
  needs no leave-confirmation modal; add explicit states (`EDITING`, `SAVING`, `CONFLICTED`) when recovery differs.
- **Docs placement:** **Existing guide** `/thinking-in-states` (derived `isDirty` under state-vs-data R1) + **New
  Cookbook recipe (`Forms & Validation`)** + new `wiki/conventions/forms-and-drafts.md`.

### 3. Controlled inputs (`value` + `onChange`)

- **Normal React & what breaks:** Mirroring parent `value` into child `useState` via `useEffect` lags by one render,
  desyncs on fast repeats, and emits stale computed totals instead of deltas.
- **Idiomatic Flow State:** Use a local actor (`useActor(Machine, { input, props })`). Declare parent-owned inputs in
  `definition.props` (each field **must** use `Schema.withDecodingDefaultKey(Effect.succeed(...))`, or `PropsRefused` /
  `PropWithoutDefault` fails definition build), react to changes with `onProps: [P.prop.change(...)]`, and emit intent
  deltas via `emits` + `useOnEmit` (`Number/Stepper`, `QuickPreset` in `/apps/react`). Keep transient unparsed text
  (e.g., `"12."` mid-typing) in view state or a state-scoped trait (R2).
- **Operation status vs states:** No operation rows involved; use explicit states when input gestures have timed modes
  (`IDLE`, `HOLD_DELAY`, `HOLD_REPEAT` in `Number/Stepper`, or `IDLE`, `ARMED` in `QuickPreset`).
- **Docs placement:** **Existing guide** `/apps/react` (expand with a controlled input example + explicitly document
  `props` whole-patch reset and `useActor`-only limit) + **update stale Status** in @convention.controlled-values.

### 4. Inline click-to-edit

- **Normal React & what breaks:** Boolean `isEditing` + `isSaving` pairs let Escape, outside click, and async save land
  out of order, steal focus on blur/outside-click, or keep stale input text after reopen.
- **Idiomatic Flow State:** Model `VIEWING` -> `EDITING` (or mount a `.resetOn` trait in `EDITING`), wire DOM handlers
  via `handle(actor, { onClick, onKeyDown })`, commit edits with `transaction` (`concurrency: "latest"` or `"cancel"`),
  and return focus **only on Escape** via `emits.Focus` + `useOnEmit` (@convention.view-commands). If `EDITING` holds a
  `.resetOn` / state-scoped trait, exiting on `Discard` or `Save` drops temporary draft state cleanly.
- **Operation status vs states:** `WriteRow.pending` works for optimistic inline toggles (`ColumnCards`), whereas
  `VIEWING` / `EDITING` / `SAVING` states are earned whenever Escape vs Save behavior, error retention, or focus return
  depends on the current mode.
- **Docs placement:** **New Cookbook recipe (`Inline Editing & Wizards`)** + refactor note in `CardDetail` convention
  docs (noting `commenting: Boolean` in `fixtures/kanban` is an implicit state machine smell).

### 5. Debounced autosave

- **Normal React & what breaks:** `setTimeout` debounces inside `useEffect` fire after unmount, overlap across edits so
  an older PATCH overwrites a newer one, miss flush-on-unmount, and fail silently on revision conflicts.
- **Idiomatic Flow State:** Use a **shared, persisted** actor (`useActorByRef`, `persist: true` — local `useActor`
  loses unsaved lanes on unmount and never persists). Debounce in `EDITING` with `schedules` (`restartOn: ({ memory })
  => memory.body`), commit via `transaction` with `concurrency: "latest"` (lets active save finish and keeps only newest
  queued edit — vs `"cancel"` for whole-resource idempotent PUTs), track `revision` in `memory` (or `guarded: true` ->
  `basedOn` in `domain`), refetch on `Conflict`, and send an explicit `Blur`/`Close` event to flush immediately.
- **Operation status vs states:** `WriteRow` (`pending`, `waiting`, `uncertain`) suffices for continuous non-blocking
  autosave (`Draft/Document` stays in `EDITING`); earn `CONFLICTED` / `CHECKING` states when edits must halt to resolve
  a conflict or uncertain write.
- **Docs placement:** **Existing guides** `/machines/schedules` + `/network/writes` (cross-link `restartOn` ->
  `"latest"` -> `Conflict` refetch) + **New Cookbook recipe (`Forms & Validation`)**.

### 6. Multi-step wizards

- **Normal React & what breaks:** Step indexes (`step: 1 | 2 | 3`) + flat form objects allow jumping past invalid
  steps, leak partial sub-step drafts on Skip, and lose deep wizard progress on reload.
- **Idiomatic Flow State:** Use compound `states` (`S.X.history` for control-flow Back — note `.history` restores
  control state, **not** trait data) for simple linear steps, and `subroutine` (`{ STEP: Sub }`) for reusable or
  isolated sub-flows with exhaustive `exits` (`Next`, `Skipped`, `Cancelled`). Preserve step drafts on host Back via
  `whenAbandoned: [callbacks.onDraft]` (`Wizard/Driver`), discard drafts on intentional `exits.Skipped`, or use
  `.resumable()` on `.each` fragments (`Wizard/Quote`, `Draft/Section`). Never enter and exit a subroutine or update the
  same parent field from both host `updateMemory` and `whenAbandoned` in one turn.
- **Operation status vs states:** Every step and sub-step is a real machine/subroutine state (`POSTCODE`, `DAY`,
  `HOLDING`, `DONE` in `SlotPicker`); operation rows only track async step holds/submits inside a step.
- **Docs placement:** **Existing guide** `/machines/fragments` (contrast `exits` discard vs `whenAbandoned` draft
  handoff) + **New Cookbook recipe (`Inline Editing & Wizards`)**.

---

## Cluster 2: Async Data UX (Patterns 7–12)

### 7. Search / typeahead

- **Normal React & what breaks:** Undebounced `fetch` in `useEffect` lets slower earlier responses overwrite newer
  keystrokes, leaks requests on unmount, and flickers empty lists between queries.
- **Idiomatic Flow State:** Debounce input via `schedules` (`restartOn`), then read via keyed `resource`
  (`O.q.subscribe` with `placeholder: ({ previous }) => previous?.data` or `O.q.lookup`, which automatically drops the
  prior hold and interrupts unheld in-flight calls via `ReadReplaced`). Gate empty/short queries with `guard` (`deny`)
  or `{ when }` on `subscribe` — **not** `resource.input` Schema failures, which emit `Defect` / `InvalidInput`
  issues.
- **Operation status vs states:** `ReadRow` (`Pending`, `Refreshing`, `Ready`, `Failure`) suffices for simple result
  dropdowns (`SearchPage`); add `IDLE` / `SUGGESTING` states when empty/too-short states hide the popover.
- **Docs placement:** **Existing guide** `/network/reads` (add a `{ when }` + `guard` example and warn against
  Schema-rejecting empty queries) + **New Cookbook recipe (`Async Data & Caching`)**.

### 8. Pagination / load-more / infinite lists

- **Normal React & what breaks:** Manual `page` + `items` arrays in `useState` duplicate items when filters change
  mid-fetch or desync when an item in page 1 is mutated/deleted while page 3 loads.
- **Idiomatic Flow State:** Two built paths (no `useInfiniteQuery`-style `resource` accumulator exists):
  1. **Page-by-page:** Key `resource` on `["q", "page"]`, hold `page` in `memory`, subscribe to `{ q, page }`, and reset
     `page: 0` on filter change (`Search/SearchPage`, `PagerMachine`).
  2. **Cursor / Load-more (experimental `domain`):** Use `read(tx).list(Entity, ...).where(...).orderBy(...).pagedBy(
     "cursor", ...)` (`KanbanCards`, `ChatMessages`), subscribe pinning `cursor: null`, and trigger `O.D.list.more`.
     Views project assembled pages via `Domain.entry.get(snapshot, filter)` (`{ pages, stale }`). Changing filters
     switches the pinned root key so `pagesOf` builds the new chain automatically.
- **Operation status vs states:** `ReadRow` (`Pending` / `Refreshing`) handles per-page loading spinners; a machine
  state (`EMPTY` / `RESULTS`) is earned only if empty/filter views differ structurally (`SearchPage`).
- **Docs placement:** **Existing guides** `/network/reads` (page-keyed pattern) + `/network/domains` (cursor `.more` +
  filter reset, noting `stale: false` v1 stub and @task.V3.T171 status).

### 9. Optimistic updates + rollback

- **Normal React & what breaks:** Ad-hoc `onMutate` / `setQueryData` snapshots collide across concurrent writes, forget
  to distinguish definite refusal from dropped replies, and fail to patch multiple lists sharing one record.
- **Idiomatic Flow State:**
  - **Single-resource:** Pass `optimistic: () => [res.update(key, fn)]` (or `res.set` — note `update` is a **no-op on
    uncached keys**!) to `O.op.commit`. `failure`/`notSent` roll back layers immediately; `unknown` keeps the layer and
    triggers a verifying refetch.
  - **Normalized multi-view (experimental `domain`):** Declare `.predicts(Entity.patch | Entity.delete)` and `.confirms`
    on `write(tx)` (forbids `"cancel"` and call-site `optimistic`). Views read `EntityView` (`predicted`, `unconfirmed`,
    `uncertain`, or `EntityDeleted`). Because `Entity.patch` cannot fabricate uncached items, optimistic **creation**
    keeps a `memory.pending` array until the server record arrives (`Chat/ThreadMachine`).
- **Operation status vs states:** `EntityView.predicted` / `EntityView.uncertain` / `ReadRow.predicted` often suffice
  (`InboxMachine` maps endings to `Flow.ignore`); earn an explicit `UNCERTAIN` state (`ReplyComposer`) when user
  actions like manual `Retry` / `Discard` appear.
- **Docs placement:** **Existing guides** `/network/reads` (document `resource.update` uncached no-op vs `resource.set`)
  + `/network/domains` (show `EntityView` rendering + `memory.pending` optimistic create pattern).

### 10. Polling & live feeds

- **Normal React & what breaks:** `setInterval` and `new WebSocket()` in `useEffect` leak sockets on route change, open
  duplicate connections per widget, drop messages across brief disconnects, and keep polling invisibly.
- **Idiomatic Flow State:**
  - **Polling:** Declare `schedules` on the active state (auto-cancels on exit) using `"10 seconds"` or
    `Schedule.exponential(...)`, `{ pausedBy, paused }` for offline/hidden pause, and `O.read.refetch` / `lookup`.
  - **Live streams:** Use `stream` (`"latest"` for quotes/presence, `"every"` with `position` + `catchUp` returning
    `Feed.more`/`done`/`gone` for zero-gap logs) in `activities`, sharing one physical socket via `Feed.multiplex`
    (`linger`).
  - **Browser lifecycle gap:** `browserPlatform` listens only to `hidden`/`pagehide` (interrupting active calls and
    flushing storage), `pageshow` (reopening streams), and `online` (retrying `Flapping` streams once). It does **not**
    auto-pause reads/polling on `hidden`/`offline` or auto-refetch `resource`s on tab focus — wire host listeners to
    actor events driving `{ when }` or `pausedBy`.
- **Operation status vs states:** `StreamRow` (`connection`, `catchingUp`, `failure`, `drop`) suffices for passive
  status pills; explicit `OFFLINE` / `PAUSED` / `WATCHING` states are earned when polling/feeds must tear down and
  re-arm.
- **Docs placement:** **Existing guides** `/network/streams` + `/machines/schedules` + **New Cookbook recipe (`Async
  Data & Caching`)** comparing polling vs streams and documenting `browserPlatform` visibility gaps.

### 11. Dependent queries

- **Normal React & what breaks:** Chained `useEffect` hooks or `{ enabled: !!a.data }` scatter loading/error waterfalls
  across components and leak subscriptions when upstream data resets.
- **Idiomatic Flow State:**
  - **Same actor:** Put `O.b.subscribe(..., { when: ({ memory }) => ... })` in `activities`, or transition `LOADING_A`
    -> `LOADING_B` on `ALoaded` so `O.b.subscribe` activates only once `memory.aId` exists.
  - **Cross-actor / Auth-gated:** Read parent state/fields via `Flow.context` and bind `subscribe` using `{ memory,
    context }` in `PlacementArg` (`O.items.subscribe(({ context }) => ({ userId: context.userId ?? "" }), { when: ({
    context }) => Boolean(context.signedIn) })`). Watch out: `context` starts `Partial`, and `onContext` skips initial
    values (check `context` in guards too).
- **Operation status vs states:** `{ when }` with `ReadRow` works when queries just wait for a key; `LOADING_A` /
  `SIGNED_OUT` / `READY` states are earned when UI modes or timers differ per step.
- **Docs placement:** **Existing guides** `/network/reads` (`{ when }` + `context` example) + `/apps/context` (note
  `PlacementArg.context` and initial-baseline rule).

### 12. `WriteRow.pending` / `ReadRow` vs dedicated machine states

- **Normal React & what breaks:** Single-flag `isLoading` bags collapse distinct states together, or devs over-create
  `SAVING_ROW_1` boilerplate for parallel multi-key writes.
- **Idiomatic Flow State:**
  - Use **`ReadRow` / `WriteRow`** (`pending`, `uncertain`, `waiting`, `outstanding`, `progress`, `retryCount`) when
    **only visual feedback changes** (spinners, progress bars, subtle stale indicators) OR when operations are **keyed
    per item** inside a multi-item actor (`ColumnCards`, `CommandPalette`) where one key's flight never blocks other
    keys.
  - Earn **dedicated machine `states`** (`LOADING`, `SENDING`, `REFUSED`, `CHECKING`) when (1) legal events/buttons
    change, (2) a `schedule` or `activities` entry must start/cancel on state entry/exit, (3) impossible combinations
    must be ruled out, or (4) `Flow.uncertain` demands explicit reconciliation (`CHECKING`). Never put `status` strings
    in a single `READY` state or ignore `Flow.uncertain` into a shared `notice`.
- **Docs placement:** **Existing guides** `/thinking-in-states` (add an explicit `"Row flags or machine states?"` table)
  + cross-links from `/network/reads` and `/network/writes`.

---

## Cluster 3: Overlays, Lists & Interaction UX (Patterns 13–18)

### 13. Confirm dialogs & destructive actions

- **Normal React & what breaks:** Overlapping `confirmOpen` + `isDeleting` booleans let Escape close while a delete
  stays untracked, or let closing and reopening a dialog catch the stale response from the previous delete.
- **Idiomatic Flow State:** Model inline 2-step arming (`IDLE`/`ARMED`, `QuickPreset`) for simple buttons, or a
  `subroutine` (`WARN_IMPACT` -> `TYPE_PHRASE` -> exhaustive `Confirmed` / `Cancelled` exits) for multi-step confirm
  modals. For async menu/dialog actions (`CardMenu` + `MenuAction`), decide explicitly whether closing aborts
  (`whenAbandoned: [O.op.cancel]`) or detaches (`MenuAction` omits cancel so closing lets the delete finish without
  corrupting a reopened menu). Bridge Radix/BaseUI `<Dialog open onOpenChange>` with `handle.useCallback` (and
  `onEscapeKeyDown` / `onPointerDownOutside` when close cause drives focus).
- **Operation status vs states:** `WriteRow.pending` suffices for a bare one-click delete row button; confirm modals and
  in-flight/uncertain retry dialogs (`CLOSED`, `OPEN`, `CONFIRMING`, `DELETING`, `UNCERTAIN`) earn dedicated states.
- **Docs placement:** **Existing guides** `/machines/fragments` (destructive confirm `subroutine` + `whenAbandoned` vs
  detach choice) + `/apps/react` (`handle.useCallback` Radix/BaseUI dialog pattern).

### 14. Toasts & one-shot notifications

- **Normal React & what breaks:** Storing `toastMessage` strings in React state replays old toasts on remount/Strict
  Mode or requires fragile `id` counters to trigger identical consecutive notices.
- **Idiomatic Flow State:** Two distinct patterns:
  1. **Fire-and-forget pulse:** Declare `emits: { Notified: { ... } }` on the actor and call `useOnEmit(actor, {
     Notified: ... })`. Emits queue per listener, fire once post-commit, and never store or replay on reload.
  2. **Managed toast stack (`ToasterMachine`):** A 1-state (`READY`) shared actor with `Toast.each({ of: "toasts", by:
     "id", max: 50 })`, a keyed `expire` schedule (`pausedBy: ["Hovered", "Hidden", "Pressing", "Undoing"]`,
     `restartOn`), `Flow.context` for user duration prefs, and `emits.Shown` (`polite` / `assertive`) + `emits.Focus`.
- **Operation status vs states:** `ToasterMachine` stays `READY` while reading `O.restoreCard.get(operations, { card
  })?.pending` inside its `Undoing` pause predicate; simple emit pulses need zero states.
- **Docs placement:** **Existing guides** `/machines/schedules` (keyed pauseable toast queue recipe) + `/apps/react`
  (`useOnEmit` toast pulse) + **update stale Status** in @convention.view-commands.

### 15. Master-detail drawers / split panes

- **Normal React & what breaks:** Deleting/archiving an item from the list leaves the detail drawer editing a ghost
  record, or switching selection leaks stale drafts between items.
- **Idiomatic Flow State:** Separate **shared server records** (`entity` + `domain` with `.gone("TicketGone")`), a
  **thin 1-state list container** (`InboxMachine`: filter, `selected: Option<string>`, optimistic `predicts`), and a
  **keyed detail actor** (`actorRef(ReplyComposerMachine, { ticketId })`, optionally lazy `{ id, load }` in `app`). The
  detail actor subscribes to `O.Desk.ticket.subscribe`, transitions `OPEN` -> `GONE` on `TicketRemoved`, cancels
  in-flight replies, and sinks late endings in `GONE`. If using `useActor` instead of `useActorByRef` in a drawer, key
  the React element by `key={id}` or send `Show({ id })` so `input` changes cleanly.
- **Operation status vs states:** Thin list needs 1 state (`SHOWN`) + `ReadRow` / `EntityView`; detail drawer earns `{
  OPEN: [IDLE, SENDING, UNCERTAIN] }, GONE`.
- **Docs placement:** **Existing guides** `/thinking-in-states` (ownership table) + `/network/domains` (master-detail
  recipe) + `/apps/app-and-runtime` (lazy detail `{ id, load }`).

### 16. Undo / redo

- **Normal React & what breaks:** Client stacks desync from server IDs, while `setTimeout` delayed-delete toasts fire
  after page navigation or allow swipe-dismissing an item mid-restore.
- **Idiomatic Flow State:**
  - **Clarification:** `S.X.history` is **control-state history only**, not data undo. Flow has **no** built-in client
    command stack; multi-step editor undo/redo keeps explicit past/future arrays in `memory`.
  - **Compensating undo (`ToasterMachine`):** Commit delete/archive optimistically, show an undo toast, pause timer
    expiration with `pausedBy: ["Undoing"]` reading `O.restoreCard.get(operations, { card })?.pending`, guard swipe
    dismiss with `O.restoreCard.idle`, and show failure reasons on the `Toast.each` trait.
  - **Delayed destructive commit:** Arm a `schedules` timer (`"5 seconds"`) in `PENDING_DELETE`, cancel via `disarmOn`
    or state exit on `Undo`, and commit only when the timer fires (beware: `persist: true` fires overdue timers on
    reload).
- **Operation status vs states:** Delayed delete earns `PENDING_DELETE` -> `DELETING`; compensating undo reads
  `WriteRow.pending` inside `paused` / `guard`.
- **Docs placement:** **Existing guides** `/machines/states-and-events` (Pitfall: "`S.X.history` is not data undo") +
  `/machines/schedules` (delayed-commit / `pausedBy` undo recipe).

### 17. Per-row list item actors

- **Normal React & what breaks:** Lifting every row's state into one list reducer causes O(N) re-renders, while
  local component `useState` vanishes when a virtualized/filtered list unmounts rows.
- **Idiomatic Flow State (3 distinct choices with sharp trade-offs):**
  1. **`trait.each({ of, by, max })`:** Persists with parent actor and supports `.resumable()`, **but** has no finite
     `states`, silently drops rows past `max` (`Repaired`), and fan-out `raise` requires per-row `event.id ===
     memory.id` guards + `{}` fallbacks (`Board` / `Card`, `Toaster`).
  2. **`.map` + `useActor(Machine, { input, props })`:** Supports reactive `props` and finite `states`, **but NEVER
     persists** (`LOCAL_PREFIX` disables `persist: true`) and drops all state/memory **100ms (`freeGrace`) after
     unmount** (virtualization/filtering/pagination!). Only orphaned `Held` uncertain lanes survive for oldest-first
     re-adoption, resetting `state`/`memory` to `IDLE`!
  3. **`.map` + `useActorByRef(actorRef(Machine, { id }), {})`:** Supports `persist: true` and finite `states` across
     unmounts/virtualization, **but forbids `props`** (use `Flow.context` or events for parent settings).
- **Operation status vs states:** Use `.each` + `WriteRow` for stateless per-row timers/actions; use `useActorByRef`
  (`persist: true`) when rows own finite modes + writes across virtualization; use `useActor` only for truly ephemeral
  UI controls.
- **Docs placement:** **Existing guide** `/apps/react` (**urgent Pitfall:** warn that `useActor` inside `.map(...)`
  drops state 100ms after unmount and never persists!) + **New convention** (`per-item-state.md` 3-way decision table).

### 18. Keyboard shortcuts & view commands (focus, scroll, announce)

- **Normal React & what breaks:** `focusRequest` flags or incrementing counters stored in state re-focus after reload
  or miss repeated failed submits; global `keydown` handlers fire stale callbacks when menus open/close.
- **Idiomatic Flow State:** Declare one-shot view effects in `emits` (`Focus`, `Scroll`, `Shown` with ARIA priority)
  and execute DOM actions inside `useOnEmit` (fires post-commit once DOM nodes exist, never stored/replayed) per
  @convention.view-commands. Wire element key/click handlers with `handle(actor, { onKeyDown })` (`Palette`,
  `CardMenu`). Flow does **not** ship a hotkey parser (`"mod+k"`), global listener, or focus-trap: React/UI components
  own global listeners and translate key events into typed `actor.send(...)` calls (and `Menu` uses `props` + `onProps`
  for visible/hidden resets).
- **Operation status vs states:** Focus/scroll depends on **why** a transition fired (`Escape` vs `OutsideClick`), so
  `emits` beats reading state or `WriteRow`.
- **Docs placement:** **Existing guide** `/apps/react` (inline the `view-commands.md` Focus/Scroll `useOnEmit` rule) +
  **update stale Status** in @convention.view-commands.

---

## Cluster 4: Auth, Navigation & Resilience UX (Patterns 19–22)

### 19. Session expiry / re-auth modal without losing work

- **Normal React & what breaks:** 401 Axios interceptors redirect away (destroying unsaved form state), or pop a modal
  whose retry closures hold stale tokens while timers keep ticking underneath.
- **Idiomatic Flow State:** Two verified patterns:
  1. **Embedded `subroutine` (`AuthSession` `{ REAUTH: Reauth }`, `TransferForm` `{ STEP_UP: StepUp }`):** Parent keeps
     draft/transfer `memory` untouched while `Reauth` owns `PROMPT`, `RETRY`, a 2-minute `expire` timer,
     `emits.AskAgain` focus commands, and `whenAbandoned` cleanup if `SignOut` fires globally.
  2. **Separate persisted workflow + `Flow.context` (`ReturnTo` `persist: true`):** Reads `AuthSession.S.SIGNED_IN` via
     `Flow.context` and transitions `WAITING` -> `RETURNED` via `onContext` (`C.session.change`). **Essential guard:**
     `onContext` captures its initial baseline silently and fires only on **changes**, so initial `Save`/`Submit`
     transitions must also check `context.session === true` directly.
- **Operation status vs states:** Explicit states (`REAUTH` subroutine, `WAITING`, `RETURNED`) are earned whenever
  edits suspend, re-auth has retry/expiry timers, or actions resume post-login.
- **Docs placement:** **Existing guides** `/apps/context` (add Pitfall on `onContext` silent initial baseline +
  `ReturnTo` guard check) + `/machines/fragments` (draft-preserving `{ REAUTH }` subroutine detour).

### 20. Unsaved-changes navigation guard

- **Normal React & what breaks:** Checking `isSubmitting` misses writes whose reply was lost (`Held`/checking) or whose
  triggering component already unmounted; React Router blockers miss raw browser `beforeunload` tab closes.
- **Idiomatic Flow State:**
  - **Global `beforeunload` & logout guard:** Call `runtime.unsettledWrites()`, returning `{ actor, bound, lanes: [{
    operation, key, attempt, state: "InFlight" | "Held" }] }` across every active **and** unbound persisted lane.
    **Sharp edge:** `flow-state/react` has no `useRuntime()` or `useUnsettledWrites()` hook; apps using `<FlowProvider
    setup={...}>` cannot read `runtime.unsettledWrites()` unless they lift `setup.construct()` out and pass
    `<FlowProvider runtime={runtime}>`.
  - **In-app SPA route blocker (`useBlocker`) & dirty prompt:** Select per-actor `WriteRow.pending ||
    WriteRow.uncertain` plus derived dirty draft checks (`memory.draft !== memory.saved`) via `useView`.
- **Operation status vs states:** `runtime.unsettledWrites()` and `WriteRow` (`pending`, `uncertain`) suffice for
  `beforeunload` and simple blockers; earn `CONFIRMING_LEAVE` states only for custom in-app Save/Discard/Stay modals.
- **Docs placement:** **Existing guides** `/apps/app-and-runtime` (document `Unsettled` fields + `<FlowProvider
  runtime={runtime}>` requirement for `beforeunload`) + `/apps/react` (`useView` dirty + `WriteRow` SPA blocker
  recipe).

### 21. Offline / reload recovery

- **Normal React & what breaks:** `localStorage` / `redux-persist` saves `isLoading: true`, leaving stuck spinners after
  reload, or blindly replays non-idempotent POSTs and double-charges users.
- **Idiomatic Flow State:** Mark durable shared actors `persist: true` (`useActor` locals never persist) with
  `layerIndexedDb()` + `scope` (default `captureMs` is `"5 seconds"`, flushing immediately on `visibilitychange: hidden`
  and `pagehide`). Flow writes a pre-wire `acknowledge` record: reloads before acknowledge end `Flow.NotSent.Restored`,
  while reloads after acknowledge (or from `Phase.Held`) restore as `Outcome.unknown` (`Flow.Unknown.Restored`), moving
  the machine to `CHECKING` with the exact `AttemptId` for `O.op.retry` / `O.op.cancel`. Wipe scope on logout with
  `runtime.dispose({ forget: true })`. Note: incompatible state/schema changes reset/quarantine records (no custom
  `migrate` hook), unread `Held` lanes keep blocking keys until cancelled, and browser `online` wakes streams only —
  writes never auto-retry on reconnect.
- **Operation status vs states:** `Flow.uncertain` enforces explicit recovery states (`CHECKING`, `COOLING`,
  `CONFLICTED`) at compile time (`UnknownNotUncertain`); `WriteRow.uncertain` only mirrors status to the UI.
- **Docs placement:** **Existing guide** `/production/persistence` (add schema-evolution reset vs quarantine + key-block
  caveat, and clarify `online` wakes streams, not writes).

### 22. Multi-tab isolation & cross-tab sync

- **Normal React & what breaks:** Multiple tabs write concurrently to IndexedDB, clobbering each other's drafts or
  firing duplicate commits from stale cached snapshots.
- **Idiomatic Flow State:** Shipped v1 enforces **single-writer** via `navigator.locks` (`ScopeLock`) + IndexedDB
  fencing (`StorageFailure({ reason: "fenced" })`). Tab 2 receives `SecondTabNoPersistence`, runs ephemeral actors/views
  normally without saving or restoring, **stays unpersisted forever even if Tab 1 closes** (until Tab 2 reloads), and
  immediately ends commits on `persist: true` shared actors as `Flow.NotSent.NoPersistence()`. When `navigator.locks`
  is absent, last opener fences earlier tabs. For non-authoritative UI sync (theme, cart badge), bridge
  `BroadcastChannel` via `actor.onEmit` -> `postMessage` -> `Schema` decode -> `actor.send(E.Synced)`
  (@convention.cross-tab-bridge).
- **Friction catch:** `production/persistence.mdx` tells devs to show a banner on `SecondTabNoPersistence`, yet
  `Runtime` and `flow-state/react` expose **no public hook or property** for it (`secondTab` only surfaces via
  `flow-state/inspect`'s `inspect(runtime).persistence` or `attachInspector`).
- **Docs placement:** **Existing guide** `/production/persistence` (fix the banner gap honestly by showing
  `attachInspector` / `inspect` or proposing a `Runtime` flag, and summarize `BroadcastChannel` from
  @convention.cross-tab-bridge).

---

## Docs Placement Summary

Respecting @page.docs-site-plan's 25-guide sidebar width/budget (`<= 13` / `<= 19` / `<= 18` chars):

1. **Immediate stale-doc & gap fixes inside the 25 guides:**
   - **Fix 5 stale `wiki/conventions/` Status sections** (`controlled-values`, `where-a-value-lives`, `view-commands`,
     `reusable-primitives`, `what-an-ending-knows`) where built `props` / `emits` / `useOnEmit` / `onProps` /
     `MapperContext` are still labeled "not built."
   - **`/apps/react`:** loud Pitfall on `useActor` `.map(...)` 100ms `freeGrace` state loss & no-persist trap;
     controlled input + whole-patch `props` reset; `handle.useCallback` for Radix/BaseUI; `useView` dirty + `WriteRow`
     SPA guard.
   - **`/apps/app-and-runtime`:** clarify `<FlowProvider runtime={runtime}>` requirement to call `unsettledWrites()`.
   - **`/apps/context`:** Pitfall on `onContext` silent initial baseline (`ReturnTo` initial guard pattern).
   - **`/thinking-in-states`:** `"Row flags or machine states?"` table (`ReadRow` / `WriteRow` vs `states`).
   - **`/network/reads` & `/network/domains`:** `{ when }` + `context` gating, avoiding empty-query `InvalidInput`
     `Defect`s, `resource.update` uncached no-op vs `set`, `EntityView` rendering, `memory.pending` optimistic create,
     and page-keyed vs cursor pagination.
   - **`/machines/states-and-events`, `/machines/schedules`, `/machines/fragments`:** `S.X.history` is control-only (not
     data undo), `restartOn` debounce -> `"latest"` autosave, keyed pauseable toast queue, and `subroutine` `exits` vs
     `whenAbandoned` draft handoff.
   - **`/production/persistence`:** schema evolution/quarantine key-blocking, `online` stream-only retry, honest
     `SecondTabNoPersistence` detection workaround, and `BroadcastChannel` bridge link.
2. **Proposed Cookbook / Recipes group (3–4 pages, or companion Recipes section):**
   Cross-primitive patterns don't fit cleanly into Bank-only single-concept guides. Proposed recipes:
   - `Forms & Validation` (Hybrid RHF boundary, async checks, dirty/reset, controlled inputs, debounced autosave)
   - `Inline Editing & Wizards` (Click-to-edit + focus emits, compound + `.history` + `subroutine` multi-step flows)
   - `Async Data & Feeds` (Typeahead, pagination, optimistic create/patch/rollback, polling vs streams, browser
     visibility/online bridge)
   - `Overlays & Lists` (Confirm dialogs + BaseUI/Radix, toast queue, master-detail, delayed undo, 3-way per-row lists)
3. **New `wiki/conventions/` rules recommended:**
   - `forms-and-drafts.md`: hybrid RHF/Flow boundary, derived `isDirty`, shared `persist: true` autosave + flush, and
     `whenAbandoned` / host `updateMemory` collision avoidance.
   - `per-item-state.md`: `.each` vs `useActor` vs `useActorByRef` ownership, `freeGrace` 100ms trap, and persistence.

---

## Hydrogen Opinions & Friction Spotted (Honest React DX Audit)

All four Hydrogen investigators surfaced converging ergonomic and doc friction that deserves explicit design/doc care:

1. **Public React surface gaps hurt real apps (`SecondTabNoPersistence`, `unsettledWrites`, `props` defaults):**
   - `persistence.mdx` tells devs to render a banner on `SecondTabNoPersistence`, yet `Runtime` and `flow-state/react`
     expose **no API** for it (`inspect(runtime).persistence` from `flow-state/inspect` is the only workaround).
   - `<FlowProvider setup={...}>` hides `Runtime`, forcing any app needing `runtime.unsettledWrites()` for
     `beforeunload` to rewrite root initialization around `<FlowProvider runtime={runtime}>` (and dodge Strict Mode
     lifecycle hazards).
   - `Schema.withDecodingDefaultKey(Effect.succeed(...))` on every `useActor` prop is noisy, and omitted/`undefined`
     props silently reset to defaults on re-render instead of preserving previous values or failing clearly.
2. **The `useActor` in `.map(...)` virtualization & persistence cliff:**
   - `/apps/react` recommends `useActor` inside `.map(...)`, yet local actors **never persist** (`LOCAL_PREFIX` strips
     `persist: true`) and evaporate **100ms** after unmount (virtual scroll, filter change, conditional Dialog portal).
     Worse, orphaned `Held` uncertain lanes survive and get adopted oldest-first by remounted matching `(machine,
     input)` actors whose `state`/`memory` reset to `IDLE`. Switching to `useActorByRef` fixes persistence but **loses
     `props`**.
3. **Form keystroke & read ceremony needs an explicit Hybrid convention:**
   - Modeling 15 form fields in Flow `events` + `memory` + `useView` produces severe boilerplate and per-keystroke turn
     overhead compared to React Hook Form / TanStack Form. Flow needs an explicit **"Hybrid rule"**: let RHF/TanStack
     own sync fields and use Flow for submit lanes, async checks, autosave, and multi-step orchestration.
   - Simple read-only components face similar ceremony: `resource` forces mapping `Defect` and `Interrupted` in
     `outcomes` and unpacking `Option` + `ReadRow.$match` in `useView`.
4. **Silent runtime traps React devs will hit without loud Pitfalls:**
   - **`onContext` silent initial baseline:** unlike `useEffect([dep])`, `onContext` skips the initial provider value;
     forgetting a guard check (`ReturnTo`) hangs child machines when the parent already started in target state.
   - **Writes outlive states while `activities` stop on exit:** leaving `SENDING` leaves a `transaction` running unless
     explicitly cancelled (`O.op.cancel` / `whenAbandoned`), risking late ancestor-routed endings.
   - **Schema `InvalidInput` `Defect` vs `guard`/`{ when }`:** validating empty search queries via `resource.input`
     Schema pollutes traces with `Defect` issues instead of cleanly skipping via `guard`/`{ when }`.
   - **`resource.update` no-op on uncached keys & `Entity.patch` cannot create:** optimistic edits silently vanish on
     cold caches (`resource.set` needed) and optimistic list inserts still require manual `memory.pending` arrays.
   - **`browserPlatform` auto-resume limits & no `migrate` hook:** `visibilitychange: "visible"` is ignored, `online`
     never retries `Held` writes or stale reads, Tab 2 stays permanently unpersisted after Tab 1 closes, and changing
     persisted state/memory schemas resets or quarantines records (with unread `Held` lanes still blocking keys).
   - **Experimental `domain` roughness (@task.V3.T171):** `Entity.order` rejects non-PK strings, domain writes forbid
     `"cancel"` and call-site `optimistic`, and `Domain.entry.get` returns `{ pages, stale: false }` today.
