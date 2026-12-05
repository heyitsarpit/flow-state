---
name: state-modeling
description: >-
  Model stateful logic as state machines and actors: choose owners and actor boundaries,
  separate finite states from data, design events and guards, handle async writes and
  uncertain results, compose sub-flows and per-item actors, and audit reducers, stores and
  machines for hidden state machines. Use when designing, writing, or reviewing any stateful
  UI or app logic. In Flow State, also read references/flow-state.md.
---

# State Modeling

Make **impossible states unrepresentable**: every independent lifecycle has **one owner**,
**control flow lives in finite states**, and **quantities live in data**.

In Flow State, read [references/flow-state.md](references/flow-state.md) for how each idea
below maps onto Flow primitives and for its traps. Worked code is in
[references/examples/](references/examples/).

## Core ideas

1. **Ownership before states; states before data.** Starting from data fields produces a
   1-state reducer with hidden state machines buried in flags.
2. **Finite states hold control flow.** A value is a state if it changes which events are
   legal, rules out illegal combinations, scopes a timer or subscription, or picks where a
   handler goes. A flag that does none of these (a warning banner) is data.
3. **Data holds quantities.** Drafts, counts, timestamps, cursors, ids: values whose changes
   never alter which events are legal. Store facts, derive views.
4. **One owner per fact.** Never split a record, a backoff, or an upload's lifecycle across
   two owners and stitch them together in the UI.

```ts
// before: 3 fields, 8 combinations, 3 legal
type Bad = { loading: boolean; error: string; data: Item[] | null };
// after: the state says which data exists
type Good =
  | { _tag: "Loading" }
  | { _tag: "Failed"; reason: string }
  | { _tag: "Ready"; data: Item[] };
```

**Terms.** An *actor* owns one lifecycle: its finite state, its data, and the events it
accepts. A *subscription* is a live read of another actor's state or of a feed that turns each
change into an event for the reader. A *record store* holds server records by key, shared by
every actor and view. *History* re-enters a compound state at the child it last left.
*Re-entering* a state exits and enters it again, restarting what it owns.

## Procedure

### 1. Draw ownership and actor boundaries

- **Collections split three ways:**
  1. **Plain read-only lists → actor data or a read cache.** A list whose items have no
     independent client modes (search results, a simple feed) does not need a record store.
     Reach for a **shared record store** (normalized by key, optimistic predictions, server
     pushes) when multiple views or actors read and mutate the same server records. When you
     use one, server-owned status (`archived`, `starred`, `unread`) is a record field changed
     by a write, not an actor state.
  2. **Per-item client workflow → one actor per item, keyed by id**, when each item has its
     own modes (draft/sending/uncertain, per-document autosave). The list's actor stays thin:
     filter, query, selection.
  3. **Small bounded stateless bundles inside one actor → reusable behaviour placed per item**
     (debounce, draft handoff). It has no finite states; anything with its own modes is an
     actor or a sub-flow. A delay the UI never shows is behaviour; one it shows
     (`DEBOUNCING`) is a state.
- **Reach for extensions when they earn their keep:** start with plain actors, states, data
  and events; add a record store, sub-flows, reusable behaviours, or persistence when they
  simplify ownership, readability, composition, or cross-view consistency.
- **Inputs from outside:** values the UI owns (`readOnly`, host config) come in as props.
  Another actor's state is read through a subscription to that one actor, never through a
  sentinel field copied over. Commands between actors are rare; prefer reading state.

### 2. Discover finite states

Choose the smallest structure that fits:

| Need | Structure | Rule |
| :--- | :--- | :--- |
| Handlers, timers or subscriptions shared by sibling modes | **Compound state** | Put shared handlers on the parent; top-level handlers only for events legal in *every* state. |
| Resume the last child after a detour | **History** | Only across a stable detour: never back into an interrupted write, or a state an outside change made stale. |
| Reusable multi-step flow | **Sub-flow with typed exits** | Owns its states; the host must handle every exit and clean up if it leaves early. |
| Reusable data, timers and handlers | **Stateless behaviour** | No finite states; scope it to the state that needs it. |
| Independent lifecycles | **Parallel regions, separate actors, or separate slices** | Split orthogonal lifecycles rather than multiplying states. |

- **State × Interruption matrix:** before coding, decide what every interruption (cancel,
  pause, disconnect, delete, auth lock) does in every state, terminal ones included.
- A 1-state actor is valid only with one mode forever (filter/query/selection, a pure
  subscription). Targeting your own state re-enters it, restarting its timers.

### 3. Classify data

- Keep only facts: identity and required inputs, defaults, private fields (secrets stay out
  of snapshots).
- **No derived values:** no count beside a list, no `isEmpty`, no joined text beside its
  chunks, no `visibleItems`.
- **Explicit absence:** an option or nullable type, never a magic `""` for an absent id or
  token (an empty text input like `draft: ""` is a valid value).
- A value captured at a moment (the price quoted at submit) is a fact, not a copy.
- Ids, time and randomness come from outside the reducer, so a replay gives the same result.

### 4. Design events and outputs

- **Public events are facts or intents** (`SendReply`, `Archive`), never setters of control
  state (`SetStatus`, `GoToStep2`). Handing in outside data (`TokenIssued`) is fine.
- **Internal events are results:** of writes, reads, timers, subscriptions. Transitions start
  writes, timers and subscriptions as declared effects; their results come back as events.
  The end of work (a server answer, a finished download) is never a user event.
- **Map every ending honestly, both ways:** an answer the server gave (an error body, an
  `ok: false`) is a refusal; only a lost answer is unknown.
- **An unknown write result is its own state** (`UNCERTAIN`), owned by whoever offers the
  retry/discard choice or runs a bounded reconciliation loop; if no one does, the record store
  marks the record uncertain. Never fold it into failure. Your own cancel is not a lost answer:
  leave the state when you cancel.
- **One-shot outputs** (toast, analytics, focus) are emitted or returned as effects, not
  stored. A stored banner belongs to one state and clears on exit — never a shared `notice`.

### 5. Separate guards from states; pick async policies

- **Guards check data** (non-empty draft, retry budget left, outside gate). A guard on this
  actor's mode flag means that mode is a state; a guard on another actor's state, read
  through a subscription, is fine (pay is blocked while a cart line is saving).
- **Write policies:** `reject` a second submit that isn't idempotent or was user-confirmed
  (payment, send); `serialize` ordered queues and versioned autosave; `latest` keeps one in
  flight and queues the newest (drag, debounced save); `cancel` aborts the old one for
  idempotent latest-wins writes.
- **Tell three endings apart:** refused by the server, never sent (the policy declined it),
  unknown (the connection dropped).
- **Don't duplicate runtime bookkeeping:** when your runtime enforces write policies or
  supersedes older reads, skip hand-built busy flags and request ids; otherwise fence stale
  results with a connection/attempt token or explicit cancellation.
- **A write you may retry carries an idempotency key**, minted once per attempt and reused
  on every retry, so a retry after an unknown result cannot charge twice.
- **A result answers the input it was asked with:** drop or re-check it if that input moved
  on (a coupon checked against an older cart).
- **Lifetimes:** timers and subscriptions belong to the state that owns them, so leaving it
  stops them. Keep a deadline (`expiresAt`), not a tick counter. A write outlives its state:
  when you leave, cancel it if it can be cancelled; a write that can't be undone (a charge, a flash)
  blocks the exit or leaves into a state that still waits for its answer. Deleting an item
  ends its writes and the references other actors hold to it (selection, pins).

### 6. Write invariants

Check invariants after every step when data is valid only in some states (a pending body
only while sending) or when a step's result depends on outside state. Cover both: what must
hold in each state, and what each event must change. Check reachability too: every state can
be entered and, unless it is terminal, left; every internal event has a source; every data
field is written and read.

## Pattern Playbook

| Pattern | Ownership | States |
| :--- | :--- | :--- |
| **Form / Editor** | One actor per form | `{ EDITING: [PRISTINE, DIRTY] }`, `SUBMITTING`, `FAILED`, `UNCERTAIN`, `SUBMITTED` |
| **Versioned Autosave** | One actor per document + record store | `PAUSED_*`, `{ ACTIVE: [{ STABLE: [SYNCED, DIRTY, QUEUED_OFFLINE, CONFLICT, UNCERTAIN] }, { SAVING: [CLEAN_IN_FLIGHT, DIRTY_IN_FLIGHT] }] }` |
| **Multi-step Wizard** | One actor; sub-steps as sub-flows | `{ FILLING: [STEP_1, STEP_2, REVIEW] }`, `VERIFYING`, `SUBMITTING`, `DONE` |
| **Async Search / Fetch** | One actor per view | `IDLE`, `DEBOUNCING`, `LOADING`, `READY`, `EMPTY`, `ERROR` |
| **Master-Detail** | Record store + thin list actor + per-item actors ([example](references/examples/master-detail.md)) | List: one mode; item: client workflow only (`{ OPEN: [IDLE, SENDING, UNCERTAIN] }`, `GONE`) |
| **Optimistic Write** | Record store + thin UI actor | `IDLE`, `SAVING`; predicted and uncertain fields come from the store |
| **Retry & Uncertain** | The actor that owns the workflow | `IDLE`, `SENDING`, `FAILED`, `UNCERTAIN`, `COOLDOWN` |
| **Modal / Menu / Toast** | One overlay actor, no record data | `CLOSED`/`OPEN` or `HIDDEN`/`SHOWN` |
| **Live Feed / Presence** | One actor per channel | `OFFLINE`, `CONNECTING`, `LIVE`, `DEGRADED` |
| **Auth + Idle Lock** | One session actor; features read it | `SIGNED_OUT`, `SIGNING_IN`, `{ SIGNED_IN: [ACTIVE, REFRESHING] }`, `LOCKED`, `UNLOCKING` |
| **Offline & Sync Queue** | Network actor + sync actor | `SYNCED`, `DIRTY`, `SYNCING`, `UNCERTAIN`, `CONFLICT` |
| **Protocol / Link Session** | Radio/link actor + per-peer session | `{ PRE_COMMIT: [CONNECTING, HANDSHAKING, TRANSFERRING] }`, `{ POST_COMMIT: [COMMITTING, UNCERTAIN] }`, `DONE` |
| **Shared Resource Arbiter** | One arbiter actor + N peer actors | Arbiter: `AVAILABLE`, `EXHAUSTED` (slots held are data); peers: `WAITING`, `ACTIVE` |

Examples: [actor boundaries](references/examples/actor-boundaries.md),
[reading another actor and safe history](references/examples/context-and-history.md),
[sub-flow vs. stateless behaviour](references/examples/subroutine-vs-trait.md),
[master-detail](references/examples/master-detail.md).

## The 9 Red Flags

Any "yes" needs a redesign or a stated reason:

1. **One-state or god-state reducer** — status enums or `""` sentinels stored as data beside
   (instead of as) the finite states, or top-level handlers that are wrong in some state
   (check each against each state). A union that *is* the state is the fix, not the smell.
2. **A state disguised as a guard** — a guard or condition on a mode flag, or a hand-built
   busy flag where a write policy belongs.
3. **A stateful collection in one actor** — a list or map of items that each have their own
   modes. (A plain read-only list or a list that places stateless behaviour per item is fine;
   shared mutable server records fit a record store.)
4. **A lifecycle hidden in reusable behaviour** — mode flags inside a stateless bundle.
5. **Split-brain ownership** — one fact owned twice: a record's fields in two actors, a server
   status mirrored as an actor state, a state mirrored by a sentinel field, two backoffs.
6. **Derived data or stray pulses in data** — stored counts, joined text beside chunks, a
   shared `notice` overwritten by unrelated workflows.
7. **Setter events** — `SetLoading`, `SetStep`, `UpdateStatus`.
8. **Dishonest endings** — an unknown result treated as a refusal or collapsed into `FAILED`
   or a message (no `UNCERTAIN` state, no uncertain mark on the record); a server refusal
   labelled unknown; a success whose body says it failed; a retried write with no
   idempotency key.
9. **Unchecked invariants or unsafe history** — state-bound data with no invariants, or
   history that resumes an interrupted write or a stale state.
