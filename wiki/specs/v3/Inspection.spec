spec Inspection
status        proposed
basis         Pre-coding analysis, to follow as best-guess guidance and revisable whenever building shows it wrong;
              each change and its reason is recorded in wiki/specs/specs.log. Written from @plan.Inspection and the
              first slice in `src/host/inspect.ts` & `src/host/inspect-cut.ts`.
location      packages/flow-state-v3/src/host
provides      inspect, Model, PersistenceStatus, attachInspector, InspectorBuffer, InspectorRecord, trace.export,
              trace.import, render, appFingerprint
derives_from  [
              @plan.Inspection.O1,
              @plan.Inspection.O2,
              @plan.Inspection.O3,
              @plan.Inspection.O4,
              @plan.Inspection.O5,
              @plan.Inspection.O6,
              @plan.Inspection.D2,
              @plan.Inspection.D3,
              @plan.Inspection.C2,
              @plan.Machines.O2,
              @plan.Machines.O5,
              @plan.LazyFeatures.O5,
              @plan.EntityDomains.O2,
              @plan.CommandLine.O4,
              @task.V3.T49
              ]

requirements
    R1  `inspect(app)` reads an app without running it
        source  @plan.Inspection.O1; @plan.LazyFeatures.O5.
        must    `inspect(app)` returns a `Promise<Model>`. It loads every lazy entry, unopened ones included, once
                each, and compiles the App; it runs no machine callback, guard, mapper, adapter, Layer or service,
                builds no Runtime and touches no storage. A rejected load rejects with one `FlowError`
                `EntryLoadFailed` naming the entry's id; a construction error rejects with that construction
                `FlowError`. The Model of an app with lazy entries equals the Model of the same app with each entry
                eager, except each entry's `loading` (`"lazy"` or `"eager"`) and the fingerprint.
                Case: `workspaceBilling` (session) with `billing` lazy: the loader runs once and the Model lists
                `Workspace/Billing` with `loading: "lazy"`; the wrong ending is a Model without Billing, or a loader
                never called because no Runtime opened it.

    R2  The Model lists the structure, plain and readonly
        source  @plan.Inspection.O1; @plan.Inspection.O6; @plan.Machines.O2; @plan.Machines.O5.
        must    `Model` is an exported Schema; `inspect(app)`'s value decodes with it and holds no closure, Effect,
                Layer, service or live state. Its ids are `string` (a tool's view across apps, a stated widening under
                @convention.public-types PT4). It lists: the app id; each entry with its id and `loading`; per machine
                its id, persisted flag, initial state, Schemas (memory, props, events, emits, each by field name),
                states (path, parent, default child, terminal, the walk's markers), transitions (source state, event,
                place, target and whether it is by history, guards with what each reads (a state token, an operation's
                lane, a port) and its deny codes, actions naming the operation each commits or reads, whether it updates
                memory, raises with each copy state of the slot's fragment handled or skipped, the count of sends whose
                target is chosen at run time, emits, the walk's markers `shadowed`, `unreached` and `unsourced`),
                schedules (name, state, the event it sends, whether entry arms it, the events that arm and disarm it,
                `key` fields or null and whether `restartOn` is declared, each pause reason by name), placements,
                outcome edges (operation, outcome, event), context reads (slot, provider machine, the fields read, the
                event a change raises), props reactions (prop, event), its fragments under their instance names
                (definition id, kind, `.each` with what it copies and its max, exits, callbacks, guards, emits,
                operations) and its rules (invariants with their state, turn rules with their event, terminals); each
                fragment definition the machines place, by id, read as a machine is; every operation (contract, verb,
                concurrency, key fields, input fields, idempotency `"attempt"` or its fields, services by key); each
                entity domain as recorded (field names, markers, never functions); the static actor-send graph; the
                check's warnings (code, what each names); and `appFingerprint`. These are what `flow graph` prints
                (@task.V3.T154), so the graph reads the Model alone.
                Case: sign-in's `AuthSession`: its schedule lists `key`, `restartOn` and the pause reasons by name, and
                its emits list `SignedIn` with its fields; the wrong ending is a schedule shown without its pause
                reasons or emits missing because no turn ran.

    R3  Equal App code gives equal Model bytes; the fingerprint covers the whole Model
        source  @plan.Inspection.O1; @plan.Inspection.D3.
        must    `render(model, "json")` is the Model's canonical codec bytes, equal for equal App code on every
                host, whatever order the app's `machines` record was written in. `appFingerprint` is `"sha256:"`
                plus 64 lowercase hex characters of SHA-256 over the canonical Model with `appFingerprint` left
                out; any change to a lazy entry's content, a deny code, a schedule or a transition changes it.
                There is no public fingerprint function.
                Case: the same session app declared with `machines` keys in two orders: equal bytes, equal fingerprint;
                the app with one more transition: a different fingerprint.

    R4  Deny codes come from type facts or inspection refuses
        source  @plan.Inspection.D2; @plan.CommandLine.O4.
        must    Each guard lists the deny codes its literal return type allows, read by the one source-and-type
                facts adapter the CLI's check shares. When complete facts for a guard that can deny are not given,
                `inspect(app)` rejects with one `FlowError` `TypeFactsUnavailable` naming each such guard's place,
                never an empty list read as exhaustive. A guard that cannot deny (state, idle and port guards)
                needs no facts. The internal `inspectWith(app, facts)` reads the Model with the facts
                `typeFactsOf(files)` reads from source; the CLI and Flow's tests use it, and neither is on a
                public route (Q1).
                Case: `inspect(authApp)` with no facts: rejects `TypeFactsUnavailable` naming the session's code guard;
                the wrong ending is a Model whose guard lists `denyCodes: []`.

    R5  `inspect(runtime)` returns the whole committed cut
        source  @plan.Inspection.O1; @spec.Host.I6; @spec.Operations.R8; @spec.Operations.I11.
        must    The cut is frozen plain data with faithful in-process values (raw, never redacted): `lifecycle`,
                `sequence` (the last accepted evidence sequence), `now` (the Runtime clock), `version` (the
                publication version, @spec.Host.I6); `work`, each item with what it `waitsFor`; per actor its
                `state`, `props`, `revision`, `mailbox` depth, `schedules` (a running one with `dueAt`, a paused one
                with `left` and `pausedBy`), `placements`, fragment `incarnations` (`active` or `frozen`), `issues`
                and `uses`; `lanes` by identity (the first slice's fields plus binding and the releasing mark);
                `releasing` calls, each with its operation, key and `age` (now minus release), and `overdue` derived
                strictly from `releaseAge >= disposalBound` (@spec.Operations.I11; never timer/alarm absence, fixing
                `inspect-cut.ts:403`); `resources` (entry key, state, holds); `streams` (per session: operation, key,
                state, drop, proof, losses, raw unredacted `last`/`bookmark` matching `read(ref)` per R5 — fixing
                in-process redaction at `inspect-cut.ts:415-431` — filled, counters and `flags`, R14); `domains` (per
                entity: `confirmedFields`, `unconfirmedFields`, `contestedFields`, `existence`, `activeClaims`,
                `queuedWrites`, `marks`, `forcedRepair`; per domain read answer: `state` `Pending | Landed | Gone |
                Denied`, `tag?`, `stale`, `staleAfter`, `landedAt`, `hasMore`, `error?`, `lastError?`, `pages`, `run`,
                `placedBy`; `listen` pending echoes — fixing `entity/` prefix split); `persistence` (`Persisted`,
                `NoPersistence`, `SecondTabNoPersistence`, or `OwnershipLost`); `timers`; `lazyEntries`.
                Hydration provenance is @task.V3.T116's.
                Case: transfers mid-checkout with a transfer held and a released call past its bound: the cut lists the
                lane `Held`, the releasing call with its age and `overdue: true`; the wrong ending is a cut that
                omits the released call because no snapshot shows it.

    R6  The cut is passive and reads only committed state
        source  @plan.Inspection.O1; @plan.Inspection.V2; @spec.Host.R12.
        must    `inspect(runtime)` is synchronous; it starts no work, adopts nothing, touches no storage, emits no
                evidence and leaves `sequence` unchanged; two reads at one point, at one instant, are equal (a test
                pins the clock, since the cut carries `now`). Called while a turn is
                in progress (from user code inside the turn) it returns the cut before that turn, never a mix of
                revisions. A Story checkpoint's `inspection` equals `inspect(runtime)` at the step's end. It works
                on a constructed, ready, disposing or disposed Runtime.
                Case: an `updateMemory` that calls `inspect(runtime)`: the actor's `revision` and the cut's `sequence` 
                it
                sees are the pre-turn ones; the wrong ending is the turn's own half-written memory.

    R7  Evidence has one sequence and names schedule and emit events
        source  @plan.Inspection.O4; @plan.Machines.O2; @plan.Machines.O5.
        must    Every evidence record a sink or a trace carries has one Runtime-global `sequence` starting at 1 and
                rising by 1 across every kind; a committed turn's records are contiguous; a rolled-back turn leaves
                one turn record with result `failed` and its code. Kinds include `emit` (name, payload, instance,
                copy key) and `schedule` with `arm`, `fire`, `restart`, `pause`, `resume` and `disarm`; pause and
                resume carry their reason names. A record is delivered only after the state it describes is
                published.
                Case: sign-in's code expiry: arm at the code step, pause on `Hidden`, resume, fire; the wrong ending is 
                a
                fire with no arm before it, or an emit with no record.

    R8  Inspector sinks: a callback or a bounded buffer
        source  @plan.Inspection.O3.
        must    `attachInspector(runtime, callback)` returns `{ drain, dispose }`; `attachInspector(runtime,
                { capacity? })` returns an `InspectorBuffer`, `{ drain, dispose, snapshot, clear }`. Records are
                accepted with publication and delivered on a later task in sequence order, never inside a turn; a
                stalled callback never delays a turn, send, context wave or capture. `capacity` is an integer from 0
                up, default `RuntimeDefaults.inspectorCapacity` (set from the bench); `snapshot()` returns
                `{ records }`, the newest `capacity` records in sequence order; overflow drops the oldest, and the
                gap shows in the records' sequences. `clear()` empties the window and never resets the sequence.
                `drain()` resolves once every record accepted when it was called is delivered. `dispose()` delivers
                that prefix, detaches, is idempotent, and no callback runs after it resolves; a disposed buffer's
                `snapshot()` returns its last window. No buffer is persisted.
                Case: capacity 2 and records 1 to 5: `snapshot().records` holds sequences 4 and 5; after `clear()` and
                one more record, it holds sequence 6 alone; the wrong ending is sequence 1 restarting after clear.

    R9  Sink refusals and late attachment
        source  @plan.Inspection.O3.
        must    An invalid capacity (negative, fractional, not finite) throws `InvalidInspectorCapacity` before
                attaching. A callback attaches to one Runtime once: attaching the same callback again, to that or
                another Runtime, throws `InspectorAlreadyAttached`. Attaching to a disposing or disposed Runtime
                throws `RuntimeDisposed`. A sink attached before `ready()` resolves sees every record from sequence
                1 (the Runtime keeps its bootstrap records until then); a late attachment (after `ready()` resolved)
                first gets a `Missed` record naming the last sequence it missed and a `Snapshot` record holding the
                redacted cut, then later records only. A callback that throws detaches only itself; its `drain` and
                `dispose` reject with `InspectorSinkFailed`, also when it throws while `dispose` delivers its prefix;
                every healthy sink receives one `SinkFailed` record naming it, which takes no sequence (`after` names
                the record whose delivery threw), so the sequence never moves for a sink. A callback's undelivered
                queue has no bound and drops nothing. Runtime disposal delivers terminal lifecycle records, consumers
                before providers.
                Case: a callback throwing on the third record beside a buffer: the buffer keeps every record and gets 
                the
                diagnostic; the throwing sink's `dispose()` rejects `InspectorSinkFailed`; the wrong ending is the
                Runtime or the buffer stopping.

    R10  Sensitive values leave the process only as keyed digests
        source  @plan.Inspection.O5; @plan.EntityDomains.O2; @plan.Diagnostics.O3.
        must    In-process reads (`getSnapshot`, `read(ref)`, checkpoints, `inspect(runtime)`) carry raw values.
                Every way out redacts: inspector records (callback and buffer), the `Snapshot` record, exported
                traces, every trace print (`render(trace, "text" | "raw" | "json")`, `traceView`, the CLI's text and
                json with checkpoints), FlowError summaries and details, Story failure and verdict summaries
                (`StoryFailed.message` included), and `render(model)`, `trace.summary` and `trace.compare`. A value
                under a Schema annotated `sensitive: true` (on the node or on a check after it) or a
                `Schema.Redacted` node, at any depth of an event, input, memory, props, context, key, output,
                error, stream value or entity field, and whatever its type (string, number, Option, Map, Set,
                class, record key), leaves as `"hmac:"` plus 64 lowercase hex characters of
                HMAC-SHA-256 over its canonical bytes. Mechanism [decided: agent builder 2026-11-29]: one owner,
                `redact.ts`, digests each record by Schema position where its way out builds it; `redact-positions.ts`
                names each record's positions (a published memory; an event's, emit's or props' payload; a minted or
                schedule key; a cut row's memory, context and props; the input an actor's name decodes to). Each
                value it digests is learned, and text is rewritten only where it is free (an Error message, a
                pretty Cause, a verdict summary, a name or key quoting a secret): a sensitive string wherever it
                appears, glued to other letters too; a number where no digit touches it; a request's input or a
                fake's truth as a whole word (Q15). A one-character secret is never looked for in text, and a tag
                is never rewritten. A FlowError's details reach a way out only through its message, which is free
                text. Why: learning strings and rewriting text left numbers, containers, record keys, props and
                glued secrets raw; a Schema position digests every type. Reverse: learn-and-rewrite only.
                HMAC and SHA-256 are one pure module, `platform/hmac.ts` [decided: agent builder 2026-11-29], checked
                against FIPS 180-4 and RFC 4231 cases 1-7 and against `node:crypto`'s bytes. Why: export, prints and
                fingerprints are synchronous and must give equal bytes on a server and in a browser (@plan.Inspection
                V1); WebCrypto answers only asynchronously and `node:crypto` is absent in a browser, so no platform
                hash serves both. Reverse: a vetted synchronous library, once a dependency is agreed. The key is 32
                random bytes per Runtime, never exported or
                persisted. A Story run's key is the project's `digestKey` from `flow.config.ts`, which the config
                reads from the environment and never commits; with none, a key drawn once per process, and `flow check`
                warns `NoDigestKey` once (`story run`, `trace` and `graph` print no `NoDigestKey` warning on stderr;
                [decided: user 2026-12-01], cli-formats/14-interview-results.md Q5 A). A key derived from the
                Story id or seed is forbidden, since both are public (Q4). A value with no canonical form leaves as
                `{ unencodable: <Schema identifier> }`. In exported traces every entity and resource value and every
                Story fake truth and request input leaves as field names with digests, sensitive or not. In CLI terminal
                text (`flow trace`, `flow story run`), only Schema-`sensitive` fields are digested and print as `#xxxx`
                (4 hex of the digest), while non-sensitive request inputs and fake truths print plain ([decided: user
                2026-12-01], cli-formats/14-interview-results.md Q4 A).
                Machine ids, versions, kinds, sequences, state paths, tags and codes are never redacted; an actor
                name, key or idempotency value made from a sensitive field leaves as its digest. A `Redactable`'s own
                `redact()` is never consulted. A sensitive record key leaves as its digest. A Story's printed
                source (samples, sweeps) is not a way out (Q11). Error messages and pretty Causes (`Cause.pretty`) are 
                digested on every printed path: Story
                failure and verdict summaries, `story run` and `flow trace`; a raw Cause stays in process
                (@spec.Diagnostics.R9). No fixture has a sensitive constant in a domain
                condition until the entity domains (@task.V3.T171), so `render(model)`'s constant rule has no red.
                Case: the checkout's card number `4242 4242 4242 4242`: raw in `read(ref)` and the checkpoint's
                `inspection`; `hmac:` plus 64 hex in the buffer, the callback, the export and `render(trace,
                "json")`; the wrong ending is the number, its last four digits or `<redacted>` text anywhere out.

    R11  A Trace exports to canonical bytes and imports with validation
        source  @plan.Inspection.O2; @plan.Inspection.O4; @plan.Inspection.C1.
        must    A Story run's Trace holds `kind`, `version`, `storyId`, `appId`, `appFingerprint`, `seed`, its
                events, uniquely named checkpoints, `outcome` (`"completed"` or `"failed"`), `end` (null when the
                run failed before end capture), `failure` and `cleanup`; it keeps every event. `trace.export(trace)`
                is synchronous, needs no App, and returns the canonical bytes of the redacted Trace.
                `trace.import(bytes)` is synchronous, returns the Trace, and throws one `FlowError`, checking in
                order: the
                codec (`CodecMalformed` with its reason, `CodecSchemaMismatch` with path and summary, never data);
                kind, version and a closed schema (`InvalidTraceRecord` for an unknown or omitted member); identity
                fields; strictly increasing sequences; lane and field correlations; lifecycle `active`, then
                `disposing`, then `disposed` per incarnation (`InvalidLifecycleTransition`); outcome consistency,
                so a failed cleanup never reads `completed` and `completed` has an `end` (`InvalidStoryEvidence`);
                `cleanup` is `"done"` or `"failed"`. Exporting an imported Trace gives the same bytes; import
                cannot tell a raw value in hand-made bytes from a digest, so an artifact only Flow wrote is safe. A 
                Trace holds no closure, Effect, Layer, live ref, Cause, stack or fiber id,
                and is never a restore, hydrate or Story input.
                Case: the checkout's run: `export`, `import`, `export` gives equal bytes; a byte-order mark fails
                `CodecMalformed` `utf8`; sequences 3 then 2 fail `InvalidTraceRecord`; the wrong ending is a second
                export digesting the digests again.

    R12  `render` prints a Model deterministically
        source  @plan.Inspection.O6.
        must    `render(model, "text" | "json" | "mermaid")` is synchronous and deterministic. `text` prints each
                machine's states, transitions, guards with deny codes, outcome edges, schedules, emits and sends,
                each domain as declaration sentences, and marks lazy entries; `json` is the canonical Model;
                `mermaid` draws a state diagram per machine and a flowchart of sends and context reads. A sensitive
                constant leaves as `{ sensitive: <Schema identifier> }`, never as an unkeyed hash. The testing
                route's `render(trace, format)` is the trace printer; this route's `render` takes a Model.
                Case: the session Model: `text` marks `Workspace/Billing` lazy; `mermaid` opens with `stateDiagram-v2`
                per machine; the wrong ending is two calls giving different text.

    R13  Trace projections read Traces and run no application code
        source  @plan.Inspection.O6; @plan.CommandLine.O4.
        must    `trace.summary(trace)` gives counts, a per-actor timeline and the outcome. `trace.sections(trace,
                filters?)` gives the closed list of sections: transitions, sends, emits, schedules, lifecycle,
                resources, lanes, endings, repairs, restore, hydration, adoption, diagnostics; filters are data
                (`actor`, `attempt`, `read`, `entity` key with sequence, `issuesOnly`). `trace.compare(a, b)` answers
                `Equal`, `Different` (naming the first fact that differs) or fails `ArtifactIdentityMismatch` when
                `appId`, `appFingerprint` or `version` differ. `trace.coverage(model, traces)` lists declared
                transitions, deny codes, outcome edges, schedules and sends no Trace exercised. A selector absent
                from the Model fails `InvalidArtifactOperand` (@task.V3.T174 owns that code); one known to the
                Model but absent from the Trace answers none. A Trace keeps every event, so `EvidenceUnavailable`
                (an answer over a window that begins with a `Missed` record) is `flow explain`'s (@task.V3.T154);
                T49 catalogues it.
                Case: the checkout run compared with itself: `Equal`; with a run of the session app:
                `ArtifactIdentityMismatch`; the wrong ending is `Different` across two apps.

    R14  Stream session flags are diagnostic facts that decide nothing
        source  @plan.Inspection.O1; @plan.Diagnostics.O2.
        must    The cut's stream session row lists `flags`, the Plan's nine: the six below and the built
                `ReleaseOverdue`, `DeliveryDenied` and `FillsOtherKey`, each set once when its condition first holds
                and kept for the session's life, with one `StreamFlagged { flag, operation, key }` record when set;
                no flag changes a session's state or any ending. `ValuesWhileDown`: a value arrived while the session
                `RegistrationChurn`: the session reopened while its own previous call was still releasing (it
                entered waiting). `ProofWithoutPosition`: a live proof on a positioned `"every"` stream named no
                position. `PingsWithoutLive`: a ping arrived on a connection that never went live. `IdleWithoutPing`:
                a `Silent` end of a connection with no ping since it connected. `FillsUntouched`: a session whose
                operation declares `fills` delivered values while live and none changed the fills field, set when
                the session ends (Q16).
                Case: chat's messages: `down`, then an `emit` before `live`: the row lists `ValuesWhileDown` and the
                message is handled as the session's rules say; the wrong ending is a flag that drops the message.

    R15  Inspection stays out of production bundles
        source  @plan.Inspection.C2.
        must    `src/index.ts`, `src/react/index.ts` and `src/host/persistence.ts` reach, through their static and
                dynamic and bare (`import "x"`) imports, no module of the inspect route (`src/host/inspect*.ts`), the
                trace records and printers (`src/host/trace*.ts`), the type-facts reader (`oxc-parser`) or the CLI
                The shared codec (`src/core/codec.ts`, @spec.Codec) is not an inspection module.
                Case: a root import that pulls `host/inspect.ts` through the testing route: the check names the chain.

    R16  Each inspection code is catalogued
        source  @plan.Diagnostics.O2; @plan.Inspection.O2 to @plan.Inspection.O6.
        must    `CATALOG` has `CodecMalformed` (reasons `utf8`, `json`, `nonCanonical`, `cycle`, `negativeZero`,
                `nonFinite`, `loneSurrogate`, `notPlain`, `sparse`), `CodecSchemaMismatch`, `TypeFactsUnavailable`,
                `InvalidInspectorCapacity`, `InspectorAlreadyAttached`, `InspectorSinkFailed`, `InvalidTraceRecord`,
                `InvalidLifecycleTransition`, `InvalidStoryEvidence`, `ArtifactIdentityMismatch`, and `NoDigestKey`,
                each classed `Failure`, and `EvidenceUnavailable`, which no FlowError carries.
                Case: `CATALOG.InspectorSinkFailed.class` is `"Failure"`; the wrong ending is a code outside the catalog
                (a Flow defect).

open
    Q1  Type facts outside source tooling [decided: agent orchestrator 2026-11-29] An internal `inspectWith(app, 
        facts)` and `typeFactsOf(files)` (`src/host/inspect-facts.ts`, re-exported by
        `src/host/internals.ts`) serve the CLI and Flow's tests; a bare `inspect(app)` keeps D2.
        Why: most fixture apps carry deny guards. Reverse: relax D2.

    Q2  Sink records carry `{ sequence, evidence }` [decided: agent requirements 2026-11-29] Evidence has no sequence 
        today; a sink record is `InspectorRecord`, tagged `Evidence { sequence, evidence }`,
        `Missed { through }`, `Snapshot { sequence, cut }` or `SinkFailed { after, diagnostic }`. `evidence` and
        `cut` are their digested JSON forms (`DigestedEvidence`, `Digested`); `Snapshot.sequence` equals
        Why: R7 needs one sequence on every record and R9 needs the two late-attach records; a field on every core
        evidence variant would touch every writer. Reverse: add `sequence` to each `Evidence` variant.

    Q3  Overflow is shown by sequence, not a counter [decided: agent requirements 2026-11-29] `snapshot()` returns `{ 
        records }` as the Plan says; a gap in sequences is the omission's mark.
        Why: sequences are gap-proof and no second count can drift from them. Reverse: add `dropped` to snapshot.

    Q4  The Story digest key is the project's [decided: user 2026-12-01] `defineConfig({ digestKey })` reads it from 
        the environment; with none, a per-process random key and one `NoDigestKey`
        warning in `flow check` only (`story run`, `trace` and `graph` print nothing on stderr for it);
        a live Runtime draws a fresh key. A fresh module registry stands in for a second process in
        the pin. Why: repeat-stable without polluting every Story run's stderr (Q5 A). Reverse:
        warn on every command's stderr.

    Q5  An imported Trace is not redacted twice [decided: agent requirements 2026-11-29] `trace.import`'s Trace is 
        marked as already redacted (in a private WeakSet, as `Flow.private` fields are
        kept), and `trace.export` writes such a Trace's values as they are.
        Why: otherwise export, import, export digests the digests and R11's round trip fails. Reverse: carry a
        `redacted` member in the artifact schema.

    Q6  `trace.import` throws as the Plan says [decided: agent orchestrator 2026-11-29] Why: a Result is a Plan change 
        left for the user. Reverse: a Result once the user agrees.

    Q7  Flag definitions [decided: agent requirements 2026-11-29] R14's six new definitions are read from the names and 
        @plan.Diagnostics.O2's "read the session's facts".
        Why: no Spec defined them. Reverse: the Streams Spec owner rewrites a definition, with a log line.

    Q8  Late means after `ready()` resolved [decided: agent requirements 2026-11-29] A sink attached before `ready()` 
        resolves sees the bootstrap records from sequence 1, as the Plan says.
        Why: the Plan names what an early sink sees. Reverse: late means any accepted record before attach.

    Q9  The cut's new members are pinned when built [decided: agent requirements 2026-11-29] The requirements commit 
        lands the types of the new words (Model, the `inspect(app)` and buffer
        overloads, `trace`, `render(model)`) with bodies that refuse; the cut's new members, the Trace's header
        members and the callback form's `drain` are checked by Schema decode in the reds and pinned two-sided in
        `tests/types/inspection.test-d.ts` by the build. Why: typing them now means building `cutOf` and the run's
        trace, and a placeholder value would pass a pin while lying. Reverse: land them with refusing bodies.

    Q10  Schedule changes are one `Schedule` evidence tag [decided: agent requirements 2026-11-29] `Schedule
        { schedule, address, action, reasons }` with `action` one of arm, fire, restart, pause, resume and
        disarm; today's `Paused` and `Resumed` fold into it, and `Emitted` is the emit kind.
        Why: one tag per Plan kind keeps the closed kind list of R11. Reverse: keep Paused and Resumed and add
        four tags.

    Q11  A printed Story is source, not a way out [decided: agent requirements 2026-11-29] Samples and sweeps print a
        Story's inputs raw, so the printed Story replays. Why: it is the developer's own test data written back to
        their repository; a digest would not replay. Reverse: print sensitive inputs as a named placeholder.

    Q12  **`RuntimeCut.persistence` and `RuntimeCut.domains` (`T27`, `T171`)** [decided: agent design-lead 2026-12-01]
        `RuntimeCut.persistence` widens to `PersistenceStatus` (`"Persisted" | "SecondTabNoPersistence" |
        "OwnershipLost" | "NoPersistence"`), derived from `world.ownership` (eliminating `evidence.secondTab()`).
        `RuntimeCut.domains` exposes full `{ entities, answers, listen }` (fixing the `"entity/"` prefix bug in
        `inspect-cut.ts:501`); stream members remain `@spec.Hydration.R14`. Why: operators and React views need live
        fencing and entity/answer visibility without private internals. Reverse: keep aggregate counts only.

    Q13  A Trace's fingerprint reads no source and loads nothing [decided: agent builder 2026-11-29] It is the
        fingerprint of the Model of the eager machines, each lazy entry by its id, deny codes left out; it equals
        `inspect(app)`'s for an app with no lazy entry and no guard that can deny. Why: a Story run is synchronous and
        has no type facts. Reverse: a fingerprint read once, asynchronously, before the run.

    Q14  Records reach a sink on a microtask after their publication [decided: agent builder 2026-11-29] The
        Runtime's evidence log marks each publication; a sink is given no record past the mark. Why: R7's "after the
        state it describes is published", from outside any Runtime fiber, where no task may be forked. Reverse:
        deliver through an Owner's task.

    Q15  Blanket request-input and fake-truth redaction applies to exported artifacts only [decided: user 2026-12-01]
        In exported traces (`trace.export`), every request input and fake truth leaves as field names with digests
        (sensitive or not); in CLI terminal text (`flow trace`, `flow story run`), only Schema-`sensitive` fields are
        digested (printed as `#xxxx`, 4 hex), keeping non-sensitive request inputs and fake truths plain
        (cli-formats/14-interview-results.md Q4 A). Why: blanket redaction in terminal traces hid plain ids like
        `lineId` and `cartId`, breaking comprehension while `@plan.Inspection.O5` scoped blanket redaction to artifacts.
        Reverse: digest request inputs and fake truths in CLI text too.

    Q16  `ValuesWhileDown` and `FillsUntouched` are built [decided: agent builder 2026-11-29] Values after a
        `Down` stay in its batch, so the core discards them and flags `ValuesWhileDown`; the host no longer cuts the
        batch at `Down`, where the call's interruption dropped them unseen. `FillsUntouched` is set when a session ends
        with live deliveries none of which changed its operation's `fills` field, and its one `StreamFlagged` record
        is the place to read it, since no cut lists an ended session. Why: the close review showed the core's rule
        unreachable and the flag readable from its record. Reverse: flag at the first untouched delivery.

    Q17  The Error-message check reads the digested holder [decided: agent builder 2026-11-29] No path prints the
        commit's Error message (none did when the red was written), so `shop/holder-refused` checks that the holder
        its step prints is a digest. Why: the red's presence check could never pass. Reverse: print a die's message
        in the trace, digested.

    Q18  Flow's own tests read raw evidence through an internal hook [decided: agent builder 2026-11-29] `onEvidence`
        (internals only) hears each record as it is accepted; the public callback gets redacted records later.
        Why: the Story run and many tests read the Runtime's records synchronously. Reverse: none; the hook is
        internal.

model
    StateInventory = Each state has one owner and one writer.
        S1  Sequence: the last accepted evidence sequence, per Runtime. Owner the driver's evidence acceptance.
            Readers sinks, `inspect(runtime)`, the Story trace. Not saved.
        S2  Sink registry: the Runtime's attached sinks, by identity, in attach order. Owner `attachInspector`
            and each sink's detach. Reader the delivery task. Not saved.
        S3  Attached marks: a WeakSet of callbacks ever attached. Owner `attachInspector`. Reader its
            `InspectorAlreadyAttached` check. Not saved.
        S4  Sink life: `Attached | Failed | Disposing | Disposed`, per sink. Owner the sink's own transition
            (table below). Readers `drain`, `dispose`, delivery. Not saved.
        S5  Undelivered queue: records accepted and not yet delivered, per sink. Owner delivery (appends at
            acceptance, removes at delivery). Readers `drain`, `dispose`. Not saved.
        S6  Buffer window: the newest `capacity` delivered records, per buffer. Owner delivery and `clear`.
            Reader `snapshot`. Not saved.
        S7  Digest key: 32 bytes per Runtime, or the Story run's key. Owner Runtime construction, or the Story
            run. Reader the redactor. Never saved or exported.
        S8  Imported marks: a WeakSet of Traces `trace.import` returned. Owner `trace.import`. Reader
            `trace.export`. Not saved.
        S9  Session flags: the set flags per stream session. Owner the stream session's step (core). Readers
            the cut, evidence. Not saved.

    SinkLife = One sink's life (S4). Rows are inputs; a cell names the next state and what happens.
        record accepted  Attached: append to S5. Failed, Disposing, Disposed: nothing.
        delivered        Attached: callback runs, or the record enters S6 (oldest evicted past capacity).
        callback throws  Attached or Disposing: Failed; detached from S2; S5 dropped; one `SinkFailed` record
            (no sequence) to every healthy sink; a pending `drain` or `dispose` rejects `InspectorSinkFailed`.
        drain()          Attached: resolves when S5 holds no record accepted before the call. Failed: rejects
            `InspectorSinkFailed`. Disposing: resolves with the dispose. Disposed: resolves at once.
        dispose()        Attached: Disposing; delivers S5's prefix; then Disposed, detached, resolves. Failed:
            rejects `InspectorSinkFailed` each call; stays Failed. Disposing: the same promise.
            Disposed: resolves at once.
        Runtime disposes Attached: terminal lifecycle records accepted (consumers before providers), delivered;
            the sink stays Attached and then sees no records. Others: nothing.
        clear()          buffer only, any state: S6 emptied; S1 untouched.
        snapshot()       buffer only, any state: S6 in sequence order.

invariants
    I1  `inspect(app)` runs no user closure, Layer or service and builds no Runtime. [@R1]

    I2  For equal App code, `render(inspect(app), "json")` bytes are equal; the fingerprint is SHA-256 of the canonical 
        Model without it. [@R3]

    I3  No guard that can deny is listed with an empty deny list read as complete. [@R4]

    I4  `inspect(runtime)` changes nothing: S1, storage and every actor are equal before and after. [@R6]

    I5  A read inside a turn sees the cut before that turn. [@R6]

    I6  Records reach each sink in strictly increasing sequence; sequences rise by 1 per accepted record. [@R7, @R8]

    I7  A buffer's window holds at most `capacity` records, the newest ones. [@R8]

    I8  No raw sensitive value appears in any inspector record, exported byte or CLI output; no entity, resource, 
        fake-truth or request value appears in any inspector record or exported byte. [@R10]

    I9  `trace.export(unwrap(trace.import(trace.export(t))))` equals `trace.export(t)`. [@R11]

    I10  A flag never changes a session's state or an ending. [@R14]

    I11  No production entry reaches an inspection module. [@R15]

coverage
    @R1    enforced_by [@I1]         proven_by [@T1]
    @R2    enforced_by [@I1]         proven_by [@T1, @T8]
    @R3    enforced_by [@I2]         proven_by [@T1]
    @R4    enforced_by [@I3]         proven_by [@T1]
    @R5    enforced_by [@I4]         proven_by [@T2]
    @R6    enforced_by [@I4, @I5]    proven_by [@T2]
    @R7    enforced_by [@I6]         proven_by [@T3]
    @R8    enforced_by [@I6, @I7]    proven_by [@T4]
    @R9    enforced_by [@I6]         proven_by [@T4]
    @R10   enforced_by [@I8]         proven_by [@T5, @T10]
    @R11   enforced_by [@I9]         proven_by [@T6]
    @R12   enforced_by [@I2]         proven_by [@T7]
    @R13   enforced_by [@I9]         proven_by [@T7]
    @R14   enforced_by [@I10]        proven_by [@T3]
    @R15   enforced_by [@I11]        proven_by [@T9]
    @R16   enforced_by [@I6]         proven_by [@T9]

tests
    T1  Model (`tests/inspection/model.test.ts`): the session app and its lazy Billing, eager twin, loader counts, 
        `EntryLoadFailed`, key order, fingerprint change, a spy on every closure and Layer,
            `TypeFactsUnavailable` on the auth app. [@R1..@R4]
    T2  Cut (`tests/inspection/cut.test.ts`): the cut's members decoded by a Schema written from R5, a read inside a 
        turn, a checkpoint equal to the read, sequence unchanged. [@R5, @R6]
    T3  Events and flags (`events.test.ts`, `flags.test.ts`): sign-in and home schedule and emit records with one 
        sequence; one chat Story per flag and its wrong ending. [@R7, @R14]
    T4  Sinks (`inspector.test.ts`): capacity 0, 1, 2 and default, overflow, clear, drain, dispose, the refusals, late 
        attach, a throwing callback beside a buffer. [@R8, @R9]
    T5  Redaction (`redaction.test.ts`): the checkout card and the transfer account number on every way out, raw in 
        process; repeat-stable Story digests. [@R10]
    T10  Digest key (`digest-key.test.ts`): the project key repeats across two module registries; none warns
            `NoDigestKey` once and does not repeat. [@R10]
    T6  Trace artifact (`trace-artifact.test.ts`): round trip, every invalid import vector with its code. [@R11]
    T7  Render and projections (`render.test.ts`): text, json, mermaid; summary, compare's three results, coverage. 
        [@R12, @R13]
    T8  Types (`tests/types/inspection.test-d.ts`): two-sided pins of every new word. [@R2, @R8, @R11]
    T9  Route and catalog (`tests/package/inspect-route.test.ts`, `codes.test.ts`). [@R15, @R16]
