---
name: statechart-modeling
description: >-
  Model state machines and statecharts cleanly in Flow State: choose actor boundaries,
  separate finite states and substates from memory, design domain events and guards,
  pick data/UI patterns (forms, async, collections, optimistic writes, streams, overlays,
  auth, wizards), and audit machines for hidden state-machine anti-patterns.
  Use when designing, writing, or reviewing any Flow State definition, machine, trait,
  subroutine, or app architecture.
---

# Statechart Modeling

Make **impossible states unrepresentable**: every independent lifecycle has **one owner**,
**control flow lives in finite `states`**, and **quantitative data lives in `memory`**.
For complete Before/After Flow State code examples, see [references/examples.md](references/examples.md).

---

## Core Mental Model

1. **Ownership before states; states before memory.** Starting with `memory` fields produces
   1-state or god-state reducers with hidden state machines buried in flags and root `on:`
   handlers.
2. **Finite `states` = control flow.** A value belongs in `states` if it changes which
   events are legal, prevents illegal combinations, scopes a timer (`schedules`) or live
   feed (`activities`), or marks a workflow/UI phase.
3. **`memory` = quantitative & non-control data.** Unbounded values (drafts, counts,
   timestamps, cursors, IDs) whose changes never alter which events are legal. Store facts,
   derive views.
4. **One owner per fact.** Never split an entity's state across two machines and stitch
   them together in UI code.

---

## The 6-Step Modeling Procedure

### 1. Draw ownership and actor boundaries

- **Collections — the 3-way split:**
  1. **Normalized server records + stateless per-ID writes → `entity` + `domain`** (`read`,
     `write`, `listen`, `predicts`). Keep confirmed records in the domain store, not in a
     machine's `memory` array. When UI only needs optimistic/uncertain rendering
     (`EntityView.predicted`, `unconfirmed`, `uncertain`), the container can forward
     stateless per-ID writes straight to the domain.
  2. **Per-item UI or multi-step workflow lifecycle → keyed item actor** (`Flow.input` +
     `actorRef`). Whenever each item has its own independent finite modes (draft/sending/
     uncertain/archived, per-doc autosave/conflict), model one machine per item. Keep the
     container thin (`filter`, `query`, `selectedId`).
  3. **Small bounded *stateless* sub-bundles inside one actor → `MyTrait.each({ of, by, max })`
     or `MyTrait.resetOn(...)`.** **`trait`s cannot declare finite `states`.** Use traits
     only for reusable memory, schedules, and handlers (debounce, draft handoff) — never for
     an independent finite lifecycle.
- **Cross-actor & UI inputs:**
  - **UI-driven inputs** (`readOnly`, `disabled`, host config) → `props` (`onProps`).
  - **Shared state from a single known actor** (`Session`, `Network`, `Theme`) →
    `Flow.context(...)` + root `onContext: [C.<field>.change({ event: E.<Internal> })]`
    (handle the emitted internal event only in states that react to it; use `{}` no-op sinks
    at root or in terminal states for ignored `onContext` or late async internal events).
    Note: `Flow.context` wires to one static `actorRef`; it cannot aggregate N dynamic keyed
    actors (use `domain` for Master-Detail collections or when a parent workflow must check
    preconditions across N keyed items).
  - **Commands across actors** → `send(...)` as a rare escape hatch. `send` never spawns an
    absent actor (`SendTargetAbsent` if not active or persisted).

### 2. Discover finite states and substates

Choose the smallest structural primitive that fits:

| Need | Flow State primitive | Rule |
| :--- | :--- | :--- |
| Shared handlers, `activities`, or `schedules` across sibling modes | **Compound state** `{ PARENT: ["A", "B"] }` | Put shared handlers on `PARENT`; keep root `on:` strictly for events legal in *every* state. |
| Resume last child after a temporary detour | **History** `S.PARENT.history` | Never target `.history` across an interruption that cancelled an in-flight write (`SAVING`, `REFRESHING`) or across a `Flow.context` change that invalidated the resumed state (e.g., `QUEUED_OFFLINE` while now `ONLINE`). |
| Reusable **modal/sequential** multi-step flow | **`subroutine`** with typed `exits` | Encapsulates its own finite states; compiler forces the host to handle every exit. Use `whenAbandoned` + `callbacks` to clean up or report interruption when the host exits early. |
| Reusable **stateless** memory + schedules + handlers | **`trait`** (`.resetOn` / `.each` / `Flow.state(..., { traits })`) | No finite states; scope state-specific traits with `Flow.state(..., { traits })` rather than at root, use `whenAbandoned` for draft handoff, and guard `.each` broadcasts by ID. |
| Truly **orthogonal** finite lifecycles | **Separate actors** + `Flow.context` | Flow State has no parallel state nodes; split orthogonal finite lifecycles into separate actors. |

> **When is a 1-state machine valid?** Only when the actor genuinely has *one* mode forever
> (e.g., a pure view-controller holding only `filter`, `query`, `selectedId`, or a `SHOWN`
> view subscribing to a domain read in `activities`).

### 3. Classify `memory`

- Keep only unbounded/quantitative facts (`Flow.input` for identity/required params,
  `Flow.initial` for defaults, `Flow.private` for internal fields omitted from snapshots).
- **No derived values:** no `count` beside an array, no `isEmpty`, no joined `reply` beside
  `chunks`, no `visibleItems`.
- **Explicit absence:** use `Schema.Option` or `Schema.NullOr` (not magic empty strings `""`).

### 4. Design `events`, `internalEvents`, and `emits`

- **`events` (public):** Domain facts or user intents (`SendReply`, `Archive`), never
  setters (`SetArchived`, `SetStatus`, `GoToStep2`).
- **`internalEvents`:** Runtime outcomes (operations, `schedules`, `stream`, `onContext`,
  `raise`). Tag unknown write endings with **`Flow.uncertain(...)`** AND transition into an
  explicit `UNCERTAIN` / `CHECKING` state (unless a `domain` entity already owns uncertainty
  via `EntityView.uncertain` — never duplicate in both).
- **`emits`:** One-shot outward pulses (toasts, analytics, focus, "passed"). Use `memory`
  for persistent inline UI banners only if they are state-bound and cleared on edit,
  recovery, or exit — never as a catch-all `notice` overwritten by unrelated sub-workflows.

### 5. Separate guards from states; pick operation & timer policies

- **Guards (`guard: [...]` returning `true` or `deny("Reason")`):** Use for quantitative
  data predicates (`draft.trim().length > 0 || deny("Empty")`), context gates, and retry
  budgets (`O.op.retryable(...)` inside `FAILED`/`UNCERTAIN`, or for transparent auto-retry
  inside `SENDING`/`SAVING` — never in `READY` as a state substitute). A guard or activity
  `{ when: ... }` checking a mode flag in `memory` means that mode belongs in `states`.
- **Operations (`domain` vs. standalone `resource` / `transaction` / `stream`):**
  - Use **`domain`** for normalized `entity` records; standalone ops for non-entity RPCs.
  - **Write concurrency lanes:**
    - `"reject"` — non-idempotent or user-confirmed submits (payments, send reply, invites).
    - `"serialize"` — ordered queues AND versioned/collaborative autosave (pair with
      `SAVING.CLEAN_IN_FLIGHT` / `SAVING.DIRTY_IN_FLIGHT` to coalesce edits cleanly).
    - `"latest"` — keep one write in flight and queue only the newest (drag/move, debounced
      saves where skipping intermediates is safe).
    - `"cancel"` — abort in-flight work for unversioned, idempotent latest-wins writes.
  - Distinguish `Outcome.failure` (server said no), `notSent` (lane refused, e.g. `"reject"`
    double-submit), and `Outcome.unknown` (dropped socket → `Flow.uncertain`).
- **Lifetimes:** Attach `stream` (`"latest"` vs `"every"`) to state `activities` and timers
  (`schedules` with `armOn` / `restartOn` / `pausedBy`) to the state that owns them so exit
  cleans up automatically. For countdowns or TTLs preserved across sub-phases, store a
  deadline (`expiresAt`) rather than polling a `Tick` loop in `memory`. **Unlike `schedules`
  and `activities`, `transaction`s do not auto-cancel on state exit** — abort, close, pause,
  or delete transitions leaving an in-flight or `UNCERTAIN` state must explicitly emit
  `O.op.cancel(...)`.

### 6. Enforce invariants with `.rules(...)`

Attach `.rules(({ S, E, turn }) => ({ invariants, turns }))` to non-trivial machines:
- **`invariants`** check `({ state, memory })` (or `{ in: S.STATE, check }`) after every
  turn — note: invariants do **not** receive `context`.
- **`turns`** (`turn({ on: E.X, check: ({ event, before, after }) => ... })`) check
  before/after transitions and *do* have `before.context` / `after.context`.

---

## Pattern Playbook (UI & Data)

| Pattern | Ownership | States & Substates | Key Mechanism |
| :--- | :--- | :--- | :--- |
| **Form / Editor** | 1 actor per form | `{ EDITING: ["PRISTINE", "DIRTY"] }`, `SUBMITTING`, `FAILED`, `UNCERTAIN`, `SUBMITTED` | `transaction` (`"reject"`), `schedules` (`restartOn`) |
| **Versioned Autosave** | Keyed actor per `{ docId }` + `domain` | `PAUSED_*`, `{ ACTIVE: [{ STABLE: ["SYNCED", "DIRTY", "QUEUED_OFFLINE", "CONFLICT", "UNCERTAIN"] }, { SAVING: ["CLEAN_IN_FLIGHT", "DIRTY_IN_FLIGHT"] }] }` | `transaction` (`"serialize"`), `onContext` for `Network`/`Session` |
| **Multi-step Wizard** | 1 actor; sub-steps as `subroutine` | `{ FILLING: ["STEP_1", "STEP_2", "REVIEW"] }`, `{ VERIFYING: Sub }`, `SUBMITTING`, `DONE` | Guarded `Next` skips; `.history` only for stable returns |
| **Async Search / Fetch** | 1 actor per view | `IDLE`, `DEBOUNCING`, `LOADING`, `READY`, `EMPTY`, `ERROR` | `resource` keyed by query/cursor; `schedules` (`restartOn`) |
| **Master-Detail** | `domain` + thin container + keyed item actors | Container: `READY`; Item: item's own states (`OPEN.*`, `SNOOZED`, `ARCHIVED`) | `domain` owns list/records; item actor owns workflow |
| **Optimistic Write** | `domain` entity + thin UI actor | `IDLE`, `SAVING` | `domain` `write` + `predicts`; read `EntityView.predicted`/`uncertain` |
| **Retry & Uncertain** | Owning item/workflow actor | `IDLE`, `SENDING`, `FAILED`, `UNCERTAIN`, `COOLDOWN` | `Flow.uncertain`, `O.op.retryable` in `FAILED`/`UNCERTAIN`, `armOn` |
| **Modal / Menu / Toast** | Dedicated overlay actor (no domain data) | `CLOSED`/`OPEN` or `HIDDEN`/`SHOWN` | Toast `schedules` on `SHOWN`; `emits` or `send`/`domain` write |
| **Live Feed / Presence** | Keyed actor per channel/symbol | `OFFLINE`, `CONNECTING`, `LIVE`, `DEGRADED` | `stream` in `LIVE` `activities`; `Feed.multiplex` |
| **Auth + Idle Lock** | Singleton `Session`; features stay mounted | `SIGNED_OUT`, `SIGNING_IN`, `{ SIGNED_IN: ["ACTIVE", "REFRESHING"] }`, `LOCKED`, `UNLOCKING` | `schedules` (`restartOn`) on `SIGNED_IN`; features suspend via `onContext` |
| **Offline & Sync Queue** | `Network` (`ONLINE`/`OFFLINE`) + `Sync` | `SYNCED`, `DIRTY`, `SYNCING`, `UNCERTAIN`, `CONFLICT` | `transaction` (`"serialize"`), `onContext` flushes on `ONLINE` |

---

## The 9 Red Flags (Self-Audit)

Any "yes" requires a redesign or an explicit justification:

1. **1-state or god-state reducer + leaky root `on:`** — status enums, tagged unions, or
   sentinel `""` flags in `memory`, or root `on:` handlers firing in sibling states where
   they don't belong.
2. **State disguised as a guard or activity `when`** — `guard` or `{ when: ... }` checking a
   mode flag (`!item.archived`, `activeRunId !== ""`).
3. **Stateful entity collection in one machine** — `memory` holding `Item[]` or
   `Record<id, Status>` where each item has its own lifecycle.
4. **Finite lifecycle stuffed into a `trait`** — mode booleans in a trait because traits
   have no `states`.
5. **Split-brain ownership** — same entity's fields owned by two machines and merged in UI.
6. **Derived data or unowned pulses in `memory`** — stored counts, `isEmpty`, joined text
   beside `chunks`, or one-shot pulses / stale `notice` strings overwritten across unrelated
   workflows instead of `emits` (or properly cleared state-bound banners).
7. **Setter events** — public events named `SetLoading`, `SetStep`, `UpdateStatus`.
8. **Dishonest or swallowed uncertainty** — `Outcome.unknown` treated as refusal, or
   `Flow.uncertain` declared yet collapsed into `FAILED` / a notice without an `UNCERTAIN`
   state (or `EntityView.uncertain`).
9. **Missing `.rules(...)` or unsafe `.history`** — invariants untested, or `.history`
   re-entering a cancelled async write or stale context-dependent state.
