# State Modeling in Flow State

The Flow State form of each step in [SKILL.md](../SKILL.md), with the same numbering, then the
Playbook's mechanisms and what each red flag looks like in Flow code. Worked code:
[examples/](examples/).

## 1. Ownership and actor boundaries

| Concept | Flow State |
| :--- | :--- |
| Actor | `definition({ states, events, internalEvents, emits, memory })` + `machine(def, ...)` |
| Keyed actor (one per item) | `Flow.input(...)` fields + `actorRef(Machine, { ticketId })` (the input's values); `actorRef(Machine, "main")` only for a machine with no input; `persist: true` to outlive unmount |
| Record store | `entity({ fields, primaryKey, version })` + `domain(name, { ... })` of `read`, `write`, `listen` |
| Optimistic write | `write(tx).predicts(({ input }) => Entity.patch(key, fields))` |
| Stateless behaviour per item | `trait(...)` placed with `.each({ of, by, max })` or `.resetOn(Schema)` |
| Values the UI owns | `props` + `onProps` |
| Reading another actor | `Flow.context(Other.M.field)` or `Flow.context(Other.S.STATE)`, + `onContext` |
| Command to another actor | `send(to, Target.E.X.from(...))` (rare) |

- **Records reach machines only as events:** the value ending of
  `O.<Domain>.<read>.subscribe/lookup`. Views read `Domain.<read>.get(snapshot, input)` (ordered
  pages) and `Entity.get(snapshot, key)` (an `EntityView` with `predicted`, `unconfirmed`,
  `uncertain`).
- **`Flow.context` wires to one static `actorRef`.** It can't aggregate N keyed actors, and
  `onContext` fires only on *changes* after actor creation — initial states still need a
  `context` guard if the provider can start offline or locked.
- **`send` never creates an actor.** It restores an ended persisted one, else reports
  `SendTargetAbsent` and the sender's turn stands.
- **A list orders only by non-string fields**, unless the string field is part of the primary key.

## 2. Finite states

| Concept | Flow State |
| :--- | :--- |
| Compound state | `states: [{ PARENT: ["A", "B"] }]`; shared handlers on `PARENT` |
| History | target `S.PARENT.history` |
| Sub-flow with typed exits | `subroutine({ states, exits: { Done: Flow.exit({}) } })`; the host maps `exits` (bare state or full transition object/array) |
| Sub-flow left early | `whenAbandoned` + `callbacks` |
| Behaviour scoped to one state | `Flow.state({}, { traits: { name: Trait } })` |

- **`trait`s have no finite `states`.** Guard `.each` broadcasts by id.
- **Subroutine cleanup and nested paths:** `whenAbandoned` runs only when the host exits the
  subroutine state externally (own `exits.*` do **not** run it). For a nested subroutine, `S` is
  nested (`S.ACTIVE.VERIFYING`) while `E` is flat (`E.VERIFYING.*`). In `whenAbandoned` a
  cancel is keyless; on a `persist: true` machine write it `O.<op>.cancel({ onDispose: false })`,
  since the default also runs when the actor is disposed and drops its saved work
  (`CancelOnOwnedLane`). `onDispose` matters only there, not for cancels in handlers.
- There are no parallel regions: orthogonal lifecycles are separate machines.

## 3. Data

- `Flow.input(...)` for identity and required inputs, `Flow.initial(...)` for defaults,
  `Flow.private(...)` for internal fields and secrets (valid in `memory` and `events`/
  `hostEvents`, not `transaction` `input`; left out of snapshots).
- Absence is `Schema.Option(...)` or `Schema.NullOr(...)`.
- `Flow.input` values name the actor and are encoded with their Schemas: pass ids and refs,
  never a `File`, a socket or a handle.

## 4. Events and outputs

| Concept | Flow State |
| :--- | :--- |
| User intents | `events` |
| Results | `internalEvents`, mapped from `op.outcomes({ ... })` or `Domain.outcomes({ ... })` |
| Unknown write result | an internal event declared as `Flow.uncertain({ ... })`, mapped from `unknown:` |
| Server errors | `Schema.TaggedError<X>()("X", fields)`; in `commit`, map `{ ok: false }` via `Outcome.failure(e)` and lost answers via `Outcome.unknown(e)` |
| One-shot outputs | `emits` + `emit: [emits.X.from(...)]` |

- **Every write names `success`, `failure` and `unknown`** (`notSent` is optional); a bare
  domain binds reads only. Ignore an ending with `Flow.ignore` (there is no `Feed.ignore`).
- **`failure:` names only tags of the commit's error type.** An unmapped `notSent` is only
  recorded as evidence: map it when a lane refusal or your own cancel must move the state.
- **The `unknown:` mapper gets a tagged union** (`Outcome`, `Cancelled`, `Interrupted`, …):
  `u._tag` names the kind, and the commit's own error is `u.error` when `_tag` is `Outcome`.
- **Your own cancel:** on an `Unsent` write it ends as `notSent` `Cancelled`; on an in-flight
  (`OnWire`) write it ends as `unknown` `Cancelled` (leave the state in the cancelling handler
  and sink late endings like `ReplyUnsure: {}` where you land); on an already-`Held` write
  (in `UNCERTAIN`) it simply releases the lane with no new ending.
- **Unhandled internal events need a home.** Handle an `onContext` event only in the states that
  react to it; put `{}` sinks at the root or in terminal states for the rest.

## 5. Guards and async policies

| Concept | Flow State |
| :--- | :--- |
| Guard | `guard: [({ memory, event, context, state }) => ok OR deny("Reason")]` |
| Write policy | `transaction({ concurrency })`: `"reject"`, `"serialize"`, `"latest"` or `"cancel"` |
| Idempotency key | `commit: (input, { attempt }) => api.x(input, { idempotencyKey: attempt.id })` |
| Retry budget | guard `O.<op>.retryable(select, { times })` + action `O.<op>.retry(select)` (keyless `retryable({ times })` / bare `O.<op>.retry` on an unkeyed op, or in a handler of the op's own ending) |
| Cancel | action `O.<op>.cancel(select)` (bare `O.<op>.cancel` on an unkeyed op, or in a handler of the op's own ending; elsewhere `KeyRequired`) |
| Timers | declared on the definition (`schedules: { wait: { restartOn: Schema.String } }`), placed in the owning state with `schedule`, `send`, `restartOn`, `armOn` or `pausedBy` |
| Standalone read | `resource({ lookup })`, subscribed in a state's `activities`; map `value` and `failure` in `op.outcomes({ ... })` |
| Feeds and reads | `O.<op>.subscribe(...)` or a `stream` (`"latest"` for prices/cursors, `"every"` for chat/logs; `failure:` includes `Closed`, `Silent`, `Flapping`, `Defect`, `Interrupted`) in `activities`; `Feed.multiplex` |

- **Guards read only `state`, `memory`, `context`, `event`.** To gate on data across N items,
  subscribe to a domain read and change state on its value ending.
- **A retry keeps `attempt.id`**, so it works as the idempotency key.
- **`commit`'s `select` reads memory after the turn's `updateMemory`.** Commit from the field you
  just set (`pendingBody`), not the one you just cleared (`draft`).
- **Writes outlive their state.** `schedules` and `activities` stop on exit; a `transaction`
  doesn't, so leaving an in-flight or `UNCERTAIN` state emits `O.<op>.cancel(...)` or lands in a
  state that handles the ending.
- **Stream endings depend on delivery:** `"latest"` makes `value` and `failure` optional; `"every"`
  requires `fills`, `value`, `missed: { Unproven, Lost, Reset }` and every `failure` tag
  (yours plus `Closed`, `Silent`, `Flapping`, `Defect`, `Interrupted`), each mapped to an event.
- **A newer lookup through the same slot ends the older wait**, so outcomes need no request id.
- **No `O.<op>.idle` busy guard with a `{}` fallback:** it drops work; pick a `concurrency`.

## 6. Invariants

- `.rules(({ S, E, turn }) => ({ invariants, turns, terminals }))` (`terminals: [S.DONE]`
  declares states the check proves can't be left by any handler, sub-flow exit or callback).
- **`invariants`** check `({ state, memory })`, or `{ in: S.STATE, check }`, after every turn;
  they get no `context`.
- **`turns`** (`turn({ on: E.X, check: ({ event, before, after }) => ... })`) see
  `before.context` and `after.context`.

## Playbook mechanisms

| Pattern | Flow mechanism |
| :--- | :--- |
| Form / Editor | `transaction` (`"reject"`), `schedules` (`restartOn`) for debounce |
| Versioned Autosave | `transaction` (`"serialize"`), `onContext` for `Network` / `Session` |
| Multi-step Wizard | `subroutine` per sub-flow; guarded `Next` skips; `.history` only for stable returns |
| Async Search / Fetch | `resource` keyed by query/cursor, subscribed in `activities`; `schedules` debounce |
| Master-Detail | `entity` + `domain`, thin container, keyed actors ([example](examples/master-detail.md)) |
| Optimistic Write | `domain` `write` + `predicts`; views read `EntityView.predicted` / `uncertain` |
| Retry & Uncertain | `Flow.uncertain`, `O.<op>.retryable` in `FAILED`/`UNCERTAIN`, `armOn` cooldown |
| Modal / Menu / Toast | toast `schedules` on `SHOWN`; `emits`, or `send` / a `domain` write |
| Live Feed / Presence | `stream` in `LIVE` `activities`; `Feed.multiplex` |
| Auth + Idle Lock | `schedules` (`restartOn`) on `SIGNED_IN`; features suspend via `onContext` |
| Offline & Sync Queue | `transaction` (`"serialize"`); `onContext` flushes on `ONLINE` |

## Red-flag signals in Flow code

1. `states: ["READY"]` with status unions or `""` sentinels in `memory`; root `on:` handlers
   that are wrong in some state.
2. `guard` / `{ when }` on a mode flag (`activeRunId !== ""`, `(context.who ?? "") !== ""`); an
   `O.<op>.idle` busy guard with a `{}` fallback.
3. `memory` holding `Item[]` or `Record<id, Status>` with per-item modes (the `of` list of a
   `Trait.each` is fine).
4. Mode booleans inside a `trait`.
5. A server status mirrored as an actor state; a trait and a machine tracking one upload.
6. `count` beside a list, `reply` beside `chunks`, a shared `notice` string.
7. Events named `SetLoading`, `SetStep`, `UpdateStatus`.
8. `unknown:` mapped to the failure event; a server error caught into `Outcome.unknown`;
   `Flow.uncertain` declared with no `UNCERTAIN` state and no `EntityView.uncertain`.
9. No `.rules` beside `Option` fields set only in some states; `S.X.history` after a `Pause`
   that interrupted a write.
