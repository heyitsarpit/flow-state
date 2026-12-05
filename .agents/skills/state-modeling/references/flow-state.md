# State Modeling in Flow State

Which Flow State primitive expresses each idea in [SKILL.md](../SKILL.md), and the few Flow
behaviours that change a modeling decision. For exact signatures, use the API docs, `tsc` and
`flow check`. Worked code: [examples/](examples/).

## Concept → primitive

| Step | Concept | Flow State |
| :--- | :--- | :--- |
| 1 | Actor | `definition` + `machine` |
| 1 | One actor per item | `Flow.input` fields name it; `actorRef(Machine, input)`; `persist` to outlive unmount |
| 1 | Record store | `entity` + `domain` (`read`, `write`, `listen`); optimistic writes via `predicts` |
| 1 | Stateless behaviour per item | `trait`, placed with `.each` or `.resetOn` |
| 1 | Values the UI owns | `props` |
| 1 | Reading another actor | `Flow.context` + `onContext` |
| 1 | Command to another actor | `send` (rare) |
| 2 | Compound state, history | nested `states`; `S.X.history` |
| 2 | Sub-flow with typed exits | `subroutine` + `exits`; cleanup on interruption via `whenAbandoned` |
| 2 | Behaviour scoped to one state | `Flow.state(..., { traits })` |
| 3 | Identity, defaults, secrets | `Flow.input`, `Flow.initial`, `Flow.private` |
| 4 | Intents and results | `events` and `internalEvents` |
| 4 | Unknown result | `Flow.uncertain`, mapped from a write's `unknown` ending |
| 4 | One-shot outputs | `emits` |
| 5 | Guards | `guard` with `deny("Reason")` |
| 5 | Write policies | `transaction` `concurrency`: `"reject"`, `"serialize"`, `"latest"`, `"cancel"` |
| 5 | Retry, cancel | `O.<op>.retryable` / `retry` / `cancel`; the attempt id is the idempotency key |
| 5 | Timers | `schedules`, placed in the owning state |
| 5 | Reads and feeds | `resource` / `stream` subscribed in the owning state's `activities`; a stream delivers the `"latest"` value or `"every"` event |
| 6 | Invariants, terminal states | `.rules`: `invariants`, `turns`, `terminals` |

## Flow behaviours that change a modeling decision

- **No parallel regions.** Orthogonal lifecycles are separate machines.
- **Traits have no finite states.** Anything with its own modes is a machine or a `subroutine`.
- **Records reach machines only as events** (a read's value ending); views read them from the
  snapshot. Never copy records into `memory` to make them visible.
- **`Flow.context` reads one known actor**, and guards see only state, memory, context and the
  event. To gate on N items, subscribe to a domain read and change state on its result.
- **`onContext` fires on changes**, not on the starting value: an initial state must check
  `context` itself if the provider can start offline or locked.
- **Actions read memory after `updateMemory`.** If a transition clears `draft`, stage it in a
  `pending` field and read `pending` when building the write's input.
- **Writes outlive their state;** `schedules` and `activities` stop on exit. Leaving a state with
  a write in flight cancels it or lands in a state that handles its ending.
- **Your own cancel still ends the attempt,** possibly as `unknown`: leave the state in the
  cancelling handler, and absorb late endings (`{}` handlers) where you land.
- **`whenAbandoned` runs when a host leaves a sub-flow from outside**, not on the sub-flow's
  own exits.
- **The runtime does the bookkeeping:** write lanes refuse or queue a second write, and a newer
  read supersedes an older one, so busy flags and request ids are redundant.
- **`send` never creates an actor;** a command needs a live (or persisted) target.

## Extensions — when to reach for them

Start with plain `definition` + `machine` + `resource`/`transaction`. Reach for Flow's
extensions when they improve ownership, readability, or composition:

| Extension | Reach for it when… | Skip it when… |
| :--- | :--- | :--- |
| **`entity` + `domain`** | Multiple views/actors read, filter, or optimistically mutate the same server records and need one normalized copy + `EntityView` (`predicted`/`uncertain`) | One actor owns a read-only list (`resource`) or local-only data with no cross-view mutation |
| **`subroutine`** | A multi-step modal flow (3DS, OTP, 2-step confirm) is reused or isolating its states and typed `exits` makes the host clearer | A tiny 1–2 state step that reads more clearly inline as compound substates |
| **`trait`** (`.each` / `.resetOn` / state-scoped) | Composing or isolating stateless memory, timers, or handlers (debounce, form draft handoff, reset on key change, bounded per-item bundle) for reuse or readability | A few lines with no scoping/reset benefit, or when it needs finite `states` (use a machine or `subroutine`) |
| **`persist: true`** | Local workflow state (draft, uncertain write, keyed item) must survive unmount, reload, or `send` to an inactive target | Ephemeral UI state (open menu, search query) should reset on reload |
| **`stream` + `Feed.multiplex`** | Live continuous updates (quotes, chat, presence) or many actors sharing one socket | Request/response `resource` reads or refetches are enough |

## Playbook mechanisms

| Pattern | Flow mechanism |
| :--- | :--- |
| Form / Editor | `transaction` (`"reject"`); debounce with `schedules` |
| Versioned Autosave | `transaction` (`"serialize"`); `onContext` for network and session |
| Multi-step Wizard | `subroutine` per sub-flow; `.history` only for stable returns |
| Async Search / Fetch | `resource` keyed by query, subscribed in `activities` |
| Master-Detail | `entity` + `domain`, thin container, keyed actors ([example](examples/master-detail.md)) |
| Optimistic Write | `domain` `write` + `predicts`; views read predicted and uncertain fields |
| Retry & Uncertain | `Flow.uncertain`; retry in `FAILED` / `UNCERTAIN`; cooldown timer |
| Modal / Menu / Toast | timer on `SHOWN`; `emits`, or `send` / a `domain` write |
| Live Feed / Presence | `stream` in `LIVE` `activities` |
| Auth + Idle Lock | timer on `SIGNED_IN`; features suspend via `onContext` |
| Offline & Sync Queue | `transaction` (`"serialize"`); `onContext` flushes on `ONLINE` |
| Protocol / Link Session | separate radio/link machine; `onContext` + bounded `schedules` reconcile loop |
| Shared Resource Arbiter | singleton arbiter machine (`AVAILABLE` / `EXHAUSTED`); peers read via `Flow.context` or `send` |

## Red-flag signals in Flow code

1. One state (`READY`) with status unions or `""` sentinels in `memory`; root `on:` handlers
   that are wrong in some state.
2. `guard` / `{ when }` on a mode flag (`activeRunId !== ""`); an `idle` busy guard with a `{}`
   fallback.
3. `memory` holding `Item[]` or `Record<id, Status>` with per-item modes (the list a `trait`
   is placed over with `.each` is fine).
4. Mode booleans inside a `trait`.
5. A server status mirrored as an actor state; a trait and a machine tracking one upload.
6. A count beside a list, joined text beside chunks, a shared `notice` string.
7. Events named `SetLoading`, `SetStep`, `UpdateStatus`.
8. An `unknown` ending mapped to the failure event, or a server error turned into an unknown;
   `Flow.uncertain` declared with no `UNCERTAIN` state and no uncertain mark on the record.
9. No `.rules` beside fields set only in some states; `S.X.history` after a pause that
   interrupted a write.
