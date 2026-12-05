spec Host
status        proposed
basis         Pre-coding analysis, to follow as best-guess guidance and revisable whenever building shows it wrong;
              each change and its reason is recorded in wiki/specs/specs.log.
location      packages/flow-state-v3/src/host
provides      publish, final, quiescent, subscribe, deliver, transition, storyCompiled, verdictOf, Story.app,
              closeTab, openTab, PersistenceStatus, PersistenceClaimOptions, runtime.persistenceStatus,
              runtime.claimPersistence, usePersistenceStatus, useClaimPersistence,
              Store.{loadReadOnly,suspend,verifyClaim,close}
derives_from  [
              @plan.React.O2,
              @plan.React.O3,
              @plan.Runtime.O2,
              @plan.Runtime.O6,
              @plan.Runtime.O7,
              @plan.Persistence.O1,
              @plan.Persistence.O3,
              @plan.Persistence.O5,
              @plan.Persistence.O6,
              @plan.Persistence.O7,
              @plan.Testing.O1,
              @plan.Testing.O2,
              @plan.Testing.O3,
              @plan.Testing.O6,
              @plan.Testing.O8,
              @plan.Rules.O4,
              @plan.CommandLine.O2,
              @plan.CommandLine.O3,
              @plan.LazyFeatures.O1,
              @plan.LazyFeatures.O2,
              @plan.LazyFeatures.O3,
              @plan.LazyFeatures.O5
              ]

requirements
    R1  No reader gets a world no finished chain produced
        source  @plan.React.O2, @plan.Persistence.O6.
        must    No reader (screen, store, inspection) is given a world that owes mail: no half-served fan-out. The host
                publishes once per slice that leaves no mail owed, and a slice that ends with mail owed publishes and
                captures nothing. Snapshots are read from the memo only, never from the world. A capture (save, wake,
                hide) takes a `Quiescent`, and a hide drains the owed mail synchronously first. At stop, readers get
                the last publication marked stopped.
                **Publication tests hold TestClock at zero across settles** [decided: agent builder 2026-12-01] Why:
                `ensureActor` holds no use (@spec.Actors.R7), so idle shared actors arm `RuntimeDefaults.freeGrace`
                (100ms, @spec.Actors.R8); on wall clock under full-suite load, persisted actors in
                code:packages/flow-state-v3/tests/host/publication.test.ts expire via `Grace` during setup or
                mid-fan-out while keeping resting records in the memo, dropping out of the live fan-out or firing
                extra publications. Reverse: attach a `Use` per actor or restore wall-clock waits.

    R2  A screen re-renders only when what it reads changed
        source  @plan.React.O2.
        must    A snapshot listener of an actor is called once per publication and only when that actor's snapshot
                value changed; an unrelated actor's turn re-renders nothing. `getSnapshot` returns the same object
                until a publication changes it, and allocates nothing. The comparison is made against the last
                published snapshot, before the write.

    R3  An emit's listener sees a screen state at or after its turn
        source  @plan.React.O2.
        must    An emit is delivered once, after the publication that contains its turn and after every snapshot
                listener of that publication, in turn order; never older, never twice. A turn's emit is delivered
                **even when no snapshot changed.** [decided: user 2026-11-22] Why: at the publication, a listener that
                reads the snapshot sees its turn. Reverse: per step, where a listener may read the previous publication.

    R4  A Runtime that stopped or was disposed tells its readers once
        source  @plan.Runtime.O6, @plan.React.O3.
        must    Stop and dispose tell every reader exactly once (every snapshot carries `lifecycle`), and then no
                listener runs again. An actor whose memo entry is removed has its listeners told once and cleared.
                `final` runs once per Runtime.

    R5  A write the page could not confirm is treated as maybe landed
        source  @plan.Persistence.O6, @plan.Testing.O8.
        must    A batch in flight when a tab dies takes one fate word, `abort` (the Safari measurement) or `land`, and
                the app is judged under both. The dead page is never answered. The reload sweep runs every Story at
                every position in both fates.

    R6  No saved mark is lost while the Runtime lives
        source  @plan.Persistence.O6.
        must    Every accepted mark is waiting, flying or landed; a refused batch is retried and its marks go to the
                next batch; a hide issues every waiting mark; a waiting batch always has a way out (a ticket, a due
                time or the end of the flying batch). A hidden page skips the backoff at most once per run of
                refusals.

    R7  Two tabs of one app coordinate persistence cleanly without background theft or split-brain
        source  @plan.Testing.O3, @plan.Runtime.O7, @proposal.multitab-coherent-handover, @proposal.entity-store-rev3.
        must    **Coordinated multi-tab handover** [decided: agent design-lead 2026-12-01] Why: naive single-tab strand
                (`Second` never recovers) loses user edits after Tab 1 closes, while `steal: true` hijacks foreground
                tabs on `Cmd+Click` and ephemeral `persist: true` HTTP calls lose `/pay` durability. Reverse:
                permanent `Second` latch or naive steal.
                At most one live open of an app and scope holds `"Owner"` (`OwnershipPhase.Owner`).
                - Background opens (`hidden === true`, e.g. `Cmd+Click`) never acquire `ScopeLock` or increment `claim`.
                    Reloading an `Owner` (`pagehide(persisted=false)`) keeps `RELOAD_GRACE_MS` (`300 ms`) keyed by
                    `sessionStorage` `tabId` (reused ONLY when `PerformanceNavigationTiming.type === "reload"`, so
                    Chrome Duplicate Tab mints a fresh `tabId`): existing `Second` tabs hold off reclaiming for `300 ms`
                    after unexpected owner close (zero wait on `OwnerReleased("yield")`), while a fresh visible
                    navigation (e.g. single-tab MPA `<a href>`) acquires free `ScopeLock` immediately in `0 ms` with no
                    `OwnerAlive`.
                - A non-owner (`Second`) reads confirmed `entity/*`, valid-`gcTime` `answer/*`, and initial read-only
                    `actor/*` via `Store.loadReadOnly` (returning `{ records, claim, scopeEpoch }`, passing `bootClaim`
                    into Core `Source.SecondReadOnly`, never bumping `claim` and never fencing `Owner`; optional custom
                    `Store` omitting `loadReadOnly` starts empty); receives `ownerClaim`-scoped `TabChannel`
                    `BatchLanded` / `AnswerInvalidated` / `WorkAdvisory` / `SyncResponse` / `ScopeCleared({ claim,
                    scopeEpoch })` (routing `ScopeCleared` via `Input.ScopeCleared({ claim })` into Core and adopting
                    `msg.scopeEpoch`, never touching `Edge`, and checking `diskScopeEpoch !== bootScopeEpoch` on
                    `Frozen` `Second` `Pageshow`/`Resume` before reconciling disk records so clear-then-recreate is
                    never missed); suppresses background `RepairHeap` across ALL `Second` tabs (both visible and hidden)
                    while an active `Owner` exists while marking affected `Second` answers `Marked("peer")`; snapshots
                    `{ ownerClaim, afterBatchSeq, afterInvalidationEpoch }` at read start (`Ask`) and shares clean
                    network `Read` results back to `Owner` via `ReadObserved` (`isPeerObserved: true`, validating
                    `ownerEntityTouchSeq[eid] <= afterBatchSeq` unconditionally across ALL `.list`/`.derivedFrom` and
                    `.carries`/`.one.where` dependencies — empty OR non-empty! — plus `ownerLastTouchSeq` across parts /
                    `.carries` / `.byKey` PK and `world.entityStore.answerInvalidationEpoch`, never satisfying
                    `Confirming`/`ForcedRepair`/`Unechoed`, carrying `ramOnlyEntities`/`ramOnlyAnswers` forward on
                    `Promote` unless `priorClaim > bootClaim` or sticky `interveningClaimed` recorded a foreign claim);
                    runs non-domain `persist: false` actors normally; and declines both `persist: true` commits AND
                    shared Domain writes (when app configures multi-tab persistence) as `NotSent { NoPersistence }`.
                - Cooperative foreground handover: when a visible focused `Second` posts `RequestYield`, a focused
                    `Owner` records `peerRequestedYield = true` and immediately posts `YieldDeclined({ claim })` on
                    `TabChannel` (so `claimPersistence({ steal: false })` settles cleanly without hanging, while
                    re-evaluating `peerRequestedYield` on `Owner + Blur` or `Owner + Hidden` since hiding clears
                    `focused = false`), and an unfocused `Owner` sets `yieldPending = true` (setting `urgent = true` on
                    `Edge` so `Marked`/`Backoff`/`Out` flush immediately on every `HeadLanded` and retry backoff at most
                    once without a `5 s` stall; triggering `coordinator.onFlushComplete()` from BOTH `Edge`'s `onQuiet`
                    hook strictly AFTER `answered` on any transition into `Quiet` — even for ticketless `AcceptLater`
                    batches! — AND `driver.ts` on `inbox.length === 0 && world.mail.size === 0`) and steps down
                    synchronously once `Quiet && !driver.pending() && inFlightPersistedWrites === 0 &&
                    inFlightSharedDomainWrites === 0 && world.mail.size === 0 && deferredAnswers.length === 0`
                    (`inFlightPersistedWrites` includes active `OnWire`/`Cancelling` entries across BOTH `world.lanes`
                    AND `world.displaced`) in strict order:
                    `Input.StepDownSecond()` synchronously FIRST (storing `bootClaim`, releasing `persisted(actor)` RAM
                    `Held`/`WaitRecord` lanes, `marksByRecord`, `unechoed`, `recordQueues`, and `claimsByRecord` into
                    `remoteHeldKeys` while keeping `persist: false` local slots intact, cancelling active `RepairChain`
                    rebuild buffers, clearing persisted-actor `Held` `ForcedRepair`s, & gating remaining `Confirming` /
                    `persist: false` `ForcedRepair`s in `EntityStore` to `"Owner" | "SingleTab"`!) ->
                    `Edge.pauseAndDrain` (`Quiet -> Inactive`, zero `deferredAnswers`) -> `Store.close` -> async
                    `lock.release` (guarded by `lockGen` token against later `Claimed`!) -> post
                    `OwnerReleased("yield")` -> `Second` (`promoting`, `promotingLoadStarted`, `promoteGen`).
                    Multi-tab persistent `Edge` initializes **`Inactive`** (and enters `Quiet` ONLY via
                    `Edge.promote()` once entering `Owner`; single-tab un-coordinated `Edge` starts `Quiet`). On
                    `Promote`, `Store.load` returns `{ records, claim, priorClaim, scopeEpoch }` (custom stores omitting
                    them normalize conservative defaults `{ claim: 1, priorClaim: Number.MAX_SAFE_INTEGER, scopeEpoch: 0
                    }` so unversioned `ramOnly*` drops cleanly); if `scopeEpoch !== bootScopeEpoch`, runs
                    `Input.ScopeCleared({ claim })` BEFORE calling `Edge.promote()` (`Inactive -> Quiet`) ->
                    `Input.Promote({ ..., bootClaim })` so any synchronous `Command.Persist` from `ledger.start` never
                    lands on `Inactive`, reconciles live read-only `persist: true` incarnations atomically to
                    authoritative disk state (`ledger.start` for owed rows, keeping React handles and all `persist:
                    false` actors intact), resets `ownerLastTouchSeq` / `ownerEntityTouchSeq` /
                    `answerInvalidationEpoch`, resumes pending `ForcedRepair`/`Confirming`, and enqueues placed
                    answers currently `Marked("peer") || Marked("resume")` (skipping `.staleOnChange()`) into
                    `RepairHeap`. When `dispose({ forget: true })` is called on a live `Owner`, teardown keeps `Edge`,
                    `Store`, `ScopeLock`, and `TabChannel` alive until `driver.ended` (`disposal.write`), 
                        `Store.clear()`,
                    and `ScopeCleared({ claim, scopeEpoch })` finish before releasing services; when called on `Second`
                    (`!Fenced && !Disabled`), `runtime.dispose({ forget: true })` promotes to `Owner` via `ScopeLock({
                    steal: true })` + `Store.load()` BEFORE `Input.DisposeRuntime()` so IDB cleanup never silently 
                        no-ops
                    on `world.persistence === false`. `Unavailable` locks use `TabChannel` `WhoIsOwner`/`ClaimAttempt(
                    tabId, createdAt, hasInFlightLoad, promoting)`/`OwnerAlive` discovery prioritizing
                    `hasInFlightLoad === true` before deterministic `(createdAt, tabId)` tie-break before calling
                    `Store.load`.
                - Terminal fence: once `Owner` hits IDB `"fenced"`, unexpected foreign `Claimed({ tabId, claim: c2 })`
                    (`c2 >= claim`) before step-down, unexpected lock loss, `closed`, or failed resume verification,
                    it enters terminal `Fenced` (`"OwnershipLost"`), never re-promotes in-place, and declines initial
                    sends + `Acknowledging` transitions (`!sentBefore`) as `NotSent { NoPersistence }` while keeping
                    `Held` retries honest (`@spec.Operations` `Bug 2C`).

    R8  No Story route skips the verdict
        source  @plan.Testing.O1, @plan.Rules.O4.
        must    A Story that breaks a rule fails, however it was run: by `run()`, a generated run, a sweep or
                `propertyTest`. The verdict is one pure function of the finished run. `run()` resolves only when the
                verdict passed. `runRules` is required on `Story.app`, `Story.machine` and `Story.fragment`; the one
                unjudged runner is internal. A plain Runtime test judges nothing, and no Runtime or `app()` reads a
                rule: a test that wants rules is a Story.
                **No Runtime judge** [decided: user 2026-11-22] Why: rules are optional and judged only by Story tooling
                (@proposal.external-rules). Reverse: a Runtime switch that judges outside Stories.
                Superseded by the user's 2026-11-22 decision (@proposal.external-rules): "A test that breaks a rule
                fails, whoever wrote it and however it was run" for a plain Runtime test, and `Story.app` alone
                requiring the rules.

    R9  A failure names the rule, the first step and its evidence, and replays
        source  @plan.Testing.O6, @plan.Testing.O8, @plan.CommandLine.O2.
        must    A failing run carries its verdict, the run and its partial trace; the text form and the test agree.
                A failing generated Story, printed, replays from its text alone: nothing it did lives in the
                generator.

    R10  The tooling's cost grows with the steps and the changes
        source  @plan.Testing.O2, @plan.Testing.O6.
        must    Per step the test tooling's work is O(what the step changed): no scan of the call log, the batches or
                inspection per pull, and no step times history.

    R11  An expected break is matched
        source  @plan.Rules.O4.
        must    An `expectBroken` entry may narrow to a step, an actor or a predicate. It passes when it matches at
                least one break of its rule; every break of an expected rule that no entry matches fails; a bare rule
                **matches every break of the rule.** [decided: user 2026-11-22] Why: an inverted Story must name the
                break it expects. Reverse: a rule id only.

    R12  Machine rules are judged by `verdictOf` over the finished run, and a throwing check changes only itself
        source  @plan.Rules.O4.
        must    After a Story run, every published incarnation and every turn in its evidence is checked against the
                rules placed at its state; a check that returns false is a `Broken`, one that throws is `RuleThrew`
                naming the rule. An `off` rule's check is never called. A value with no rules has none to check.
                **No live judge** [decided: user 2026-11-22] Why: only Story tooling judges rules, so the Runtime keeps 
                no judge, no
                `last` map and no `RuleBroken` evidence (@proposal.external-rules). Reverse: the live judge.
                Superseded by the user's 2026-11-22 decision (@proposal.external-rules): "Machine rules are judged
                live", by a judge the driver runs between a step and its sink, with `RuleBroken` records.

    R13  The CLI's exit is a function of the verdict
        source  @plan.CommandLine.O3.
        must    `flow story run` exits 0 on passed, 1 on broken rules, `neverBroke` or unfinished, and 2 on a script
                fault, a rejected run or a usage error; `flow trace` prints the verdict under the trace.

    R14  `propertyTest` runs every seed
        source  @plan.Testing.O6.
        must    Every seed runs unless a script fault rejects at once; the test rejects after the last seed iff some
                seed did not pass, **listing every failure.** [decided: user 2026-11-22] Why: stopping at the first
                failure hides other rules' failures. Reverse: stop at the first failing seed.

    R15  No identity with a record or an incarnation reads as none
        source  @plan.React.O2.
        must    The memo's key set is every identity `snapshotIn` returns `some` for in the published world:
                incarnations, records, quarantined and ended identities. There is no fallback read. A quarantined
                identity is a kept record's whose name its machine decodes; one that does not decode names none.
                Before a lazy entry's adoption, a handle of its ref's machine reads the identity's transferred
                view, the published world's staged piece decoded with that machine (@plan.LazyFeatures.O4); a
                lookup (`useActorByRef(ref)`) returns a handle exactly while the publication shows the identity,
                this view included, and holds, adopts and loads nothing.
                **Lookups show what the publication shows** [decided: agent builder 2026-11-29] Why: kept records were 
                never publication candidates, so a
                quarantined identity read as none, and only the ref's holder has the machine that decodes a staged
                piece. Reverse: lookups read live incarnations only.

    R16  The saved scope is one owner's committed prefix
        source  @plan.Persistence.O7, @plan.Persistence.O5, @plan.Persistence.O1, @proposal.multitab-coherent-handover.
        must    A `Store` build's `load` claims its app and scope (`OpenOwner(claim)`, reopening cleanly from
                `Suspended(_)` too, returning `{ records, claim, priorClaim, scopeEpoch }` so `Promote` detects
                intervening disk writes via `priorClaim > bootClaim || interveningClaimed`, while normalizing custom
                `Store` adapters returning bare `ReadonlyMap<string, string>` -> `{ records, claim: 1, priorClaim:
                Number.MAX_SAFE_INTEGER, scopeEpoch: 0 }` and `{ records, claim }` -> defaulting `priorClaim =
                Number.MAX_SAFE_INTEGER` and `scopeEpoch = 0`); once a later build loaded, every `write` and `clear` of
                the earlier build is refused `fenced` and lands nothing, and any pending ticket fires `StoreLost` in the
                same step (`Bug 2B`: `Input.StoreLost()` runs FIRST!). `Store` also supports optional `loadReadOnly`
                (returning `{ records, claim, scopeEpoch }`, `OpenReadOnly`, reopening from `Suspended(_)`,
                `"readonly"` TX + `tx.commit()`, never bumping `claim` and never fencing `Owner`), `suspend`
                (`Suspended` without closing permanently), `verifyClaim` (reopening from `Suspended`), and `close`
                (`Closed` without disposing `Store` Layer). A `Closed` connection on a live Runtime refuses writes/
                clears `closed`, and reopens cleanly ONLY through `load`/`loadReadOnly` on cooperative `Promote`;
                eviction (`versionchange`) or scope/Runtime disposal enters terminal `Disposed`. A forget is one
                `clear`: every record of the scope removed in one atomic batch (`clearAll` increments `scopeEpoch + 1`
                beside `claim + 1`), with no load first, after which the clearing build's own writes are `fenced` and
                `TabMessage.ScopeCleared` notifies peers. Every readwrite batch asks strict durability and calls
                `tx.commit()`, verifying `counts.succeeded === counts.made`; dirty state flushes synchronously on
                `visibilitychange: hidden` before `pagehide` (`Safari D2`). Where `navigator.locks` is unavailable
                (Android WebView / lockless / `Fake.locks.absent()`), a visible opener probes `TabChannel.WhoIsOwner` /
                `ClaimAttempt` (`50 ms` wait, deterministic `(createdAt, tabId)` order): if a live `OwnerAlive` arrives,
                it stays `Second` (posting `RequestYield` if focused) rather than fencing the foreground `Owner`. Batch
                pipelining rules (head + at most one waiting batch carrying earlier marks, `pagehide` behind flying)
                hold; `afterRefusal` never skips backoff on `"quota"` or `"failed"` (`Bug 2A`), and `close(forget:
                true)` clears retries while answering already-landed `deferredAnswers` honestly.

    R17  A Story page freezes, focuses, bfcache-hides, resumes, and is addressed by name
        source  @plan.Testing.O6, @plan.Testing.O7, @proposal.multitab-coherent-handover.
        must    A tab freezes only while Hidden; `freeze` and `hide({ persisted: true })` call `driver.purgeCaptures()`
                (clearing `driver.asked` AND stripping queued `Input.Capture`s from `inbox`), cancel
                `Edge.waitingCaptures` / `capture#*` tasks, transition active `Edge` -> `Suspended` first (folding
                uncaptured `Out.flying` entries and `marked` flags back into `waiting`), call `Store.suspend()` (even
                in `Second` holding `OpenReadOnly`!), close `TabChannel`, abort queued lock watchers, release
                `ScopeLock`, and issue zero new IDB batches inside `bfcache` `pagehide(persisted=true)` (`Safari 12/12`
                bug). `show({ persisted: true })` /
                `Pageshow(persisted=true)` reloads (`location.reload()` in browser) when `wasOwner: true`, whereas
                `Second` (`wasOwner: false`) stays alive and refreshes via `Store.loadReadOnly()` + `TabChannel`
                `WhoIsOwner`/`SyncRequest`, detecting any clear-then-recreate via `diskScopeEpoch !== bootScopeEpoch`,
                marking placed answers `Marked("resume")`, preserving tab-local `persist: false` state -> `Second` (and
                evaluating promotion cleanly if `!hidden()` & lock free!). On Chrome `resume`: while `hidden()` (`I42`),
                ex-`Owner` uses `Store.loadReadOnly()` without `ScopeLock` — iff `!fenced && diskClaim === claim &&
                edge.flying.length === 0 && edge.waiting.isNone() && edge.deferredAnswers.length === 0 &&
                inFlightPersistedWrites === 0 && inFlightSharedDomainWrites === 0`, calls `Input.StepDownSecond()`,
                calls non-terminal `Edge.pauseAndDrain()` (`Suspended -> Inactive`, preserving future `Promote`), and
                calls `Store.close()`; otherwise (mismatch, unsaved `waiting`/`flying`, unresolved `deferredAnswers`,
                or active wire write while `hidden()`), emits `Input.StoreLost()` FIRST, then `Edge.close()` +
                `Store.close()` -> terminal `Fenced`; once `!hidden()` (`Visible`), acquires `ScopeLock` (fencing on
                `Busy`) + `verifyClaim`, marks placed answers `Marked("resume")`, and reopens streams if still `Owner`,
                else `Fenced`. A tab is `Tab(name)` (`Tab("main")` default). `hide`, `show`, `focus`, `reload`,
                `freeze`, `resume`, `closeTab`, `Fake.locks.{lose,silentLose,reject,absent}`,
                `Fake.storage.failComplete`, and `claimPersistence(tab?, options?)` extend Stories; `openTab` / `inTab`
                keep isolation cleanly.

    R18  Words made before ready keep their order
        source  @plan.Runtime.O2, @plan.Persistence.O5, @plan.React.O2.
        must    Before ready succeeds, every pre-attach handle's attach and send goes into the Runtime's one boot
                queue, in the order made, across every handle of that Runtime; a local handle's props before attach
                stay one replaceable patch that its attach entry carries as creation's props (React O2).
                A Story's actor words on a tab whose open is still booting are that page's pre-attach words,
                each owned by its actor: a detach takes back a still-queued ensure, as an unmount does, and
                props and a disposal follow their actor's earlier words.
                `ensureActor` and `createActor` still reject RuntimeNotReady. When ready succeeds the queue is
                drained once: every entry is offered to the driver, in order, in one synchronous pass after the Boot
                step installed the restored identities and their owed rows and before ready's waiters resume, so a
                restored ending runs before a queued send and a word made later waits behind the last queued one.
                The send table then decides each send as it decides any (a restore, a grace, a drop). A storage read 
                that failed boots without persistence and still
                drains: StorageFailure is reported before the first queued word runs, and a queued send's commit of
                a persisted identity ends `NotSent { NoPersistence }`. An attach the drain refuses raises to its
                owner, as an attach after ready does, and drops its handle's later entries. A shared handle that
                unmounted before the drain leaves its sends in the queue, and each goes through the send table, so
                it restores, delivers or drops with `SendTargetAbsent` evidence, never silently; a local handle's
                entries go with it, since its actor never existed. When ready fails, or disposal starts before ready
                succeeded, the queue is dropped whole: nothing in it runs and nothing is written, and a later word
                gets the life table's answer. A death (a reload, a close, a `pagehide` the page does not come back
                from, and the reload a persisted page makes on `pageshow` with persisted) drops the queue with the
                page: a queued word never committed, so no Attempt or ending exists for it, and the next boot runs
                none of it. A hide, a freeze and a resume keep the queue. The queue holds what the page's words made; 
                the boot's load
                follows `storageSilent`, reported and then waited for.
                A queued word other than an attach that throws at the drain is confined to itself: it is
                reported as a host fault and every later word still runs, so none loses its ending. An
                attach that throws after its ensure took the use releases that use before it raises.
                [decided: agent builder 2026-11-28] Why: a throw that failed ready would drop every later
                word unanswered, and a use taken by a failed attach would never be released. Reverse: a
                throwing word fails ready and drops the queue.
                [decided: agent requirements 2026-11-28] Why: each React bridge buffered its own words and attached
                in effect order (children first), so a child's `Checkout` made after a parent's `AddLine` reached
                the cart first, a checkout of an empty cart. Reverse: per-handle buffers, attached in effect order.

    R19  A platform store's connection and transactions answer once, truthfully
        source  @plan.Persistence.O1, @plan.Persistence.O3, @plan.Persistence.O6.
        must    `layerIndexedDb({ database? })` and `layerMemory()` are the `Store` Layers Flow ships, both exported
                from `flow-state/persistence`, both meeting R16 and `storeContract`. `database` defaults to
                `flow-state/<app id>`; records sit under `[app, scope, key]`, so two apps given one `database` never
                see each other's records, and a release that changes `database` boots empty, leaving the old
                database unread. Each build holds one connection, by the table in `algorithm`, Store connection: it
                opens at the build's load, inside the boot's load task, so an open that another connection blocks
                is reported at `storageSilent` like any slow load and a disposal during it ends; an open that
                cannot complete (no IndexedDB, a version or open error) refuses the load `failed`, so the Runtime
                boots without persistence. A version change or deletion asked by another connection closes it at
                once, a transaction already started still taking its own answer; its Layer's scope closes it; a
                closed connection refuses every later call `closed`. Each load, batch and clear is one readwrite
                transaction with strict durability, committed as it is made and answered once, by the table in
                `algorithm`, Transaction: landed only when it completed and every request in it succeeded; a throw
                while its requests are made aborts it before the refusal, so no part of it lands; a completed
                transaction with a failed request (Safari D1) is refused `aborted`. A build answers its calls in the
                order it issued them, though completions may arrive out of order (Safari D6) and a call may fail
                before an earlier one completes: each answer waits for every earlier one. `layerMemory()` is one
                store per call: every build of that Layer value loads what earlier builds landed, a second call is
                another, empty store, and nothing outlives the process. Neither adapter reads a clock, retries or
                times out: the edge retries and the boot reports silence.
                [decided: agent requirements 2026-11-28] Why: a `closed` refusal closes the edge for good, and a
                completed transaction with a failed request names no lasting fault: `aborted` is retried, and a
                really closed connection says `closed` on the retry. Reverse: the failed request's own reason.
                [decided: agent requirements 2026-11-28] Why: the edge reads answers head first (`algorithm`, edge);
                with two batches out, a second batch's `closed`, thrown at once by a connection a version change
                closed, was read as the head's, so the head's acknowledged Attempt ended `NotSent` live while the
                head landed and the next boot restored it `unknown { Restored }`. Reverse: the edge pairs answers.
                [decided: agent requirements 2026-11-28] Why: the connection opened while the services Layer was
                built, outside the load task, so a blocked open hung ready with no report and held disposal (the
                acquire is uninterruptible). Reverse: open at build.

    R20  A lazy entry is adopted whole, once, by a call that holds its machine
        source  @plan.LazyFeatures.O1, @plan.LazyFeatures.O2, @plan.LazyFeatures.O3, @plan.Runtime.O4,
                @plan.Persistence.O4.
        must    `app({ id, machines })` takes `{ id, load, context? }` beside eager entries and no other field on
                it; `id` is checked against every other entry's id at construction, with no load
                (`DuplicateMachineId`). Per Runtime each lazy entry is `Inactive` or `Adopted(machine)` (S20):
                `Inactive` at construction and in every new Runtime, a reload's included; adoption is never saved.
                Outside hydration (@task.V3.T115) the Runtime never calls `load`; a loaded machine reaches a Runtime
                only through adoption, so a load that is slow, fails, or resolves after a reload, a `pagehide` death
                or a disposal changes no state of the Runtime it outlived (the life refuses the adoption).
                A holding call is one that holds the machine: `ensureActor(ref)`, `createActor(machine)`,
                `disposeActor(ref)`, a queued attach at the drain, a Story's `ensure`, `create` or `dispose`; a
                hydration load never adopts (@spec.Hydration.R11). Its closure is that machine with every lazy
                machine its entry's wiring and its ref's context overrides reach, transitively, not yet adopted.
                The call checks the closure as construction checks an app before anything changes: each machine is
                a Flow machine
                whose definition id is its entry's; an id already bound is bound to this same object; every service
                its contracts list is in the Runtime's services; and no context cycle, and no duplicate machine,
                operation (contract), domain, entity or resource id with what is already adopted; and the call's
                own word passes admission (its wiring: no `ContextCycle`, `MissingContextProvider` or
                `ConflictingActorRef`). The check runs in the
                calling stack, so its FlowError reaches that call even from a listener while the driver runs. A
                check that fails changes nothing: the call throws (`EntryMismatch` for an id or object mismatch,
                otherwise the code construction would give), every entry of the closure stays `Inactive`, its
                dormant groups keep their bytes, no actor exists, and a later holding call tries again. A check that
                passes binds S20 at once and offers one driver step, `Adopt`, which cannot fail: it adds the
                closure's compiled machines to the World, installs `dormantCache` `entity/*` and `answer/*` records
                (`EntityStore`), and then: if `world.ownership === "Second" | "Fenced" | "Disabled"`, applies
                `Source.SecondReadOnly` semantics over the dormant closure (installing entities/answers read-only and
                putting dormant `Held` claims into `remoteHeldKeys` + `uncertain: true` without joining `RecordQueue`,
                launching `ForcedRepair`, or emitting `Ended(Restored)`, deferring lane restore until `Promote`); else
                (`"Owner" | "SingleTab"`) calls `admit(Source.Adopt)` and `install` on the closure's dormant groups
                (Records), emitting `Incarnated` strictly before any restored `Ended`, promoting dormant claims into
                `RecordQueue` and `ForcedRepair`, and merging staged hydration entities/answers, all in one step, so
                no reader sees part of a closure; the call's own word runs next, and its ensure finds a woken
                identity live and only attaches. Holding an `Adopted` entry's own object again is
                no step. Disposing or forgetting every actor of an entry leaves it `Adopted`; forgetting the scope
                removes dormant keys with the rest.
                An eager entry's wiring that names a lazy machine holds it at construction: `app` checks that
                closure and refuses on failure, and the Runtime binds it at construction, before the `Boot` step
                admits, so its groups are admitted as loaded in the boot, providers beginning before consumers;
                `ready` never fails on it.
                **Held closures bind at construction** [decided: agent builder 2026-11-28]: the eager-held closure
                is bound when the Runtime is constructed, so the core's catalog holds it from the start. Why: the
                same order (bound before admission) with no catalog change inside `Boot`. Reverse: bind in `Boot`.
                **Adopted reads the core's catalog** [decided: agent builder 2026-11-28]: the call binds the
                machine in the host's catalog (the object an id is bound to); inspection shows `Adopted` once the
                queued `Adopt` step added the machine to the core's catalog, so I39 holds for every read. The
                call's own word is the next driver input it offers: with the driver idle, `Adopt` runs and
                publishes at once, so its listeners, and every word they make, run before the call's word; with
                the driver running, the word queues right behind `Adopt`. Why: a step skipped by a dying Runtime
                leaves no `Adopted` entry the core lacks. Reverse: the word inside the `Adopt` step.
                **Restored consumers of lazy providers** [decided: agent builder 2026-11-28]: a record whose saved
                wiring names a provider of an `Inactive` entry keeps that provider by its saved name (Records
                `admit`). The consumer restores and runs; that slot keeps its last selection and reports
                `MissingContextProvider` on its context source, never a silent empty read. The `Adopt` step
                rebinds every live consumer bound to a provider in its closure: it ensures the provider with the
                consumer's context use and owes the consumer one context update, which reads the provider and
                clears the report. Why: holding the consumer dormant instead would hold its owed endings, drop
                its sends, and start a waiting provider fresh through a chain; a reported slot loses no ending.
                Reverse: keep such a consumer dormant beside its provider.
                Reads never adopt: `getSnapshot`, `inspect(runtime)`, a Story checkpoint, a capture. A send never
                adopts and never creates: a send to an entry not `Adopted` drops with `SendTargetAbsent { NotAdopted
                }`, whether or not a dormant record exists; a send to an `Adopted` entry follows the send table
                (@spec.Actors.R16), restoring from its record. A call refused by the Runtime's life
                (`RuntimeNotReady`, a stopped or disposed Runtime) adopts nothing.
                A send made before ready waits in the boot queue (R18) and is judged at the drain, after the `Boot`
                step installed: a handle's own send follows its attach, which adopts first; a send of another owner
                queued before that attach drops `NotAdopted`. The adopted identities' restored endings run before
                any later word.
                **Adoption is a host step** [decided: agent requirements 2026-11-28]: a driver step beside `Boot`, not 
                a tenth
                `Change` (@spec.Changes.Q7). Why: the unit of lazy loading is an app entry and a fragment compiles
                with its host's definition, so no live incarnation ever reads "not adopted": a host is either
                inactive with its whole group `Dormant`, instances included, or adopted with every fragment
                compiled, and an eager consumer of a lazy provider has it bound in `Boot`, before it begins. A
                `Change` would have no incarnation to address and a pending flag nothing to ride. Reverse: a tenth
                `Change`, `Adopt { address }`, if fragments ever load apart from their host.
                **Adoption adds** [decided: agent requirements 2026-11-28]: `install` under `Source.Adopt` adds; it 
                does not replace
                (Records, `install`). Why: replacing each map with the closure's dropped every other restored, not
                yet started identity, so a cart restored at boot lost its held charge when billing was adopted.
                Reverse: one replace per map with the World's own entries merged in by the caller.
                **Check in the call** [decided: agent requirements 2026-11-28]: the check runs in the holding call and 
                binds S20 before the
                step. Why: a call made from a listener while the driver runs is queued, so a check inside the step
                would throw to the outer caller, and two queued calls holding two objects of one id would both pass.
                Reverse: check inside the step, with re-entrant holding calls refused.

    R21  Unopened features stay checked and visible
        source  @plan.LazyFeatures.O5, @plan.CommandLine.O5.
        must    `flow check` loads every lazy entry of each app it checks and checks the loaded app as one: a
                finding of a lazy machine, its own or a collision with another entry, is reported as an eager
                machine's would be. A load that rejects reports `EntryLoadFailed` naming the entry and the cause; a
                result that is not a Flow machine, or whose definition id is not the entry's, reports
                `EntryMismatch`; both fail the check. It warns when an eager entry's wiring names a ref of a lazy
                machine, which adopts it at readiness and so loads the split eagerly, and when `load` is not a
                literal `import()` optionally selecting an export. `inspect(runtime)` and every Story checkpoint
                show each lazy entry's S20 state (`lazyEntries`) and adopt nothing. `inspect(app)` and its
                `EntryLoadFailed` are @task.V3.T49's; the warning for an entity on a lazy `.byKey` loader is
                @task.V3.T171's.

    R22  A capture never saves a view whose provider is not saved
        source  @plan.Persistence.O3; @plan.Runtime.O5; @plan.Diagnostics.O2.
        must    A provider is durable when its machine is declared `persist: true`. While the World holds a persisted
                identity (live, or with its record still to write) whose wiring reaches, at any depth, a provider that
                is not durable, every capture writes nothing but removals: the store keeps the last complete
                capture, the other marks stay, and the capture's tickets are refused as any refused capture's (R6), so 
                a commit that needs its
                acknowledgement declines `NotSent { StorageFailure }` and is never sent. The capture reports
                `NonDurableContextProvider` naming every failing path (consumer identity, `context`, slot, then each
                provider up to the failing one) and the failing provider's identity: once when a set of failing paths
                first refuses, and again only when that set changes. Disposing the consumer (or forgetting it) lets the
                next capture write. A removal (a forgotten key, or the position of an identity with neither a live
                incarnation nor a kept record) is written even while another consumer still blocks, since a removal
                saves no view; kept back, a disposed actor's old record would restore at the next boot. A provider with 
                a
                bound consumer cannot be disposed (`BlockedByDependents`). A local or missing provider cannot be wired 
                (a ref names a shared actor;
                `MissingContextProvider` refuses at admission), so only a `persist: false` provider reaches this.
                **Durable means persisted, not written** [decided: agent requirements 2026-11-28]: a persisted provider
                whose own record is kept unread (`Kept(Newer)`, `Kept(Structure)`) is durable here. Why: that record
                already reports `RecordKept`, and counting it would stop every save of the scope after a rollback.
                Reverse: refuse while any provider in the graph runs unsaved.

    R23  An actor whose end stops live work is warned once
        source  @plan.Runtime.O3; @plan.Diagnostics.O2.
        must    When an actor ends at its grace and the end stops live work (a read whose request is out, a
                placement's included, which parks `failure { Interrupted }`, or an open stream session), the Runtime
                records the development warning `EndedWithWork` as evidence, naming the actor that ended first, the
                kind of work (`read` or `stream`) and the operation, once per machine and kind for the Runtime's life.
                A read whose ending is already queued is mail, served before the end, so it is not live work; one
                settled after the end step was stopped by it. No warning for an end that stops nothing out, for
                `disposeActor`, or for Runtime disposal. It decides nothing: the end runs as before.

    R24  Persistence ownership is inspectable, reactive in React, and rejects invalid persistence config
        source  @proposal.multitab-coherent-handover, @plan.Runtime.O7.
        must    **Reactive ownership status** [decided: agent design-lead 2026-12-01] Why: apps need live ownership
                control with zero accidental eviction. Reverse: write-once `secondTab` latch.
                `PersistenceStatus` (`"Persisted" | "SecondTabNoPersistence" | "OwnershipLost" | "NoPersistence"`)
                derives from `world.ownership` (removing the write-once `evidence-log.secondTab` latch) and surfaces via
                `runtime.persistenceStatus()`, `inspect(runtime)`, `subscribePersistence` internal port, and React
                `usePersistenceStatus()` + `useClaimPersistence()`, never importing inspect code
                (`@spec.Inspection.R15`). `runtime.claimPersistence(options?)` (`steal` defaults to `false`) returns
                `Effect<PersistenceStatus, StorageFailure>`: `steal: false` posts `RequestYield` and awaits cooperative
                handover (`"SecondTabNoPersistence"` if owner stays focused/busy or foreign reload grace applies),
                `steal: true` still refuses steal while `hidden()` (`@I42`, returning `"SecondTabNoPersistence"`), while
                awaiting `ready()` if `Inert`/`Booting` or settling `Claiming`/`SteppingDown`/`Frozen`, and both resolve
                `"OwnershipLost"` in `Fenced` and `"NoPersistence"` in `Disabled | Closing | Stopped | Disposed`
                (failing `StorageFailure` ONLY on IDB/lock I/O error, never on contention or fenced state). 
                `runtimeSetup` and internal
                `buildRuntime` reject `persistence` without `scope` (`InvalidConfiguration`). Custom `Store` adapters
                either omit optional methods (`host/store.ts` exempt from `no-optional-domain-properties` in root
                `vite.config.ts` — `Needs` on merge) or provide `Option` capabilities (omitted `loadReadOnly` /
                `suspend` / `verifyClaim` / `close` fall back safely without fencing).

    R25  Entity, answer, and entry snapshot reads track selector dependencies and stale deadlines in `O(affected)`
        source  @proposal.entity-store-rev3, @spec.Host.R2.
        must    **Selector-scoped dependency tracking** [decided: agent design-lead 2026-12-01] Why: `Entity.get`,
                `Domain.entry.get`, and `resource.get` execute inside `useView` selectors / `subscribe` reads rather
                than inside `snapshotIn`, so tracking at `snapshotIn` missed UI readers and `touchedAll = true` forced
                O(A) recomputations. Reverse: keep `touchedAll = true` or post-expiry stale drift.
                `tx.setEntityStore` keeps `EntityStoreState` nested in `world.entityStore` (`core/world.ts:605`, never
                setting `touchedAll = true`); steps collect `{ touchedEntities, touchedAnswers, touchedEntries }` on
                `Out`. Inside `publication.ts`, `outsideOf` (`host/snapshot.ts:511`) allocates a distinct outer snapshot
                object even when no `Flow.private` fields exist (avoiding `WeakMap` collision in
                `core/entity-snapshot.ts:25`), and `outside.entityReader` delegates through one runtime-wide published
                `{ world, at, cutSeq }` cell updated strictly inside `publish` step 3 ONLY AFTER
                `changed = Result.try(...)` succeeds (bumping `cutSeq` whenever `touchedEntities`, `touchedAnswers`,
                `touchedEntries`, or `expired` is non-empty so un-republished / newly mounted actors ALWAYS read latest
                committed state and defective compares NEVER advance `publishedCut`!), while `inside.entityReader`
                binds the exact `snapshotIn` world/cut. `entityReaderAt` records `(EntityKey, AnswerId, EntryKey,
                earliestStaleAt)` on actual read: inside React `useView` (`host/react-trace.ts#selectViewOnce`),
                `selectViewOnce` tracks & commits/stages read deps inside `try ... finally` even when the selector 
                throws
                (while `withFreshWrapper` rotates outer `Snapshot` so `S23` `selectorFailures` re-evaluates cleanly on
                entity landing!); initial render stages `{ deps, renderCutVersion: publishedCut.cutSeq }` into a
                hook-local ref committed into `SnapshotDeps` (`S27`) keyed per subscription instance `subId` only when
                `useSyncExternalStore`'s `subscribe` mounts (`StrictMode` discarded renders never leak deps/timers!) —
                comparing **`clock.now()`** against staged `At(t)` (`earliestStaleAt <= currentNow`) AND checking
                `publishedCut.cutSeq !== staged.renderCutVersion` to set `mustRecheckSelected = true`
                (`useSyncExternalStore`'s post-`subscribe` `getSelected()` bypasses stale cache & recomputes fresh
                cleanly!), and **ALWAYS** arming `scheduleStaleTimer` on `subscribe` mount whenever `At(t > currentNow)`
                exists (even when `!mustRecheckSelected`)! Every subsequent active client `getSelected()` completion
                synchronously and idempotently commits updated `SnapshotDeps[subId]` + `scheduleStaleTimer` for newly
                discovered `At(t > now)` deadlines (so `slicesEqual` bailouts that skip React re-render and
                `useLayoutEffect` STILL keep deps and stale timers up to date!), keeping `getServerSelected()`
                non-tracking and tearing down on `subscribe` unmount + `final`/`finalFromMemo`; for non-React 
                `actor.subscribe` / `getSnapshot()` reads, each active
                subscription token `subId` initializes unprimed and locks into `Tracked` vs `NoEntityReads` on first
                read inside `withActiveSub(sub.id, tell)` (or on first entity/answer/entry publish while unprimed),
                cleaned up on unsubscribe and on `final`/`finalFromMemo` (where `staleTimer` is also cancelled!).
                `publication.ts` evaluates `pending.touched` union `depsFor(touchedEntities, touchedAnswers,
                touchedEntries)` union `placingActors` union `expiredActors(now)` (woken by `staleTimer` submitting
                `Input.StaleTick` -> slice end publish), preserves `reuse()` structural sharing for unchanged fields,
                allocates a fresh outer `Snapshot` wrapper when `entityInvalidated`, and passes `PublicationDrift`.

open
    Q1  Nothing is built, and the package sequences of `tests` are not written. The executable model checked the tables 
        of the first revision; the revised ones (several flying batches, the hidden retry, the quiet capture,
        matched `expectBroken`, the edge's three changed cells) were re-run only for the edge.
        outcome  The model of the three tables is kept in the package's tests as plain functions and re-run on every
                 table edit; each check is written when its slice is built. All coverage stays open_by until then.

    Q2  The React spike (renders per publication, Strict Mode, transitions) is not run: no binding exists. Which 
        version one render reads across actors (one external store over the version, or per actor) is not chosen.
        outcome  Blocks acceptance of the React cost claim (`realization`, Cost); owned by @task.V3.T111.

    Q3  Whether the `pagehide` fork's first slice creates the IndexedDB transaction before freeze.
        outcome  A browser-tier check only (@task.V3.T27).

    Q4  Publication liveness under unbounded input: if inputs outpace the drain, mail stays owed and nothing publishes.
        outcome  Accepted as overload; no bound designed.

    Q5  A snapshot input added outside the table in `model` (Snapshot inputs) is caught only by `PublicationDrift` in 
        Story runs.
        outcome  Stated; `Changes` owns the writers.

    Q6  The public event a view sends for `refetch`, and how a view addresses a fragment's public event 
        (`Mail.Event.at`), have no full design. Blocks build for @task.V3.T122.
        outcome  Owned here, the one home: the fragment address is `EventOf<D>`'s `{ slot, key }` (Offers); the
                 `refetch` event is designed here before @task.V3.T122 builds.

    Q7  Generated runs and `quieting` with several tabs (per-tab views, whether samples draw tabs).
        outcome  Generated runs draw up to four tabs [decided: user 2026-11-25] (on @task.V3.T112). Why: three
                 and four tabs are the cases the lock and the fence exist for. Reverse: single-tab runs.

    Q8  The mutation generator for `Records`' alphabet is one world word, `Fake.storage.mutate(kind)`; its applier and 
        the sweep are @task.V3.T112's.
        outcome  Owned there; the alphabet is `Records`'.

    Q9  The reach flags `cancelsAcknowledging`, `retainsUnknown` (`fixtures/manifest.ts:13-14`) and the exported names 
        of the Story helper types have no row in this Spec.
        outcome  Added to @task.V3.T97's work; minor.

    Q10  The edge keeps `Out.waiting` and `Out.at` as `Option`s under I20; the lifecycle is not fully a tagged union.
        outcome  A stated trade; the invariant is model-checked, not typed.

    Q11  The hide drain blocks the page for the owed chain's length; no measure of a long chain at `pagehide`.
        outcome  Bench, browser tier.

    Q12  The calls on this design are listed in the companion (its section 6) with their traces.
        outcome  **Internal rules** [decided: agent orchestrator 2026-11-22] internal rules, as this Spec states them: 
                 a publication is
                 a slice that leaves no mail owed; `Out.touched` and `lifeChanged` in the core; a `Later` mark during
                 backoff waits; the binding's props before attach are creation's; a capture reads only a world with
                 no mail; a hide issues behind a flying batch; a hung store holds disposal until its bound. Why: each
                 B fails its trace in the companion (a stale render at 100 of 150; lost follow-ups on reload; METHOD
                 lost under both fates). Reverse: the companion's B for that item.
                 **User's calls** [decided: user 2026-11-22] the user's calls, all as recommended (A): the run rules 
                 module (`Types`
                 Q5), emits once per publishing slice (R3), the `pagehide`-first reload and the `inflight` word,
                 every seed running in `propertyTest`, the verdict record, and matched `expectBroken`. Why: the
                 reasoning in the companion. Reverse: the companion's B for that item.

    Q13  Rules read private memory, which the public `Published` snapshot hides, and are judged after the run:
        `verdictOf` must read the run's internal incarnation records, not the public face. Unverified.
        outcome  Verified in @task.V3.T114's first slice; if the evidence lacks a record a rule reads, `storyCompiled`
                 **asks the step for it.** [decided: agent writer 2026-11-22] Why: the live judge saw the incarnation
                 directly and the evidence-only judge does not (@proposal.external-rules). Reverse: judge live.

model
    Publication = the host's one act of telling readers: compare each touched actor's new snapshot against the last
        published one, write the memo, tell the listeners, deliver the emits. One per slice that leaves no mail owed.

    Slice = one `run()` of the driver: it drains the inbox, including every input queued while it runs (a call that
        settles synchronously, a listener's send). `Serve`, timers, answers and clicks arrive in later tasks and start
        new slices. "Mail owed" is `world.mail.size > 0` in any life, not `owesServe` (false outside `Open`, so a
        `Booting`, `Inert`, `Failed` or `Disposing` world with mail would otherwise publish).

    Quiescent = a world with no mail, obtained only through `quiescent(world, at)`. `publish` and `Capture` take one.

    Tab = a page of a Story with its own Runtime over the Story's one world (store, fake servers, time, locks);
        `TabLife = Shown | Hidden | Frozen | Dying | Gone`, with an open number.

    Death = the one occasion on which a tab ends. Its Dying window is the synchronous run of the hide listeners plus
        microtask settlement of any interrupted calls' cleanup fibers (`pagehide` best-effort reporting under
        @spec.Actors.R23), with no clock advance and no later `Serve`, timer or answer task running, as a frozen page
        runs none. [decided: agent build lead 2026-11-26] Why: async cleanups interrupted by `pagehide` report to
        `host.report` before the tab goes `Gone` without opening the door to clock advances or new work. Reverse:
        drop async `pagehide` cleanups in `die()`.

    Fate = the word a death gives every batch of that open still `Held`: `abort` (records unchanged, the page is
        never answered; the Safari measurement, `prototypes/safari/RESULTS.md` items 2 and 4: 0 of 12 and 0 of 6
        landed) or `land` (the batch applied in order, the page never hears it; Chrome).

    Verdict = a record of four independent facts, not a tagged union: `broken` (checked rules only, sorted by step;
        the first is primary), `neverBroke`, `unfinished`, `inconclusive`. A run can be unfinished and have broken a
        rule before the limit, and both are reported. `passed` is derived: all four empty. A script fault is not a
        Verdict.

    StoryCompiled = the one function every Story route starts through (`src/host/testing/`): `Story.app`,
        `Story.machine`, `Story.fragment`, generated runs, the reload and pair sweeps and `propertyTest`. It walks
        every value the run can hold (the app's machines, the Story's subject, every placed fragment at any depth),
        refuses two values of one id with different rules (`RulesDiffer`), proves each ruled value's `terminals` once
        (memoised per value; a `TerminalLeft` fails the verdict as a `Broken` of the tooling rule `TerminalLeft`), and
        records the run's rule sets and its values with no rules on the `StoryRun`. `verdictOf` judges those sets over
        the evidence after the run. (@proposal.external-rules)
        **Terminal proof** [decided: user 2026-11-22] Terminals are proved at Story start. Why: a terminal of a value 
            only a test runs is
        otherwise never proved. Reverse: the Runtime's judge.
        **One route** [decided: agent specs lead 2026-11-22] The one route and `RulesDiffer`. Why: one route, so no 
            Story skips the
        rules, and two rule sets under one id would make the verdict depend on the walk's order. Reverse: each
        constructor walks for itself; the last value wins.

    RuleSources = tooling rules (`UnusedWireRule`, `CleanupLeft`, `PromisePending`, `PublicationDrift`, `RuleThrew`,
        `TerminalLeft`; named in
        `testing/verdict.ts`, judged by `verdictOf` over the run); project run rules (pure `runRules` list that
        `fixtures/rules.ts` exports and Stories import, no test-runner import; judged by `verdictOf`
        over the run and its `RunIndex`); machine rules (the `.rules(build)` of the values the run holds; judged by
        `verdictOf` over the run's evidence, after the run, in Stories only, the user's 2026-11-22 Story-only judging).
        **Rules module** [decided: agent specs lead 2026-11-22] The rules module as the one list. Why: both the config 
            and `Story.app`
        import it. Reverse: run rules on the app.
        Superseded by the user's 2026-11-22 decision (@proposal.external-rules): machine rules "(the body,
        `Compiled.rules`; judged by the Runtime's judge, live, and read as `RuleBroken`)".

    StateInventory = Each state has one owner and one writer.
        S1  Publication: `Published = { version: Version; at: number }`. Owner `host/publication.ts` `publish`.
            Readers handles, binding, Stories, inspection. Not saved.
        S2  Snapshot memo: `Map<ActorKey, { inside: Snapshot; outside: Snapshot }>`. Owner `publish`. Readers
            `getSnapshot` (outside), `read(ref)` and inspection (inside). Not saved.
        S3  Unpublished: `Unpublished`. Owner the driver's `drain`. Reader `publish` (empties it). Not saved.
        S4  Publication life: `Open | Final`. Owners `publish`, `stop`. Readers `subscribe`, `publish`. Not saved.
        S5  Snapshot listeners: `Map<ActorKey, Set<() => void>>`. Owner `subscribe` and its unsubscribe. Reader
            `publish`. Not saved.
        S6  Emit listeners: sets per actor. Owner `host/emits.ts`. Reader `emits.deliver`. Not saved.
        S7  Edge phase: `EdgePhase` (`Inactive | Quiet | Marked | Out | Backoff | Suspended | Closed`), holding its
            pending inside the phase (`Suspended` retains `deferredAnswers` and `needsRetryFlush`). Owner
            `host/edge.ts` `transition`. Readers `settled`, inspection, `OwnershipCoordinator`. Not saved.
        S8  (cut) The judge's last incarnations, `Map<ActorKey, Incarnation>`, owner `host/judge.ts`. Superseded by the
            user's 2026-11-22 decision (@proposal.external-rules): `verdictOf` folds the run's evidence with a local
            `last`, so no state outlives the pass.
        S9  Tab, per Story tab: `TabLife` with its open number and `focused: boolean`. Owner `testing/run.ts` `tabs`.
            Readers the fake store, servers, locks, handover tests. Not saved.
        S10 Batch, per fake store write: `Held | Landed | Refused | Aborted | Unheard`. Owner `platform/memory.ts`
            via the fake. Readers `left`, rules, `inflight`. Saved: the records it landed.
        S11 Lock, per app and scope: `Free | Held(tab, open, queue)` in the fake `Locks`. Owner the fake `Locks`. Reader
            Runtime boot and `OwnershipCoordinator`. Not saved.
        S12 Sweep run phase: `CellRun`. Owner `testing/sweep.ts` `tryCell`. Reader `cellOf`. Not saved.
        S13 Draw cursor: `{ position; left; queue; waiting: Option<Wait> }`. Owner `testing/generate.ts` `sourceOf`.
            Reader the generated Story. Not saved (the Story text is).
        S14 Fake world counters: per endpoint call count, per store batch index. Owner `testing/fake.ts`, where
            `log.push` is. Readers the generator, rules, `View`. Not saved.
        S15 A run's rule sets and its values with no rules, on the `StoryRun`: Owner `storyCompiled`. Readers
            `verdictOf`, `ruleCoverage` (exported from `flow-state/testing`, the Story route's package export).
            Not saved.
        S16 Proved terminals, per ruled value: a memo. Owner `storyCompiled`. Reader `storyCompiled`. Not saved.
        S17 Boot queue, per Runtime: `Gathering(entries) | Drained | Dropped`, entries `Attach | Send` in arrival
            order (a local handle's props are one patch on its bridge, which its attach carries). Owner `boot-queue.ts`,
            one per Runtime in its internals, written by the React bridges and a booting tab's Story words. Reader
            its drain. Not saved.
        S18 Store connection, per store build: `Unopened | Opening(waitKind, priorSuspended) | OpenReadOnly(claim) |
            OpenOwner(claim) | Suspended(claim: Option<number>, wasOwner: boolean) | Unavailable | Closed | Disposed`.
            Owner `platform/indexeddb.ts` (all eight), `platform/memory.ts` (`Unopened`, `OpenReadOnly`, `OpenOwner`,
            `Suspended`, `Closed`, `Disposed`; starts `Unopened` with zero `Unavailable`). Readers `load`,
            `loadReadOnly`, `suspend`, `verifyClaim`, `write`, `clear`, `close` (`Closed` reopens on clean `Promote`;
            `Disposed` is terminal). Not saved.
        S19 Transaction, per IndexedDB load, batch or clear: `Making | Committed | Answered`. Owner
            `platform/indexeddb.ts` `transact`. Reader the call's fiber. Not saved.
        S20 Lazy entry, per lazy entry per Runtime: `Inactive | Adopted(machine)`. Owner the Runtime's entry table
            (`host/entries.ts`), which binds the machine object to its id, written only at construction (a closure
            eager wiring holds) and by a holding call whose check passed, by the table in `algorithm`, Lazy entry;
            `Adopted` is read from the core's catalog of compiled machines, which the `Adopt` step that call
            offers fills, and which holds an eager-held closure from construction. Readers the send table
            (`NotAdopted`, from the World's catalog), admission (`admit` treats an `Adopted` machine as loaded),
            `inspect(runtime)`, hydration's transfer (@task.V3.T115). Not saved: every Runtime starts `Inactive`.
        S21 React bridge attach, per `useActor` or ensuring `useActorByRef` handle: `Unattached(previous) | Queued |
            Attached(live) | Ended(live, last)`. Owner `react-bridge.ts` `bridgeAttach`, written by mount, the
            drain, unmount and the publication that shows the attached actor gone (`watchLive`); no read writes
            it. A mounted shared bridge that ends ensures afresh; a local stays `Ended`, read as its last
            snapshot. Beside it, per local handle, the props base: the last props a committed render passed.
            Not saved.
        S22 Emits owed to a commit, per `useOnEmit`: a queue of emits stamped with the publication version that
            delivered them, from the hook's commit until unmount or disposal. Owner `react.ts` `commitEmits`;
            flushed by each commit of a render whose version is at or after a stamp. Not saved.
        S23 Selector failures, per snapshot object: the error each selector threw over it, in a WeakMap
            collected with the snapshot. Owner `react.ts` `selectOnce`. Not saved.
        S24 `useNow` tick, per mounted hook: a task of the Runtime's work sleeping `every` on the Runtime
            Clock. Owner `react.ts` `ticksOn`; stopped by unmount or disposal. Not saved.
            **One attach phase per bridge** [decided: agent builder 2026-11-29] Why: the bridges kept their attach 
                phase in an Option reconciled
            inside reads beside an enum (two sources of truth), and emits, failures and time had no owner.
            Reverse: per-read reconciliation of `attached`.
        S25 Ownership phase (`host/ownership.ts`), per persisted Runtime: `Disabled | Claiming(storeLoadStarted,
            hiddenDuringLoad, lockLostDuringLoad, frozenDuringLoad, disposedDuringLoad, pendingBootError,
            latestForeignClaim, foreignClaimDuringLoad, pendingResumeKind, peerRequestedYield) | Owner(claim, lock,
            scopeEpoch, focused, yieldPending, peerRequestedYield) | Second(bootClaim, latestClaim,
            interveningClaimed, bootScopeEpoch, scopeClearedPending, promoting, promoteGen, promotingLoadStarted,
            abortedBy, claimDuringPromote, lockLostDuringPromote, peerRequestedYield) | SteppingDown(storeClosed,
            reclaim, scopeClearedPending, bootScopeEpoch, claim, lockGen) | Frozen(wasOwner, claim, fenced, scopeEpoch,
            pendingBoot, pendingBootError, pendingBootRecords, pendingPromoteAwait, pendingPromoteLoad, bootClaim,
            interveningClaimed, scopeClearedPending, verifyingClaim, verifyInterrupted, pendingResumeKind) | Fenced |
            Closing(forgetRequested, lockReleased)`. Owner `OwnershipCoordinator` (`host/ownership.ts`). Drives
            `world.ownership` and `subscribePersistence`. Not saved.
        S26 Cross-tab coordination channel (`host/tab-channel.ts`), per `(app, scope)`: `Open(BroadcastChannel) |
            Closed`. Owner `TabChannel` (`host/tab-channel.ts`). Delivers claim-scoped `Claimed({ tabId, claim })`,
            `RequestYield`, `YieldDeclined({ claim })`, `OwnerReleased`, `WhoIsOwner`, `OwnerAlive`,
            `ClaimAttempt(tabId, createdAt, hasInFlightLoad, promoting)`, `BatchLanded`, `ReadObserved`,
            `AnswerInvalidated`, `WorkAdvisory`, `SyncRequest`, `SyncResponse`, `ScopeCleared({ claim, scopeEpoch })`.
            Closed synchronously on `freeze` / `pagehide`. Not saved.
        S27 Snapshot dependency index & published cut (`host/publication.ts`): published `{ world, at, cutSeq }` cell
            updated strictly inside `publish` step 3 ONLY AFTER `changed = Result.try(...)` succeeds (bumping `cutSeq` 
                on
            entity/answer/entry/expiry changes; `outside.entityReader` delegates here through distinct `outsideOf`
            wrappers so `WeakMap` never aliases `inside`, ensuring un-republished / newly mounted readers see current
            truth while defective compares never publish), plus active consumer entries (`useView` tracks deps inside
            `selectViewOnce` `try ... finally` even on throw, stages `{ deps, renderCutVersion: publishedCut.cutSeq }`
            until `subscribe` attaches — flagging `mustRecheckSelected = true` when `cutSeq` drifted OR
            `clock.now()` passes staged `At(t)` AND always arming `scheduleStaleTimer` for `At(t > clock.now())` —
            and synchronously commits `SnapshotDeps[subId]` + `scheduleStaleTimer` on every active client 
                `getSelected()`
            completion, even across `slicesEqual` bailouts that skip `useLayoutEffect`!; imperative
            `subscribe`/`getSnapshot` tokens initialize unprimed and bind per active subscription `subId`, cleaned up on
            unsubscribe and on `final`/`finalFromMemo`) holding `{ entities, answers, entries, earliestStaleAt }` +
            min-heap of `At(t > now)` deadlines woken by `staleTimer` (`Input.StaleTick`). Owner `publication.ts`
            (`host/publication.ts`). Not saved.
        Not state: `PersistenceStatus` (`@R24`, derived from `world.ownership`), the verdict (derived from the finished
        run), the outcome table, `left` (a read of S9 to S11 and the Owners at the end), the Model and the `Turn`
        (`Changes`').

    CallbackInputs = No callback here reads a clock directly; `Published.at` is the slice's `env.now`, the time every
        snapshot of that version was derived at (`Operations`' overdue and age views read it through the core).
        a snapshot listener (`subscribe`): none; it reads `getSnapshot()`, the memo of the version it was told about
        `getSnapshot`: none; returns `Option<Snapshot<D, "outside">>` from S2, never from the world
        an emit listener (`onEmit`): `(payload, { key, keys })` for a fragment emit, `(payload)` at the root;
            `version` to the binding only
        an invariant rule's `check`: `{ state, memory, props, operations, schedules }` on a machine (or without
            `props` on a subroutine, `{ memory, operations, schedules }` on a trait), including `Flow.private`
            fields for rules, read by `verdictOf` from the run's trace evidence [only a machine turns `before` also
            reads `context`]
        a turns rule's `check`: `{ event, before, after }` for `turn({ on, check })` or `{ before, after }` for a bare
            turns callback: the `Turn`'s trigger, decoded, with previous and current memory (`Flow.private` included)
        a project run rule's `broken`: the finished `StoryRun` and its `RunIndex` (by actor, by kind, built once)
        a fixture server handler: the decoded request; the fake clock's `now` through Effect `Clock` only
        `useView`'s selector: the memo snapshot

    Types = Existing/new/changed are marked.
        // src/host/publication.ts (CHANGED: adds S27 SnapshotDeps + publishedCut). Version: branded; Quiescent: only 
            the drain's end makes one.
        export type Version = number & Brand.Brand<"Version">
        export type Published = { readonly version: Version; readonly at: number }
        declare const quiescent: unique symbol                 // module-private: no other file can build one
        export type Quiescent = { readonly [quiescent]: true; readonly world: World; readonly at: number }
        // quiescent(world, at): Option<Quiescent>  -- the only door: none while world.mail.size > 0, in every life
        export type Unpublished = {
            readonly touched: ReadonlySet<ActorKey>; readonly touchedEntities: ReadonlySet<EntityKey>
            readonly touchedAnswers: ReadonlySet<AnswerId>; readonly touchedEntries: ReadonlySet<EntryKey>
            readonly emitted: ReadonlyArray<Emit>; readonly finished: ReadonlyArray<ActorKey>
            readonly all: boolean
        }
        type PublicationLife = Data.TaggedEnum<{ Open: {}; Final: {} }> // EXISTING (`host/publication.ts:54`)
        // publish(q: Quiescent, p: Unpublished): Published  -- the only writer of S1, S2, S4
        // final(q: Quiescent, p: Unpublished): Published    -- stop and dispose; compares every memo entry
        // finalFromMemo(lifecycle): Published               -- stop, when the world owes mail

        // src/core/tx.ts:43-48 (CHANGED: already holds `touched`; gains `lifeChanged`, entity/answer/entry deltas, 
            `emitted`/`finished`)
        export type Out = {
            world; evidence; commands; readonly touched: ReadonlySet<ActorKey>; readonly lifeChanged: boolean
            readonly touchedEntities: ReadonlySet<EntityKey>; readonly touchedAnswers: ReadonlySet<AnswerId>
            readonly touchedEntries: ReadonlySet<EntryKey>; readonly emitted: ReadonlyArray<Emit>
            readonly finished: ReadonlyArray<ActorKey>
        }

        // src/host/edge.ts & edge-table.ts:8-23 (CHANGED: adds Inactive & Suspended; Closed terminal on Fenced/Dispose)
        export type Waiting = {                            // never empty: a mark, a ticket id or keys to retry
            readonly marked: boolean; readonly tickets: ReadonlyArray<string>; readonly again: ReadonlyArray<string>
        }
        export type EdgePhase = Data.TaggedEnum<{
            Inactive: {}                                   // Second tab: accepts nothing, ready for Promote -> Quiet
            Quiet: {}
            Marked: { readonly at: number; readonly waiting: Waiting }            // `at` is the one due time
            Out: { readonly flying: ReadonlyArray<Carried>; readonly waiting: Option.Option<Waiting>
                readonly at: Option.Option<number>; readonly hiddenRetried: boolean; readonly yieldRetried: boolean }
            Backoff: { readonly until: number; readonly waiting: Waiting; readonly hiddenRetried: boolean
                readonly yieldRetried: boolean }
            Suspended: {                                   // freeze / bfcache: defers answers until Resume
                readonly waiting: Option.Option<Waiting>; readonly flying: ReadonlyArray<Carried>;
                readonly hiddenRetried: boolean; readonly yieldRetried: boolean;
                readonly deferredAnswers: ReadonlyArray<readonly [string, boolean]>; readonly needsRetryFlush: boolean;
            }
            Closed: {}
        }>
        export type Carried = {
            readonly tickets: ReadonlyArray<string>; readonly marks: ReadonlyArray<string>
            readonly captured?: boolean; readonly marked?: boolean
        } // `captured?` existing (`edge-table.ts:22`); `marked?` NEW (preserves marked flag for uncaptured Suspend 
            fold)

        // src/react/index.ts (NEW multi-tab hooks, provider-bound with zero inspect leak)
        // export const usePersistenceStatus: () => PersistenceStatus
        // export const useClaimPersistence: () => (options?: PersistenceClaimOptions) => Promise<PersistenceStatus>

        // src/host/trace-steps.ts:16-61 & fake.ts (CHANGED: multi-tab `Tab<T>` widens `Tab`, focus, hidden openTab,
        // lock/storage fault words)
        export type Tab<T extends string = "main"> = { readonly name: T; readonly open: number }
        export type Inflight = "abort" | "land"
        // Story/Fake additions: openTab(tab, { hidden? }), closeTab(tab), focus(tab), hide(tab?, { persisted? }),
        // show(tab?, { persisted? }), freeze(tab?), resume(tab?), claimPersistence(tab?, { steal? }),
        // Fake.locks.{ silentLose(tab?), reject(tab?), absent() }, Fake.storage.failComplete().

        // src/host/testing/verdict.ts (EXISTING). R: the union of rule ids, typed from the run rules' literals and
        // the rule tokens of the values (`<definition id>.<Name>`).
        export type Broken<R extends string = string> = {
            readonly rule: R; readonly step: number; readonly tab: TabOpen
            readonly at: string
            readonly evidence: ReadonlyArray<TraceRecord>; readonly summary: string
        }
        export type Switch<R extends string> = {
            readonly expectBroken: ReadonlyArray<Expect<R>>; readonly off: ReadonlyArray<R>
        }
        // Story `.rules({ expectBroken?, off? })` takes `RuleToken` (`Branded<"rule">`, unwrapping `["~rule"]`)
        // or a switchable tooling rule (`"UnusedWireRule" | "CleanupLeft" | "PromisePending" | "PublicationDrift"`,
        // or `off: "all"`).
        export type Verdict<R extends string> = {
            readonly broken: ReadonlyArray<Broken<R>>      // checked rules only, sorted by step; [0] is primary
            readonly neverBroke: ReadonlyArray<R>          // expectBroken rules with no match, on a finished run
            readonly unfinished: Option.Option<"Turns" | "Settle">
            readonly inconclusive: Option.Option<Horizon>  // generated runs only
        }
        export type Rule<R extends string> = {
            readonly rule: R; readonly broken: (run: StoryRun, index: RunIndex) => ReadonlyArray<Broken<R>>
        }
        // passed(v) = all four empty. A script fault is not a Verdict: run() rejects StoryScriptFault.
        export type Expect<R extends string> = {           // an expected break, matched, not any break of R
            readonly rule: R; readonly step?: number; readonly actor?: ActorRef; readonly where?: (b: Broken<R>) => 
                boolean
        }
        // Errors: StoryScriptFault (testing/steps.ts:38) is existing; StoryTurnLimit folds into NEW
        // StoryFailed { verdict, run } with verdict.unfinished, keeping its evidence in run.

    SnapshotInputs = `snapshotIn` reads these sources; each is written only through `tx.draft`/`put`/`drop` or a named
        tx function, and the tx marks the reading actor in the same function, as `dirty` is marked today.
        `incarnations`: key is the actor key. Marked by every incarnation write (today's `dirty`).
        `records`, `quarantined`, `ended`: actor key, or record key to its actor. Marked by `put`/`drop` on those
            fields.
        `lanes`, `lanesOfActor`: lane to its owning actor. Marked by every lane write (today's `moved`).
        timers (the schedules view): the incarnation's timers. Marked by an incarnation write.
        issues: the incarnation's outcomes. Marked by an incarnation write.
        context values: the consumer's incarnation (`live.context`). Marked by the consumer's incarnation write (the
            wave).
        `life`: every actor. Marked by `setLife`: `lifeChanged`.
        `put`/`drop` take the field; a field in this list cannot be written through them without a key-to-actor
        function (a typed map `SnapshotField -> (key) => ActorKey`), so a new writer of a snapshot source marks by
        construction. A field outside the list is not a snapshot input (`PublicationDrift` checks the list).

    PublicFaces = `EvidenceOf<D>` (`Types`): the public `Published` is `{ actor; version; why; snapshot:
        Snapshot<D, "outside"> }` built by `project` from the internal `{ actor, incarnation, why }`, with `why`
        `"Begin" | "Turn" | "Other"` (an end is `Finished`); the public `Turn` is `{ actor; event: EventOf<D>; from;
        to }`; a fragment's public event address is `{ slot; key }`. The internal records stay erased. `Rule.rule` is
        typed: project rules declare their ids as `const` literals; machine rules use the tokens of `Machine<D,
        N>["rules"]`, whose ids are `<definition id>.<Name>`; tooling rules are `"UnusedWireRule" | "CleanupLeft" |
        "PublicationDrift" | "RuleThrew" | "TerminalLeft" | "PromisePending"`. A switch naming an id
        outside the union **does not compile.** [decided: user 2026-11-22] `Published` carries the incarnation and `why`
        has three values, shared with `Changes` Q5. Why: one record a rule reads. Reverse: a fourth `why`.

invariants
    I1  Every publication and every capture reads a world with no mail; at stop readers get the last publication marked 
        stopped. [@R1, @R4]

    I2  `getSnapshot(a)` returns the same object until a publication changes `a`'s snapshot value. [@R2]

    I3  In one publication a listener of `a` is called at most once, and iff the memo entry of `a` became a new object. 
        [@R2]

    I4  When an emit listener runs, the memo holds the publication that contains its turn. [@R3]

    I5  After `Final` no listener runs and the version never changes; `final` runs exactly once per Runtime. [@R4]

    I6  The version rises by one per publication that changed a snapshot and never otherwise. [@R2]

    I7  While life is Open and inputs stop, once every `Serve` ran each memo snapshot equals `reuse(memo, 
        snapshotIn(world))` over structural fields (with a fresh outer `Snapshot` wrapper carrying updated
        `entityReader` when `SnapshotDeps` or `expiredActors` invalidated). [@R1, @R25]

    I8  Edge: flying batches answer in issue order; while not Closed, phase `Out` iff a batch is in flight; a second 
        batch flies only after a hide or a passed `at`, and a ticket is issued when the last flying batch lands.
        [@R6]

    I9  Edge: until Closed, every accepted mark is waiting, flying or landed; a refused batch's marks are in the next; 
        at a hide every waiting mark is issued. [@R6, @R5]

    I10  Edge: a refused batch, or a mark arriving in `Backoff`, is re-issued at once at most one time per run of
        refusals while hidden: a hidden re-issue sets `hiddenRetried`, `Backoff` and the next `Out` carry it, and a
        landed head clears it. From `Backoff` no other batch issues before `until`, except a ticket. `Closed` is
        terminal. [@R6]

    I11  A batch of a dead open is `Landed` or `Aborted` by the fate word and never answered to the dead page. [@R5]

    I12  At most one live open of an app and scope holds `OwnershipPhase.Owner`; a `Second` open's edge stays
        `Inactive` (no IDB writes, only `loadReadOnly` at boot), yields cleanly via non-terminal `pauseAndDrain`, and
        promotes cleanly to `Quiet` on `Promote` without losing local actors. [@R7, @R16]

    I13  `verdictOf` is a pure function of `(run, rules, switch)`; an `off` rule's check is never called. [@R8]

    I14  An `expectBroken` entry passes iff a break matching its rule, step, actor and `where` occurred, on a finished,
        quiet run; every break of an expected rule that no entry matches fails. [@R11]

    I15  Adding a broken record to a checked rule never makes a failing verdict pass; a script fault rejects before
        any verdict. [@R8]

    I16  `propertyTest` runs every seed unless a script fault rejects at once, and rejects iff some seed did not
        pass. [@R14]

    I17  A printed failing Story, run with no generator, breaks the same primary rule. [@R9]

    I18  Per step, the tooling's work is O(what the step changed): no scan of the call log, batches or inspect per
        pull (the drift check excepted). [@R10]

    I19  Edge liveness: from `Backoff`, with a mark every C/2 and no more refusals, a batch issues by `until`. [@R6]

    I20  In `Out`, a waiting batch with no ticket has an `at`. [@R6]

    I21  A rule check that throws changes only its own check: it is reported as `RuleThrew` naming the rule, never as
        the expected break. [@R12]
        **Superseded wording** (reworded 2026-11-22, [decided: agent specs lead 2026-11-22]): "it is `RuleBroken` with
        `threw: true`, reported as `RuleThrew`". Why: the `RuleBroken` record is gone with the live judge. Reverse:
        restore the record.

    I22  The CLI's exit code and JSON `status` are a function of the verdict and the run's end alone. [@R13]

    I23  `run()` resolves iff the verdict is passed; every other end rejects `StoryFailed { verdict, run }` or, for a
        script fault, `StoryScriptFault`. [@R8, @R9]

    I24  The memo's key set equals the set of identities `snapshotIn` returns `some` for; `getSnapshot` of any other
        identity is `none`, but a lazy identity's transferred view read by a handle of its machine (R15). [@R15]

    I25  Every Story route starts through `storyCompiled`: a run holding two values of one id with different rules is
        refused before its first step, and each ruled value's terminals are proved once. [@R8]
        [proposed] I25 and I26 are the specs lead's rows for the user's Story-only judging and terminals at Story
        start; Why: each turns one decided rule into a checkable fact. Reverse: drop the rows.

    I26  Judging reads the finished evidence only: no Runtime, driver or `app()` holds or reads a rule, a `last` map or
        a `RuleBroken` record. [@R8, @R12]

    I27  At most one open's batches land: a batch or a clear of a build a later load claimed is refused `fenced`; a
        closed build lands nothing more. [@R16, @R7]

    I28  At every instant the store's records are the image of one committed cut: no landed batch leaves a mark of an
        earlier cut out. [@R16, @R6]

    I29  A frozen or `bfcache`-suspended tab transitions `Edge` to `Suspended` first (folding uncaptured `flying` and
        `marked` flags back into `waiting` and ignoring stale queued `Capture`), calls `Store.suspend()` (closing
        any idle `IDBDatabase` without permanently setting `Closed` and issuing zero new IDB writes inside
        `pagehide(persisted=true)`), closes `TabChannel`, releases `ScopeLock`, holds admission (`driver.hold()`), and 
            on
        return either reloads on `pageshow(persisted=true)` when `wasOwner: true` (`Second` reloads IDB read-only +
        syncs via `TabChannel` preserving local state), or on Chrome `resume` checks claim cleanly
        (`Store.loadReadOnly()` while `hidden()` under `I42` — stepping down via `Input.StepDownSecond` +
        `Edge.pauseAndDrain` -> `Store.close()` iff `!fenced`, `diskClaim === claim`, `flying`, `waiting`,
        `deferredAnswers`, and in-flight shared/persisted writes are empty, else `Input.StoreLost()` FIRST ->
        `Edge.close` -> `Store.close` -> terminal `Fenced`; `ScopeLock` + `Store.verifyClaim()` once visible) resuming
        held admission (`driver.admit()`) on `Owner`, `Second`, and `Fenced`. [@R17, @R7]

    I30  The words the drain offers to the driver are the queued words, each once, in the order made across every
        handle of the Runtime: none is offered before the Boot step, and none after a word made once ready
        succeeded. [@R18]

    I31  Once ready failed, or disposal started before ready succeeded, no queued word runs and no batch carries a
        mark of one; after a death the next boot runs none of the dead page's queued words. [@R18]

    I32  A store build answers each call once and in issue order; a batch lands whole iff its transaction completed
        with every request succeeded, and a refused or aborted batch lands nothing. [@R19, @R16, @R6]

    I33  Only `closed` and `fenced` refusals are for good: a closed build lands nothing more, and a completed
        transaction with a failed request is refused `aborted`, never `closed` or `fenced`. [@R19, @R6]

    I34  An open that never answers delays only the load: the boot reports it at `storageSilent`, and a disposal
        during it ends, with any connection it later gets closed at once. [@R19, @R18]

    I35  Adoption is whole: after every step each closure is all `Adopted` with every dormant group of it installed,
        or all `Inactive` with every one of its keys' bytes unchanged; no published snapshot holds an actor of an
        `Inactive` entry. [@R20]

    I36  One object per id: an `Adopted` entry's machine never changes for the Runtime's life, and its definition id is
        the entry's. [@R20]

    I37  Nothing but a holding call adopts: no send, read, capture, wake, timer or reload moves an entry out of
        `Inactive`, and outside hydration the Runtime calls no `load`. [@R20]

    I38  Order-free: two runs that adopt the same entries in different orders, with the same words between, publish
        the same snapshots for every actor that exists in both, and the same findings, except through an entity's
        lazy `.byKey` loader (@task.V3.T171). [@R20]

    I39  Mirror: after every step each `Adopted` entry's machine is in the World's catalog and no `Inactive` entry's
        is. [@R20]

    I40  No mixed view saved. No batch a capture issues holds a key of a persisted identity whose wiring reaches a
        provider whose machine is `persist: false`, and while such an identity is in the World every batch a capture
        issues holds only removals, each of which saves no view; a report follows only a refusal whose set of failing 
            paths differs from the last
        reported one. [@R22]

    I41  Told once. Per Runtime, at most one `EndedWithWork` per machine and kind; each follows an end step that
        stopped a read out or an open session of that machine. [@R23]

    I42  No background hijack (`Cmd+Click`). A tab with `visibilityState === "hidden"` never acquires `ScopeLock`, never
        calls `Store.load` or `Store.verifyClaim`, never increments IDB `claim`, and holds zero queued lock watchers
        across `hidden` / `freeze` / `pagehide` (frozen `resume` while `hidden()` uses `Store.loadReadOnly`). [@R7]

    I43  Reload priority without MPA stalls. Unexpected owner `pagehide(persisted=false)` holds existing `Second`
        peers back for `RELOAD_GRACE_MS` (`300 ms`) via explicit grace timer BEFORE calling `ScopeLock.acquire` /
        `watchFree`, keyed by `sessionStorage` `tabId` (minted fresh on non-`"reload"` `PerformanceNavigationTiming`
        entries, defeating Duplicate Tab); fresh visible navigation (`Claiming` with free lock) and cooperative yield
        (`OwnerReleased("yield")`) promote immediately in `0 ms`. [@R7]

    I44  Honest `Second` and zero split-brain conflict. A `Second` tab executes non-domain `persist: false` actors
        and reads normally, syncs claim-scoped `BatchLanded` / `AnswerInvalidated` / `WorkAdvisory` / `SyncResponse`
        from `Owner`, suppresses background `RepairHeap` retries across all `Second` tabs while an active `Owner`
        exists, shares clean network reads via `ReadObserved` (checking `msg.ownerClaim === currentClaim`,
        `ownerEntityTouchSeq[eid] <= afterBatchSeq` unconditionally across ALL `.list`/`.derivedFrom` and
        `.carries`/`.one.where` dependencies — whether `parts`/`.carries` is empty OR non-empty! — plus
        `ownerLastTouchSeq[ek] <= afterBatchSeq` across parts/`.carries`/exact `.byKey` PK and
        `afterInvalidationEpoch`, resetting all three on claim transitions, and marking `isPeerObserved: true` so peer
        reads never confirm `Owner` writes; passing `bootClaim` cleanly into `Source.SecondReadOnly`/`Source.Promote`
        so `ramOnly*` clears on `Promote` when `priorClaim > bootClaim || interveningClaimed`), declines `persist:
        true` commits and multi-tab shared Domain writes `NotSent { NoPersistence }` (and routes `O.x.retry()` when
        `sentBefore === true` via `HoldRefused`), releases `persisted(actor)` RAM `Held`/`WaitRecord` claims and queues
        cleanly into `remoteHeldKeys` on `Input.StepDownSecond()`, cancels active `RepairChain` rebuilds & gates
        `ForcedRepair`/`Confirming` to `"Owner" | "SingleTab"` on `StepDownSecond`/`Fenced`, and reconciles
        `persist: true` incarnations on `Promote`. [@R7]

    I45  Cooperative yield vs terminal `Fenced`. `RequestYield` on `!focused` sets `yieldPending = true`, calls
        `Edge.flushNow()`, invokes `coordinator.onFlushComplete()` from BOTH `Edge`'s `onQuiet` hook on any
        transition into `Quiet` and `driver.ts` at `inbox.length === 0 && world.mail.size === 0`, and yields cleanly
        once `Quiet && inFlightPersistedWrites === 0 && inFlightSharedDomainWrites === 0 && world.mail.size === 0 &&
        deferredAnswers.length === 0` (`inFlightPersistedWrites` counts active `OnWire`/`Cancelling` across both
        `world.lanes` and `world.displaced`; `Input.StepDownSecond` steps synchronously FIRST via driver quiet hook
        BEFORE `Edge.pauseAndDrain` and `Store.close` + `lockGen`-guarded `lock.release`; post-`Store.close()` lock
        handoff moves `SteppingDown` cleanly to `Second` rather than `Fenced`); unexpected fencing enters terminal
        `Fenced` (`"OwnershipLost"`, setting `Input.StoreLost` BEFORE `Edge.close`!), never re-promotes in-place, never
        fires `Acknowledging` calls, and keeps `Held` retries honest (`Bug 2B`, `Bug 2C`). [@R7, @R16]

    I46  Safari & Chrome persistence hygiene. Every IDB transaction calls `tx.commit()` and requires
        `counts.succeeded === counts.made` (`Safari D1`), issues zero IDB batches inside `pagehide(persisted=true)`,
        and clears retries cleanly on `afterRefusal` backoff (`Bug 2A`) and `close(forget)` disposal. [@R16, @R19]

    I47  Reactive status & setup strictness. `PersistenceStatus` derives from `world.ownership` (zero `secondTab` latch)
        and drives `runtime.persistenceStatus()`, `inspect(runtime).persistence`, `subscribePersistence`, and React
        `usePersistenceStatus()`; `runtimeSetup` and `buildRuntime` reject `persistence` without `scope`. [@R24]

    I48  O(affected + expired) snapshot deps. `tx.setEntityStore` updates `world.entityStore` (`EntityStoreState`)
        never setting `touchedAll = true`; `publication.ts` holds one published `{ world, at, cutSeq }` cell updated
        strictly at `publish` step 3 so `outside.entityReader` stays fresh even on un-republished / newly mounted
        actors, while `entityReaderAt` tracks `{ entities, answers, entries, earliestStaleAt }` on actual read
        (`useView` tracks deps inside `selectViewOnce` `try/finally` even on throw, stages `{ deps, renderCutVersion:
        publishedCut.cutSeq }` until `subscribe` mounts, setting `mustRecheckSelected = true` if `cutSeq` drifted or
        `clock.now() >= At(t)` AND always arming `scheduleStaleTimer` for `At(t > clock.now())`, and commits
        synchronously inside every active client `getSelected()` call including `slicesEqual` bailouts; imperative
        reads track per active subscription token `subId`). `publish` evaluates `p.touched U depsFor(...) U
        placingActors U expiredActors(now)`, keeping field-level `reuse` equality while allocating a fresh outer
        `Snapshot` wrapper (`withFreshWrapper`) on `entityInvalidated` so throwing selectors re-evaluate cleanly. [@R25]

    I49  Boot and Promote evidence order (`WriteLanes.I3`). `incarnations.install` populates owed rows silently
        before `ensure(..., "wake")` (`Incarnated`), then emits derived `Ended(Restored)` + `RowWaits` strictly after
        `Incarnated` and before `ledger.start` queues retries, tagged so runtime turns never collide. [@R7, @R20]

operations
    publish(q: Quiescent, p: Unpublished) -> Published
        ensures  The only writer of S1 and S2: compares, then writes, then notifies, then delivers emits. One call
                 per publishing slice. [@R1, @R2, @R3]

    final(q: Quiescent, p: Unpublished) -> Published
        ensures  Once, at `Stopped` or `Disposed`: `publish` with `all`, then `Final`; listeners cleared. [@R4]

    getSnapshot(actor) -> Option<Snapshot>
        ensures  A memo read, O(1), allocating nothing; never from the world. [@R1, @R2]

    subscribe(actor, tell) -> (() => void)
        ensures  O(1); after `Final` returns a no-op and never calls `tell`. [@R4]

    deliver(emitted: ReadonlyArray<Emit>, finished: ReadonlyArray<ActorKey>) -> void
        ensures  `host/emits.ts`, called by `publish` step 5 and never anywhere else; each listener in its own
                 `Result.try`. [@R3]

    storyCompiled(story) -> CompiledStory (raises FlowError)
        ensures  Walks every value the run can hold; refuses `RulesDiffer`; proves each ruled value's terminals once;
                 records the rule sets and the values with no rules on the run. The only start of a Story route. [@R8]

    transition(phase, occasion, hidden: boolean) -> { phase; issue: Option<Waiting> }
        ensures  Pure; the edge performs `issue`. The one table of the edge. [@R6]

    storyApp(setup, options) -> StoryApp
        ensures  The public `Story.app(setup, { id, fixtures, world, runRules })`. Takes the run rules that name
                 the config's judging; `compiledOf` is called here and at Runtime start, and every Story route starts
                 through `storyCompiled`.
                 [@R8]

    run() -> Effect<StoryRun, StoryFailed | StoryScriptFault | RunRejected>
        ensures  Judged: resolves only on `passed`. [@R8, @R9]

    runUnjudged(...)
        ensures  Internal route only (the sweep, `propertyTest`, the CLI); not exported from the package. [@R8]

    verdictOf(run, index, runRules, switch) -> Verdict
        ensures  Judges the run rules, the tooling rules and the run's machine rules over the evidence, each rule's
                 `broken` in its own `Result.try` (`RuleThrew`). [@R8, @R12]

    propertyTest(samples, { profile, seeds }) -> Promise<PropertyResult<Ds, R>> (rejects PropertyTestFailed<S, R> | 
                 StoryScriptFault)
        ensures  Every seed runs. [@R14]

    sequencesOf(atoms, depth)
        ensures  Unchanged.

algorithm
    The tables below are the one statement of each rule; the pseudo-code at the end restates them. Where a table and

    the pseudo-code differ, the table binds.

    Publication, one table over the driver's slice. The pending record S3 accumulates every step's `touched` and

    `Turn`s; `lifeChanged` sets `all`.
        slice end: mail owed, life Open. Publication life Open. Nothing published, nothing captured; S3 kept;
            `Serve` scheduled once (one named task).
        slice end: mail owed, life not Open (`Booting`, `Inert`). Open. Nothing; the mail is served once the life
            admits `Serve`.
        slice end: no mail owed, S3 empty and `expiredActors(now)` empty. Open. The edge's deferred capture, if any;
            in a test run, the drift check.
        slice end: no mail owed, S3 not empty or `expiredActors(now)` non-empty. Open. `publish` over `S3.touched U
            depsFor(S3.touchedEntities, S3.touchedAnswers, S3.touchedEntries) U placingActors U expiredActors(now)`:
            compare (`reuse` keeps equal fields and allocates a fresh outer `Snapshot` wrapper with refreshed
            `entityReader` iff `!sameValue(old, next) || entityInvalidated`), write `S2`, swap `SnapshotDeps` (`At(t >
            now)` min-heap), notify (`listeners` & `emits.deliver(S3.emitted, S3.finished)`), and THEN
            `scheduleStaleTimer` (`S27` min-heap); S3 emptied; then the deferred capture.
        slice end: world life `Disposing` (mail cleared at its start). Open. `publish` as above: every snapshot's
            `lifecycle` changed (`lifeChanged`).
        slice end: world life `Disposed`. Open. `final`: every memo entry compared (`all`), notify, then `Final`;
            listeners cleared. A `Failed` boot publishes as an open life does, since it still disposes.
            [decided: agent builder 2026-11-25] Why: `Failed` admits `DisposeRuntime` (`core/life.ts`), so a final there
            would end the readers before the disposal tells them. Reverse: final at `Failed`, and dispose tells no one.
        slice end: a step, the admit hook or `publish` threw (`stop`). Open. `final` over the memo: each published
            snapshot with `lifecycle` set to stopped; then `Final`.
        any. Final. Nothing; the inbox is cleared, later inputs are dropped by the life table, no `Serve` is armed.

        A snapshot carries `lifecycle`, derived from `world.life` (`snapshot.ts:223`), so a life change changes
        every actor's snapshot and `final` always tells every reader once.
        At stop the last committed world may owe mail, so it is never shown: readers get the last publication marked
        stopped. Mail owed at disposal is cleared by the core (`core/disposal.ts:82`), so the disposing world is
        quiescent. Before its close, a disposing Runtime's last save is the core's `disposal.write`, a ticketed write
        (the edge's accept Now), so disposal drops no mark; after a stop, an edge issue reaches `input(Capture)`,
        which the life table drops, until the close interrupts the edge's tasks.
        `publish` runs its compare inside `Result.try`; a throw there (a defect in a snapshot) is `stop`, and the memo
        is unchanged because the write comes after the compare. `stop` does nothing when life is already `Final`.

    The capture is a reader too. The store must never be given a world the screen would not be given: `Input.Capture`

    takes a `Quiescent`. The edge's `issue` does not call `input(Capture)` directly; it asks the driver, which

    captures at the next slice end with no mail owed, after that slice's publication. A hide cannot wait for a later

    task (the page may freeze), so the hide row first drains the owed mail synchronously: it steps `Serve` until no

    mail is owed, ignoring `drainYield` (the loop guard still bounds a chain), and only then captures, inside the

    same listener call. So save, wake and hide all capture a finished chain, in the browser and in a Story alike.

    Coverage of the memo. The memo's key set is every identity `snapshotIn` returns `some` for in the published

    world. The boot slice has `lifeChanged`, and `all` iterates the memo's keys and the world's identity keys, so the

    first publication seeds every recorded identity; afterwards an identity gains or loses a source only by a write

    that marks it. `getSnapshot` of an identity outside the key set is `none` because `snapshotIn` is `none` for it:

    there is no fallback read.

    Per-actor end: an actor whose memo entry is removed (`forget`, `disposeActor` with nothing left) has its

    listeners told once in that publication and then cleared.

    `publish(q, p)`, in this order and nothing between:
        1. `expired = popExpiredActors(S27, q.at)`, `depsAffected = depsFor(p.touchedEntities, p.touchedAnswers,
            p.touchedEntries) U placingActors`, `keys = p.all ? (memo.keys() U world identity keys) : (p.touched U
            depsAffected U expired)`. For each `a` in `keys`: `next = snapshotIn(q.world, machines, a)` (wiring
            `entityReader` via `entityReaderAt(q.world, q.at, track)`). `entityInvalidated = depsAffected.has(a) ||
            expired.has(a)`. `reused = reuse(memo[a], next)` (comparing `state`, `memory`, `context`, `issues`,
            `schedules`, `operations`, `lifecycle` by `sameValue`: equal fields keep old object references). If
            `reused !== memo[a]`, keep `reused`; else if `entityInvalidated` (same fields, entity/answer/staleness
            changed), allocate a fresh outer `Snapshot` wrapper sharing every memoized field reference with updated
            `entityReader`; else keep `memo[a]` (`===`).
        2. `changed` = actors whose resolved entry `!== memo[a]`; an actor whose `snapshotIn` is `none` is removed
            from the memo and counts as changed.
        3. `publishedCut = { world: q.world, at: q.at, cutSeq: nextCutSeq }` strictly AFTER compare succeeds! If 
            `changed`
            is not empty: `version + 1`, and every `memo[a] = next`. This is the only write of S1 and S2. For imperative
            readers (`getSnapshot`/`subscribe`), mark/clear changed consumer deps for re-collection during step 4
            notification; unprimed imperative subscribers on `actor` also wake once on `touchedEntities |
            touchedAnswers | touchedEntries | expired` to prime into `Tracked` / `NoEntityReads`; React `useView`
            stages initial render until `subscribe` mounts and synchronously commits `SnapshotDeps[subId]` +
            `scheduleStaleTimer` on every active client `getSelected()` completion (even on `slicesEqual` bailouts
            that skip `useLayoutEffect`!).
        4. Each listener of each changed (or newly entity-priming) actor, once, each in its own `Result.try` (binding
            `activeSubId = sub.id` around `tell` so `getSnapshot()`/`entityReader` captures `SnapshotDeps[sub.id]`); a
            throw is one host report. The listener set is copied before the loop, so a listener that unsubscribes and
            subscribes again is not re-called.
        5. `emits.deliver(p.emitted, p.finished)`: in emit order, after every snapshot listener. An emit is delivered
            even when no snapshot changed; `emits.deliver` resolves under the current memo state.
        6. `scheduleStaleTimer` (`S27` min-heap `At(t > q.at)`) strictly AFTER steps 4–5 so any `At(t)` deadlines
            discovered by imperative listeners schedule cleanly!
        7. A listener's send is queued (the driver is still running) and served by the next slice of the same task.
        The compare reads only the memo and the new snapshot, so it happens before the write by construction. The
        release alarm needs nothing here: it is a core alarm whose firing step records `Published` for the holders
        (touched), and `stepEnds` is the last row of the core's `step`, not a host call.

    Occasions that do not compare: one rule. Every comparison is against the last published memo, never against the

    previous slice or step. An occasion that does not publish changes nothing any reader sees, and keeps its pending

    record; the next publishing occasion compares everything since.
        a slice ending with mail owed: skips the whole publication; compared by the slice that empties the mail
        a hidden page: skips nothing (it still publishes)
        a boot, restore or wake (`Begin`): skips nothing, `Begin` touches its actor; compared by the boot slice's
            publication
        a tab's death (Story) or a page freeze (browser): skips everything after the hide's drain and capture;
            compared by the next open's boot: a new Runtime, an empty memo, the store's records
        a capture asked while mail is owed: skips the capture; done at the slice end that empties the mail, or by the
            hide's synchronous drain
        stop: skips owed mail; `final` compares every memo entry once
        `verdictOf`: no live compare; it folds the finished evidence per `Turn`, against the actor's last `Published`
            incarnation, after the run

    Emits. `host/emits.ts` owns the listener sets. The driver calls `deliver` from `publish`'s step 5, so once per

    publishing slice, not once per step. A turn in a slice that owes mail waits in S3 with its publication. React's

    `useOnEmit` keeps its queue in the binding: the queue is its own external store whose value is its own sequence

    number, so a queued emit re-renders its listener even when no snapshot changed and even when React skipped a

    publication's version; delivery is in the passive effect of the commit that read that sequence. `deliver`'s

    `version` serves ordering and inspection only. No version is stored on an emit. Two turns in one publication

    deliver in turn order, both after the memo holds the later one. The evidence sink still runs per step, so

    inspection sees a turn before its emit is delivered. At stop, the owed turns were never shown, so their emits are

    never delivered (the turn has no screen state).

    The edge: one phase, one table. Each accept adds to the phase's `waiting` (a `Later` accept sets `marked`, with

    due `now + C`; a `Now` accept adds its ticket); tickets the capture step refused are answered false at once, in

    every phase, with no phase change. `issue` takes `waiting` into one batch: it asks the driver for a quiet capture

    (above), whose `Write` command carries `Carried = { tickets, marks }` to the store; an empty write list answers

    landed. `issue` cancels `wake`. One keyed task `wake` holds the only timer, armed on entering `Marked{at}` or

    `Backoff{until}` (or `Out` with an `at`) and replaced by the next arm, so a stale timer cannot fire (`edge.ts:28`;

    old `RETRY` key already removed). Any `step` transition entering `EdgePhase.Quiet` (`headLanded`, `headRefused ->

    Quiet`, empty write) invokes `options.onQuiet()` strictly AFTER delivering `next.answered` and `arm()` (wired by

    `driver.ts` to verify `Edge.phase === "Quiet" && !driver.pending() && world.mail.size === 0` inside

    `coordinator.onFlushComplete()`, so ticketless `AcceptLater` flushes never wedge `Owner + RequestYield`!). Instead 
        of mutating

    `World` first and dropping `Edge.write`, `driver.ts` checks `edge.canCapture()` (false in `Inactive | Suspended |

    Closed`) BEFORE calling `step(Input.Capture)` so `persist.capture` never removes `marked`/`kept` keys or drops

    `refused` tickets while suspended! `hidden` is the host's `hidden()`, and `urgent` (`hidden() ||

    coordinator.yieldPending()`, with `yieldRetried` tracking one urgent backoff bypass when visible) lets 
        `RequestYield`

    flush cleanly through `Out(full)` and `HeadRefused` without a `5 s` `captureInterval` stall. With `captureMs: 0`, C

    is 0, so every `Later` accept is due at once and issues.
        Phases (coordinated multi-tab persistent runtime starts **`Inactive`**, promoting to `Quiet` ONLY via
        `Edge.promote()` once entering `Owner`; single-tab un-coordinated `Edge` starts `Quiet`): `Inactive | Quiet |
        Marked{at, waiting} | Out{flying, waiting, at, hiddenRetried, yieldRetried} | Backoff{until, waiting,
        hiddenRetried, yieldRetried} | Suspended{waiting, flying, hiddenRetried, yieldRetried, deferredAnswers,
        needsRetryFlush} | Closed`.
        promote (Claiming / Second / pending Resume -> Owner)
            Inactive: Quiet (edge active; ready to capture)
            all other phases: no-op
        pauseAndDrain (Owner -> Second clean yield or Chrome hidden Resume; requires `flying.length === 0 &&
            waiting.isNone() && deferredAnswers.length === 0 && inFlightPersistedWrites === 0 &&
            inFlightSharedDomainWrites === 0`)
            Quiet, Suspended, Inactive: Inactive (idempotent non-terminal transition; preserves Runtime for future
                `Promote` with zero `deferredAnswers` to fire `OnWire`)
            all other phases: unreachable (enforced by coordinator; non-idle falls back to terminal `Fenced`)
        flushNow (Owner cooperative yield flush; called when `yieldPending`)
            Marked: Wake (issue immediately)
            Backoff: Wake (if `!yieldRetried`, issue retry once with `yieldRetried = true`; `urgent` ensures
                `HeadLanded` issues waiting immediately instead of stalling 5 s in `Marked`!)
            Out(waiting: Some) if roomBehind: issue behind head immediately
            Quiet, Out(waiting: None), Out(full), Inactive, Suspended, Closed: no-op (`urgent = true` flushes queued
                `waiting` right away on next `HeadLanded`!)
        suspend (freeze or pagehide persisted=true while Owner; cancels unfired waitingCaptures & `capture#*` work
            tasks AND runs `driver.purgeCaptures()` FIRST before `Store.suspend`; folds uncaptured `Out.flying` entries
            (`!c.captured`), preserving `marked`, back into `waiting` first!)
            Quiet: Suspended{waiting: None, flying: [], hiddenRetried: false, yieldRetried: false, deferredAnswers: [],
                needsRetryFlush: false}
            Marked: Suspended{waiting: Some(waiting), flying: [], hiddenRetried: false, yieldRetried: false,
                deferredAnswers: [], needsRetryFlush: false}
            Backoff: Suspended{waiting: Some(waiting), flying: [], hiddenRetried, yieldRetried, deferredAnswers: [],
                needsRetryFlush: false}
            Out: Suspended{waiting: mergeWaiting(uncaptured, waiting), flying: captured, hiddenRetried, yieldRetried,
                deferredAnswers: [], needsRetryFlush: false}
            Inactive, Suspended, Closed: unchanged
        resume (freeze -> resume verified Owner via Store.verifyClaim)
            Suspended: compute `nextPhase` FIRST, assign `phase = nextPhase` BEFORE emitting `deferredAnswers` via
                `options.answered` or calling `options.onQuiet()` (matching `edge.ts:80-89` so synchronous listeners
                sending `Command.Persist` never fold into `Suspended`!):
                flying non-empty: if `needsRetryFlush && roomBehind(flying) && waiting.isSome()` issue waiting behind
                    -> Out; else Out{flying, waiting, at: waiting.isSome() && (waiting.value.marked ||
                    waiting.value.tickets.length === 0) ? Some(now + C) : None, hiddenRetried, yieldRetried} (respecting
                    `I20` when `again` keys wait without tickets!)
                flying empty, waiting Some(w): issue merged batch -> Out (tickets/marks never hang!)
                flying empty, waiting None: assign Quiet -> emit `deferredAnswers` -> `options.onQuiet()`
            all other phases: no-op
        accept Later
            Inactive, Closed: ignored
            Quiet: Marked{now+C}; hidden || urgent: issue
            Marked: Marked{min(at, now+C)}; hidden || urgent: issue
            Out: waits; `at = min(at, now+C)`; hidden || urgent: issue behind `flying` when one is out, else waits
            Backoff: waits; (`hidden && !hiddenRetried`) -> issue (`hiddenRetried = true`); (`urgent && !yieldRetried`)
                -> issue (`yieldRetried = true`)
            Suspended: fold `{ marked: true }` into `waiting`; stay Suspended
        accept Now (a ticket)
            Inactive, Closed: ticket answered false
            Quiet, Marked, Backoff: issue
            Out: waits; issued when the last flying batch lands
            Suspended: fold `{ tickets: [ticket] }` into `waiting`; stay Suspended (resumes cleanly on Resume)
        `wake` fires
            Inactive, Quiet, Suspended, Closed: no-op / unreachable
            Marked: issue
            Out: issue behind `flying` (its `at` passed) when one is out; two out: waits, no wake until head lands
            Backoff: issue
        hidden
            Inactive, Quiet, Suspended, Closed: unchanged
            Marked: issue
            Out: `waiting` some: issue behind `flying` at once when one is out, else waits; none: no change
            Backoff: not `hiddenRetried`: issue, `hiddenRetried`
        shown: no change in any phase
        head landed
            Out: head's tickets true; `hiddenRetried = false`, `yieldRetried = false`; others flying: Out with rest +
                due waiting issues; none flying: `waiting` none -> Quiet (`onQuiet()`), else if
                `waiting.tickets.length > 0 || at <= now || hidden || urgent` -> issue (`Out`), else -> `Marked{at,
                waiting}` (`edge-table.ts:176`)
            Suspended{flying non-empty}: buffer `[t, true]` for each head ticket into `deferredAnswers`, set
                `hiddenRetried = false`, `yieldRetried = false` (`I10`), and pop head (do NOT invoke `options.answered`
                while `Suspended`!); stay Suspended
            Closed, Inactive: ignored
            other phases: unreachable
        head refused
            Out (temporary e.g. `quota`, `aborted`, `failed`): head's tickets false; its marks join `again`;
                `at = min(at, now + C)` (`now + C` when none); others flying: Out; none flying: if
                `emptyWaiting(waiting)` -> Quiet (`onQuiet()`, `edge-table.ts:212-213`); else if `hidden &&
                !hiddenRetried` -> issue (`hiddenRetried = true`); else if `urgent && !yieldRetried` -> issue
                (`yieldRetried = true`); else `Backoff{now + C, waiting, hiddenRetried, yieldRetried}` (even with
                waiting tickets, fixing Bug 2A backoff bypass!).
            Out (`closed` or `fenced`): Closed; call `options.lost()` FIRST (`Bug 2B`: sets `Fenced` &
                `persistence = false` before lane promotions!) then answer every flying and waiting ticket false
                [decided: agent design-lead 2026-12-01]. Why: prevents promoted waiters from declining `StorageFailure`
                instead of `NoPersistence`. Reverse: defer `lost`.
            Suspended (`quota` | `aborted` | `closed` | `failed` from interrupted TX / freeze): buffer `[t, false]` in
                `deferredAnswers`; ONLY if `head.marks.length > 0` fold `head.marks` into `waiting.again` (`waiting` 
                    stays
                `None` when `waiting` was `None` & `head.marks` empty!) and set `needsRetryFlush = true` whenever
                `waiting.isSome()`; pop head cleanly without entering `Closed` (`verifyClaim` decides on Resume).
            Suspended (`fenced`): Closed; call `options.lost()` FIRST (`world.ownership = "Fenced"` — `Bug 2B` +
                `Bug 2C`: `Edge` preserves honest `[t, true]` vs `[t, false]` in its evidence log while Core routes any
                replayed `Stored` ack under `Fenced` through `@spec.Operations` `Bug 2C` so a fenced tab whose IDB
                record was inherited by the new Owner NEVER launches new wire POSTs!), replay `deferredAnswers`, then
                answer every unlanded `flying` and `waiting` ticket `false`.
            Closed, Inactive: ignored
            other phases: unreachable
        pagehide (persisted=false death heard by the page)
            Quiet, Inactive, Closed: unchanged
            Marked, Out with waiting, Backoff (hiddenRetried or not): issue every waiting mark, behind any flying
            Out with none waiting: no change
            Suspended: replay `deferredAnswers` preserving each `[t, landed]`, then answer unlanded `flying` and
                `waiting` tickets `false` -> Closed (no IDB writes on closing from frozen state)
        pagehide (persisted=true bfcache)
            Owner: `suspend` cleanly BEFORE `Store.suspend()`; zero new IDB TX inside `pagehide(persisted=true)`
        close (services end / disposal / ownership fence)
            Inactive, Quiet: Closed
            Marked, Backoff: Closed; every waiting ticket answered `false` (including disposal `close(forget: true)`!)
            Suspended: Closed; replay `deferredAnswers` preserving each `[t, landed]` boolean, then answer every
                `flying` and `waiting` ticket `false`
            Out: Closed; every flying and waiting ticket false; later answers ignored
            Closed: unchanged (idempotent; e.g. `EdgeLost("fenced")` already closed `Suspended` before `Resume`)

        Note: `Edge.write` never executes on `Suspended` because `driver.ts` checks `edge.canCapture()` BEFORE
        submitting `Input.Capture` (`EdgeCut` reads `Suspended` cleanly). A coordinated multi-tab persistent Runtime
        starts **`EdgePhase.Inactive`** (`Edge.promote()` transitions `Inactive -> Quiet` when entering `Owner`).

    OwnershipCoordinator (`host/ownership.ts`, S25). Single owner of cross-tab ownership, reload grace, freeze/bfcache
        hygiene, and claim-scoped `TabChannel` (`S26`) coordination:
        (`Claiming` tracks `{ storeLoadStarted, hiddenDuringLoad, lockLostDuringLoad, frozenDuringLoad,
        disposedDuringLoad, pendingBootError, latestForeignClaim, foreignClaimDuringLoad, pendingResumeKind,
        peerRequestedYield }`; `Owner` tracks `{ claim, lock, scopeEpoch, focused, yieldPending, peerRequestedYield }`;
        `Second` tracks immutable `{ bootClaim }` beside `{ latestClaim, interveningClaimed, bootScopeEpoch,
        scopeClearedPending, promoting, promoteGen, promotingLoadStarted, abortedBy, claimDuringPromote,
        lockLostDuringPromote, peerRequestedYield }`; `Frozen` tracks `{ wasOwner, claim, fenced, scopeEpoch,
        pendingBoot, pendingBootError, pendingBootRecords, pendingPromoteAwait, pendingPromoteLoad, bootClaim,
        interveningClaimed, scopeClearedPending, verifyingClaim, verifyInterrupted, pendingResumeKind }`; `Closing`
        tracks `{ forgetRequested, lockReleased }`; active admission holds during freeze or multi-input fences via
        `driver.hold()` and resumes via `driver.admit()` ("held admission")).
        Every async step (`ScopeLock.acquire`, 50 ms `ClaimAttempt` probe, `Store.loadReadOnly`, `Store.load`,
        `Store.verifyClaim`) checks `phase` / cancellation token upon settling: if `DisposeRuntime | Pagehide(false)`
        arrived while awaiting -> close/release & abort cleanly into `Closing` (`driver.admit()` if held!).
        Claiming + BootReady:
            (All `localStorage` grace reads/writes wrap in `Result.try` falling back to memory-only on Quota/Private.)
            hidden (`Cmd+Click`): `Edge` stays `Inactive`, open `TabChannel`, `Store.loadReadOnly` (abort/close if
                `DisposeRuntime`; if `Freeze | Pagehide(true)` landed while awaiting RO load -> `Store.suspend()` +
                `driver.hold()` -> `Frozen(wasOwner: false, ..., pendingBoot: true)`; on refused (`failed | aborted |
                closed`) -> `Store.close()`, close `TabChannel`, `Boot(Refused)` -> `driver.admit()` -> `Disabled`),
                `Boot(SecondSnapshot)` -> `Second(bootClaim: claim, latestClaim: max(claim, latestForeignClaim),
                interveningClaimed: latestForeignClaim > claim, bootScopeEpoch: scopeEpoch, scopeClearedPending: false,
                promoting: false, abortedBy: "None")`.
            visible: check `ScopeLock.acquire`:
                `Busy` -> `Edge` stays `Inactive`, open `TabChannel`, post `WhoIsOwner` / attach `watchFree` (wait
                    `reloadGraceRemaining` via explicit timer BEFORE acquiring lock; post `RequestYield` if focused and
                    `!owner.focused`), `Store.loadReadOnly` (with same `DisposeRuntime`/`Freeze`/refusal `Boot(Refused)
                    -> Disabled` handling!), `Boot(SecondSnapshot)` -> `Second(...)`.
                `Acquired`: re-check `phase === "Claiming"`: if not `"Claiming"`, release lock immediately (`Frozen` /
                    `Closing` already took over); else if `hidden()` (`I42`), release lock immediately & take `hidden`
                    boot -> `Second`; else clear own `tabId` grace (`PerformanceNavigationTiming.type === "reload"`),
                    mark `storeLoadStarted = true`, `Store.load`:
                    on ok -> check `lockLostDuringLoad` / `hiddenDuringLoad` / `frozenDuringLoad` / `pendingResumeKind`
                    / `peerRequestedYield` / `disposedDuringLoad` below; else initialize `focused = hostHasFocus()`,
                    **`Edge.promote()` (`Inactive -> Quiet`)**, `Owner(claim, scopeEpoch, ...)`,
                    `TabChannel.post(Claimed({ tabId, claim }))`, `Boot(Loaded)`;
                    on refused (`"fenced"`) -> **`driver.hold()` -> `Boot(Refused)` + `Input.StoreLost()`** ->
                        `Edge.close()` -> `Store.close()` -> release lock -> close `TabChannel` -> `driver.admit()` ->
                        terminal `Fenced`;
                    on refused (`failed`/`aborted`/`closed`) -> `Store.close()` -> release lock -> close `TabChannel`
                        -> **`Boot(Refused)`** -> `driver.admit()` -> `Disabled`.
                `Unavailable` (Android WebView / lockless / `Fake.locks.absent()`): probe `WhoIsOwner` +
                    `ClaimAttempt(tabId, createdAt, hasInFlightLoad: false, promoting: false)` (`50 ms` deterministic
                    tie-break prioritizing `hasInFlightLoad === true` over `false`, then `promoting === true`, then
                    lowest `createdAt`, then `tabId`; keep `claimProbeAbort` while probing and keep replying
                    `ClaimAttempt(tabId, createdAt, storeLoadStarted, false)` to incoming probes even while async
                    `Store.load()` runs!); on probe settle, re-check `phase === "Claiming"` & `!hidden()` (`I42`: if
                    `Frozen`/`Closing` return without IDB TX; if hidden meanwhile, cancel cleanly and route via `hidden`
                    boot -> `Second`!): if active peer wins or `OwnerAlive` arrives -> open `TabChannel` if needed,
                    `Store.loadReadOnly` (same refusal/cancellation handling), `Boot(SecondSnapshot)` -> `Second(...)`;
                    else -> mark `storeLoadStarted = true`, `Store.load` (on ok -> check post-load flags /
                    `Edge.promote()`, `Owner(claim, scopeEpoch, ...)`, `TabChannel.post(Claimed({ tabId, claim }))`,
                    `Boot(Loaded)`; on refused (`"fenced"`) -> **`driver.hold()` -> `Boot(Refused)` +
                    `Input.StoreLost()`** -> close/release -> `driver.admit()` -> `Fenced`; on other refusal ->
                    `Store.close()`, close channel, `Boot(Refused)` -> `driver.admit()` -> `Disabled`).
        Claiming + (Hidden | Visible | RequestYield | Freeze | Pagehide | Pageshow | Resume | Claimed | LockLost |
            DisposeRuntime):
            (!`storeLoadStarted` — awaiting lock or `claimProbeAbort`, zero IDB RW claim bumped yet):
                `Hidden | LockLost`: abort `claimProbeAbort` and pending lock wait cleanly (`I42`), then boot via
                    `TabChannel` + `Store.loadReadOnly()` (refusal -> `Store.close()`, `Boot(Refused)` -> `Disabled`),
                    `Boot(SecondSnapshot)` -> `Second(...)`.
                `Visible | RequestYield`: `Visible` no-op here; `RequestYield` ignore cleanly (`!Owner`).
                `Claimed({ tabId, claim: c2 })`: ignore own `tabId`; record `latestForeignClaim = 
                    max(latestForeignClaim,
                    c2)`, abort `claimProbeAbort` / pending lock wait, open `TabChannel` + `Store.loadReadOnly()` ->
                    `Boot(SecondSnapshot)` -> `Second(bootClaim: claim, latestClaim: max(claim, latestForeignClaim),
                    interveningClaimed: latestForeignClaim > claim, ...)` (keeping `bootClaim` immutable!).
                `Freeze | Pagehide(persisted=true)`: abort pending lock/`claimProbeAbort`, release any just-acquired
                    `ScopeLock`, close `TabChannel` synchronously (`S26`), `driver.hold()`, execute **zero IDB TX
                    (`I29`/`I46`)** -> `Frozen(wasOwner: false, claim: 0, fenced: false, scopeEpoch: 0, pendingBoot:
                    true, pendingBootError: None, pendingBootRecords: None, pendingPromoteAwait: false,
                    pendingPromoteLoad: None, bootClaim: 0, interveningClaimed: false, scopeClearedPending: false,
                    verifyingClaim: false, verifyInterrupted: "None", pendingResumeKind: "None")` (runs initial
                    `Store.loadReadOnly` + `Boot(SecondSnapshot)` on `Resume`/`Pageshow`).
                `DisposeRuntime`: abort pending lock/`claimProbeAbort`, release lock if any, close `TabChannel`, abort
                    RO load if pending -> `Edge.close()`, `Store.close()`, `driver.admit()` -> terminal `Closing`
                    (`driver.dispose()` handles World disposal; `forget: true` before boot fails `"unbooted"`).
            (`storeLoadStarted` — `Store.load()` ALREADY dispatched while visible):
                `Hidden`: set `hiddenDuringLoad = true` (cleared if `Visible` returns before settle); once dispatched
                    `Store.load()` settles ok (and `!lockLostDuringLoad && !frozenDuringLoad && !disposedDuringLoad`) ->
                    `Edge.promote()` (`Inactive -> Quiet`) -> `Boot(Loaded)` -> `Owner(claim, scopeEpoch, focused:
                    false)` + post `Claimed({ tabId, claim })` -> if `hiddenDuringLoad` still true, run sync drain +
                    `Edge.step(Hidden)` (evaluating `peerRequestedYield` immediately!).
                `Visible`: clear `hiddenDuringLoad = false`.
                `RequestYield`: set `peerRequestedYield = true` (evaluated right away if unfocused once `Store.load()`
                    settles!).
                `Pageshow(persisted=true) | Resume` (while `frozenDuringLoad`): set `pendingResumeKind = "Pageshow" |
                    "Resume"` (dispatched when `load()` settles).
                `DisposeRuntime`: set `disposedDuringLoad = true`, release lock, close `TabChannel`; once `Store.load()`
                    settles, `Edge.close()`, `Store.close()`, **`driver.admit()`** -> terminal `Closing` (zero
                    `Boot(Loaded)` after disposal and zero `driver.held` wedge!).
                `LockLost`: set `lockLostDuringLoad = true`; once `load()` settles:
                    - if `frozenDuringLoad || disposedDuringLoad` -> follow `Freeze`/`DisposeRuntime` branch below;
                    - if ok: `Edge.close()`, `Store.close()`, release lock, close `TabChannel`, **`driver.hold()` ->
                        `Boot(SecondSnapshot)`** from loaded `records` + **`Input.StoreLost()`** (so `Boot` NEVER
                        boots `"Owner"` or leaks `"NoPersistence"` before `Fenced`, and `bootQueue` declines `NotSent {
                        NoPersistence }`!) -> `driver.admit()` -> `Fenced`;
                    - if refused: **`driver.hold()` -> `Boot(Refused)` FIRST -> `Input.StoreLost()`** (so
                        `world.ownership` ends `"Fenced"` whenever `"fenced"` or `lockLostDuringLoad`!) ->
                        `Edge.close()`, `Store.close()`, release lock, close `TabChannel` -> `driver.admit()` ->
                        `Fenced | Disabled`.
                `Claimed({ tabId, claim: c2 })`: ignore own `tabId`; track `foreignClaimDuringLoad = max(
                    foreignClaimDuringLoad, c2)`; let dispatched `Store.load()` settle -> if ok and `claim > c2 &&
                    !lockLostDuringLoad && !frozenDuringLoad && !disposedDuringLoad`: finish `Owner` transition; if
                    foreign `c2 >= claim` or load refused `"fenced"` (`!frozenDuringLoad && !disposedDuringLoad`): if ok
                    -> `Edge.close()`, `Store.close()`, release lock, close `TabChannel`, **`driver.hold()` ->
                    `Boot(SecondSnapshot)` + `Input.StoreLost()`** -> `driver.admit()`, else **`driver.hold()` ->
                    `Boot(Refused)` FIRST -> `Input.StoreLost()`** -> `Edge.close()`/`Store.close()` -> release lock ->
                    close `TabChannel` -> `driver.admit()` -> `Fenced`.
                `Freeze | Pagehide(persisted=true)`: release `ScopeLock` immediately, **close `TabChannel` synchronously
                    (`S26`)**, mark `frozenDuringLoad = true`, `driver.hold()`, reset **`pendingResumeKind = "None"`**,
                    execute **zero new IDB TX** inside handler (`Pageshow(true)`/`Resume` before settle updates
                    `pendingResumeKind` above); once `load()` settles (`if disposedDuringLoad -> DisposeRuntime` 
                        branch):
                    - if `load()` refused (`reason`): `Edge.close()`, `Store.close()`, keep `driver.hold()` ->
                        **`Frozen(wasOwner: true, claim: 0, fenced: reason === "fenced", scopeEpoch: 0, pendingBoot:
                        true, pendingBootError: Some(reason), pendingBootRecords: None, ...)`** (**NEVER call
                        `driver.admit()` while frozen!**), and dispatch `pendingResumeKind` ONLY if queued!
                    - if `load()` ok and (`lockLostDuringLoad` || `foreignClaimDuringLoad >= claim`): `Edge.close()`,
                        `Store.close()`, save `pendingBootRecords = Some(loaded)` in `Frozen(wasOwner: true, claim,
                        fenced: true, scopeEpoch, pendingBoot: true, pendingBootError: None, ...)` (**NEVER run
                        `Boot(Loaded)` into held `inbox` while frozen!**), and dispatch `pendingResumeKind` if set;
                    - if `load()` ok and `!fenced`: **`Edge` stays `Inactive`** (zero premature `Edge.promote()`!),
                        **`Store.suspend()`**, save `pendingBootRecords = Some(loaded)` in `Frozen(wasOwner: true,
                        claim, fenced: false, scopeEpoch, pendingBoot: true, pendingBootError: None, ...)` (**deferred
                        until `Resume` so `Boot` matches `Owner` vs `Second` vs `Fenced` without stranding 
                            `Boot(Loaded)`
                        ahead of `StepDownSecond`!**), then dispatch `pendingResumeKind` (`Pageshow` / `Resume`) cleanly
                        if set!
            `Pagehide(persisted=false)`: abort pending boot/probe, close channel/watchers, `driver.admit()` -> 
                `Closing`.
        Owner + (WhoIsOwner | ClaimAttempt | SyncRequest | Claimed | Hidden | Focus | Blur | ScopeCleared | Dispose):
            `WhoIsOwner | ClaimAttempt`: reply `OwnerAlive(claim)`.
            `SyncRequest`: reply `SyncResponse` (current `claim`, `scopeEpoch`, `heldKeys`, invalidations).
            `Claimed({ tabId, claim: c2 })`: ignore own `tabId` or strictly older `c2 < claim` cleanly; any foreign
                `c2 >= claim` fences (`Fenced`).
            `Hidden`: set **`focused = false`**, sync drain + `Edge.step(Hidden)`, then if `peerRequestedYield` is true
                evaluate `RequestYield` immediately!
            `Focus`: set `focused = true`, `yieldPending = false` (retaining `peerRequestedYield` until satisfied).
            `Blur`: set `focused = false`; if `peerRequestedYield` is true, handle `RequestYield` immediately.
            `ScopeCleared`: own `dispose({ forget: true })` handles teardown -> `Closing`; foreign `ScopeCleared` leaves
                next write/clear to hit `"fenced"` -> `Fenced`.
            `DisposeRuntime`: transition `Closing(forgetRequested, lockReleased: false)` **retaining `ScopeLock`,
                `Store`, `Edge`, and `TabChannel`** until `driver.ended` (`disposal.write` flushes cleanly!) and
                optional `Store.clear()` + **`TabChannel.post(ScopeCleared({ claim, scopeEpoch }))`** finish inside
                `close.ts`, then run `Edge.close()`, `Store.close()`, release lock, close `TabChannel`.
        Owner + Pagehide(persisted=false): write grace `{ tabId, scope, until: now + 300 }` (`localStorage`), sync
            drain + `Edge.step(Pagehide)`, post `OwnerReleased("closing", { until })`, close `TabChannel`,
            `Store.close()` on flush, release lock -> `Closing`.
        Owner + Pagehide(persisted=true) / Freeze: `Edge.step(Suspend)` FIRST (clearing `driver.asked`),
            `Store.suspend()`, release lock, post `OwnerReleased("bfcache" | "freeze")`, close `TabChannel`
            synchronously, `driver.hold()` -> `Frozen(wasOwner: true, claim, fenced: false, scopeEpoch, pendingBoot:
            false, pendingBootRecords: None, bootClaim: claim, interveningClaimed: false, scopeClearedPending: false,
            verifyingClaim: false, verifyInterrupted: "None", pendingResumeKind: "None")`.
        Second + (Visible | Hidden | RequestYield | LockLost | Pagehide(persisted=true) | Freeze):
            `Hidden`: if `promoting && !promotingLoadStarted`: bump `promoteGen += 1`, abort lock/probe (`promoting =
                false`); if `promoting && promotingLoadStarted`: set `abortedBy = "Hidden"` -> on settle promote +
                `Hidden` (`I42`); detach `watchFree` and pause reload-grace timer WITHOUT clearing stored `{ until }`
                (on later `Visible`, recompute `Math.max(0, until - now)` cleanly; `I42`).
            `Visible` (while `promoting && abortedBy === "Hidden"`): clear **`abortedBy = "None"`** cleanly so settle
                stays visible `Owner`!
            `RequestYield` (while `promoting`): set `peerRequestedYield = true` (evaluated right after settling as
                `Owner` if `!focused`).
            `LockLost` (while `promoting && promotingLoadStarted`): set `lockLostDuringPromote = true`.
            `Pagehide(persisted=true) | Freeze`: if `!promoting || !promotingLoadStarted`: bump `promoteGen += 1`,
                cancel `promoting`, `Store.suspend()`, close `TabChannel` synchronously, detach `watchFree`, clear
                timer, `driver.hold()` -> `Frozen(wasOwner: false, claim: latestClaim, fenced: false, scopeEpoch:
                bootScopeEpoch, pendingBoot: false, pendingBootError: None, pendingBootRecords: None,
                pendingPromoteAwait: false, pendingPromoteLoad: None, bootClaim, interveningClaimed,
                scopeClearedPending, verifyingClaim: false, verifyInterrupted: "None", pendingResumeKind: "None")`; if
                `promotingLoadStarted` -> release `ScopeLock`, close `TabChannel` synchronously (`S26`), 
                    `driver.hold()`,
                reset `pendingResumeKind = "None"`, set `abortedBy = "Freeze"`, and **IMMEDIATELY transition to
                `Frozen(wasOwner: true, claim: latestClaim, fenced: false, scopeEpoch: bootScopeEpoch, pendingBoot:
                false, pendingBootError: None, pendingBootRecords: None, pendingPromoteAwait: true, pendingPromoteLoad:
                None, bootClaim, interveningClaimed, scopeClearedPending, verifyingClaim: false, verifyInterrupted:
                "None", pendingResumeKind: "None")`**; when the in-flight `Store.load()` settles:
                - if `phase === "Closing"` (`DisposeRuntime` landed while awaiting) -> `Edge.close()`, `Store.close()`,
                    `driver.admit()`;
                - else if refused `"fenced"` OR `lockLostDuringPromote` OR foreign `claimDuringPromote >= claim`:
                    `Input.StoreLost()` FIRST (+ `MarkResume` if resumed), `Edge.close()`, `Store.close()`,
                    `driver.admit()` -> `Fenced` (`pendingResumeKind === "Pageshow"` triggers reload);
                - else if other `StorageFailure`: `Input.DisablePersistence()`, `Edge.close()`, `Store.close()`,
                    `driver.admit()` -> `Disabled`;
                - else (`load()` ok, `!fenced`): **`Edge` stays `Inactive`** (zero `Edge.suspend()` or premature
                    `Edge.promote()`!), **`Store.suspend()`**, update **`Frozen.claim = loaded.claim`**, set
                    `pendingPromoteAwait = false`, save `pendingPromoteLoad = Some({ records, claim, priorClaim,
                    scopeEpoch })` (zero frozen `Edge.promote()`, zero closed-channel `TabChannel.post`!), and
                    dispatch `pendingResumeKind` if queued!
        Second + (Pagehide(persisted=false) | ScopeCleared | DisposeRuntime | Claimed | SyncResponse):
            `Pagehide(persisted=false) | DisposeRuntime` -> if `forget === true` on live `Second`, promote RW first
                (`claimPersistence({ steal: true })`) before `Input.DisposeRuntime()` so IDB clear works cleanly! Else
                bump `promoteGen += 1`; if `promotingLoadStarted` set `abortedBy = "Dispose"`, else detach `watchFree`,
                clear grace timer, close `TabChannel`, `Store.close()`, `Edge.close()` -> `Closing`.
            `ScopeCleared({ claim, scopeEpoch })`: live broadcast epochs increment monotonically so if `scopeEpoch >
                bootScopeEpoch`: update `bootScopeEpoch = scopeEpoch`, reset `bootClaim = claim`, `latestClaim = claim`,
                `interveningClaimed = false`, and run **`Input.ScopeCleared({ claim })`** to clear in-memory scope state
                (`Second` stays `Second`, never touching `Edge`; wake `Pageshow`/`Resume` uses `!==` over persisted disk
                epoch!).
            `Claimed({ tabId, claim: c2 })` -> keep `bootClaim` immutable! Set `latestClaim = max(latestClaim, c2)`,
                `interveningClaimed ||= (c2 > bootClaim)`; if `promoting && !promotingLoadStarted` abort probe/lock
                (bump `promoteGen += 1`, `promoting = false`); if `promoting && promotingLoadStarted` record
                `claimDuringPromote = Some(max(claimDuringPromote ?? 0, c2))`!
            `SyncResponse({ claim, ... })`: if `claim > bootClaim`, keep `bootClaim` immutable, set `latestClaim =
                max(latestClaim, claim)`, and `interveningClaimed = true`.
        (Inert | Booting | Claiming | Owner | Second | SteppingDown | Frozen | Fenced | Disabled | Closing) +
            ClaimPersistence({ steal }):
            `Owner`: resolves `"Persisted"` (`PersistenceStatus`) immediately.
            `Second`: if `promoting === true`, await active promotion attempt settlement first cleanly! If `hidden()`
                (`I42`), both `!steal` and `steal: true` resolve `"SecondTabNoPersistence"` at once! If `!hidden()`: if
                `!steal`, wait foreign grace if any, post `RequestYield` (or `WhoIsOwner`), and await **`OwnerReleased(
                "yield") | YieldDeclined({ claim }) | 200 ms`** (`OwnerReleased` promotes cleanly via `Second` ->
                `"Persisted"`; `YieldDeclined` or `200 ms` timeout resolves `"SecondTabNoPersistence"`); if `steal:
                true`, run through the unified **`promoteGen` / `promoting` / `promotingLoadStarted` / `abortedBy`**
                state (`myGen = ++promoteGen`), check `ScopeLock({ steal: true })` (in `Unavailable`, run
                `ClaimAttempt(..., promoting: true)` / claim directly -> `Store.load()`), re-checking `!hidden() &&
                phase === "Second" && myGen === promoteGen` BEFORE AND AFTER `Store.load()` (`I42`: if hidden/aborted
                while `phase === "Second"` after `Store.load()`, call `Store.close()`, release lock, record
                `latestClaim = max(latestClaim, claim)` / `interveningClaimed ||= (claim > bootClaim)`, keep `Second`,
                and resolve `"SecondTabNoPersistence"`; if `Freeze` or `Dispose` landed mid-load, handle via
                `abortedBy`!), run `Edge.promote()` -> check `scopeEpoch !== bootScopeEpoch ->
                Input.ScopeCleared({ claim })` -> `Input.Promote({ records, claim, priorClaim, interveningClaimed,
                bootClaim })`, post `Claimed({ tabId, claim })` -> `Owner`, resolving `"Persisted"`. Fails 
                    `StorageFailure`
                ONLY on IDB/lock I/O error.
            `Inert | Booting`: await `ready()` settlement (`Life.Failed` / `StorageFailure` / `Stopped` / `Disposed` ->
                resolves `"NoPersistence"`), then resolve per settled state. `Claiming | SteppingDown | Frozen`: wait
                until active transition settles, then resolve status cleanly.
            `Fenced`: resolves `"OwnershipLost"`. `Disabled | Closing | Stopped | Disposed`: resolves `"NoPersistence"`.
        Owner + RequestYield (or `Edge` `onQuiet` / `driver` `FlushComplete` when `yieldPending`):
            if `focused`: set `peerRequestedYield = true`, `yieldPending = false`, and post **`TabChannel.post(
                YieldDeclined({ claim }))`** immediately!
            else if busy (`!Quiet || driver.pending() || inFlightPersistedWrites > 0 || inFlightSharedDomainWrites > 0
                || world.mail.size > 0 || deferredAnswers.length > 0`, where `inFlightPersistedWrites` counts active
                `OnWire`/`Cancelling` across BOTH `world.lanes` AND `world.displaced`):
                set `yieldPending = true`, `peerRequestedYield = true`, call `Edge.flushNow()` (and `urgent = true` on
                `Edge` ensures any `Out(full)` / `Marked` / `Backoff` drains immediately without a `5 s` stall, firing
                `Edge` `onQuiet()` strictly AFTER `answered` once `Quiet`!).
            else (quiet + idle + unfocused, zero `deferredAnswers`): set `yieldPending = false`, `peerRequestedYield =
                false` -> `SteppingDown(storeClosed: false, reclaim: false, scopeClearedPending: false, bootScopeEpoch:
                scopeEpoch, claim, lockGen: ++gen)`: run synchronously **`Input.StepDownSecond()`** FIRST (`ownership =
                "Second"`, `persistence = false`, clearing `driver.asked`, setting `bootClaim = Some(claim)`, releasing
                `persisted(actor)` RAM `Held`/`WaitRecord` lanes, `marksByRecord`, `unechoed`, `recordQueues`, and
                `claimsByRecord` into `remoteHeldKeys` while keeping `persist: false` local slots intact, cancelling
                active `RepairChain` rebuilds, clearing persisted-actor `Held` `ForcedRepair`s, & gating remaining
                `ForcedRepair`/`Confirming` to `"Owner" | "SingleTab"` in `EntityStore`), `Edge.pauseAndDrain()`
                (`Quiet -> Inactive`), `Store.close()`, mark `storeClosed: true`, async `lock.release` (iff `gen ===
                lockGen` attach `watchFree` & post `OwnerReleased("yield")` -> `Second(bootClaim: claim, latestClaim:
                claim, interveningClaimed: false, promoting: false, promotingLoadStarted: false, abortedBy: "None",
                claimDuringPromote: None, lockLostDuringPromote: false, peerRequestedYield: false, ...)`, resetting
                `ownerLastTouchSeq` / `ownerEntityTouchSeq` / `world.entityStore.answerInvalidationEpoch` and
                triggering handover immediately if `reclaim`).
        SteppingDown + (Focus | Blur | Hidden | Claimed | LockLost | Pagehide | Freeze | ScopeCleared | DisposeRuntime):
            `Focus`: set `reclaim = true` (`Second` reclaims cleanly ONLY AFTER `lock.release` completes!).
            `Blur | Hidden`: cancel `reclaim = false` and finish stepdown cleanly to `Second`.
            `ScopeCleared({ claim: sc })`: note `scopeClearedPending` (and adopt `msg.scopeEpoch`) so
                `Input.ScopeCleared({ claim: sc })` runs immediately on landing in `Second`.
            `DisposeRuntime`: cancel `reclaim`, bump `lockGen` (suppressing stale `"yield"`), ensure `Edge.close()`,
                `Store.close()`, release lock, close `TabChannel` -> `Closing` (or if `forget === true`, finish release 
                    &
                promote RW to wipe IDB via `dispose({ forget: true })`).
            `Claimed({ tabId, claim: c2 })` or `LockLost`: if `!storeClosed`, bump `lockGen`, abort yield ->
                `Input.StoreLost()` FIRST (`Bug 2B`), `Edge.close()`, `Store.close()`, release lock, close `TabChannel`,
                notify `subscribePersistence` -> terminal `Fenced` (`"OwnershipLost"`); if `storeClosed`, bump `lockGen`
                (suppressing stale post-release `"yield"` broadcast!) and move to `Second(bootClaim: claim, latestClaim:
                max(claim, c2 ?? claim), interveningClaimed: c2 !== undefined && c2 > claim, ...)` cleanly once
                `lock.release` finishes (evaluating `reclaim` / `scopeClearedPending`, zero `"yield"` post).
            `Pagehide(persisted=false)`: cancel `reclaim`, bump `lockGen`, close `TabChannel`, and if `!storeClosed`:
                `Edge.close()`, `Store.close()`, release lock -> `Closing`.
            `Freeze | Pagehide(persisted=true)`: bump `lockGen`; if `!storeClosed`, ensure **`Edge.pauseAndDrain()`
                (`Quiet -> Inactive`, NEVER `Edge.suspend()`!)** & `Store.close()` & release lock; close `TabChannel`
                synchronously, `driver.hold()` -> `Frozen(wasOwner: false, claim, fenced: false, scopeEpoch,
                pendingBoot: false, pendingBootError: None, pendingBootRecords: None, pendingPromoteAwait: false,
                pendingPromoteLoad: None, bootClaim: claim, interveningClaimed: false, scopeClearedPending,
                verifyingClaim: false, verifyInterrupted: "None", pendingResumeKind: "None")` (`Edge` is guaranteed
                `Inactive`!).
        Owner + (`Claimed({ tabId, claim: c2 >= claim })` [foreign] | `EdgeLost("fenced" | "closed")` | `LockLost`):
            terminal `Fenced` (`"OwnershipLost"`): **`Input.StoreLost()` FIRST** (`Bug 2B`: sets `world.ownership =
            "Fenced"` before waiters advance & stops background repairs!), then `Edge.close()` (`deferredAnswers`
            `Stored` under `Fenced` follows `Bug 2C` in `@spec.Operations`), `Store.close()`, release lock, close
            `TabChannel`, notify `subscribePersistence`.
        Frozen(wasOwner: true, claim, fenced) + Pageshow(persisted=true):
            `location.reload()` (browser) or teardown + reboot (Story).
        Frozen(wasOwner: false, ...) + (Pageshow(persisted=true) | Resume):
            run `Store.loadReadOnly()` (on completion, check cancellation: if `DisposeRuntime` / `Pagehide(false)`
            arrived -> close + `driver.admit()` -> `Closing`; if re-frozen (`Freeze`) -> `Store.suspend()` & keep
            `Frozen`):
            - on `StorageFailure`: if `pendingBoot`: **`Boot(Refused)` FIRST** -> `driver.admit()` -> close
                channel/watchers -> `Disabled`; else **`Input.DisablePersistence()`** (`world.ownership = "Disabled"`,
                `persistence = false` -> `PersistenceStatus = "NoPersistence"`!) -> `driver.admit()` -> close
                channel/watchers -> `Disabled`.
            - on `{ records, claim, scopeEpoch }`: ensure `Edge.phase === Inactive` (`pauseAndDrain` if `Suspended`),
                reopen `TabChannel`, post `WhoIsOwner`/`SyncRequest`;
                - if `pendingBoot === true`: run `Boot(SecondSnapshot)` at current disk `scopeEpoch` (ignoring
                    `scopeEpoch !== 0` comparison; run `Input.ScopeCleared()` only if `scopeClearedPending`); set
                    `bootClaim = claim`, `latestClaim = claim`, `interveningClaimed = false`, `bootScopeEpoch =
                    scopeEpoch`, `pendingBoot = false`;
                - else (`pendingBoot === false`): if `scopeEpoch !== bootScopeEpoch || scopeClearedPending`: call
                    `Input.ScopeCleared({ claim })`, reset `bootClaim = claim`, `interveningClaimed = false`,
                    `scopeClearedPending = false`; AND **ALWAYS (never `else`!)** reconcile live `persist: true`
                    read-only incarnations & entities/answers against `records` and mark placed answers
                    `Marked("resume")` (preserving tab-local `persist: false` state!); update `interveningClaimed ||=
                    (claim > bootClaim)`, `latestClaim = max(latestClaim, claim)`, `bootScopeEpoch = scopeEpoch`;
                `driver.admit()` -> **`Second`** (and if `!hidden()`, evaluate `Second + Visible` promotion
                immediately!).
        Frozen(wasOwner: true, claim, fenced, pendingBoot, pendingBootError, pendingBootRecords, pendingPromoteAwait,
            pendingPromoteLoad) + Resume:
            if `verifyingClaim === true || pendingPromoteAwait === true`: set `pendingResumeKind = "Resume"` and return
                early (never launch concurrent `verifyClaim()` or pre-suspend resume!).
            Helper `bootOrAdoptPending(mode: "Owner" | "Second" | "Fenced")`:
            - if `pendingBoot && pendingBootError is Some(err)`: clear `pendingBoot = false`, `pendingBootError = None`:
                `driver.hold()` -> if `mode === "Fenced" || err === "fenced"`: **`Boot(Refused)` FIRST** ->
                **`Input.StoreLost()`** + `Input.MarkResume()`, `Edge.close()`, `Store.close()`, `driver.admit()` ->
                terminal `Fenced`; else **`Boot(Refused)`**, `Edge.close()`, `Store.close()`, `driver.admit()` ->
                `Disabled`.
            - else if `pendingBoot` (`pendingBootRecords is Some(loaded)` — `Edge` is `Inactive`): consume 
                `pendingBoot`:
                - `"Owner"` -> check `loaded.scopeEpoch !== bootScopeEpoch -> Input.ScopeCleared({ claim: loaded.claim
                    })`, reopen `TabChannel`, **`Edge.promote()`** (`Inactive -> Quiet`), `Boot(Loaded)` +
                    `Input.MarkResume()`, post `Claimed({ tabId, claim: loaded.claim })`!
                - `"Second"` -> ensure `Edge.pauseAndDrain()` (`Inactive -> Inactive`), `Store.close()`, reopen
                    `TabChannel`, `Boot(SecondSnapshot)` + `Input.MarkResume()`!
                - `"Fenced"` -> `driver.hold()` -> **`Boot(SecondSnapshot)` FIRST** + **`Input.StoreLost()`**
                    (marking `Marked("resume")`, NEVER booting `"Owner"` before verifying!) -> `driver.admit()`!
            - else if `pendingPromoteLoad is Some(loaded)` (`Edge` is `Inactive`): consume `pendingPromoteLoad`:
                - `"Owner"` -> reopen `TabChannel`, check `loaded.scopeEpoch !== bootScopeEpoch -> Input.ScopeCleared({
                    claim: loaded.claim })`, **`Edge.promote()`** (`Inactive -> Quiet`), `Input.Promote({ records:
                    loaded.records, claim: loaded.claim, priorClaim: loaded.priorClaim, interveningClaimed, bootClaim 
                        })`
                    + `Input.MarkResume()`, post `Claimed({ tabId, claim: loaded.claim })`!
                - `"Second"` -> reconcile read-only `loaded.records` + `Input.MarkResume()` (and
                    `Input.ScopeCleared({ claim: loaded.claim })` if `loaded.scopeEpoch !== bootScopeEpoch`, dropping
                    stale `ramOnly*` when `loaded.priorClaim > bootClaim || interveningClaimed`, preserving `persist:
                    false`), `Edge.pauseAndDrain()` (`Inactive -> Inactive`), `Store.close()`, reopen `TabChannel`!
                - `"Fenced"` -> **`Input.StoreLost()` FIRST** (+ `Input.MarkResume()`).
            - else (`Edge` is `Suspended`): `"Owner"` -> `Edge.resume()` + `Input.MarkResume()`; `"Second"` ->
                `Input.StepDownSecond()`, `Edge.pauseAndDrain()`, `Store.close()`, `Input.MarkResume()`; `"Fenced"` ->
                **`Input.StoreLost()` FIRST** (+ `Input.MarkResume()`).
            Helper `finishHiddenWithCheck(ok, diskClaim, diskScopeEpoch, releaseLock)`: if `releaseLock`, release held
            `ScopeLock` FIRST! If `!fenced && ok && pendingBootError.isNone() && diskClaim === claim &&
            edge.flying.length === 0 && edge.waiting.isNone() && edge.deferredAnswers.length === 0 &&
            inFlightPersistedWrites === 0 && inFlightSharedDomainWrites === 0`: `bootOrAdoptPending("Second")`, ensure
            `Edge` `Inactive`, `Store` closed, reopen `TabChannel`, post `SyncRequest`, `driver.admit()` ->
            `Second(bootClaim: diskClaim, latestClaim: diskClaim, interveningClaimed: false, bootScopeEpoch:
            diskScopeEpoch, scopeClearedPending: false, promoting: false, promotingLoadStarted: false, abortedBy:
            "None", claimDuringPromote: None, lockLostDuringPromote: false, peerRequestedYield: false)` (promotes 
                cleanly
            on `Visible`!); else: `bootOrAdoptPending("Fenced")`, idempotent `Edge.close()`, `Store.close()`,
            `driver.admit()` -> terminal `Fenced` (`"OwnershipLost"`).
            Mark all placed `Answer`s **`Marked("resume")`** cleanly on EVERY resume outcome (`Owner`, `Second`, AND
            `Fenced`!):
            if `pendingBoot && pendingBootError is Some(err)`: run `bootOrAdoptPending(fenced || err === "fenced" ?
                "Fenced" : "Second")` cleanly (`Fenced | Disabled`, `driver.admit()`).
            else if `hidden()` (`I42`, zero `ScopeLock`): run `Store.loadReadOnly()` (checking cancellation on settle: 
                if
                `verifyInterrupted === "Freeze"` -> `Store.suspend()`, keep `Frozen`; if `DisposeRuntime |
                Pagehide(false)` -> close + `driver.admit()` -> `Closing`; `StorageFailure` ->
                `finishHiddenWithCheck(false, 0, 0, false)`; ok -> `finishHiddenWithCheck(true, diskClaim,
                diskScopeEpoch, false)`).
            else (`!hidden()`):
                if `fenced`: `bootOrAdoptPending("Fenced")`, idempotent `Edge.close()`, `Store.close()`,
                    `driver.admit()` -> `Fenced`.
                else if `pendingPromoteLoad is Some(loaded)` (promoted right as Freeze hit; `ScopeLock` was released ->
                    re-acquire & verify disk `claim === loaded.claim` via `ScopeLock` + `Store.verifyClaim`!): set
                    **`verifyingClaim = true`**, `verifyInterrupted = "None"` and run the same `ScopeLock.acquire` /
                    `Store.verifyClaim()` check below (`bootOrAdoptPending("Owner" | "Second" | "Fenced")`!).
                else set **`verifyingClaim = true`**, `verifyInterrupted = "None"` across async `ScopeLock.acquire` /
                    `Store.verifyClaim()`:
                    - After `ScopeLock.acquire`:
                        if `verifyInterrupted === "Hidden"`: release held `ScopeLock` (if `Acquired`) FIRST, clear
                            `verifyingClaim`, and run `Store.loadReadOnly()` + `finishHiddenWithCheck(...)` cleanly
                            (`Link` is still `Suspended`!)!
                        if `verifyInterrupted === "Freeze"`: **release any held `ScopeLock` immediately**, keep
                            `Edge`/`Store` `Suspended(Some(claim), true)`, `verifyingClaim = false`, keep
                            `driver.hold()` & `Frozen(wasOwner: true, ...)` (if `fenced` ->
                            `bootOrAdoptPending("Fenced")`, `Edge.close()`, `Store.close()`, `driver.admit()` ->
                            `Fenced`; else dispatch queued `pendingResumeKind` if set!).
                        if `Busy`: `finishHiddenWithCheck(false, 0, 0, false)` -> `Edge.close()`, `Store.close()`,
                            `driver.admit()` -> `Fenced`.
                        if `Unavailable`: probe `WhoIsOwner`/`ClaimAttempt(tabId, createdAt, false, true)`; after probe
                            settles, re-check `verifyInterrupted === "Hidden"` (run `Store.loadReadOnly()` +
                            `finishHiddenWithCheck`) or `verifyInterrupted === "Freeze"` (keep `Frozen` /
                            `Suspended`, zero IDB TX `I29`!); else if active owner ->
                            `bootOrAdoptPending("Fenced")`, close -> `driver.admit()` -> `Fenced`; else invoke
                            `Store.verifyClaim()` and check post-verify settlement below.
                        if `Acquired`: invoke `Store.verifyClaim()` (reopens IDB via `Opening`), then check post-verify
                            settlement:
                            - if `verifyInterrupted === "Hidden"` (`I42`): **release held `ScopeLock` FIRST** (NEVER
                                call `Store.loadReadOnly()` over `OpenOwner`!), clear `verifyingClaim`, and call
                                `finishHiddenWithCheck(!fenced && ok, diskClaim, diskScopeEpoch, false)` cleanly
                                (`Store` closes via `Store.close()`, zero false fence)!
                            - else if `verifyInterrupted === "Freeze"`: release any held `ScopeLock`, clear
                                `verifyingClaim`: if `fenced || verifyResult === "fenced"` ->
                                `bootOrAdoptPending("Fenced")`, `Edge.close()`, `Store.close()`, `driver.admit()` ->
                                `Fenced`; else (whether aborted cleanly to `Suspended(Some(claim), true)` OR succeeded
                                -> call `Store.suspend()`!): stay `Frozen(wasOwner: true, claim, fenced: false, ...)`
                                with `Edge`/`Store` both `Suspended(Some(claim), true)` and `driver` held (dispatching
                                any later `pendingResumeKind` if set)!
                            - else if `!fenced && ok`: `bootOrAdoptPending("Owner")` -> reopen `TabChannel` if needed,
                                `driver.admit()` -> `Owner(claim)`.
                            - else (`fenced` / I/O error): release lock, `bootOrAdoptPending("Fenced")`, `Edge.close()`,
                                `Store.close()`, `driver.admit()` -> `Fenced`.
        Frozen(wasOwner) + (EdgeLost | Pagehide(false) | Pageshow(false) | Freeze | DisposeRuntime | Hidden | Visible):
            `EdgeLost("fenced")`: **call `Input.StoreLost()` FIRST synchronously** inside `options.lost()` (when
                already booted; before `Edge` settles `Suspended -> Closed`), set `fenced = true`.
            `Pagehide(persisted=false) | Pageshow(persisted=false) | DisposeRuntime`: `Edge.close()`/`Store.close()`,
                release lock if `verifyingClaim`, close `TabChannel`, **`driver.admit()`** -> `Closing` (guarantees
                `driver.ended` settles without wedging `dispose()`; `forget: true` while suspended fails
                `"unsaved" | "unloaded"` cleanly without lock/unflushed writes).
            `Freeze` (while `verifyingClaim`): **release any held `ScopeLock` immediately**, close `TabChannel`
                synchronously, `driver.hold()`, set `verifyInterrupted = "Freeze"`, reset **`pendingResumeKind =
                "None"`**.
            `Hidden`: if `verifyingClaim`, set **`verifyInterrupted = "Hidden"`** (`I42`); else no-op.
            `Visible`: if `verifyingClaim && verifyInterrupted === "Hidden"`, clear **`verifyInterrupted = "None"`**;
                else before `Resume`, verify/promote runs on `Resume`. (Note: `TabChannel` is closed while `Frozen`;
                external `Clear`s are detected deterministically by `diskScopeEpoch !== bootScopeEpoch` on wake.)
        Second + (`Visible` | `Focus` | `LockFree` | `ReloadGraceExpired` | `OwnerReleased`):
            if `foreignReloadGraceRemaining > 0`: wait via grace timer (`<= 300 ms`) BEFORE acquiring `ScopeLock` or
            attaching `watchFree` (`0 ms` on `OwnerReleased("yield")`). Once `visible && grace === 0 && !promoting`:
            let `myGen = ++promoteGen`; set `promoting = true`, `promotingLoadStarted = false`, `abortedBy = "None"`,
            `claimDuringPromote = None`, `lockLostDuringPromote = false`, `peerRequestedYield = false`, post
            `RequestYield` if focused and active owner exists; try `ScopeLock.acquire`:
            - if `myGen !== promoteGen || phase !== "Second"`: release lock if `Acquired` & return without IO (`M3`!).
            - if `Busy`: re-attach `watchFree`, set `promoting = false`, stay `Second`.
            - if `Unavailable` (lockless): run 50 ms `WhoIsOwner`/`ClaimAttempt(tabId, createdAt, hasInFlightLoad:
                false, promoting: true)` probe answering peer probes cleanly (`hasInFlightLoad: true` beats `false`
                before `(createdAt, tabId)`) so concurrent lockless `Second` tabs pick ONE winner without mutual fence!
                After probe check `myGen === promoteGen && phase === "Second"`; if peer wins or `OwnerAlive` arrives ->
                stay `Second` (`promoting = false`).
            - once lock acquired (or lockless probe won), check `myGen === promoteGen && phase === "Second" &&
                !hidden() && abortedBy === "None"` (`I42`: if aborted release lock, set `promoting = false`, & follow
                `abortedBy`), set **`promotingLoadStarted = true`** (`ClaimAttempt` now replies `hasInFlightLoad: 
                    true`),
                run `Store.load` (returns `{ records, claim, priorClaim, scopeEpoch }`; custom stores normalize `{ 
                    claim:
                1, priorClaim: Number.MAX_SAFE_INTEGER, scopeEpoch: 0 }`):
                - if `phase === "Frozen" && pendingPromoteAwait`: settle inside the `Second + Freeze` handler above!
                - else if `load` refuses `"fenced"` OR `lockLostDuringPromote` OR foreign `claimDuringPromote >= claim`:
                    **`Input.StoreLost()` FIRST** -> `Edge.close()`, `Store.close()`, release lock, close `TabChannel`
                    -> terminal `Fenced`;
                - else if `load` fails other `StorageFailure` -> `Input.DisablePersistence()` -> `Edge.close()`,
                    `Store.close()` -> release lock -> `Disabled`;
                - else (`load` ok, `!fenced`) -> if `scopeEpoch !== bootScopeEpoch`: **`Input.ScopeCleared({ claim })`**
                    FIRST (updating `bootScopeEpoch = scopeEpoch`, `bootClaim = claim`, `interveningClaimed = false`),
                    then **`Edge.promote()`** (`Inactive -> Quiet` BEFORE `Input.Promote` so synchronous `ledger.start`
                    emits land on `Quiet`!) -> `Input.Promote({ records, claim, priorClaim, interveningClaimed,
                    bootClaim })` (reconciling read-only `persist: true` incarnations from IDB, dropping unversioned
                    `ramOnly*` when `priorClaim > bootClaim || interveningClaimed`, resetting `ownerLastTouchSeq` /
                    `ownerEntityTouchSeq` / `world.entityStore.answerInvalidationEpoch`, resuming pending
                    `ForcedRepair`/`Confirming`, enqueuing placed `Marked("peer") || Marked("resume")`
                    non-`.staleOnChange()` answers into `RepairHeap`, and calling `ledger.start`) -> post
                    `Claimed({ tabId, claim })` -> clear `promoting` flags:
                    - if `abortedBy === "Dispose"` -> run `Owner + DisposeRuntime`;
                    - else if `abortedBy === "Hidden" || hidden()` -> run `Owner + Hidden` (`focused = false`,
                        evaluating `if (peerRequestedYield)` cleanly!);
                    - else -> initialize `focused = hostHasFocus()`, evaluate `if (peerRequestedYield && !focused)` else
                        `Owner(claim, lock, scopeEpoch, ...)`.
        Disabled + any (`Pagehide` | `Freeze` | `ScopeCleared` | `DisposeRuntime` | `WhoIsOwner` | ...):
            `Pagehide(persisted=false) | DisposeRuntime` -> close channels/watchers -> `Closing`; `Pagehide(true) |
            Freeze | ScopeCleared | WhoIsOwner | ClaimAttempt | Hidden | Visible` -> no-op.
        Fenced + any (`Promote` | `Resume` | `Pagehide` | `Pageshow` | `Freeze` | `DisposeRuntime` | `ClaimPersistence`
            |
            `WhoIsOwner` | `ClaimAttempt`):
            `Promote`/`Resume` -> refused (`"OwnershipLost"`); `ClaimPersistence` -> resolves `"OwnershipLost"`;
            `Pageshow(persisted=true)` -> `location.reload()` (browser) / teardown + reboot (Story);
            `Pagehide(false) | DisposeRuntime` -> close channel/watchers -> `Closing`; `Pagehide(true) | Freeze` ->
            close channel & stay `Fenced`; `WhoIsOwner | ClaimAttempt | ScopeCleared` -> silent / no-op.
        Closing + any: no-op (terminal teardown).
        Catch-all: any other `(Phase, Event)` -> unchanged.

    Tabs, page death and the fate of unanswered writes. The Story's world is one value; each tab is a page with its

    own Runtime over it. Every actor step names its tab (default `"main"`); `openTab(name, build)` returns the

    builder for that tab, as Playwright's `context.newPage()` does. Time: each open keeps its own `tabClock`

    (scheduler and `TestClock`, `testing/clock.ts:62-75`); the world owns the one instant, and `advance` moves every 
        live

    open's `TestClock` to it, in tab-opening order. A fake server's handler and its `late(d)` sleep on the calling

    open's clock; a dead open's clock never moves, so its pending answers never run. `checkpoint` and `read` take a

    tab (default `"main"`); checkpoint names are unique across tabs.
        hide(t, opts?): Shown: Hidden, hide listeners run (with `persisted: true` -> Safari bfcache freeze: `TabChannel`
            closed, `Store.suspend()` & `Edge.suspend()` called, lock released, zero new IDB writes). Hidden: script
            fault `AlreadyHidden`. Gone: script fault `TabClosed`. No such tab: script fault.
        show(t, opts?): Shown: script fault. Hidden: Shown (`persisted: true` fault unless Frozen); if visible &
            focused, tries cooperative handover / `RequestYield`. Frozen with `persisted: true`: runs
            `Pageshow(persisted=true)` (`wasOwner: true` -> Story teardown & fresh reboot, browser `location.reload()`;
            `wasOwner: false` -> `Store.loadReadOnly()` + `TabChannel` sync + `Marked("resume")` preserving local RAM
            -> `Second`, promoting cleanly if visible & lock free!). Frozen without `persisted: true`: script fault
            `TabFrozen`. Gone: script fault `TabClosed`. No such tab: script fault.
        focus(t): Shown: moves window focus to `t`, clearing prior tab's focus and triggering cooperative `RequestYield`
            if `t` is `Second`. Hidden/Frozen/Gone: script fault.
        closeTab(t, { inflight, hide, lostAcked }): Shown: Dying, hide listeners run (drain, capture), then the
            pagehide row, then death. Hidden: Dying, the pagehide row (no second visibility change), then death.
            Frozen: death, no listener. `hide: false` runs no listener. Gone: script fault `TabClosed`. No such tab:
            script fault `TabNotOpen`. [decided: agent requirements 2026-11-25] Why: the browser fires `pagehide`
            on a hidden page's death and `browser.ts` hears it; "no second hide" lost a mark waiting in Backoff.
            Reverse: the earlier "Hidden: Dying (no second hide)".
        freeze(t): Hidden: Frozen; closes `TabChannel` & `Store.suspend()`, aborts lock watchers, releases `ScopeLock`,
            holds admission via `driver.hold()` (`EdgePhase.Suspended`). Shown: `NotHidden`. Frozen: `AlreadyFrozen`.
            Gone: `TabClosed`.
        resume(t): Frozen: Hidden, due timers fire; `wasOwner` checks claim (`loadReadOnly` when hidden, `verifyClaim`
            when visible), marks placed answers `Marked("resume")`, and resumes held admission (`driver.admit()`) on
            `Owner` / `Second` / `Fenced`; `Second` checks `scopeEpoch`, reconciles disk records, & syncs. Shown or
            Hidden: `NotFrozen`. Gone: `TabClosed`.
        inTab(t, build): Shown or Hidden: runs. Frozen: `TabFrozen`. Gone: `TabClosed`. No such tab: `TabNotOpen`.
        any page word or actor step on a Frozen tab, but closeTab, reload, resume, and `show(t, { persisted: true })`:
            `TabFrozen`.
        any step while Dying: not reachable: Dying lasts one step and no task runs in it.
        reload(t, { reattach, inflight, hide, lostAcked }): Shown, Hidden or Frozen: sets synchronous `reloadGrace`
            for `Owner`'s `tabId`, runs `closeTab`, then the same name's next open, Shown. Gone: script fault. No
            such tab: script fault.
        openTab(t, build?): Shown: script fault `TabOpen`. Hidden: script fault. Gone: the next open, Shown (or `hidden:
            true` for `Cmd+Click`, skipping lock & bumping zero `claim`). No such tab: open 1, Shown.
        claimPersistence(t?, options?): invokes explicit `runtime.claimPersistence(options)` (`steal: false` default).
        advance(d): the one clock moves; every live tab's timers fire; a Gone tab's clock never moves.

        Death, the one point of handling for family "page death and unanswered writes": inside the Dying window the
        hide row drains the owed mail and captures, and the store write is invoked synchronously: the edge's fork
        runs its first slice before returning (`runForkWith` evaluates at once), so the fake store sees the batch
        inside the window. A batch whose store call was invoked inside the window is held for the death. Then every
        batch of that open that is `Held` (by a word or by Dying), in issue order, takes the fate word:
            `abort` (default): records unchanged; no answer (`Aborted`); matches Safari, where a `pagehide` batch
                never lands.
            `land`: the batch applied in order; no answer (`Landed`, unheard); matches Chrome, where it lands and
                the page never hears it.
        Then the open's calls and writes become `Unheard`, its listeners are cleared, its lock is released, and its
        Owners are ended; a task still alive once its Owner's end has finished goes to `left` (an interrupted timer
        does not). The reload sweep runs every Story at every position in both fates, with `expectBroken` dropped from
        the forks (a fork before the expected step cannot break it; a Story that expects a break is judged as written
        only); today's `heldWrites` is this word renamed, and today's crash semantics (no hide listener) is gone: a
        reload runs `pagehide` first, as a browser does. A crash with no `pagehide` is
        **`closeTab(t, { inflight, hide: false })`.** [decided: user 2026-11-22] Why: today's reload is a crash with no
        `pagehide` flush ever exercised. Reverse: keep crash semantics.

        Locks: a fake `Locks` queue (`S11`) per `(app, scope)` with `Fake.locks.lose(tab?)`,
            `Fake.locks.silentLose(tab?)` (Safari bfcache drop without callback), `Fake.locks.reject()` (opaque origin),
            `Fake.locks.absent()` (lockless / Android WebView), and `Fake.storage.failComplete()` (Safari D1).
            Background `hidden: true` opens never contend; `Second` peers hold `watchFree` only while visible, honor
            foreign `reloadGrace`, yield cleanly on `RequestYield`, and promote monotonically on free lock or death.

    The verdict. `verdictOf` is the one judge of a run: project run rules, tooling rules and machine rules alike.
        judged  = rules minus sw.off                  -- an off rule's check is never called
        ran     = judged.flatMap(r => Result.try(() => r.broken(run, index))
            .getOrElse(e => [Broken("RuleThrew", { rule: r.rule, cause: e })]))  -- a throw is its own break
        machine = the fold of `The machine rules' judge` over run.evidence, with the run's rule sets minus sw.off; each
            check in its own `Result.try`, a throw is a Broken of rule "RuleThrew" naming the rule -- never the expected
            break
        left    = TerminalLeft of the values `storyCompiled` proved, as Broken of the tooling rule "TerminalLeft"
        found   = ran ++ machine ++ left
        matches(e) = every b in found with b.rule = e.rule and fitting e.step, e.actor, e.where
        checked = (found minus the union of every matches(e)).sortBy(step, invariants-first, declaration order)
            -- other breaks of an expected rule still fail
        verdict = {
            broken:       checked,
            neverBroke: run.end is Finished and horizon is Quiet ? sw.expectBroken.filter(e => matches(e) is empty) : 
                [],
            unfinished:   run.end is Limit(reason) ? some(reason) : none,
            inconclusive: run.horizon is Quiet ? none : some(run.horizon),
        }
        switch against a rule's breaks:
            checked (default): none: passes; at least one: fails, every break listed, the earliest primary
            `expectBroken`: none: fails `neverBroke`, on a finished, quiet run; at least one: the matching break
                passes, any other break of the rule fails
            `off`: not judged, its check never runs
            in both lists: refused when the Story is built
        An Expect matches every break of its rule that fits its `step`, `actor` and `where`. The Story passes only when
        each Expect matches at least one break and each break of an expected rule is matched by at least one Expect. A
        bare rule keeps the decided meaning: it breaks at least once. A rule that breaks twice passes a bare Expect,
        and two Expects **may match the same break.** [decided: user 2026-11-22] Why: the sweep drops the entry from
        forks, where a break cannot happen before its step. Reverse: a rule id only.
        A written Story's run has `horizon: Quiet` by definition; only generated runs have another horizon. A Story
        inverted for a known bug names at least the step, so a break at `Begin` on another actor no longer satisfies
        it; an `expectBroken` with only a rule id is allowed.
        `run()` resolves only on `passed`; otherwise it rejects `StoryFailed { verdict, run }`, with the run and its
        partial trace, so `flow trace` and `--trace-output` print it after a failure. A script fault (a release with
        nothing held, a step on a gone tab) rejects `StoryScriptFault` before any verdict.
        `UnusedWireRule` in generated runs: they drop unused words before judging, as today (`generate.ts:1043-1045`), 
            so
        the rule never sees them; `lenient` goes. A cleanup that failed after a dispose stopped waiting (`run.ts` 
            cleanup
        settlement) is a `CleanupLeft` breach naming its cause. On a run that ended at a limit, `CleanupLeft`'s breaks
        are marked partial in the verdict text.
        `CleanupLeft` reads `left`, built in `finish`, which disposes every live tab's Runtime and then closes it:
        calls still waiting whose caller never aborted, batches and loads not answered, listeners attached, stores
        open, and each Owner's tasks still alive after that Owner's end finished (`owners.ts` holds a `FiberMap` per
        Owner). Reading the Owners replaces counting `TestClock` sleepers: every sleeper is a task.
        `PublicationDrift` (the guard for `model`'s Snapshot inputs): in a Story run, at every slice end with no mail
        owed, published or not, for every key in memo keys union world identity keys and not in `touched`,
        `sameValue(memo[a], snapshotIn(world))` holds across structural fields (comparing `state`, `memory`, `context`,
        `issues`, `schedules`, `operations`, `lifecycle` — allowing outer wrapper refresh only when
        `entityInvalidated`). A writer that forgets to mark, or a new actor that was never published, fails it. Its cost
        is O(identities) per quiet slice, in Story runs and sequences only; generated and stress runs check it at
        checkpoints (traded against I18). The result is recorded as evidence, so the rule stays a function of the
        finished run.
        The handed run rules join Flow's list: snapshot issues equal `issuesOf` of the same `Published` record's
        incarnation (`Operations`; it reads the public `Published.snapshot`); every saved record round-trips
        (`Records`' I1 and I2), reading batch values, which `testing/fake-store.ts:22-34` keeps (`Batch.keys` /
        `Batch.removes` / `Batch.acknowledges`, wrapped in `fake.ts`); and the turns rules read `Turn`.

    The machine rules' judge. One fold inside `verdictOf` (`host/testing/verdict.ts`; `Operations`' `owners.ts#judge` is
        a different function and keeps its name), run once over the finished run's evidence, never between a step and
        its sink; `last` is a local of the fold, **not stored state.** [decided: user 2026-11-22] 
            (@proposal.external-rules)
        Why: only Story tooling judges rules; the live judge, its `last` map and the `RuleBroken` evidence kind are cut.
        Reverse: the driver's live judge. Superseded by the same decision: "run by the driver between a step and its
        sink". The rule sets are the run's (`storyCompiled`), matched to evidence by definition id, with the placement
        (`Desk/Editor/uploads[a]`) named beside the rule in the `Broken`. Per record of the evidence, in order: the
        record in the batch, the invariant rules placed at the actor's state, the turns rules on the turn's edge:
        `Published` with `why` Begin: invariants checked with `project(incarnation)`; turns none; `last[actor] =
            incarnation`
        `Turn` then its `Published`: invariants checked; turns checked with `{ event, before: project(last), after }`;
            then `last = incarnation`
        `Published` with `why` Other: invariants checked; turns none; `last = incarnation`
        `Turn` with no `Published`: invariants none (nothing changed); turns checked with `after = before` (a rule "X
            must change state" breaks here)
        `Turn` then `Finished`: invariants none; turns checked with `after = project(ended snapshot)`; then the `last`
            entry removed
        `Finished` without a `Turn`: none; the `last` entry removed
        A fragment copy is its own fold key: `last` is keyed by actor and copy (`uploads[a]`), and a turns rule skips
        a copy's entry, its reset (`resetOn`) and its exit: the copy's `Begin` and a reset set `last` with no turns
        check, and its exit removes the entry with none (@plan.Rules.O7: there is no before or after of one copy).
        **Fold key per copy** [decided: agent specs lead 2026-11-22] Why: more correct, and it follows the decided 
            Plan. Reverse: fold by
        actor alone and judge a copy's entry and exit as turns.
        A `check` that returns false is a `Broken { rule, actor, step, at }`; one that throws is `RuleThrew` (a throw
        changes only its own check). There is no Runtime setting: Stories and the CLI always judge, and a Story's switch
        `off` list keeps those checks from being called. `last` belongs to one Runtime's evidence: a reload starts
        empty, and the first record after it is a `Begin`.

    `propertyTest`. Seed result: passed: counted. Not passed: recorded; shrunk only if it is the first failing seed

    for its key: the primary broken rule, else the unfinished reason, else the inconclusive horizon, else the first

    never-broke rule. Script fault: the whole test rejects `StoryScriptFault` at once (the generator or a sample is

    wrong). After the last seed: resolves `PropertyResult<Ds, R>` if every seed passed; else rejects

    `PropertyTestFailed<S, R> { result: { seed, completedRuns, failures, evidence } }` typed from `Ds`.

    Every seed runs: the seed list is the contract, and a rule broken only at seed 7 must show beside seed 2's.

    Shrinking stays per first failure, so cost grows with distinct failures, not seeds.

    The CLI result table.
        `flow story run`, passed: exit 0.
        `flow story run`, broken rules, `neverBroke` or unfinished: exit 1.
        `flow story run`, script fault: exit 2.
        any command, `RunRejected` (`compiledOf` raised), `ConfigLoadFailed`, usage: exit 2.
        `flow check`: the types Spec's rows; built by @task.V3.T22, not here; exit 0, 1 or 2.
        `inconclusive` exists only in generated runs, which the CLI does not run. `flow trace` prints the verdict
        under the trace, so the text form and the test agree. `RunRejected` today wraps a script fault (`cli/main.ts` /
        `run-main.ts`); it now means only `compiledOf` raised, and a script fault is its own row. The JSON
        `status`: passed is `completed`, a failed verdict `failed`, unfinished `incomplete`; `equal` and `different`
        belong to trace comparison, not to a run. `flow explain` also prints declared invariants, turns rules and
        terminals for a machine or fragment id; `story describe` and `graph` belong to @task.V3.T22.

    The sweep and the generator. Sweep (`sweep.ts:97, 280, 403`): the five flags of one cell become one phase.
        Phases: Replay{prefix}; Given{stood}; AwaitRefusal{before}; Fired; Quiet{outcome}.
        prefix done: Replay: Given (fault steps queued).
        fault steps empty: Given: Quiet; outcome NoWrite.
        not stood: Given: Quiet; outcome NotReplayed.
        fault given: Given: Fired, or AwaitRefusal for a storage refusal.
        refusal counted: AwaitRefusal: Fired.
        nudge (held write): AwaitRefusal: Fired if a write is held; the nudge is kept otherwise.
        quiet done: Replay: Quiet; NotReplayed (the Story ended before the fault position). AwaitRefusal: Quiet;
            outcome NotFired. Fired: Quiet; Reached.
        script fails: Replay, Given, AwaitRefusal, Fired: Quiet; outcome NotReplayed.
        `Quiet` carries the outcome only; "stood" is "the prefix replayed to the fault position"; a nudge that does not
        fire stays queued for the next pull (`sweep.ts#tryCell`, `:280`). The lane phase list is named `LANE_PHASES` to
        keep it apart from `CellRun`. The outcome is derived from the final phase, never from flag pairs.
        `LANE_PHASES` is derived from the lane phase type's tags, so a new phase is swept. The prefix runs once per
        phase and each of the seven faults forks from its saved end (`run.ts`), not seven replays.
        Generator (`generate.ts`): `timers`, `landOnReload`, `offline`, `offlineLeft`, `online`, `armed`, `drawOf` and
        `rest` go. Late, reordered and offline become draws of the world words (`late(d)`, `never()`, `duplicate()`,
        `network.offline` with its `advance`), whose timing the fake world runs on the tab's clock. What stays is S13:
            type Wait = { readonly until: number; readonly then: "Think" | "Gap" }   // one waiting reason at a time
            type Quieting = Data.TaggedEnum<{
                Draining: {}; Counting: { readonly rounds: 0 | 1 | 2 }; Done: { readonly why: "Quiet" | "Limit" }
            }>
        A failing generated run's printed Story then replays by its text alone, since nothing it did lives in the
        generator. `QUIET_LIMIT` stays as today's measured bound until the bench says otherwise.

    Pseudo-code.
        -- host/driver.ts
        input(i): inbox.push(i); if not running: run()
        run():
            running = true
            try:
                loop:
                    while (i = inbox.shift()):                           -- a ring index, not Array.shift
                        out = Result.try(step(world, i, env))              -- failure: stop(defect); return
                        ev  = out.evidence ++ slowWork                      -- no judge: `verdictOf` judges
                        admit(ev)                                          -- a throw: stop(fault); rethrow after the 
                            loop
                        world = out.world
                        pending.touched U= out.touched; pending.touchedEntities U= out.touchedEntities
                        pending.touchedAnswers U= out.touchedAnswers; pending.touchedEntries U= out.touchedEntries
                        pending.emitted ++= out.emitted; pending.finished ++= out.finished
                        pending.all ||= out.lifeChanged
                        sink(ev)                                           -- each sink in its own Result.try
                        perform(out.commands)                              -- releases first, then starts
                    if life is Final: break
                    q = quiescent(world, clock.now())                    -- none while world.mail.size > 0
                    if isDisposed(world.life) or isFailed(world.life):
                        if q is some: final(q, pending) else finalFromMemo(stopped)
                        Deferred.done(disposed, void); break               -- the disposal signal, today per step
                    if q is none: if owesServe(world): work.fork("serve", yieldNow, () => input(Serve)); break
        -- host/driver.ts
        ...
            if pending not empty or hasExpiredActors(snapshotDepsHeap, q.at):
                publish(q, pending); pending = empty            -- `staleTimer` triggers slice via
                    `input(Input.StaleTick)`
                if inbox.length > 0: continue -- listener sent: drain & republish BEFORE Capture/yield!
            if asked:
                asked = false
                if edge.canCapture(): inbox.push(Capture(q)); continue   -- guard BEFORE Capture!
            if world.mail.size == 0 and coordinator.yieldPending(): coordinator.onFlushComplete()
                -- runs stepSync(Input.StepDownSecond()) BEFORE Edge.pauseAndDrain() -> Store.close()!
            if inbox.length === 0: break                         -- loop back if onFlushComplete queued StepDownSecond!
            finally:
                running = false
            -- `driver.ts`:75 (`inbox` Array), `:87` (`asked`); on `Edge.suspend()`, `Input.StepDownSecond()`, or
                `Input.StoreLost()` (`Fenced`), call `driver.purgeCaptures()` (clearing BOTH `asked` AND queued
                `Input.Capture` entries in `inbox`!);
            -- wire `Edge` `options.onQuiet` -> `if (world.mail.size === 0 && inbox.length === 0 && !driver.pending()
                && coordinator.yieldPending()) coordinator.onFlushComplete()` (invoked strictly AFTER `next.answered`
                delivers tickets so ticketless `AcceptLater` yields never race)!

        hideDrain():                                     -- the hide row, inside the listener call; forks nothing
            while world.mail.size > 0 and Verdict.$is("Run")(admit(world.life, Input.Serve())): input(Input.Serve())
            edge.hidden()                                  -- its capture finds the world quiet
            -- preserves `running`, `pending`, `admit`, & `publish()`; `input` gains no option (`Serve` stays normal)

        stop(defect):
            if life is Final: return
            world = stopped(world); inbox.clear(); cancelStaleTimer(); snapshotDeps.clear()
            finalFromMemo(lifecycle: stopped); Deferred.done(disposed, die(defect))   -- the owed world is never shown

        -- host/publication.ts (`outsideOf` / `withFreshWrapper` ensures WeakMap never aliases stale snapshots)
        publish(q, p):
            expired = popExpiredActors(snapshotDepsHeap, q.at)
            depsAffected = depsFor(p.touchedEntities, p.touchedAnswers, p.touchedEntries) U placingActors
            keys = p.all ? memo.keys() U identityKeys(q.world) : p.touched U depsAffected U expired
            changed = Result.try(() => keys.flatMap(a => {       -- compare; a throw: stop(defect) BEFORE publishedCut
                entityInvalidated = depsAffected.has(a) || expired.has(a)
                nextOpt = Option.map(snapshotIn(q.world, machines, a, q.at), s => {
                    reused = reuse(memo.get(a), s)
                    return entityInvalidated && reused === memo.get(a) ? withFreshWrapper(reused) : reused
                })
                return nextOpt === memo.get(a) ? [] : [[a, nextOpt]] }))
            nextCutSeq = publishedCut.cutSeq + (p.touchedEntities.size > 0 || p.touchedAnswers.size > 0 ||
                p.touchedEntries.size > 0 || expired.size > 0 ? 1 : 0)
            publishedCut = { world: q.world, at: q.at, cutSeq: nextCutSeq }   -- strictly AFTER compare succeeds
            if changed nonempty:
                version += 1
                for [a, next] of changed: next is some ? memo.set(a, next) : memo.delete(a)
                clearImperativeDeps(changed) -- React `useView`: `selectViewOnce` tracks deps inside `try/finally`
                    (keeping deps on selector throw!), and `subscribe` commits staged deps & sets
                    `mustRecheckSelected = true` whenever `cutSeq` advances OR `earliestStaleAt <= clock.now()`!
            primed = p.touchedEntities.size > 0 || p.touchedAnswers.size > 0 || p.touchedEntries.size > 0 ||
                expired.size > 0 ? unprimedImperativeActors() : []
            for a of changedIds U primed: for sub of [...listeners.get(a)]:
                if changedIds.has(a) or !sub.primed:
                    withActiveSub(sub.id, () => Result.try(sub.tell)) else report
            emits.deliver(p.emitted, p.finished)
            scheduleStaleTimer(minDeadline(snapshotDepsHeap)) -- AFTER listeners & emits AND always armed by
                `useView` `subscribe` mount whenever `earliestStaleAt` is `At(t > clock.now())`!
            return { version, at: q.at }

        final(q, p): publish(q, { ...p, all: true }); life = Final; listeners.clear(); inbox.clear();
            cancelStaleTimer(); snapshotDeps.clear()
            -- the disposing world has no mail (cleared at Disposing); a failed boot's world has none either
        finalFromMemo(lifecycle): changed = every memo entry with lifecycle replaced; version += 1; write; notify;
            life = Final; listeners.clear(); cancelStaleTimer(); snapshotDeps.clear() -- owed turns never published

        -- host/testing/run.ts, death of a tab
        close(tab, inflight, hide = true):
            if hide: tab.life = Dying; for l of tab.listeners: l() -- drain, capture, issue; store calls invoked now
            -- cleanup settle only: settles interrupted calls' cleanup fibers (`@spec.Actors.R23`); no clock advance 
                and no Serve, timer or answer task runs
            for b of store.batches(open of tab, status Held) in issue order: inflight == "land" ? store.land(b) : 
                store.abort(b)
            fakes.unheard(open); tab.listeners.clear(); locks.release(open)
            work.end(open's Owners); left.add(their leftovers); tab.life = Gone

    Boot queue, one table over S17, for every pre-attach word of every handle of one Runtime, a Story's words on a

    booting tab included (R18).
        attach(h), send(h, event)
            Gathering: appended, in the order made; h's attach takes its place at h's first word, its mount or a
                send made before it (a layout effect's), so h's own sends never precede it
            Drained: runs at once, as any word of an open Runtime (a send of a mounted h whose effect has not
                attached yet waits for that attach, in the same commit, as React O2 says)
            Dropped: the life table's answer (RuntimeNotReady once ready failed, RuntimeDisposed once disposal
                started)
        props(local h, patch) before h's attach ran
            Gathering: merged into h's one pending patch, which its attach entry carries (creation's props)
        unmount(h)
            Gathering, shared h: its attach entry removed; its sends stay
            Gathering, local h: every entry of h removed
            Drained, Dropped: the release, as today
        ready succeeds (after the Boot step and its publication, before ready's waiters resume)
            Gathering: each entry offered in order, in one synchronous pass (an attach ensures with its patch, and
                a refusal raises to its owner and drops h's later entries; a send goes through the send table); then
                Drained
            Drained, Dropped: unreachable (one bootstrap per Runtime)
        ready fails, or disposal starts while Inert or Booting
            Gathering: Dropped; nothing runs, nothing is written
        death of the page (reload, close, a `pagehide` with no return)
            any: gone with the page's memory; the next boot starts Gathering, empty
        hide, freeze, resume: no change (a persisted page's `pageshow` with persisted reloads: a death)

        The drain runs inside the slice that opens the Runtime's binding, so no word made after ready succeeded
        runs before a queued one, and a restored owed row, installed by the Boot step, runs before every queued
        send. A storage read that failed reports StorageFailure in the Boot step, before the drain. The Boot step's
        own records are marked before any drained word's, so a batch that carries a drained commit's acknowledgement
        carries the boot's records too (R16's cut). A disposal while the load waits interrupts the load's task, and
        ready fails RuntimeDisposed as the life table says.

    Store connection, one table over S18 per build (`layerMemory` starts `Unopened` over its in-memory `ScopeSaved` and
        has no `Unavailable` row). `Suspended(claim: Option<number>, wasOwner: boolean)` tracks whether an owner or
        reader suspended cleanly, and `Opening(waitKind, priorSuspended)` preserves prior suspended claim across an
        interrupted reopen!
        load
            Unopened, Closed (non-disposed live Runtime), Suspended(_): transition Link -> Opening("load",
                priorSuspended) (IndexedDB `open(database, 1)`, creating store on first use); the load waits as an RW
                waiter (reopen error -> `Unavailable`, refused `failed`; if post-`open()` initial claim RW TX fails
                `fenced`/`failed`/`aborted`, close `db` & clear/preserve `Suspended` cleanly rather than leaving a 
                    phantom
                `OpenOwner` handle; clean `Promote` reopens from `Store.close()` cleanly, and concurrent
                `suspend`/`close`/`versionchange` mid-reopen share `Opening`'s abort/close rows!)
            Opening: waits for the open's answer
            OpenReadOnly(_), OpenOwner(_): one RW TX claims and reads (`Transaction`); landed: OpenOwner(claim,
                scopeEpoch); refused: unchanged (or `Closed` if initial claim TX failed)
            Unavailable, Disposed: refused `failed` / `closed`
        loadReadOnly
            Unopened, Closed (non-disposed), Suspended(_): transition Link -> Opening("loadReadOnly", priorSuspended)
                with RO waiter; reopen error -> `Unavailable`, refused `failed`; on open: `"readonly"` TX +
                `tx.commit()` -> `{ records, claim, scopeEpoch }`, OpenReadOnly(claim) (never bumping claim!)
            Opening: waits for open then `"readonly"` TX + `tx.commit()` -> OpenReadOnly(claim)
            OpenReadOnly(_): `"readonly"` TX + `tx.commit()` -> `{ records, claim, scopeEpoch }`, OpenReadOnly(claim)
            OpenOwner(_): refused `fenced` (already holding owner TX)
            Unavailable, Disposed: refused `failed` / `closed`
        suspend (on bfcache `pagehide(persisted=true)` or Chrome `freeze`)
            Opening(_, priorSuspended): set Link -> `Suspended(priorSuspended?.claim ?? None,
                priorSuspended?.wasOwner ?? false)` FIRST (keeping `Suspended(Some(c), true)` intact if suspending mid
                `verifyClaim` reopen!) and fail `opened` `Deferred` with `StorageFailure("aborted")` so
                `opening.onsuccess` (`indexeddb.ts:417`) closes `db` at once (`db.close()`) without leaking open IDB!
            OpenOwner(claim): set Link -> `Suspended(Some(claim), wasOwner: true)` **BEFORE** calling `db.close()` (so
                `db.onclose` at `indexeddb.ts:428` never sets `Disposed`!) with ZERO new TX!
            OpenReadOnly(claim): set Link -> `Suspended(Some(claim), wasOwner: false)` **BEFORE** calling `db.close()`
                cleanly with ZERO TX!
            Unopened, Suspended(_), Unavailable, Closed, Disposed: unchanged
        verifyClaim (after Chrome `resume` while visible; reopens through `Opening` from `Suspended`)
            Suspended(Some(expected), true): transition Link -> Opening("verifyClaim", Some({ claim: Some(expected),
                wasOwner: true })) to reopen DB (`suspend`/`close`/`versionchange` mid-reopen share `Opening`), then
                `"readonly"` TX reading claim; equal -> `OpenOwner(expected)`, mismatch -> Disposed (`fenced`), reopen
                error -> Disposed (`failed`) ONLY when `Link.$is("Opening")` (never overwrite `Suspended(Some(expected),
                true)` if `suspend()` already transitioned `Link` on abort!)
            Suspended(None, _) | Suspended(_, false): fail `fenced` -> `Disposed` (never promote suspended
                reader/unopened!)
            OpenOwner(c): check equality against stored claim: equal -> `OpenOwner(c)`, mismatch -> Disposed
                (`fenced`), I/O error -> Disposed (`failed`)
            all other states: refused `closed` / `failed`
        open answered
            Opening, success: opens RW or RO per pending waiter (`versionchange` handler set)
            Opening, error, version error, or no IndexedDB: only when `Link.$is("Opening")`, transition to `Disposed`
                if pending `verifyClaim` else `Unavailable` (so concurrent `suspend()` moving `Link -> Suspended` keeps
                `Suspended` intact even when `opened` rejects `"aborted"`!); waiters refused `failed`/`aborted`
            Opening, `blocked`: Opening; waits (reported at `storageSilent`)
        write, clear
            Unopened, Opening, OpenReadOnly(_): refused `fenced` (no owner claim)
            Suspended(_): unreachable from `Edge`; refused `failed` (never `fenced`!)
            OpenOwner(claim): `write`: one RW TX with `tx.commit()` + `counts.succeeded === counts.made`, fenced by
                `claim`; `clear`: one atomic TX wiping records, writing `claim + 1` AND `scopeEpoch + 1`
            Unavailable: refused `failed`
            Closed, Disposed: refused `closed`
        versionchange / unexpected `db.onclose` / fence / Layer scope disposal
            Opening, OpenReadOnly(_), OpenOwner(_), Suspended(_), Closed: `Disposed` (terminal; a TX already started
                still answers)
        cooperative `close()` on clean yield (`SteppingDown`)
            Opening: fail `opened` `Deferred` with `StorageFailure("closed")` FIRST (`indexeddb.ts:492-496`), then set
                `Closed` (reopenable via `load`/`loadReadOnly` on clean `Promote`)
            OpenReadOnly(_), OpenOwner(_), Suspended(_): set `Closed` before closing `db` (reopenable via
                `load`/`loadReadOnly` on clean `Promote`)
            Unavailable, Closed, Disposed: unchanged / `Disposed`

    Transaction, one table over S19 per IndexedDB load, batch or clear.
        start(mode: "readonly" | "readwrite")
            -: `transaction("records", mode, mode === "readwrite" ? { durability: "strict" } : undefined)`; a throw:
                Answered, refused by its name
        making
            Making: each request made, counted; then `commit()` (a load makes its claim and reads in its count
                read's success, then commits); Committed
            Making, a throw from a request or from `commit()`: `abort()`, then Answered, refused by its name
        complete
            Committed, every request succeeded: Answered, landed (a load: its claim and records)
            Committed, a request failed: Answered, refused `aborted` (Safari D1: a bfcache page's requests fail,
                then the transaction completes)
        abort
            Making, Committed: Answered, refused with the first failed request's reason, else the transaction's
                error's
        any event
            Answered: no change (answered once)
        answer order
            each call's answer is given only once every call the build issued before it has its answer (D6, and a
                `transaction()` that throws at once behind one still in flight)

        Reason by error name: `QuotaExceededError` quota; `InvalidStateError` closed; `AbortError` aborted;
        `ConstraintError` (only the fence's add raises it) fenced; any other, or none, failed.

    Lazy entry, one table over S20 per lazy entry per Runtime. `o` is the machine object the input holds; a closure
        and a holding call are R20's. Every row not listed leaves the state as it is.
        construction
            -: `Inactive`; an id equal to another entry's refuses `app` (`DuplicateMachineId`), with no load
            -, held by an eager entry's wiring: `app` checks its closure; a failure refuses `app`; the Runtime
                binds it: `Adopted(o)` with its closure
        Boot step
            Inactive, held by an eager entry's wiring: none: bound at construction, its groups admitted as loaded
            Inactive, not held: `Inactive`; its records `Dormant`: their texts kept by key, unread until adoption
        holding call holding o
            Inactive, closure checks: `Adopted(o)` with its closure, bound in the call; `Adopt` offered: catalog,
                `admit(Source.Adopt)`, `install`, owed identities woken, in one step; the call's word next
            Inactive, a check fails: `Inactive`, closure too; the call throws (`EntryMismatch` or the construction
                code); no key, actor or publication changes
            Adopted(o): no change; the word runs as for an eager machine
            Adopted(p), p not o: no change; the call throws `EntryMismatch`; no actor
        Adopt step, a live consumer bound to a provider in the closure
            any: the provider ensured with the consumer's context use; the consumer owed one context update; its
                `MissingContextProvider` report clears
        holding call refused by the life (`RuntimeNotReady`, stopped, disposed)
            any: no change
        send (a handle's, an action's, a queued one, a Story's)
            Inactive: no change; `SendTargetAbsent { NotAdopted }`, a dormant record or none
            Adopted(_): no change; the send table (@spec.Actors.R16)
        read (`getSnapshot`, `inspect(runtime)`, a checkpoint), capture, wake, timer
            any: no change
        actor disposed or forgotten
            Adopted(_): no change
        scope forgotten (`dispose({ forget: true })`)
            any: dormant keys removed with the rest; the state ends with its Runtime
        reload, `pagehide` death, Runtime disposed
            any: the state ends with its Runtime; the next Runtime starts `Inactive`

composition
    flow
        Offers `publish`, `final`, `quiescent`, `Quiescent`: the one publication, the one door to a world with no
        mail; `Capture` and the hide drain take it.
        Offers `getSnapshot`, `subscribe`: the memo reads the binding's hooks and the handle use.
        Offers `emits.deliver`: the one delivery of emits, called by `publish` only.
        Offers `transition`: the edge's one table.
        Offers `storyCompiled`, `verdictOf`, `Story.app`, `run`, `closeTab`, `openTab`, `Fake.storage.hold`: the
        tooling the Stories and the CLI use.
        Offers the public `Published<D>` and `Turn<D>` faces (the one owner; they carry `Types`' `EvidenceOf<D>`), 
            `EventOf<D>` with a fragment event's address `{ slot,
        key }`, and the exit table of the CLI.

        Needs `Changes`: `Out.touched` and `lifeChanged`, written by the function that writes each fact, as its index
        rule says; the `Published` and `Turn` records this Spec's public faces are built from; props before attach are 
            `Input.Create`'s props, after
        attach `Input.Props`, judged by `sameValue`; `Capture` takes a `Quiescent`. A hidden page is not a use change
        in v1: React Activity's cleanup is a `Release`, the page's visibility is not
        **Hidden page** [decided: user 2026-11-22: not a core input; a throttled wake fires each overdue timer once]. 
            `Changes` and
        this Spec both edit `driver.ts` (`perform`, the sink, `Wake`): one Task lands the turn rows first, then the
        slice end.
        Needs `Operations`: the release alarm publishes through this table with no host code (its step records
        `Published`); `stepEnds` runs as the core step's last row, once per step; inspection lists `releasing` with
        ages (@task.V3.T49's Model); the abort-ignoring service and the read generator are fixture services under
        `fixtures/services/` (@task.V3.T112's); the issues run rule is in `algorithm` (the verdict). The public event
        a view sends for `refetch` is this Spec's (Q6).
        Needs `Records`: the run rule for I1 and I2 reads the fake store's batches (records as written); the
        mutation generator is a storage world word `Fake.storage.mutate(kind)` applied before an open; which fate a
        reload takes is this Spec's word. A capture never reads a world with mail, so `Records` needs no change; the
        batch log keeps values for its round trip.
        Needs `Schedules`: the breach id of an inverted row is `StoryFailed.verdict.broken[0].rule`; the recount reads
        it with a small reporter in `tests/`, not in `src/`. The host stepper by arming id stays in
        `owners/schedule-steps.ts`. The memo for `issuesOf` is not S2: that memo is keyed by the owner's map identity,
        inside the core, and stays with `Schedules` and `Changes`.
        Needs `Types`: `Story.app` and Runtime start call `compiledOf`, its only callers; `Broken.rule` is `R`, the ids
        of the rule tokens of `Machine<D, N>["rules"]` and the config's literals; `RulesDiffer` is a `Types` row of
        stage `story`, raised by `storyCompiled`; `project` is the publication's and `read(ref)`'s restore;
        `Finding.location` is shown by the CLI only.

        Unchanged here: the binding's attach and detach, its channel rules, the lock rules of the browser tier and
        the test-tooling rules about `Fake` services; `Tab<T>` and `Dying` add only the trace codec rows.
        Tasks (no scope changed): @task.V3.T111 builds publication, the binding and the edge with its three changed
        cells; @task.V3.T112 owns the world (tabs, death, locks fake), the one store and the mutation applier;
        @task.V3.T114 owns the verdict with the machine-rule fold, `storyCompiled`, `propertyTest` and the CLI
        table; @task.V3.T97 owns the sweep, the generator, deleted `seam.ts`, the reach flags and the Story helper type
        names; @task.V3.T117 owns the cost rows; @task.V3.T27 owns the real lock and `pageshow`; @task.V3.T30 owns
        emit delivery in React; @task.V3.T127 owns emits at the root.

rules
    quiet    A reader (publish, capture, hide) takes a `Quiescent`; no code path builds one but `quiescent`
    memo     A snapshot is read from the memo; the compare is against the memo, before the write; the write is the
             only write of S1 and S2
    once     `publish` runs once per publishing slice; `final` once per Runtime; each listener in its own `Result.try`
    emit     Emits are delivered by `publish` step 5 and nowhere else; owed turns at stop are never delivered
    edge     One phase, one table, one keyed `wake`; no flag outside the phase; a ticket is answered only by the
             batch that carried it
    death    One occasion, one fate word for every `Held` batch of the dead open; the Dying window settles interrupted 
             cleanup fibers only
    verdict  One function of the finished run; `run()` resolves only on `passed`; the unjudged runner is internal
    judged   Rules are judged only by `verdictOf`, over the finished evidence, in Story routes that start through
             `storyCompiled`; no Runtime, driver or `app()` reads a rule
    throw    A throw in a listener, an emit listener or a rule check changes only its own check
    cost     Counters and cursors owned by the fake world, written where the fact is written
    inbox    A ring index, not `Array.shift`; the clock settle a ring index and a cancelled-set

realization typescript
    One store: `platform/memory.ts` is the one fake store (it closes with its scope and refuses after); the fake
        wraps it. `left` is read from the Owners.
    Idiomatic Effect at the edges: keyed forks for `wake`, retry and `serve`; `FiberMap` for `left`; no hand-rolled
        timer. The driver's inbox and the edge's one wake are synchronous structures beside Effect's `Queue` and
        `Schedule`, because a slice runs to its end without yielding. [proposed]
    Casts. `snapshot.ts:508` (`outsideOf`) replaces erased outward casts with `project` (`snapshot.ts:521`, `Types`'
        one outward restore). The test-tooling casts are kept, each justified: `sweep.ts` casts `options.properties` to
        the erased search's `Check`, as `generate.ts:1207` (`HORIZON_RULE` path) does; `generate.ts:1138-1142` (`as
        Generated<Ds>`) and `generate.ts:1207`: the search runs erased runs of the samples' own definitions; `run.ts`
        (`632-649` `before: Saved`, `640` `open: 1`): checkpoints map build (`project` does not touch it); `fake.ts`: a
        server's handler map
        is erased by endpoint name, restored at its one call; `src/test/loose.ts:8` is out of this area (six tests
        unrelated to `seam.ts`).
    `seam.ts` goes: the nine host unit tests move to Stories or the binding's port (`acquire` returns the release;
        `send`; `whenReady`) on the internal route, the same port React uses, plus public `dispose({ forget })`.
    Core style. Everything outside `src/host/` stays plain TypeScript (`Result`, `Option`, `Data`, `Schema` only).
    Cost. Sizes: A actors, T touched actors per slice, L listeners of touched actors, S steps of a run, E endpoints,
        K calls so far, B batches so far, P sweep phases (8), F faults (7).
        `getSnapshot`: O(1), no allocation (today a new snapshot per call).
        a publishing slice: O(T x snapshot + L); `final` O(A) once.
        `PublicationDrift` (tests only): O(identities x snapshot) per quiet slice in Story runs; at checkpoints only in
            generated and stress runs.
        hide: O(owed mail) to drain, then the capture.
        the machine-rule fold: O(records x rules placed at the actor's state), once per run, over the evidence, from
            the rule sets' per-state index built once by `storyCompiled`.
        generator, per pull: O(1) (pre-refactor @task.V3.T112 linear view/scans replaced by O(1) counters and lazy
            views; arming is gone).
        generated run: O(S) (pre-refactor O(S^2 x E)).
        sweep, per cell: prefix once per phase, F forks; reach read from an evidence cursor, O(new records)
            (pre-refactor replayed the prefix F times and inspected 1 to 3 times per pull).
        reload sweep (`forkReloads`): O(S^2) steps (inherent: each position runs its suffix); the fake store a
            persistent map, so a save is O(1) (pre-refactor full store copy per position).
        clock settle: a ring index and a cancelled-set, O(tasks) (`clock.ts:62-75` replaced linear `splice`/`shift`
            scans; `stampedAt` updates `sleeps` at `clock.ts:23-32`).
        checkpoint `cut()`: unchanged (`indexDrift(world)` over the whole world): a checkpoint is rare; not hot.
        driver inbox: a ring index, O(1) (pre-refactor `Array.shift`, O(n)).
        run rules: a `RunIndex` built once per run, O(N); each rule reads its slice (`select.ts`).
        `propertyTest`: every seed; one shrink per distinct primary rule.
        Hot-path allocations: one `Published` and one array of changed actors per publishing slice; one snapshot
        object per changed actor; nothing per step on the host beyond today's evidence batch.

coverage
    @R1    enforced_by [@I1, @I7]                              open_by [@Q1, @Q4, @Q11]
    @R2    enforced_by [@I2, @I3, @I6]                         open_by [@Q1, @Q2]
    @R3    enforced_by [@I4]                                   open_by [@Q1]
    @R4    enforced_by [@I5]                                   open_by [@Q1]
    @R5    enforced_by [@I11]                                  open_by [@Q1, @Q3]
    @R6    enforced_by [@I8, @I9, @I10, @I19, @I20]            open_by [@Q1, @Q10]
    @R7    enforced_by [@I12, @I42, @I43, @I44, @I45, @I49]    open_by [@Q1, @Q7]
    @R8    enforced_by [@I13, @I15, @I23, @I25, @I26]          open_by [@Q1]
    @R9    enforced_by [@I17, @I23]                            open_by [@Q1]
    @R10   enforced_by [@I18]                                  open_by [@Q1]
    @R11   enforced_by [@I14]                                  open_by [@Q1, @Q12]
    @R12   enforced_by [@I21, @I26]                            open_by [@Q1, @Q13]
    @R13   enforced_by [@I22]                                  open_by [@Q1]
    @R14   enforced_by [@I16]                                  open_by [@Q1, @Q12]
    @R15   enforced_by [@I24]                                  open_by [@Q1, @Q5]
    @R16   enforced_by [@I27, @I28, @I46]                      open_by [@Q1]
    @R17   enforced_by [@I29, @I46]                            open_by [@Q1]
    @R18   enforced_by [@I30, @I31]                            open_by [@Q1]
    @R19   enforced_by [@I32, @I33, @I34]                      open_by [@Q1]
    @R20   enforced_by [@I35, @I36, @I37, @I38, @I39, @I49]    open_by [@Q1]
    @R21   enforced_by [@I37]                                  open_by [@Q1]
    @R22   enforced_by [@I40]                                  open_by [@Q1]
    @R23   enforced_by [@I41]                                  open_by [@Q1]
    @R24   enforced_by [@I47]                                  open_by [@Q1]
    @R25   enforced_by [@I48]                                  open_by [@Q1]

tests
    T1  Levels. (1) The executable model: the three tables (publication, edge, tabs) as plain functions, every sequence 
        up to the depths of T2, I1 to I24 after each step, kept in the package's tests. (2) Story sequences
            in the package: `sequencesOf` over the alphabet, run on the real driver and fakes, the expected value 
                computed
            from the tables in the test. (3) React, in a real React 18 and 19 with Strict Mode on and off: renders per
            publication. (4) Tooling, in the package: a printed failing Story re-run with no generator breaks the same
            primary rule (I17); the CLI's exit code and JSON `status` over every verdict and run end (I22); `run()`
            resolves on a passed verdict and rejects on every other end (I23); the memo's key set against
            `snapshotIn` over the Publication alphabet (I24).
            [@I1, @I2, @I3, @I4, @I5, @I6, @I7, @I8, @I9, @I10, @I11, @I12, @I13, @I14, @I15, @I16, @I17, @I22, @I23,
            @I24]
    T2  Alphabet and size. Publication: click(a), click(a, fan-out 150), click(b), a listener that sends, a synchronous 
        settle, stop, dispose, next task; depth 4, 8^4 = 4,096 sequences. Edge: accept Later, accept Now, capture
            refusal, wake, hidden, shown, head landed, head refused, close (enabled cells); depth 6, at most 9^6 = 
                531,441
            in the model, depth 4 in the package. Publication with the edge: fan-out click, hide, wake, close, next 
                task;
            depth 4, 625 sequences: no capture ever reads a world with mail. Tabs: hide, show, closeTab abort, closeTab
            land, reload, openTab second, storage hold, advance, send; depth 3, 729 per fixture with two tabs. Verdict 
                and
            `propertyTest`: end (4) x horizon (5) x switch (3) x breaks (0, 1, 2) for 3 rules, seed lists of length 1 to
            3: 14,580 and 399. [@I1, @I8, @I9, @I10, @I11, @I13, @I14, @I16]
    T3  Cost check. The fake world exposes its counters (S14): reads of the call log, the batch log and `inspect` per 
        step. A test runs one generated Story at S and 2S steps and asserts the reads per step are equal (avoiding the
            pre-refactor O(S^2) / O(pulls) quadratic scans in `generate.ts` / `sweep.ts`). [@I18]
    T4  Liveness. I19 is run in the model and as a package sequence with a mark every C/2 against a store refusing 
        once. [@I19]
    T5  Oracle. Derived from the rows: the model computes the expected publications, notifies, phases, records and 
        verdicts from the tables alone; a run that matches the code but not the table is a finding, never a pass.
            [@I1, @I8, @I13]
    T6  Story `shop/fan-out-render`: a cart change heard by 150 consumers, one listener on the 150th. Wrong ending: the 
        listener's first read shows the 150th stale (a publication per drained slice). Expected: the listener is
            told once, and at that time all 150 snapshots are new. [@R1, @R2, @I1, @I3]
    T7  Story `shop/back-twice-close`, under both fates: the reopened flow is at PAY or METHOD and never anywhere else. 
        Wrong ending: SLOT (the stale-batch ending a single in-flight batch would allow). `storeSetup`
            captures at once (`fixtures/shop/app.ts:116`), so the Story holds the batch (`Fake.storage.hold()`); without
            the hold nothing would be in flight at `closeTab`. [@R5, @R6, @I9, @I11]
    T8  Planted faults (`tests/faults.ts`), each caught by `nub run faults`, with the test that must catch it: publish 
        at every slice end ignoring owed mail (the fan-out Story; I1 sequences); write the memo before
            comparing (I3: the compare sees no change, nobody is told); `getSnapshot` reads the live world (I2 sequence
            with a sink that reads); deliver emits per step, before `publish` (I4); a tx writer that does not mark
            `touched` (`PublicationDrift`); a `Later` accept cancels the backoff (I19: the retry starves under a mark
            every C/2); capture issued while mail is owed (the publication-with-edge sequences; a fan-out Story with a
            hide); the death settles the clock before fating (`back-twice-close` with a fan-out before the close, under
            `land`); hide does not issue behind a flying batch (`back-twice-close`: METHOD lost under `land`);
            `expectBroken` matches by rule only (an inverted Story whose break happens at another step); a project rule
            throws and rejects `run()` (`RuleThrew` names the rule); a refused batch drops its marks (I9); the death
            leaves the `pagehide` batch landed under abort (the Story's abort ending); a dead open's answer delivered
            (I11); `run()` returns on a break (the leak Stories); `verdictOf` skips `expectBroken`'s never-broke (I14);
            `propertyTest` stops at the first failing seed (I16 with a rule broken only at the last seed); the
            machine-rule fold calls an `off` rule (I13 with a check that throws); a waiting batch with no ticket and no
            `at` (I20); a throwing rule reported as the expected break (I21: `RuleThrew` names the rule); a memo kept
            for an identity `snapshotIn` returns `none` for (I24: `getSnapshot` of it is not `none`); a Story route
            that starts without `storyCompiled` (a sweep fork with no `RulesDiffer` check, I25); two builds of one id
            in one run, or a bare value beside its ruled form, not refused (I25); a ruled value's terminals not proved
            at Story start (I25: a `TerminalLeft` Story); a driver that holds a `last` map or emits `RuleBroken` (I26).
            [@I1, @I2, @I3, @I4, @I9, @I11, @I13, @I14, @I16, @I19, @I20, @I21, @I24, @I25, @I26]
    T9  Fixtures. Transfers' `hideFlush` and `hiddenRefusing` (`fixtures/transfers/stories/visibility.ts:30-103`: hide 
        issues once; a refused hidden batch retries at once, a single time); `tests/stories/storage.test.ts:58-80` and
            `tests/write-lanes/payment-leave-and-reload.test.ts:184-216` (abort gives CARD with no charge, land gives
            UNSURE, nothing sent: both fates, now named); session's `workspaceHide` (one hide: its second hide, which no
            page can send, is the script fault `AlreadyHidden`); wizard's `reloadedPastHold` (a reload is a death and a 
                boot). No fixture runs two tabs today;
            `shop/back-twice-close` is the first. [@R5, @R6, @R7]
    T10  Boot queue, through `FlowProvider` over a store whose load waits on a gate: words made while Inert, while
            Booting and after ready; two components sending to one actor, the child's effect first; a shared handle
            unmounted before the drain; an attach refused at the drain; a failed load with a sign-in queued (session);
            ready failing; a disposal while Booting; a Story tab reloaded while its words wait, running none of them
            twice. Wrong ending: the header's rename, made first, delivered after the settings bar's. [@I30, @I31]
    T11  Store adapters: `storeContract` on `layerMemory()` from `flow-state/persistence` in Node and on
            `layerIndexedDb()` in real Chrome and Safari; the Transaction table on a stub connection (D1 refused
            `aborted`, a request that throws aborts, quota by name, answered once); a blocked open on a stub `indexedDB`
            (reported at `storageSilent`, a disposal ends); in real browsers a version change mid-batch, a deletion 
                while
            open, two apps on one `database`. Wrong ending: a bfcache batch refused `closed`, after which every 
                persisted
            commit ends `NotSent { NoPersistence }`. [@I32, @I33, @I34]
    T12  Lazy entries, as Stories on the step-15 fixtures (session's `Workspace/Billing`, wizard's `Explainer`,
            kanban's `CardDetail`) and runtime tests: each input of the Lazy entry table at each state; a dormant
            billing record with a held plan change, kept byte for byte through captures, a send dropped `NotAdopted`,
            then adopted with its unknown heard once; a
            closure adopted whole and one refused whole; a second object for one id; a corrupt dormant record opened
            fresh at adoption; a booting tab's send then ensure of billing, delivered (the attach goes first).
            Wrong ending: `ready` loading or decoding the feature; a send adopting it; the held
            charge told twice, or lost when another entry is adopted. [@I35, @I36, @I37, @I38, @I39]
    T13  `flow check` over projects with lazy entries: clean, a load that rejects, a load of another machine, a lazy
            machine whose contract id collides with an eager one's, eager wiring naming a lazy ref, a load that is
            not a literal `import()`. Wrong ending: the collision hidden because its machine was never opened.
            [@I37]
    T14  Story `shop/session-shopper`: the shop whose shopper is not saved, a cart bound to it, a sign-in, an add,
            two more turns, a reload; beside it the saved checkout pays during the block and again after the cart is
            disposed. Wrong ending: the cart's record written with the signed-in name; the add sent with no saved
            Attempt; the report missing, or once per capture; the checkout written during the block, or never after
            it. Beside it, the shop as shipped writes the cart and reports nothing. [@I40]
    T15  Story `draft/closed-while-loading`: two documents opened while their loads are held, both detached, past the
            grace. Wrong ending: no warning, or one per document; a warning for a document whose load had landed.
            [@I41]
    T16  Multi-tab coordinated handover (@task.V3.T27): (a) `Cmd+Click` background open (`openTab(bg, { hidden: true
            })`) reads confirmed `entity/*`/`answer/*` via `Store.loadReadOnly`, receives `TabChannel.BatchLanded`, and
            claims zero locks (`Owner` keeps lock); (b) simultaneous reload of `Owner` vs existing `Second` honors
            `300 ms` `reloadGrace` via explicit timer BEFORE lock acquire (Chrome Duplicate Tab mints fresh `tabId`,
            while fresh visible MPA navigation promotes in `0 ms`); (c) `focus(second)` while `Owner` sits in
            `Marked` or `Backoff` sets `yieldPending`, flushes immediately, steps `StepDownSecond ->
            Edge.pauseAndDrain -> Store.close -> lock.release -> OwnerReleased`, and reconciles `persist: true`
            incarnations from IDB while keeping `persist: false` actors; (d) `Second` shares `ReadObserved` 
                (`afterBatchSeq` /
            `afterInvalidationEpoch`), declines `persist: true` + shared Domain writes `NotSent { NoPersistence }`,
            and guards `ramOnly*` across `Promote`; (e) unexpected fence (`ConstraintError`, `Claimed`, `silentLose`,
            or `freeze -> resume` conflict) locks terminally into `"OwnershipLost"`, keeps `Held` retries honest
            (`Bug 2C`), and sets `StoreLost` before closing/waiters (`Bug 2B`); (f) Bug 2A backoff + `T115`
            `Incarnated -> Ended(Restored)` order. [@I12, @I27, @I28, @I42, @I43, @I44, @I45, @I47, @I49]
    T17  Browser bfcache, Chrome freeze, & Android lockless path: Safari 26.6 `hide(main, { persisted: true })` enters
            `EdgePhase.Suspended` (deferring landed/refused answers cleanly until `resume`), calls `Store.suspend()`
            with zero IDB writes (`Fake.storage.failComplete()` keeps batch recoverable), drops lock cleanly, and
            `show(main, { persisted: true })` triggers reload for `wasOwner: true` while `Second` (`wasOwner: false`)
            syncs via `TabChannel` preserving local state; Chrome `freeze -> resume` checks claim (`loadReadOnly`
            while `hidden`, `verifyClaim` when visible), marks placed answers `Marked("resume")`, and resumes held
            admission (`driver.admit()`) cleanly; `Fake.locks.absent()` + `Fake.locks.reject()` probe `WhoIsOwner`
            without evicting live owners. [@I29, @I46]
    T18  `SnapshotDeps` `O(affected + expired)` reactivity (@task.V3.T171 seam): updating `.carries` or `Entity.get`
            cards OR advancing deterministic `now` past `earliestStaleAt` updates affected/expired snapshots without
            `PublicationDrift`, leaving unrelated actors' memo entries identical (`reuse`). [@I48]
