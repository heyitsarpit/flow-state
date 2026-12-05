spec Streams
status        proposed
basis         Flow Streams contract, session FSM, bookmark persistence, Feed adapters, Fake.stream, Entity Store
              `listen` seam, and scaling realization; verified against Effect v4.1.4 and `packages/flow-state-v3/`.
location      packages/flow-state-v3
derives_from  [@plan.Operations.O1, @plan.Operations.O4, @plan.Operations.O6, @plan.Persistence.O2,
              @plan.Persistence.O4, @plan.Runtime.O6, @plan.Testing.O1, @plan.Testing.O2, @plan.Testing.O3,
              @plan.EntityDomains.O1, @plan.Diagnostics.O2, @task.V3.T24, @task.V3.T25]
provides      stream, Feed, StreamRow, EveryStreamRow, LatestStreamRow, StreamContract, StreamHandle,
              Fake.stream

requirements
    R1  `stream` contract, schemas, and `Feed`
        source  @plan.Operations.O1, @plan.Operations.O4, @plan.Persistence.O2, @task.V3.T25.
        must    `stream({ id, input, output, key, services, delivers, position?, catchUp?, reconnect?, idleTime?,
                subscribe })` defines a stream contract through `door` (`src/contract.ts`). Both `input` and `output`
                require either `Fields` or a service-free `Schema.Codec<T, unknown, never, never>` (uniformly required
                even on unpersisted `"latest"`, per `@plan.Operations.O1`). `key` is a `const` tuple via `KeySpec<In>`
                (`src/contract-types.ts`) derived from `SpecType<In>` (not `Fields` or bare `Schema.Struct`) naming
                required non-optional fields of `input` (empty `[]` when non-object or keyless). `services` bounds `R`
                across both `subscribe` and `catchUp`. `delivers` is `"every" | "latest"`. `position` (a required
                field of `output`) and `catchUp` are admitted only when `delivers` is `"every"`, and `catchUp`
                requires `position`. `reconnect` (`{ while?, schedule? }`) and `idleTime` (`Duration.Input`,
                `"Infinity"` allowed) must be given together or both omitted. Streams expose no `persist`, `staleTime`,
                or `gcTime`. `Feed` exports `live`, `ping`, `down`, `more`, `done`, `gone`, `callback`, and `multiplex`
                (`@Q4`, `linger: 0` default, hub runtime in `src/host/`). User code cancels fetches/streams via
                standard Effect `Effect.abortSignal` (`Effect<AbortSignal, never, Scope>`) inside `Stream.unwrap` (no
                `Flow.abortSignal` wrapper is added). An unannotated `reconnect.while(e)` takes `E` from `subscribe` and
                `catchUp` only when they come before `reconnect` in the literal (TypeScript infers context-sensitive
                members left to right); after them, `e` needs an annotation.

    R2  `outcomes`, `fills`, `FillsOtherKey`, and `O.x` stream handles
        source  @plan.Operations.O1, @plan.Operations.O4, @task.V3.T25, @convention.public-types.
        must    `contract.outcomes(endings)` returns a `Bound<"stream", ...>` mapping `value` (`Ending<Out, Id,
                MapperContext<In, Key, undefined>>`), `failure`, and for `"every"` streams also `missed`, `fills`,
                and optional `pages`. On `"every"`, `value`, every tag of `E`, every `FeedFailureTag` (`Closed`,
                `Silent`, `Flapping`, `Defect`, `Interrupted`), all three `missed` tags (`Unproven`, `Lost`, `Reset`),
                and `fills` are required with no `Flow.ignore`. `pages` is admitted only when `catchUp` is declared.
                `fills` names a field of the actor/fragment's own `memory` of type array, record, or number (checked at
                type level on `definition` and runtime in `operationFindings`), or `false`. Initial `filled` comes from
                whether `memory[fills]` is non-empty. Emptying `memory[fills]` while placed keeps `filled: true`
                ("cleared"); emptying on a releasing turn or while unplaced sets `filled: false` ("wiped": `catchUp`
                re-reads, or `missed` fires). Swapping key in place while emptying `fills` keeps prior keys intact; a
                placed key with no entry beside non-empty `memory[fills]` and another key's `filled: true` entry
                emits `Act.Reported({ code: "FillsOtherKey" })` (`ReportCode` in `CATALOG`, runtime-only — NOT static
                `CHECKS`). On `"latest"`, `value` and `failure` are optional, `Flow.ignore` is allowed on failure tags,
                and `missed`, `fills`, `pages` are forbidden. On `Definition["O"]`, `PlacedStreamHandle` exposes
                `subscribe(select, { when? })` (returning `I | undefined`), `subscribe.each(select, { when? })`
                (returning `ReadonlyArray<I>`), `refetch` (both bare `ActionToken` and callable `refetch(keySelect)`,
                like `WriteHandle.retry`), `get(operations, key?)`, and (only on positioned `"every"`)
                `bookmark(select)` (`{ at }` unkeyed; `{ key, at }` keyed). No `lookup`, `invalidate`, `clear`, or
                `placeholder` exists.

    R3  `delivers: "every"` completeness, `Feed.live`, `catchUp`, and `Closed`
        source  @plan.Operations.O4, @task.V3.T25.
        must    Positioned `"every"` opens `subscribe(input, { from: bookmark.at })`. `Connecting` transitions:
                - `Feed.live({ proof })`: enters `Live`, setting `filled = true` and clearing `resetPending`;
                - `Feed.live({ restartAt })`: sets `bookmark.at = restartAt`, delivers `missed.Unproven`, enters `Live`;
                - `Feed.live({ head })` or unproved open with `catchUp`: enters `Repairing` buffering live data items
                    and invoking `catchUp(input, { from: bookmark.at, next })`;
                - `Feed.live()` unproved without `catchUp`: delivers `missed.Unproven` once and enters `Live`;
                - `Feed.ping`: resets `Alarm.StreamIdle`, stays `Connecting` (does not prove live);
                - Direct data chunk without prior `Feed.live`: promotes implicitly as unproved (`Repairing` if
                    `catchUp`, else `missed.Unproven` once then `Live`) so inline streams still function.
                Inside `Live` (e.g. from shared `Feed.multiplex` reconnect `onopen`), `Feed.live` also reconciles:
                `{ proof }` updates proof and resets `Alarm.StreamIdle`; `{ restartAt }` sets `bookmark.at =
                restartAt` and delivers `missed.Unproven`; `{ head }` or unproved enters `Repairing` (if `catchUp`) or
                delivers `missed.Unproven`. Inside `Repairing`, `catchUp` answers: `Feed.more({ items, next, through?
                })` delivers `items` (`pages` if mapped, else item-by-item `value`) and advances watermark;
                `Feed.done({ items, proof, through? })` delivers final `items`, updates `at` to `through`, drains
                `buffered` items strictly newer than `through` (or re-runs `catchUp` from `through` if `overflowed`),
                and transitions to `Live` (`filled = true`, `resetPending = false`); `Feed.gone({ reason, items?, next?,
                through? })` delivers optional `items`, sets `at = through` when given, emits `missed.Lost`, clears
                `catchUpCall`, drains surviving `buffered` items past `through`, and transitions to `Live` so the open
                head stream continues. A `Feed.live` arriving inside `Repairing` releases any active `catchUpCall` into
                `World.releasing` before starting fresh sync. Clean upstream end (`Cause.Done` without `Feed.down`)
                never reconnects: it transitions to `Down`, clears `"latest"` `row.value`, and delivers
                `failure.Closed` on `"every"`.

    R4  `delivers: "latest"` coalescing, `value` vs `last`, and disconnects
        source  @plan.Operations.O4, @plan.Persistence.O4, @task.V3.T25.
        must    `"latest"` delivers current state as one-per-batch turns (`@plan.Operations.O4`), with zero `missed`
                notices. Multiple data values in one host pull coalesce to the newest value before entering a turn.
                Each admitted value runs `outcomes.value` (if mapped) and sets `row.value = v` (`undefined` only when
                not current; user values needing distinction from absent wrap explicitly per `@plan.Operations.O6`),
                `row.last = { value: v, at: now }`, and clears `row.drop`. Whether persisted `"latest"` bookmarks retain
                `heard` across reload to suppress unchanged `outcomes.value` re-firing is governed by `@Q6`. Whenever a
                session leaves `Live` or `Connecting` into `Reconnecting`, `Alarm.StreamIdle`, `Flapping`, `Down`,
                `PageResume` reconnect, or `1 -> 0` unplace, `row.value` resets to `undefined` while `row.last` is
                retained, and `dropAt` records the start of the not-live interval (retained across non-registering
                retries and cleared on live registration).

    R5  Placements, shared catalog `IssueCode`s, and intra-scope single delivery
        source  @plan.Operations.O4, @spec.Changes, @spec.Operations, @task.V3.T25.
        must    Stream placements evaluate alongside Read placements inside `@spec.Changes` (`placings.ts` /
                `placements.ts` / `apply.ts` `decide`, after `write`, before `members`) across root and `Live`
                fragment scopes (skipping `Frozen`, deeper `holderName` wins). A `select` returning `undefined`
                (under `.each`, a non-array) releases what was placed with one `SelectedNoKey` issue
                (@spec.Operations R18); `SelectedNoKey` and `UserClosure` are added to `vocabulary.ts`. Throwing in 
                `select` or `when`, or a `.each` element
                lacking key fields, keeps/records via `Placement` in `issues-of.ts` with `IssueCode: "UserClosure"`
                (`IssueSource.Placement({ operation })`) — never inventing `IssueCode`s outside `vocabulary.ts`
                (`@spec.Operations` R13). One operation placed twice where both can be active is refused at
                construction (`DuplicatePlacement`, @spec.Operations R18); refcounted `StreamHolders` (`0 -> 1`
                opens, `1 -> 0` releases) hand a session over between placements inside one step and deliver
                **ONCE per chunk** to that `(actor, subject, operation)` (distinct keys in `.each` own separate
                `StreamSession`s). **Plan over the built shape** [decided: agent requirements 2026-11-28] the clean
                unplace and the two shared placements contradicted @plan.Operations.O4 (`SelectedNoKey`) and
                @plan.Machines.O5 (`DuplicatePlacement`). Why: the Plan is the user's; neither reading loses an
                ending. Reverse: restore both and amend the two Plan sentences (the user's yes). A throwing select is 
                `UserClosure`, not `Defect` (the orchestrator's ruling of 2026-11-28, @task.V3.T172).

    R6  Explicit session lifecycle, `Waiting`, `refetch`, and `DuplicateSession`
        source  @plan.Operations.O4, @plan.Runtime.O6, @task.V3.T25.
        must    Every active `(actor, subject, operation, keyText)` (`subject = ""` for root, `AddressKey` for fragment)
                owns one `StreamSession` in `core/streams.ts` (`Waiting | Connecting | Live | Repairing | Reconnecting
                | Flapping | Down`). Reconnect progress (`reconnectAttempt`, `reconnectSeries`, `reconnectCause`, and
                `restoredRetryUsed`) lives directly on `StreamSession` — NEVER only on `Reconnecting`/`Flapping` —
                so transitions through `Waiting`, `Connecting`, and `Repairing` never drop reconnect progress, `@Q1`
                `"Silent"` cause, or `I9` `restoredRetryUsed`. Before ANY transition opens upstream (`0 -> 1` placement,
                `Alarm.StreamReconnect`, `ConnectionRestored`, `Input.PageResumed`, or `O.x.refetch`), if
                `world.releasing` holds ANY predecessor `CallId` (`call` or `catchUpCall`) for `(actor, subject,
                operation, keyText)`, the session MUST enter `Waiting { releasingCalls, reopenReason }`
                (`ReadonlySet<CallId>`, `connection: "Waiting"`) until the final releasing call for that session
                settles. Static duplicate stream contract checks (if added, e.g. `SharedStream`) live in static
                `CHECKS`, while runtime two-operation collisions binding the same `(contract, keyText)` create TWO
                independent `StreamSession`s and emit `Act.Reported({ code: "DuplicateSession" })` (`ReportCode` in
                `CATALOG`, never static `CHECKS` and never failing admission per `@plan.Operations.O4`). 
                `O.x.refetch(k?)`
                forgets the target bookmark(s), interrupts active `call`/`catchUpCall` into `World.releasing`, resets
                `reconnectAttempt = 0`, `reconnectSeries = None`, `reconnectCause = None`, `restoredRetryUsed = false`,
                clears `"latest"` `row.value`, and enters `Waiting` (if releasing) or `Connecting`. A move made by a
                turn during a delivery (`O.x.refetch`, an unplace by a state change, a scope's end or freeze, its
                actor's end) is held until the delivery step ends: the turn runs, the taken item's bookmark lands
                (each catch-up item's own; a `"latest"` value's `last`/`heard` only when taken), the held moves apply
                in order, and nothing more is delivered for the old call
                (code:packages/flow-state-v3/src/core/stream-moves.ts#makeStreamMoves)
                [decided: agent builder 2026-11-28].
                Why: one owner of turn, bookmark, move and stop; applying moves at once lost an accepted item's
                bookmark on an unplace and let a buffered replay deliver past a refetch. Reverse: apply moves at once
                and fence each later item by the session's generation.

    R7  `ReleaseOverdue`, `disposalEnds`, `callIssues`, and `pagehide` / `bfcache`
        source  @plan.Operations.O4, @plan.Runtime.O6, @spec.Operations, @spec.Host, @task.V3.T25.
        must    Leaving holds, fragment freeze, actor end (`core/actor-writes.ts#dropped`), or `disposeRuntime()` moves
                active `call` and `catchUpCall` to `World.releasing` (`kind: "Stream"`), arms shared
                `Alarm.Release({ call })` at `now + RuntimeDefaults.disposalBound` (`5s`), and emits
                `Command.Interrupt({ call })`. `disposal.ts#disposalEnds` MUST wait while any `Stream` release remains 
                in `world.releasing` so
                runtime disposal never transitions to `Disposed` prematurely; `boundPassed()` emits
                `Act.ReleaseOverdue` if calls still linger at `5s`, and `host/close.ts` shares the single `5s` bound
                across its 2-stage close (`driver.ended` + `driver.work.end`) and deduplicates `Act.ReleaseOverdue`.
                `core/releases.ts` maintains `releasingByActor` so `callIssues` reports `IssueCode: "ReleaseOverdue"`
                (`IssueSource.Call({ operation, key: keyText })`) for live actors even after `1 -> 0` unplace or
                `entries.end()` clearing `world.placements`, until settled; `core/call-work.ts#workOfCall` resolves
                active/releasing stream calls for cleanup reporting. Every stream fiber/callback tags
                `(sessionId, generation, call)` (`I4`). On browser `pagehide`, `driver.interruptCalls()` cancels active
                stream calls and buffers exits in `pagehideCalls` tagged for streams while Open (`edge.ts` flushes
                storage `AtOnce`). Returning via `pageshow` (`PageResume`) MUST NOT route pagehide-interrupted streams
                into `Down { Interrupted }` (`failure.Interrupted`): instead `resumeAfterPagehide()` emits
                `Input.PageResumed` so core reconnects interrupted stream sessions (`Waiting` if any releasing call
                remains, else `Connecting`) and applies `@Q2` `idleGraceMs` re-arm (only non-`Open` close settles
                unresumed `pagehideCalls` as `Interrupted`). A public call (`send` or an offered input) while calls are 
                parked
                means the page runs again: it resumes them as `pageshow` does, so a parked stream reopens and never
                settles `Interrupted` [decided: agent builder 2026-11-28]. Why: settling the parked results there ended
                the stream `Down { Interrupted }` and dropped it from the resume; keeping streams parked until a
                `pageshow` that may never come loses the reopen. Reverse: settle parked non-stream results only and
                keep stream calls parked for `pageshow` (`host/pagehide-calls.ts`). An active stream session does not 
                keep its actor alive: a
                free actor with sessions ends at its grace and its calls release as above (@spec.Actors R7)
                [decided: agent builder 2026-11-28]. Why: a session never finishes, so counting it as work would keep
                every free actor that places a stream alive for ever, losing its end; @plan.Runtime.O3 names stream
                sessions among what keeps nothing. Reverse: count active sessions in `incarnations.ts#graces`.

    R8  Reconnect, `idleTime` (`Silent`), `Feed.down`, `Flapping`, and `ConnectionRestored`
        source  @plan.Operations.O4, @spec.Host, @task.V3.T25.
        must    Inside `Connecting`, `Live`, or `Repairing`, `Feed.down(reason)` (when `reconnect` is declared) or any
                stream/`catchUp` error `E` matching `reconnect.while(e)` (default `true`; throwing `while` -> `Defect`)
                moves active `call` and `catchUpCall` into `World.releasing`, cancels `Alarm.StreamIdle`, clears
                `"latest"` `row.value`, sets `reconnectCause` (`"Down" | "Error"`), and transitions to `Reconnecting`,
                stepping `reconnect.schedule` (capped exponential backoff + deterministic hash jitter, via
                `Alarm.StreamReconnect`). A source's own end (its pull done or failed, not interrupted) reaches the
                core when the pull ends, before the subscription's cleanup runs, so the call is in `World.releasing`
                while the cleanup finishes: a reopen waits in `Waiting` and a cleanup past the bound reports
                `ReleaseOverdue` (R7) [decided: agent builder 2026-11-28]. Why: told only at the call's exit, a
                hanging cleanup left the session `Live` or `Repairing` on a dead upstream with no failure outcome,
                reconnect or `ReleaseOverdue`. Reverse: tell a source's end only at its call's exit
                (`driver.ts#call`). Without `reconnect`, `Feed.down(reason)` moves calls to `World.releasing` and
                enters `Down` delivering `failure.Closed` (preserving `reason` in evidence `Act.StreamDown`).
                Non-retried `E`, `Defect`, or `catchUp` interruption enters `Down` and emits `failure[Tag]`. Reaching
                `idleTime` without data or `Feed.ping` fires `Alarm.StreamIdle`: per `@Q1`, active calls move to
                `World.releasing`, `"latest"` `row.value` clears, `reconnectCause` is set to `"Silent"`, and the
                session enters `Reconnecting` silently first. Exhausting `reconnect.schedule` transitions to
                `Flapping`: when `reconnectCause === "Silent"`, it records `Flapping { cause: FeedFailure.Silent() }`
                and delivers **`failure.Silent`**; otherwise it records `Flapping { cause: FeedFailure.Flapping() }` and
                delivers **`failure.Flapping`**. `@Q5` governs when `Live` resets `reconnectAttempt`/`reconnectCause` to
                prevent infinite `Live -> Silent` loops with zero data. Per `@Q2`, `Input.PageResumed` (`pageshow`)
                grants one grace re-arm (`idleGraceMs`, e.g. `RuntimeDefaults.streamIdleGrace`) on `Alarm.StreamIdle`
                — covering `bfcache` (`pageshow`) only, NOT background-throttled hidden tabs (`@spec.Host` R17 forbids
                freeze/resume listeners). Host internal `ConnectionRestored` (`Context.Reference` in
                `src/host/host.ts`, wired to browser `online` and `Fake.network.online()`) iterates
                `flappingSessions` (`O(F)`), sets `restoredRetryUsed = true`, resets `reconnectAttempt = 0` /
                `reconnectSeries = None` / `reconnectCause = None`, and reopens each `!restoredRetryUsed` `Flapping`
                session once per episode (`Waiting` if releasing, else `Connecting`); only `Live` or `O.x.refetch`
                clears `restoredRetryUsed = false`.

    R9  `Feed.callback`, `Feed.multiplex`, `StreamBatch` demand backpressure, and turn pipeline
        source  @plan.Operations.O4, @plan.Runtime.O6, @task.V3.T25.
        must    `Feed.callback` delegates directly to Effect `Stream.callback` (`Channel.ts#callbackArray`, `Queue.make`
                unbounded by default unless caller passes `bufferSize`/`strategy`). Real pull backpressure sits between
                `Stream.toPull` (`host/streams.ts`) and core: one `Deferred<void>` `ack` per `Input.StreamBatch` ensures
                the host never calls `pull` again until core steps the batch and `driver.ts` resolves
                `Command.AckStreamPull` **AFTER `publication.publish()`** in `sliceEnd()`. Inside `stepStreamBatch`
                (`core/streams.ts` + `core/serve.ts`), chunks run sequentially through `tx.serving(mail, ...)`,
                `firings.recheckLanes()`, and `serve.followUps()`, respecting `RuntimeDefaults.drainYield` and checking
                `apply(...)`'s `Change.Refused` return value (so `loopGuard` overflows halt cleanly). BEFORE EACH chunk
                `i` (`0 <= i < K`), core re-verifies `(session, generation, call)` and live holders: if chunk `0`
                unplaced, re-keyed, froze, or refetched the stream, chunks `1..K-1` are discarded with
                `DiscardedOnRelease` evidence. Per `@Q4`, `Feed.multiplex({ key, linger?, connect })` ships beside
                `Feed` with `linger: 0` default and hub runtime in `src/host/` (re-exported via `src/index.ts`, avoiding
                `no-effect-runtime` in `src/contract-streams.ts`): it runs inside an Effect `Scope` / Service `Layer`
                per Runtime (zero module-level mutable state per `no-module-level-mutable-state`), keys subscribers
                using the declared `key` Schema canonical text (zero `JSON.stringify` per `no-json-stringify`), exposes
                `hub.stream(key)` for subscribers, holds its one connection in an Effect `RcRef` whose `idleTimeToLive`
                is `linger`, fences each connection's callbacks once it closes or fails, flushes registered keys on
                `onopen`, supports `emit.live(signal, key?)` for late-joining keys, and tears down immediately on
                `emit.fail(err)` / socket failure bypassing non-zero `linger`.

    R10  High-frequency coalescing, batched turns, and truthful Big-O scaling
        source  @task.V3.T25, @spec.Changes, @spec.Host.
        must    High-frequency streams (`50-200` tok/sec, `> 1,024` chunk bursts) and `256+`-copy `.each` placements run
                without `O(N^2)` placement blowup: `"latest"` pulls coalesce to 1 value per pull batch; `"every"` splits
                pulls only at `FeedSignal` boundaries into `Input.StreamBatch` (`K <= RuntimeDefaults.streamBatchYield`
                = `64` chunks per batch — a fairness yield, never dropping items per `defaults.ts`). Inside each `K`
                batch, `tx.env.admit` / `makeFreezer()` (`WeakSet` skipping unchanged refs) runs per turn, while host
                `Publication.publish()`, `tx.draft` flush, and `Later` persistence marks coalesce to once per slice
                (`sliceEnd()`). Note honestly: `core/apply.ts` currently runs `shownIn` + `Act.Published` per turn and
                `core/placements.ts:28` scans `entries.placementsOf(incarnation)` (marked as future optimization 
                targets,
                not claimed `O(1)` today). `entry-placements.ts` / `streams.ts` draft the per-life inner `Map` ONCE per
                `placeScopes` pass (`O(N)` vs `withOne` `new Map()`), `instances.ts#reconcile` uses `.push()`, `O.x.get`
                reads `O(1)` `ReadonlyMap` backing, `flappingSessions` wakes in `O(F)`, `releasingByActor` keeps
                `callIssues` `O(R_actor)`, and `core/alarm-drift.ts` covers `Alarm.StreamIdle` and
                `Alarm.StreamReconnect`.

    R11  Bookmark persistence (`FORMAT = 8`), slice storage, and corruption isolation
        source  @plan.Operations.O4, @plan.Persistence.O2, @plan.Persistence.O4, @spec.Records, @task.V3.T25.
        must    Persisted actors (`persist: true`) store bookmarks inside `Incarnation` (root) and `Instance` (fragment
                instances) so `persist.ts`'s `texts` `WeakMap<Incarnation, ...>` invalidates automatically on bookmark
                writes. Hydrated `PositionFields.bookmarks` and `Instance.bookmarks` bump `Records` `FORMAT = 7 -> 8`
                and key by `[operation][keyText]` per `@Q3` (amending `@spec.Records` line 286). Because
                `core/record-structure.ts:157-161` decodes format `6`/`7` directly with `strictly(PositionRecord)`
                (`Position`, NOT `SteppedPosition`), `bookmarks` MUST be `Schema.optionalKey(...)` on `PositionFields`
                and `Instance` and omitted when empty, and `envelopeOf` MUST accept `[6, 7, 8]`. Stage-1
                `record-shape.ts` validates bookmark leaves as `Schema.Json`; Stage-2 `admit-position.ts` decodes each
                leaf (`BookmarkShape`: `{ at?, filled?, last?: { value, at }, resetPending?, dropAt?, heard? }` —
                `heard` open at `@Q6`) against `position`/`output`. A corrupt `"every"` bookmark resets solely that
                `(slice, operation, key)` to `{ at: undefined, filled: false, resetPending: true }`; corrupt `"latest"`
                clears only `last`/`heard` (`resetPending` is NEVER set on `"latest"`). `resolvePosition`/`instancesOf`
                return `corruptBookmarks` separately from `dropped` (`FieldDropped`) so boot emits
                `Act.Reported({ code: "CorruptBookmark" })` (`ReportCode` in `CATALOG`), leaves actor/memory/siblings
                intact, and returns dirty actor keys in `Admitted.dirty` (never `Due.Later` inside `admit`,
                `@spec.Records` R10). `encodePosition` omits unencodable `bookmark.at` / `last.value` leaves instead of
                failing, propagating omitted-leaf `UnencodableValue` metadata through `persist.ts#texts` to emit
                `Act.Reported({ code: "UnencodableValue" })` once per write without withholding the actor/work record.
                `core/stamp.ts#signatureOf` includes stream `delivers`, `position`, `output`, `input`, `key`, and
                failures.

    R12  Bookmark advancement across turns, mid-batch `Refused`, and `O.x.bookmark`
        source  @plan.Operations.O4, @task.V3.T25.
        must    `O.x.bookmark(select)` sets `bookmark.at` inside a `Turn` and marks persisted actor `Later`. On
                `"every"`, `Accepted`, `Unhandled`, and `Denied` (emitting `Act.DeliveryDenied`, NOT an `IssueCode`)
                advance `bookmark.at` atomically to that chunk's position. If `apply(...)` returns `Change.Refused` at
                chunk `#i` of a `StreamBatch` (turn `loopGuard` `InvalidTurn` or mapper throw), `bookmark.at` holds
                before `#i`, remaining chunks `#i..K-1` STOP without acknowledging `#i..K-1` past upstream
                (`AckStreamPull` is NOT emitted; instead `call` enters `World.releasing`, session transitions to
                `Down { cause: Defect }` emitting `Act.Refused` + `failure.Defect`, preserving unacked watermark for
                reload/recovery). Buffered items in `Repairing` never persist.
                R12 and I8 govern an actor's stream turns only; a domain listen's frames follow @spec.EntityStore R10
                (a refused item's batch is dropped and the session goes on) [decided: agent builder 2026-11-28].
                Why: a listen's frames reach the store, not a turn, and hold no position to re-deliver from.
                Reverse: halt a listen on a refused batch as an actor's stream halts.

    R13  `Snapshot.operations`, `O.x.get`, and inspection/trace
        source  @plan.Operations.O6, @task.V3.T25.
        must    `Snapshot["operations"]` exposes `EveryStreamRow` (`{ kind: "stream", key, connection, drop, failure,
                catchingUp }`) and `LatestStreamRow` (`{ kind: "stream", key, connection, drop, failure, value, last }`,
                with `value: A | undefined`) on `ops[name]` (`Row | undefined` when unkeyed; `ReadonlyArray<Row>` when
                keyed) and through `O.x.get(operations, key?)` returning `Option.Option<Row>` in `O(1)` (`src/tokens.ts`
                parity with reads). `core/rows.ts:65` `isWriteRow` MUST exclude `"stream"` rows (`kind: "stream"` has no
                `_tag`). Default `K` on exported Row types is `Record<never, never>` (never `Values`). No raw internal
                `bookmark` object appears on `StreamRow` (except `last` on `"latest"`). `TraceRecord` and
                `inspect(runtime)` expose session phases, disconnects, `DiscardedOnRelease`, `DeliveryDenied`, and
                `releasing` calls with ages.

    R14  `Fake.stream`, `Fake.network`, and deterministic Stories
        source  @plan.Operations.O4, @plan.Testing.O3, @spec.Stories, @task.V3.T25.
        must    `Fake.stream(contract, config?)` (`flow-state/testing`) returns a Census-clean typed layer builder and
                `StreamWord` words (`emit`, `live`, `ping`, `down`, `fail`, `close`, `catchUpPage`, `ignoreAbort`).
                `Step.world`, `Story.world`, `MachineStory.world`, and `Story.app({ world })` widen to accept
                `WorldWord | StreamWord`, as do generated samples (`samples.ts` failures and controls), while 
                `StreamWord` carries only typed/serialized fields (zero `Values`,
                `unknown[]`, or `object`) so `ErasedIn` on `Fake` returns stays `never` without expanding
                `TestingWorldWordMember`. Existing `Fake.network.offline()` interrupts fake streams and blocks
                reconnects; `Fake.network.online()` fires internal `ConnectionRestored`. All `Alarm.StreamIdle`,
                `Alarm.StreamReconnect`, and `Alarm.Release` timers run deterministically via `Story.advance(duration)`.

    R15  Public type safety (`PT1`-`PT8`) and Census compliance
        source  @convention.public-types, @spec.Types, @task.V3.T25.
        must    Zero user type annotations needed on `stream(...)`, `.outcomes(...)`, `Feed.*`, `BodyTokens`, `O.x.*`,
                `Snapshot.operations`, and `Fake.stream` (`PT1`, `PT2`). `SchemaSpec` locks `RD = never, RE = never` on
                `Schema.Codec`; `KeySpec<In>` and stream `KeyRecord` work off `SpecType<In>` (fixing `contract-types.ts`
                `Fields` constraint); `StreamConfigBase` infers `E` and `R` across both `subscribe` and `catchUp`
                without `NoInfer` blocking inference (`NoInfer<E>` only on `reconnect.while`); `src/definition.ts:302`
                widens `Bound` to `"write" | "read" | "stream"`, extending `Handles` and `SnapshotOperation`;
                `O.x.refetch` types as `ActionToken<unknown, Id> & (<Ev>(key) => ActionToken<Ev, Id>)`; `Definition`
                checks `ValidFills<MemoryOf<M>>` statically; `ErasedIn` Census (`PT4`) reports `never` across
                `src/index.ts` and `src/host/testing/index.ts`; `PT7` supplies both positive `toEqualTypeOf` pins and
                `@ts-expect-error` pins.

    R16  Fixture step-11 coverage and Entity Store `listen` composition seam
        source  @plan.EntityDomains.O1, @task.V3.T24, @task.V3.T25, @task.V3.T125, @task.V3.T126.
        must    Covers all step-11 fixtures (`sync/headPushes`, `transfers/notifications`, `player/speakerState`,
                `home/liveReadings` 256 rooms & >1024 mailbox, `kanban/boardEvents`, `chat/{messages, presence, reply}`,
                `draft/ops`, and `UnplacedStream`). Core routes session outputs via `StreamTarget` (`ActorHolder |
                StoreListen`): `StoreListen { listenerId, scopeKey }` requires NO `ActorId`/`SubjectKey`, carries **NO
                persisted bookmark** (`@plan.EntityDomains.O1`), delivers frames via `onBatch` (including unechoed-write
                doubt checks and missing-version frame drops reporting `Act.InvalidUpdate` / `Defect`, where
                `Act.InvalidUpdate` and `CleanupOf` allow optional/store target without requiring `ActorId`), and
                notifies `onGap` on `Unproven`, `Lost`, `Reset`, end, or release so Entity Store refetches covered
                answers with subscribers and marks the rest stale while sharing one session/reconnect/release engine.

open
    Q1  **Silent recovery before outcomes (`idleTime` + `Silent`)** [decided: user 2026-11-27]: when `idleTime` expires 
        on a stream declaring `reconnect`, recover silently through `Reconnecting` first and emit
        `failure.Silent` only if unrecovered (`schedule` stops/exhausts after silence).
        Why: recovers transparently before firing outcomes, preventing noisy `Silent` transitions on transient stalls.
        Reverse: emit `failure.Silent` immediately on every `idleTime` timeout while retrying.
        outcome  A: silent recovery via `Reconnecting` first, `failure.Silent` only if unrecovered.

    Q2  **`PageResume` (`pageshow`) grace re-arm without freeze/resume listeners** [decided: user 2026-11-27]: grant 
        one grace re-arm (`idleGraceMs`) on `PageResume` (`pageshow`) — covering `bfcache` restore without adding
        forbidden freeze/resume listeners (`@spec.Host` R17) — while plain hidden tabs and Stories stay monotonic.
        Why: avoids spurious `Silent` on `bfcache` resume while preserving `@spec.Host` R17's no-freeze-listener rule.
        Reverse: enforce raw wall-clock `now + idleTime` unconditionally across `pageshow` restore.
        outcome  A: grace re-arm (`idleGraceMs`) via `Input.PageResumed` on `PageResume` (`pageshow`).

    Q3  **Slice bookmark partition key `[operation][keyText]`** [decided: user 2026-11-27]: key 
        `PositionFields.bookmarks` and `Instance.bookmarks` by `[operation][keyText]` (amending `@spec.Records` line
        286 reservation).
        Why: isolates two operations in one actor binding one contract, matching `schedules`.
        Reverse: key by `[contract][keyText]` per `@spec.Records` line 286.
        outcome  A: keyed by `[operation][keyText]`; `@spec.Records` line 286 amended on merge.

    Q4  **`Feed.multiplex` ownership and `linger: 0` default** [decided: user 2026-11-27]: ship `Feed.multiplex({ key, 
        linger?, connect })` beside `Feed` (`@plan.Operations.O4`) with default `linger: 0` and scoped hub runtime in
        `src/host/`.
        Why: deterministic `1 -> 0` teardown in Stories/`ReleaseOverdue` with opt-in `linger` when debouncing flicker.
        Reverse: non-zero default linger, or keeping `multiplex` strictly as a userland pattern in docs.
        outcome  A: ships beside `Feed` with `linger: 0` default.

    Q5  **Silent-loop prevention across `Live` with zero data (`Q1 A`)** [decided: user 2026-11-27]: under `Q1 A`, if a 
        server connects (`Feed.live() -> Live`) and then hangs with ZERO data frames until `Alarm.StreamIdle`,
        resetting `reconnectAttempt` immediately on entering `Live` would loop `Live -> Silent -> Reconnecting -> Live`
        forever without ever delivering `failure.Silent`.
        Why: resetting `reconnectAttempt`, `reconnectSeries`, and `reconnectCause` only once real data or `catchUp`
        progress arrives in `Live` stops silent-connect loops so `failure.Silent` fires once the schedule exhausts.
        Reverse: resetting reconnect counters immediately on entering `Live`.
        outcome  A: reset `reconnectAttempt`/`reconnectSeries`/`reconnectCause` in `Live` only on data/catch-up.

    Q6  **`"latest"` bookmark `heard` flag on reload** [decided: user 2026-11-27]: `@plan.Operations.O4` (line 341) and 
        `@plan.Persistence.O2` (line 68) include `heard` on `"latest"` bookmarks so an unchanged post-reload
        confirmation avoids overwriting restored drafts (`@plan.Persistence.O2` line 63).
        Why: retaining `heard` (`Equal.equals` suppressing unchanged post-reload `value` once) stays aligned with both
        Plans without amending them.
        Reverse: omitting `heard` and amending `@plan.Operations.O4` and `@plan.Persistence.O2`.
        outcome  B: retain `heard` on `"latest"` bookmarks to suppress unchanged `outcomes.value` re-firing on reload.

model
    StreamsModel = Streams contract, session, target, release, alarm, and bookmark types.
        // Contract & outcomes (src/contract-streams.ts, src/contract-types.ts)
        type SchemaSpec<T = unknown> = Fields | Schema.Codec<T, unknown, never, never>;
        type Delivers = "every" | "latest";
        type FeedFailureTag = "Closed" | "Silent" | "Flapping" | "Defect" | "Interrupted";
        type MissedTag = "Unproven" | "Lost" | "Reset";
        type FeedFailure = Data.TaggedEnum<{
            Closed: {};
            Silent: {};
            Flapping: {};
            Defect: { cause: unknown };
            Interrupted: {};
        }>;
        type StreamDrop = { readonly at: number };
        type BufferedItem = { readonly value: unknown; readonly pos: Option.Option<Json> };
        type Series = { readonly schedule: StepSchedule; readonly state: unknown };
        type ReconnectCause = "Error" | "Down" | "Silent";
        type ReopenReason = "Initial" | "Reconnect" | "Restored" | "Refetch" | "PageResume";

        type FeedSignal<Pos = never> = Data.TaggedEnum<{
            Live: { proof?: string; head?: Pos; restartAt?: Pos };
            Ping: {};
            Down: { reason: string };
        }>;

        type CatchUpResult<A, Pos> = Data.TaggedEnum<{
            More: { items: ReadonlyArray<A>; next: string; through?: Pos };
            Done: { items: ReadonlyArray<A>; proof: string; through?: Pos };
            Gone: { reason: string; items?: ReadonlyArray<A>; next?: string; through?: Pos };
        }>;

        // Session Target & Core Session State (src/core/streams.ts)
        type SubjectKey = string; // "" for root, AddressKey for live fragment instance
        type StreamSessionKey = string; // target-prefixed + `\0${operation}\0${keyText}`

        type StreamTarget = Data.TaggedEnum<{
            ActorHolder: { actor: ActorId; subject: SubjectKey; operation: string };
            StoreListen: { listenerId: string; scopeKey: string };
        }>;

        type StreamSession = {
            readonly id: StreamSessionId;
            readonly target: StreamTarget;
            readonly operation: string;
            readonly contract: string;
            readonly key: Values;
            readonly keyText: string;
            readonly input: Values;
            readonly generation: number;
            readonly phase: SessionPhase;
            readonly reconnectAttempt: number;
            readonly reconnectSeries: Option.Option<Series>;
            readonly reconnectCause: Option.Option<ReconnectCause>;
            readonly restoredRetryUsed: boolean;
            readonly drop: Option.Option<StreamDrop>;
            readonly failure: Option.Option<unknown>;
            readonly latestValue: Option.Option<{ readonly value: unknown; readonly at: number }>;
            readonly currentValue: Option.Option<unknown>;
        };

        type SessionPhase = Data.TaggedEnum<{
            Waiting: { releasingCalls: ReadonlySet<CallId>; reopenReason: ReopenReason };
            Connecting: { call: CallId };
            Live: { call: CallId; proof: Option.Option<string> };
            Repairing: {
                call: CallId;
                catchUp: CatchUp;   // Running { call } | Restarting { releasing } | Idle
                nextCursor: Option.Option<string>;
                through: Option.Option<Json>;
                targetHead: Option.Option<Json>;
                buffered: ReadonlyArray<BufferedItem>;
                overflowed: boolean;
            };
            Reconnecting: { dueAt: Option.Option<number> };
            Flapping: { cause: FeedFailure };
            Down: { cause: unknown };
        }>;

        // Shared Release state (src/core/releases.ts)
        type Releasing =
            | { readonly kind: "Read"; readonly entry: EntryKey; readonly operation: string; readonly since: number }
            | {
                readonly kind: "Stream";
                readonly sessionKey: StreamSessionKey;
                readonly target: StreamTarget;
                readonly operation: string;
                readonly keyText: string;
                readonly since: number;
                };

        // Core Alarm extensions (src/core/alarms.ts)
        type StreamAlarm =
            | Alarm.Release({ call: CallId })
            | Alarm.StreamIdle({ session: StreamSessionId })
            | Alarm.StreamReconnect({ session: StreamSessionId });

        // Persisted Bookmark Partition (src/core/record-shape.ts, FORMAT = 8; ActorHolder only; optionalKey, omitted 
            when empty)
        type BookmarkShape = {
            readonly at?: Json;
            readonly filled?: boolean;
            readonly last?: { readonly value: Json; readonly at: number };
            readonly resetPending?: boolean;
            readonly dropAt?: number;
            readonly heard?: boolean; // pending @Q6
        };

        // Snapshot stream rows (src/core/rows.ts)
        type StreamConnection = "Waiting" | "Connecting" | "Live" | "Repairing" | "Reconnecting" | "Flapping" | "Down";
        type EveryStreamRow<E = unknown, K = Record<never, never>> = {
            readonly kind: "stream";
            readonly key: K;
            readonly connection: StreamConnection;
            readonly drop: StreamDrop | undefined;
            readonly failure: E | FeedFailure | undefined;
            readonly catchingUp: boolean;
        };
        type LatestStreamRow<A = unknown, E = unknown, K = Record<never, never>> = {
            readonly kind: "stream";
            readonly key: K;
            readonly connection: StreamConnection;
            readonly drop: StreamDrop | undefined;
            readonly failure: E | FeedFailure | undefined;
            readonly value: A | undefined;
            readonly last: { readonly value: A; readonly at: number } | undefined;
        };

invariants
    I1  Single session per target key, `DuplicateSession` independence, single delivery, and `catchUp` singularity. At 
        most one `StreamSession` exists per `(target, operation, keyText)`. Distinct operations binding the same
        `(contract, keyText)` create independent sessions with `Act.Reported({ code: "DuplicateSession" })`.
        `StreamHolders` refcounts active `(actor, subject, operation, keyText)` placements (`0 -> 1` opens, `1 -> 0`
        releases) and delivers **ONCE per chunk** (never `H` times per chunk). `Connecting` and `Live` hold at most
        one `call`; `Repairing` holds at most one `call` and one active `catchUpCall`. [@R5, @R6, @R16]

    I2  Waiting precedes every open, preserving session reconnect state. Before ANY transition issues 
        `Command.OpenStream` (`0 -> 1`, `Alarm.StreamReconnect`, `ConnectionRestored`, `Input.PageResumed`, or
        `O.x.refetch`), if `world.releasing` holds ANY call (`call` or `catchUpCall`) matching that `sessionKey`, the
        session MUST enter `Waiting { releasingCalls, reopenReason }` (`ReadonlySet<CallId>`) until ALL such calls
        settle (each call's `Input.Settled`). Reconnect fields (`reconnectAttempt`, `reconnectSeries`, `reconnectCause`,
        `restoredRetryUsed`) reside on `StreamSession` so `Waiting`, `Connecting`, and `Repairing` never lose them.
        A replacement catch-up in `Repairing` likewise waits: `Feed.live({ head })` mid-repair releases the running
        catch-up and holds `catchUp: Restarting { releasing }` until that call settles, then runs one fresh
        catch-up; a returned catch-up empties the slot (`Idle`) before its page is applied, so no ending of
        that page releases the finished call; `stream-session.ts` alone writes the slot (table: @task.V3.T25)
        [decided: agent builder 2026-11-28]. Why: the old
        `restartingCatchUp` was never set, so a second head started a catch-up beside a releasing one. Reverse:
        start the replacement at once and drop the I2 clause for catch-ups. [@R3, @R6, @R7, @R8]

    I3  Shared release-bound enforcement (`disposalEnds`, `callIssues`, zero duplicate timers). All interrupted 
        `call`/`catchUpCall` entries enter `World.releasing` and arm shared `Alarm.Release({ call })` at
        `now + disposalBound`. `disposal.ts#disposalEnds` waits on `Stream` releases only (a read's late cleanup goes 
            to the host's report,
        @spec.Actors R23) [decided: agent builder 2026-11-28]. Why: waiting on every release broke R23's read ending.
        Reverse: wait on `world.releasing.size > 0` and drop R23's read case; `boundPassed()` reports
        overdue calls at `5s`; `host/close.ts` shares the single `5s` bound across `driver.ended` and `driver.work.end`
        without duplicating `Act.ReleaseOverdue`; `callIssues` reads `releasingByActor` so unplaced streams with 0
        holders still surface `ReleaseOverdue` on live actors until settled; `core/call-work.ts#workOfCall` resolves
        stream calls. [@R7]

    I4  Generation fence across batches, signals, `StreamEnded`, and `pagehide` / `pageshow`. `Input.StreamBatch`, 
        `Input.StreamEnded` (a source's own end, told before its cleanup, never an interrupt; R8), `Feed.multiplex`,
        and `pagehideCalls` all stamp `(session, generation, call)`. Pagehide cancellations tagged for streams do NOT
        settle as `Interrupted` -> `Down` across `bfcache`:
        `resumeAfterPagehide()` emits `Input.PageResumed` to reconnect them and apply `@Q2` grace. Inside
        `stepStreamBatch`, `(session, generation, call)` and live holders are re-checked BEFORE EACH chunk `i`:
        mid-batch unplace/refetch/re-key discards `i..K-1` as `DiscardedOnRelease`; values after a `Down` signal stay
        in its batch (the host never cuts a pull at `Down`) and are discarded with the session flagged
        `ValuesWhileDown` (@spec.Inspection R14, Q16). [@R7, @R8, @R9, @R10]

    I5  Demand-bounded pulls and `latest` coalescing. Host `Stream.toPull` keeps at most one `Input.StreamBatch` in 
        flight per call, awaiting `Deferred` `ack` resolved at `Command.AckStreamPull` **AFTER `publication.publish()`**
        in `sliceEnd()` before pulling next. `"latest"` coalesces each pull's contiguous data segment to its newest
        value. [@R4, @R9, @R10]

    I6  Ordered `"every"` delivery, non-dropping `Repairing`, and watermark dedupe. While in `Repairing`, live data 
        past `FeedSignal` appends to `buffered`. On `Feed.done`, caught-up `items` deliver in order and `at` becomes
        `through`: if overflowed past spill threshold, `Repairing` issues next `catchUp` from `through`; otherwise
        buffered items with position `> through` deliver in order before `Live`. `Feed.gone` delivers optional items,
        updates `at`, emits `missed.Lost`, drains tail, and enters `Live`. [@R3, @R10]

    I7  Atomic slice persistence (`FORMAT = 8`), isolated corruption, and no `admit` writes. Root bookmarks live on 
        `Incarnation`, fragment bookmarks on `Instance` (`bookmarks` `Schema.optionalKey`, omitted when empty;
        `envelopeOf` `[6, 7, 8]`; `texts` `WeakMap` invalidates on write); `admit` returns dirty actors via
        `Admitted.dirty` without `Due.Later`. Stage-2 `resolvePosition`/`instancesOf` return `corruptBookmarks`
        separately from `dropped` (`FieldDropped`) and reset solely that `(slice, op, key)` (`resetPending: true` ONLY
        on `"every"`, never `"latest"`), emitting `CorruptBookmark`. `encodePosition`/`texts` omit broken leaves with
        propagated `UnencodableValue` metadata without withholding the actor. `stamp.ts#signatureOf` covers
        `delivers`/`position`/`output`. [@R11, @R16]

    I8  Poison-pill immunity and safe mid-batch `Refused` stop. On `"every"`, `Accepted`, `Unhandled`, and `Denied` 
        (`Act.DeliveryDenied`) advance `bookmark.at` atomically. When `apply(...)` returns `Change.Refused` at batch
        chunk `#i`, `bookmark.at` stays at `#i-1`, `#i..K-1` halt WITHOUT emitting `AckStreamPull`, `call` enters
        `World.releasing`, `Act.Refused` emits, and session enters `Down { cause: Defect }` preserving the unacked
        cursor. `"latest"` clears `row.value = undefined` on every non-Live disconnect/end while keeping `row.last`.
        The verdict is the item's own turn's: a follow-up turn the item starts that is refused is that turn's own
        refusal, and the item stays taken [decided: agent builder 2026-11-28]. Why: a
        context consumer's refusal failed the feed and re-delivered the item after Off/On. Reverse: end the session
        `Down { Defect }` on a refused follow-up after the item's bookmark lands.
        [@R4, @R9, @R11, @R12]

    I9  Single `Flapping` wake per restoration (`O(F)` index) and `Silent` delivery. Exhausting `reconnect.schedule` 
        emits `failure.Silent` when `reconnectCause === "Silent"` (`@Q1`) or `failure.Flapping` otherwise, indexing the
        session in `world.flappingSessions`. `ConnectionRestored` walks `world.flappingSessions` (`O(F)`), reopening
        sessions where `restoredRetryUsed === false` (`Waiting` if still releasing, else `Connecting`), setting
        `restoredRetryUsed = true` and resetting `reconnectAttempt = 0` / `reconnectSeries = None` / `reconnectCause =
        None` on `StreamSession`; only `Live` or `O.x.refetch` resets `restoredRetryUsed = false`. [@R8]

    I10  Determinism and alarm parity (`alarmsMatch`). Every `Alarm.StreamIdle` and `Alarm.StreamReconnect` sits in
        `world.alarms` and `alarmsOfActor` and is verified by `core/alarm-drift.ts` (`owed`, `owedBy`, `ownedBy`); Story
        runs drive all timers via `Story.advance` with zero host background timers. [@R8, @R10, @R14]

    I11  PT4 Census, `isWriteRow` exclusion, `StreamTarget` honesty, and truthful placement scaling. Zero exports in
        `src/index.ts` or `src/host/testing/index.ts` fail `ErasedIn` Census (`K = Record<never, never>`, `StreamWord`
        avoids `Values`/`unknown[]`). `core/rows.ts#isWriteRow` excludes `kind: "stream"`. Inner per-life
        `world.placements` `Map` drafts ONCE per `placeScopes` step (`O(N)`). `O.x.get` is `O(1)` lookup returning
        `Option.Option<Row>`. `StoreListen` persists NO bookmarks, and `Act.InvalidUpdate` / `CleanupOf` allow
        store targets without `ActorId`. [@R5, @R10, @R13..@R16]

operations
    stream(config) -> StreamContract
        ensures  Validates `SchemaSpec` (`RD = never, RE = never`), `KeySpec<In>` off `SpecType<In>`, `delivers` /
                 `position` / `catchUp` / `reconnect` + `idleTime` rules synchronously via `intakeWithCause`; returns
                 `made("contract", ...)`. [@R1, @R15]

    outcomes(endings) -> Bound
        ensures  Validates `"every"` exhaustiveness / `missed` / `fills` / `pages` vs `"latest"` optionals; validates
                 `fills` against memory schema at `definition(...)` & `operationFindings`. [@R1, @R2, @R15]

    placeStreams(world, tx, incarnation, scopes) -> void
        ensures  Evaluates in `placements.ts` / `apply.ts` `decide` after `write`, before `members` using one per-life
                 inner placements draft: unplaces left holders (`1 -> 0` moves `call` + `catchUpCall` to `releasing`),
                 opens new keys (`Waiting` if any call releasing, else `Connecting`), emits `Act.Reported` for runtime
                 `DuplicateSession` / `FillsOtherKey` (`CATALOG`), and skips unchanged scopes. [@R2, @R5, @R6, @R7,
                 @R10]

    stepStreamBatch(tx, sessionId, generation, call, batch) -> void
        ensures  Processes `FeedSignal` and data chunks via `tx.serving(mail, ...)` + `recheckLanes` + `followUps`,
                 re-verifying `(sessionId, generation, call)` & holders before EACH chunk `i`, advancing bookmarks per
                 `I8`, halting when `apply(...)` returns `Change.Refused` without dropping upstream, respecting
                 `drainYield`, and emitting `Command.AckStreamPull` on completion. [@R3, @R4, @R9, @R10, @R12]

    stepStreamEnded(tx, sessionId, generation, call, exit) -> void
        ensures  Checks `releases.ended(call)` first: releases `Alarm.Release`, updates any `Waiting.releasingCalls`
                 (or a `Repairing` catch-up `Restarting` on it) and opens once empty. Else verifies `(sessionId, 
                 generation, call)`
                 (`I4`) and handles active `call` (`Done` -> `Closed` | retryable `E` -> `Reconnecting`/`Flapping` |
                 fatal -> `Down`) or `catchUpCall` (`More` | `Done` | `Gone` | error/`Defect`/`Interrupted`). [@R3,
                 @R6, @R7, @R8]

    stepStreamAlarm(tx, alarm) -> void
        ensures  `Alarm.StreamIdle`: moves `call` + `catchUpCall` to `releasing`, clears `"latest"` `value`, sets
                 `reconnectCause = "Silent"`, and steps `Reconnecting` (`@Q1`). `Alarm.StreamReconnect`: moves to
                 `Waiting` if releasing, else mints `CallId` -> `Connecting`. [@R7, @R8, @I2]

    pageResumed(tx, streamCalls) -> void
        ensures  Handles `Input.PageResumed` from `pageshow`: settles releasing stream calls cleanly, reconnects
                 pagehide-interrupted active sessions (`Waiting` if releasing, else `Connecting`, never
                 `failure.Interrupted`), and applies `@Q2` one-shot `idleGraceMs` re-arm on `Alarm.StreamIdle`. [@R7,
                 @R8]

    connectionRestored(tx) -> void
        ensures  Iterates `flappingSessions`: reopens `!restoredRetryUsed` sessions (`Waiting` if releasing, else
                 `Connecting`), sets `restoredRetryUsed = true`, and resets `reconnectAttempt = 0` / `reconnectSeries` /
                 `reconnectCause`. [@R8, @I9]

    fakeStream(contract, config?) -> FakeStreamHandle
        ensures  Builds deterministic fake server layer + Census-clean `StreamWord` helpers (`emit`, `live`, `ping`,
                 `down`, `fail`, `close`, `catchUpPage`, `ignoreAbort`). [@R14, @R15]

algorithm
    Core Ownership: `src/core/streams.ts` owns `world.streams`, `world.streamHolders`, `world.flappingSessions`, and

    bookmark writes on `Incarnation` / `Instance`. `src/core/releases.ts` owns shared `World.releasing`, 
        `Alarm.Release`,

    and `releasingByActor`. `src/host/streams.ts` owns scoped `Stream.toPull` fibers under `work: Owner` (`call/${id}`)

    and the `Feed.multiplex` hub runtime.

    Session Phase Transition Table:
        State                  Event / Condition                  Next State                  Core Actions / Notes
        Absent                 Holders `0->1`, releasing exists   Waiting { calls, Initial }  No OpenStream.
        Absent                 Holders `0->1`, none releasing     Connecting { call }         OpenStream + StreamIdle.
        Waiting                `StreamEnded` on last releasing    Connecting { call }         OpenStream + StreamIdle;
            preserves `StreamSession` reconnect fields (`attempt`, `series`, `cause`, `restoredRetryUsed`).
        Waiting `1->0` / Freeze / End              Absent                      Drop session; keep bookmark.
        Connecting `Feed.live({ proof })`             Live { call, proof }        `filled=true`, clr `resetPending`.
        Connecting `Feed.live({ restartAt })`         Live { call, none }         `at=restartAt`, `missed.Unproven`.
        Connecting `Feed.live({ head })` / unproved   Repairing (if `catchUp`)    Else `missed.Unproven` -> Live.
        Connecting             `Feed.ping`                        Connecting                  Reset `StreamIdle` only.
        Connecting Direct data chunk                  Repairing or Live           Implicit unproved sync -> data.
        Live Data (`"latest"` / `"every"`)      Live                        Reset `StreamIdle`; Turn + `at`.
        Live `Feed.ping`                        Live                        Reset `StreamIdle`; Ack; no Turn.
        Live                   `Feed.live` (multiplex / re-sync)  Live or Repairing           `{ proof }`: stays Live;
            `{ restartAt }`: sets `at`, `missed.Unproven`; `{ head }` / unproved: `Repairing` if `catchUp` else 
                `Unproven`.
        Repairing Data chunk                         Repairing                   Buffer; reset `StreamIdle`.
        Repairing `Feed.live` mid-repair             Repairing / Live            Release catch-up; `{ head }` waits.
            `{ proof }`: Live, then the buffered items past `at` are delivered in order through the delivery step;
            those at or before `at` are dropped as duplicates [decided: agent orchestrator 2026-11-28]. Why: the
            row was silent and dropped the buffer unseen; this reading loses no ending. Reverse: discard the
            buffer with `Act.DiscardedOnRelease` evidence.
            `{ restartAt }` does the same past the new `at`, and an overflowed buffer repairs again instead of
            going Live, as an overflowed `Feed.done` does [decided: agent builder 2026-11-28]. Why: both dropped
            buffered items unseen. Reverse: go Live and emit `missed.Lost` for the dropped tail.
            An overflowed `{ restartAt }` repairs from the bookmark it has: `at` stays and no `missed.Unproven`, as
            the catch-up proves the range.
        Repairing `CatchUp` `Feed.more`              Repairing                   Deliver `pages`/`value`; next.
        Repairing `CatchUp` `Feed.done` (!overflowed) Live { call, proof }       Deliver, `at`, drain `> through`.
        Repairing `CatchUp` `Feed.done` (overflowed) Repairing                   Wait prior release, new CatchUp.
        Repairing `CatchUp` `Feed.gone`              Live { call, none }         Optional items, `missed.Lost`,
            drain tail, keep open head.
        Repairing `catchUpCall` error/Defect/Int     Reconn (if retried) / Down  Release BOTH `call`+`catchUpCall`.
        Conn/Live/Rep `Feed.down` (with `reconnect`)     Reconnecting { dueAt }      Release BOTH; `cause="Down"`;
            step `StreamSession` `reconnectSeries`/`reconnectAttempt`; arm reconnect; clear `"latest"` `value`.
        Conn/Live/Rep `Feed.down` (no `reconnect`)       Down { Closed }             Release BOTH; emit 
            `failure.Closed`.
        Conn/Live/Rep `StreamEnded` (`Done` clean)       Down { Closed }             Cancel idle; `Closed`; clr `value`.
        Conn/Live/Rep Fatal `E` / `Defect` / `Int`       Down { cause }              Cancel idle; emit `failure[Tag]`.
        Conn/Live/Rep          `Alarm.StreamIdle` fires           Reconnecting { dueAt }      Release BOTH; clr `value`;
            set `reconnectCause="Silent"` on `StreamSession` (`@Q1`); step `reconnect.schedule`.
        Conn/Live/Rep `Input.PageResumed` (`pageshow`)   Wait / Connecting           Reconnect pagehide-cancelled
            calls cleanly (`@Q2`, zero `Interrupted`); arm `idleGraceMs` if idle due/near-due.
        Reconnecting `StreamReconnect` due              Wait / Connecting           Guard `releasingCalls` -> Open.
        Reconnecting Schedule exhausted                 Flapping { cause }          If `reconnectCause=="Silent"` emit
            `failure.Silent` (`FeedFailure.Silent`), else `failure.Flapping`; index `flappingSessions`.
        Flapping `ConnectionRestored` (`!used`)     Wait / Connecting           Set `used=true`, reset `attempt=0`
            /`series=None`/`cause=None`; clear `used=false` only on `Live` or `O.x.refetch`.
        Any active `O.x.refetch` while held           Wait / Connecting           Forget bookmark; release; clr `v`;
            reset `attempt=0`, `series=None`, `cause=None`, `restoredRetryUsed=false`.
        Any active `1->0` / Freeze / Dispose          Absent                      Release BOTH -> `Alarm.Release`.

    `StreamBatch` Serving Loop (`src/core/serve.ts` + `src/core/streams.ts`):
        1. Host `Stream.toPull` segments pull chunks at `FeedSignal` boundaries, coalesces contiguous `"latest"` values
            to 1, caps `"every"` data segments at `streamBatchYield` (`64`), and submits `Input.StreamBatch({ session,
            generation, call, items, ack })`, awaiting `Deferred.await(ack)` before the next `pull`.
        2. Inside `stepStreamBatch`, for each item `i` (`0 <= i < items.length`):
            - Check `world.streams.get(sessionKey)`: if absent, mismatched `(session, generation, call)`, or 0 holders,
                discard remaining `i..items.length-1` (`DiscardedOnRelease`), exit loop, emit `Command.AckStreamPull`.
            - Apply `FeedSignal`, or wrap `"every"`/`"latest"` turn inside `tx.serving(mail, ...)` -> `recheckLanes` ->
                `followUps`, checking `apply(...)`'s returned `Change` for `Change.$is("Refused")`.
            - On `"every"` outcome: `Accepted`/`Unhandled`/`Denied` (`Act.DeliveryDenied`) advance `bookmark.at` (and
                mark actor `Later`); `Refused` stops loop immediately keeping `at` before `i`, omits `AckStreamPull` so
                upstream is NOT advanced past `i`, moves `call` to `World.releasing`, emits `Act.Refused`, and moves to
                `Down`.
        3. Only after clean loop finish without `Refused` does core emit `Command.AckStreamPull({ ack })`, which
            `driver.ts` resolves **AFTER `publication.publish()`** inside `sliceEnd()`.

    `pagehide` / `bfcache` & Persistence (`FORMAT = 8`):
        - `driver.ts#activeCalls` tracks `"stream"` call entries with `(session, generation)`. `interruptCalls()`
            cancels fibers and tags stream entries in `pagehideCalls`; while `isOpenLife()`, `pagehideCalls` suppresses
            late batches/exits and `edge.ts` (`Occasion.Pagehide`) flushes `Later` bookmark + memory writes `AtOnce`.
        - `pageshow` (`PageResume` -> `resumeAfterPagehide()`) drains tagged stream entries into `Input.PageResumed`
            (reconnecting active sessions without `Down { Interrupted }` and re-arming `idleGraceMs`), and drains
            releasing stream entries as `StreamEnded`.
        - `record-shape.ts` (`FORMAT = 8`, `envelopeOf` `[6, 7, 8]`): Stage-1 stores `optionalKey` `bookmarks` (omitted
            when empty so format `6`/`7` decode cleanly under `strictly(PositionRecord)`) as `Schema.Json`. Stage-2
            `admit-position.ts` validates per `(op, keyText)` leaf, returning `corruptBookmarks` separately from
            `dropped` (`FieldDropped`) and dirty actors in `Admitted.dirty`. `encodePosition` omits unencodable leaves
            and propagates `UnencodableValue` metadata via `persist.ts#texts`. `stamp.ts#signatureOf` covers stream
            `delivers`/`position`/`output`.

composition
    flow
        Offers `StreamSession`, `StreamHolders`, `StreamRow`, `Feed`, `stream`, `Fake.stream`, and `StreamTarget`.
        Needs `@spec.Operations`: shared `core/releases.ts` (`World.releasing`, `Alarm.Release`, `releasingByActor`,
        `callIssues`, `workOfCall`, `RuntimeDefaults.disposalBound`); `disposal.ts#disposalEnds` & `boundPassed` wait
        for its `Stream` releases; `CATALOG` adds `CorruptBookmark`, `FillsOtherKey`, and runtime
        `DuplicateSession` (`ReportCode`s), keeping `CHECKS` static-only without adding new `IssueCode`s.
        Needs `@spec.Changes`: `placings.ts` / `placements.ts` evaluate `Operation.Stream` with single per-life inner
        placements draft (`O(N)`); `serve.ts` runs chunk turns through `tx.serving` + `followUps`.
        Needs `@spec.Records`: `FORMAT = 8` (`[6, 7, 8]` envelopes), `optionalKey` slice bookmarks omitted when empty
        inside `Incarnation` & `Instance` (`texts` `WeakMap`), Stage-2 `corruptBookmarks` isolated from `FieldDropped`,
        leaf-level `UnencodableValue` propagation without withholding actor, `signatureOf` covering stream schema.
        Needs `@spec.Host`: internal `ConnectionRestored` `Context.Reference`, `pagehideCalls` `Input.PageResumed`
        drain, post-`publish()` `AckStreamPull`, `close.ts` shared `5s` bound deduplicating `Act.ReleaseOverdue`,
        `snapshot.ts` `O(1)` lookup map + `Option.Option<Row>` from `O.x.get`.
        Needs `@spec.Types`: `SchemaSpec`, `KeySpec<In>` off `SpecType<In>`, `"stream"` in `Bound`/`Handles`/
        `SnapshotOperation`, `ValidFills`, `K = Record<never, never>`, Census-clean `StreamWord` on
        `Step/Story/MachineStory`.
        Needs `@spec.EntityDomains`: `StreamTarget.StoreListen` (no bookmark; `onGap`, unechoed-write doubt,
        missing-version `InvalidUpdate` with optional/store target).

rules
    owner        `core/streams.ts` alone owns `world.streams`, `streamHolders`, `flappingSessions`, and slice bookmarks.
    releasing    Stream calls share `World.releasing`, `Alarm.Release`, `disposalEnds`, `workOfCall`, and
                 `releasingByActor`.
    generation   Every async batch, end exit, multiplex event, `pagehide`, and mid-batch turn checks `(session,
                 generation, call)`.
    demand       One `Deferred` pull-ack per `StreamBatch` prevents `inbox` floods (resolved after `publish()`);
                 `"latest"` coalesces per pull.
    bookmark     `fills` & `at` persist in one `Incarnation`/`Instance` write; corrupt leaf isolates; bad leaf omits.
    poison-pill  `"every"` advances `at` on `Accepted`, `Unhandled`, `Denied`; `Refused` halts batch without dropping
                 tail.

realization typescript
    Module Layout (`packages/flow-state-v3/`):
        - `src/contract-streams.ts` (NEW): pure `stream(...)` builder, `StreamContract`, pure `Feed` signal/catchUp
            constructors (`live`, `ping`, `down`, `more`, `done`, `gone`).

        - `src/contract-types.ts` & `src/definition.ts` & `src/tokens.ts` (UPDATED): `SchemaSpec`, `KeySpec<In>` /
            `StreamKeyRecord` off `SpecType<In>`, `Bound` `"write" | "read" | "stream"`, `O.x.refetch` callable +
            token, `O.x.bookmark`.

        - `src/core/catalog.ts`, `checks.ts`, `evidence.ts`, `rows.ts` (UPDATED): `CorruptBookmark`, `FillsOtherKey`,
            runtime `DuplicateSession` (`ReportCode` in `CATALOG`); static-only `CHECKS`; `Act.InvalidUpdate` &
            `CleanupOf` store target; `isWriteRow` excluding `kind: "stream"`.

        - `src/core/releases.ts` & `call-work.ts` & `alarm-drift.ts` (UPDATED): shared `World.releasing`,
            `Alarm.Release`, `releasingByActor`, `workOfCall` for streams, `alarmDrift` for `StreamIdle`/
            `StreamReconnect`.

        - `src/core/streams.ts` (NEW): pure FSM (`StreamSession` holding reconnect state), `StreamTarget`, single
            per-chunk delivery over `StreamHolders`, `flappingSessions`, batch stepper, `pageResumed`, bookmarks.

        - `src/core/entry-placements.ts`, `placings.ts`, `actor-writes.ts` (UPDATED): single per-life inner
            placements draft (`O(N)`), `Read | Stream` placement pass, scope skip, `dropped` releasing stream calls.

        - `src/core/instances.ts`, `serve.ts`, `step.ts`, `disposal.ts` (UPDATED): `reconcile` `byScope` push (`O(C)`),
            `Instance.bookmarks`, `tx.serving` batch drain checking `Change.Refused`, `Input.PageResumed`, 
                `disposalEnds`
            `world.releasing` check, `boundPassed` overdue check.

        - `src/core/record-shape.ts`, `record.ts`, `stamp.ts`, `admit-position.ts`, `persist.ts` (UPDATED): `FORMAT =
            8`, `envelopeOf` `[6, 7, 8]`, `optionalKey` `bookmarks`, `signatureOf` stream fields, `corruptBookmarks`
            separate from `dropped`, `texts` propagating omitted-leaf `UnencodableValue`.

        - `src/host/streams.ts`, `host.ts`, `driver.ts`, `close.ts`, `snapshot.ts`, `src/index.ts` (UPDATED):
            `Feed.callback` & scoped `Feed.multiplex` in `src/host/` (re-exported via `src/index.ts`), `Stream.toPull` +
            post-`publish()` `AckStreamPull`, `ConnectionRestored`, `pagehideCalls` `Input.PageResumed` drain, 
                `close.ts`
            shared `5s` bound deduplicating `Act.ReleaseOverdue`, `O(1)` `O.x.get`.

        - `src/host/testing/fake.ts`, `steps.ts`, `story.ts`, `machine-story.ts`, `run.ts` (UPDATED): `Fake.stream`,
            Census-clean `StreamWord` on `Step/Story/MachineStory`, `Fake.network.online()` -> `ConnectionRestored`.

    Honest Scaling Summary (details & derivations in `wiki/specs/v3/Streams.md`):
        - Steady `"latest"`: `O(1)` pull coalesce; `O(1)` row & bookmark update; coalesced slice `Later` mark.
        - `"every"` burst (`K <= 64`): `O(K)` per-turn `admit` (`WeakSet` skips unchanged refs) + once-per-slice host
            `Publication.publish()` and `Later` mark (note `core/apply.ts` currently runs `shownIn`/`Act.Published` per
            turn — future batch optimization target).
        - `.each` placement (`N` copies): `O(N)` placement draft (`single per-life inner placements draft` + `byScope`
            push); note `core/placements.ts:28` currently scans incarnation placements (future scope-index target).
        - Shared `(actor, subject, operation, keyText)` holders (`H`): `O(1)` single delivery per chunk (`O(1)` 
            refcount).
        - `Flapping` wake & `callIssues`: `O(F)` via `flappingSessions`; `O(R_actor)` via `releasingByActor`.

coverage
    @R1    enforced_by [@I11]                         proven_by [@T5, @T6]
    @R2    enforced_by [@I11]                         proven_by [@T5, @T6]
    @R3    enforced_by [@I1, @I2, @I4, @I6]           proven_by [@T1, @T2, @T4]
    @R4    enforced_by [@I5, @I8]                     proven_by [@T1, @T4, @T7]
    @R5    enforced_by [@I1, @I11]                    proven_by [@T1, @T3, @T4]
    @R6    enforced_by [@I1, @I2]                     proven_by [@T1, @T4, @T7]
    @R7    enforced_by [@I2, @I3, @I4]                proven_by [@T1, @T4, @T7]
    @R8    enforced_by [@I2, @I9, @I10]               proven_by [@T1, @T4]
    @R9    enforced_by [@I1, @I4, @I5, @I8]           proven_by [@T1, @T2, @T3]
    @R10   enforced_by [@I4, @I5, @I6, @I10, @I11]    proven_by [@T3]
    @R11   enforced_by [@I7]                          proven_by [@T1, @T4, @T7]
    @R12   enforced_by [@I7, @I8]                     proven_by [@T1, @T4, @T7]
    @R13   enforced_by [@I11]                         proven_by [@T1, @T4, @T5]
    @R14   enforced_by [@I10]                         proven_by [@T1, @T4, @T5]
    @R15   enforced_by [@I11]                         proven_by [@T5, @T6]
    @R16   enforced_by [@I1, @I3, @I7, @I11]          proven_by [@T1, @T4, @T7]

tests
    T1  Level 0 executable model (`core/streams.ts` & `disposal.ts`): full state table (`Waiting` multi-call set 
        preserving reconnect fields -> `Connecting` -> `Live` -> `Repairing` -> `Reconnecting` -> `Flapping` (`Silent` &
            `Flapping`) -> `Down`), `(session, generation, call)` on `StreamEnded`, `Input.PageResumed` reconnect +
            `idleGraceMs`, mid-batch unplace & mid-batch `Change.Refused` halt, `disposalEnds` with `world.releasing`,
            `0`-holder `callIssues`, `DeliveryDenied`, corrupt bookmark reset isolation, leaf unencodable omit, and
            `StoreListen` gap seam across generated alphabets up to depth 4. [@R1..@R8, @R11..@R14, @R16]
    T2  Real SDK integration adapters (Vitest): real `ReadableStream` SSE (`\r\n\r\n`, multi-line `data:`, EOF flush, 
        `Last-Event-ID` preservation, `410` -> `Feed.gone`), Vercel AI SDK `UIMessageChunk` stream (`text-delta`,
            `tool-*`, `finish`, `error` -> `FAILED`, `Effect.abortSignal`), and `EventSource` malformed/opaque error +
            scoped `Feed.multiplex` WebSocket (`hub.stream`, `key` codec, `onopen` flush, `emit.live(proof, key?)`,
            `emit.fail` bypassing `linger`, hub-level epoch fence). [@R3, @R9]
    T3  Scaling & perf regression tests: (a) 1,000+ token burst (`50-200` tok/s) verifying bounded `StreamBatch` pulls, 
        single-slice `Publication.publish()`/`Later` marks, and single delivery per shared holder (`H > 1`); (b)
            `home/liveReadings` `256` rooms `.each` & `>1,024` mailbox (`O(N)` per-life placements draft, `O(1)`
            `O.x.get`). [@R5, @R10]
    T4  Step-11 fixture & `UnplacedStream` Stories (`Fake.stream`, `Fake.network`, `Story.advance`, `reload`, 
        `pagehide` + `pageshow`): `sync/headPushes`, `transfers/notifications`, `player/speakerState` 
        (`ReleaseOverdue`),
            `home/liveReadings` (`256` rooms, `>1024` mailbox), `kanban/boardEvents`, `chat/{messages, presence, 
                reply}`,
            `draft/ops`, and `UnplacedStream` (`O.x.get` -> `Option.none()`, never opens). [@R3..@R9, @R11..@R14, @R16]
    T5  Type surface & Census tests (`tests/types/streams.test-d.ts`, `tests/types/census.test-d.ts`): exact positive 
        `toEqualTypeOf` pins (`.Type`, `BodyTokens`, `O.x.get` -> `Option.Option<Row>`, `O.x.refetch` callable & token,
            `Snapshot.operations`), two-sided `@ts-expect-error` pins (serviceful `Schema.Codec`, optional `key`,
            `Fake.stream.layer(WrongService)`, `Feed` pos/item mismatches, invalid 
                `fills`/`position`/`catchUp`/`reconnect`),
            `isWriteRow` excluding `"stream"`, and `ErasedIn = never`. [@R1, @R2, @R13..@R15]
    T6  Intake & static checks (`contract.ts` & `checks.ts` & `stamp.ts`): invalid `position`, `catchUp` without 
        `position`, `reconnect` without `idleTime`, bad `fills`, serviceful `Schema.Codec`, `signatureOf` stream schema
            changes, format `6`/`7` compatibility, runtime `DuplicateSession` & `FillsOtherKey` `ReportCode`s. [@R1, 
                @R2,
            @R6, @R11, @R15]
    T7  Planted faults (`tests/faults.ts`): `stream-double-open-over-releasing` (`I2`), `stream-waiting-single-call` 
        (single-call `Waiting` opening over releasing `catchUpCall`, `I2`), `stream-disposal-ignores-releasing` (`I3`),
            `stream-stale-callback-admitted` (`I4`), `stream-midbatch-unplace-ignored` (`I4`), 
                `stream-refused-acks-tail`
            (`I8`), `stream-unbounded-pull` (`I5`), `stream-poison-pill-rewind` (`I8`), `stream-flapping-loop` (`I9`),
            `stream-pagehide-kills-bfcache` (`I4`), `stream-silent-lost-in-waiting` (`I2`), and 
                `stream-corrupt-wipes-actor`
            (`I7`). [@R6..@R9, @R11, @R12, @R16]
