spec Hydration
status        proposed
basis         Pre-coding analysis, to follow as best-guess guidance and revisable whenever building shows it wrong;
              each change and its reason is recorded in wiki/specs/specs.log. Written from @plan.ServerRendering,
              @plan.LazyFeatures.O4 and @plan.Testing.O7 for @task.V3.T115; it closes the Records companion's hole H4.
location      packages/flow-state-v3/src/core, packages/flow-state-v3/src/host
provides      dehydrate, Hydration, the merge table, Source.Hydrate, the Story words dehydrate and hydrate, Hydrate,
              the hydrate overlay, the hydrate hold, hydration provenance
derives_from  [
              @plan.ServerRendering.O1,
              @plan.ServerRendering.O2,
              @plan.ServerRendering.O3,
              @plan.ServerRendering.O4,
              @plan.ServerRendering.O5,
              @plan.ServerRendering.O6,
              @plan.ServerRendering.O7,
              @plan.LazyFeatures.O4,
              @plan.Testing.O7,
              @plan.Inspection.O2,
              @plan.Runtime.O5,
              @plan.Inspection.O1,
              @task.V3.T115,
              @task.V3.T116
              ]

requirements
    R1  One private Runtime per capture
        source  @plan.ServerRendering.O1.
        must    `dehydrate(setup, prepare, { within, inspector? })` from `flow-state/server` builds a fresh Runtime,
                attaches `inspector` before `ready()`, waits for readiness, calls `prepare(runtime)` once, settles
                (R2), captures (R3) and disposes (@plan.Runtime.O6) before it resolves `Hydration<A>`; the Runtime
                is never returned. Rejected before construction, with no Runtime built and `prepare` never called:
                a setup with persistence (`DehydratePersistentSetup`), a `within` that is not a finite positive
                `Duration.Input`. A `prepare` that throws or returns a promise (never awaited), a failed readiness,
                capture or cleanup rejects the call; cleanup still runs and a work failure and a cleanup failure
                are both kept in the rejection. A capture whose cleanup failed returns no payload. The Runtime holds
                a use on each shared actor from the call that installs it until capture or rejection.
                The payload's request token is one per server request, with no user wiring: in a server
                component render it is memoized by React's request cache, so every `dehydrate` of one request
                (a layout and a page, streamed segments) shares it; where no request cache memoizes, each call
                mints its own, so two calls are two requests and a client before ready refuses the second.
                **One token per request** [decided: agent requirements 2026-11-29] Why: one per call made a
                layout and a page of one request throw `HydrationCrossRequest` (O6, O7 accept them together);
                one per setup let a module-level setup give every request one token, so a module-level render
                Runtime took another request's payload (O6's guard). Reverse: a `request` option on `dehydrate`.
                Case: the shop's product page prepared with `ensureActor(miniCart)` resolves a payload; the wrong
                ending is a payload from a setup with `persistence`, or a Runtime left running after the reject.

    R2  Settling is bounded and transfers nothing queued
        source  @plan.ServerRendering.O2.
        must    After `prepare`, capture waits until every queued event and turn, finite lookup (a chain of dependent
                reads as a whole), commit and outcome delivery is done, or `within` passes on the Runtime's clock;
                the wait wakes on each publication, never by polling.
                Streams and future schedules never delay it; an `every` stream's session never opens on a server.
                At expiry it captures the data present and transfers no queued event; the payload carries each
                missing read and the count of dropped queued events, and the client reports them as
                `DehydrateUnsettled` where it applies the payload.
                **Unsettled reported on the client** [decided: agent builder 2026-11-29] Why: a Story's server
                tab has no report sink that leaves its run whole, and the client is where data reads Pending.
                Reverse: report at capture through the host's report. A send cycle cannot hold it past
                `within`. Capture reads the World once, in one synchronous call, so no publication interleaves it
                and one capture never mixes actor and store versions. `ConcurrentCapture` stays catalogued for a
                host whose capture spans ticks; this core cannot reach it.
                **ConcurrentCapture unreachable** [decided: agent requirements 2026-11-29] Why: capture is one
                synchronous read of one World; there is no second version to conflict with. Reverse: a capture
                across ticks, retried up to a named default.
                Case: the board prepared while a column's read is held past `within`: the payload holds the board
                and its loaded columns; evidence names the held read; the wrong ending is a wait past `within`.

    R3  A payload holds confirmed position data and entries, never work
        source  @plan.ServerRendering.O3; @plan.Inspection.O2.
        must    A payload is the envelope `{ app, digest, scope, token, capturedAt, pieces, omitted }`, encoded by
                the one canonical codec, so equal runs give equal bytes. `pieces` holds `actors` (record texts by
                key), `entries` (data text and age by saved-entry key), `inFlight`, `unsettled` and `dropped`:
                each shared actor and each provider its context needs, as its position (`PositionShape`, 
                @spec.Records), its stream
                bookmarks with each latest row's `last`, schedules with a running one's remaining delay and a paused
                one's `left` unchanged, `restartOn` baselines (a row's `last` is left out when R4 says so); each 
                resource entry an active placement reads (a
                local actor's placement included) as its data and `age` at capture. Never: a local actor, props,
                emits, a work record (lane, head, row; I19 of @spec.Records), an optimistic value, a prediction, a
                queued event, an error, an issue, a placeholder, running work. A read missing or failed at capture
                transfers nothing and reads Pending on the client. A commit in flight at capture is reported on the
                client as `DehydrateCommitInFlight` naming the actor, its state and a fragment's instance path; no
                client lane exists for it and hydration never sends it. A value with no usable Schema or no
                canonical form is omitted, never coerced, and listed in `omitted` with its place and reason
                (`UnencodableValue`), never its value. A position travels as its record text, its instants on
                the server's clock; the client moves each by `min(0, clientNow - capturedAt)` before it starts,
                which is R10's delay rule.
                **Positions as record texts** [decided: agent builder 2026-11-29] Why: one codec and one admission
                for a saved and a hydrated position; the move gives the same delays as relative times. Reverse:
                relative instants in the piece.
                Case: the mini cart prepared with an add answered: the payload holds the cart entry's lines and age;
                the wrong ending is the optimistic line, the quick add's lane, or a request on the client for it.

    R4  Sensitive values never enter a payload or the client base
        source  @plan.ServerRendering.O3; @plan.FlowState; @spec.Inspection.R10.
        must    A value is sensitive under @spec.Inspection.R10's test (`sensitive: true` or `Schema.Redacted`, any
                depth). Omitted whole, each listed in `omitted` without its value or key text: an actor any of whose
                transferred parts (memory, a slot's `seen`, a schedule key, the input its name decodes to) is
                sensitive, and every actor depending on an omitted actor through context, transitively; a resource
                entry whose output or key Schema holds a sensitive node; a stream bookmark's position under a
                sensitive Schema (the row stays, its position goes, and it owes one missed notice); a latest row's
                `last` whose output Schema holds a sensitive node (the row stays with no last value). The test sees
                a mark on a transform's encoded side, a `Schema.Class` field and `Schema.Redacted`. Entity fields:
                R13. The client refuses a payload carrying a value at a position its own Schemas mark sensitive
                (`HydrationMalformed`), so a forged or older server's payload cannot place one in the client base.
                The client tests what it has loaded, never trusting the server alone: memory, a slot's `seen`,
                schedule keys, fragments and stream rows (a key, a latest value, a position); a staged lazy
                piece is tested when its holding call adopts it, and a refused one is reported
                `HydrationMalformed` and dropped; pieces of lazy entries outside the adopted closure stay
                staged.
                **Sensitive omission** [decided: agent requirements 2026-11-29] Why: a key, a `seen` or a name
                made from a secret leaves it in the HTML as surely as memory does. Reverse: memory and outputs only.
                Case: the wallet named by a sensitive member number: no piece names it, `omitted` lists one actor;
                the wrong ending is the member number, the PIN or a digest of either anywhere in the payload.

    R5  The shape digest
        source  @plan.ServerRendering.O3.
        must    `digest` is the SHA-256 of the loaded App's signature, the same way on both sides: machine ids, state
                trees, event, input and memory Schemas (by `codecSig`, @spec.Records), operation and entity ids of
                eager entries, each stream position field's Schema, every eager entity declaration (id, `primaryKey`,
                `version` + `codecSig`, fields + optional + `sensitive` + `codecSig`) and domain read (id, target entity
                or `Pick`, `.carries` targets, kind, `pagedBy`, `.staleOnChange`, `.gone`, `.denied`), and lazy entry
                ids. It leaves out deny codes, props and emits Schemas and lazy code. A build that changes only props
                or emits accepts; a changed memory or entity Schema is `HydrationIncompatible`.
                **One app digest** [decided: agent requirements 2026-11-29] Why: the Plan's digest covers events
                and lazy ids, which `stampOf` leaves out, so the per-machine stamps cannot serve. Reverse: the
                digest of the payload's `(machine id, stamp)` pairs.

    R6  The request gate runs before anything applies
        source  @plan.ServerRendering.O4; @plan.ServerRendering.O6.
        must    In this order, each failure applying nothing: the envelope decodes (else `HydrationMalformed`);
                its scope equals the Runtime's, two absent scopes equal (else throws `HydrationScopeMismatch`);
                a never-readied Runtime has accepted no other token (else throws `HydrationCrossRequest`, a
                Defect); `app` and `digest` equal the client's (else `HydrationIncompatible`); a payload already
                applied in this Runtime is no step (R9); each piece decodes by the client's Schemas, each lazy piece
                names an entry declared lazy here, and no piece holds a value at a sensitive position (else
                `HydrationMalformed`); each position passes the record admission (else `HydrationMalformed`), and
                a record the install still refuses is reported `HydrationRejected` while the rest apply. The three 
                reported codes fall back to client loading. After ready, a Runtime
                accepts every request's token (navigation).
                **Isolation first** [decided: agent requirements 2026-11-29] Why: a payload of another account must
                throw for being another account's, whatever else is wrong with it. Reverse: app checks first.

    R7  The merge table decides each piece once
        source  @plan.ServerRendering.O5; @spec.Records.R9; @spec.Records.R17.
        must    `admit(app, Source.Hydrate)` then the merge table (`model`, MergeTable), then `install`, in one step:
                one owner module decides every row; an install fires nothing (@spec.Records.R17). Actor: a live
                client incarnation wins; then a saved record whose fate is `Live` (a draft, whatever it holds);
                then the hydrated position, installed as a restored record and activated; a Story's hydrate holds it 
                (R12),
                `applyHydration` alone holds nothing; admission reads it as if its machine saved, since a
                payload carries a shared actor whether or not the device keeps it. A saved record that is
                `Reset` or `Kept` does not beat a hydrated copy, and a `Kept` key's bytes stay (capture withholds
                it). Resource entry: never replace one with an optimistic write pending or a lookup in flight;
                otherwise the younger by client-clock `at` wins and equal age keeps the client's, a restored one
                included. A hydrated entry's `at` is `clientNow - age - max(0, clientNow - capturedAt)`: data is
                never younger than it was at capture, and a server clock ahead of the client under-ages it by at
                most the transit time (the Plan's bound; `tests/hydration/skew.test.ts`). It is fresh by that age
                (asked at a new position): @spec.Operations.I24 holds for `Source.Boot` entries only. Stream rows ride
                with their actor's position: a live actor keeps its rows; an installed one shows each latest row's
                `last` with its session `Connecting`. Lazy pieces: R11. Predictions and optimistic values stay
                applied over whatever confirmed base the merge leaves.
                **Younger wins over persisted too** [decided: agent requirements 2026-11-29] Why: a router-cached
                payload older than a read the client saved would put the older data on screen; the Plan's "hydrated
                wins over persisted" is the usual case of this rule. Reverse: hydrated always beats persisted.
                **Ages, not instants** [decided: agent requirements 2026-11-29] Why: comparing a server `at` with a
                client `at` lets a skewed server clock win over a fresher client read by the whole skew; ages bound
                the error by the transit time. Reverse: transfer instants.
                **Unread saves lose** [decided: agent requirements 2026-11-29] Why: an actor reset for an unreadable
                record would open at its initial state though the server sent its position. Reverse: any saved key
                beats the hydrated copy.

    R8  One boot order with a leading payload
        source  @plan.ServerRendering.O5; @spec.Host.R18.
        must    A payload applied before `ready` is gated at once (R6, its throws reach the caller) and staged.
                The `Boot` step then admits the store, admits the staged payloads, merges (a saved `Live` record
                beats its hydrated copy, which is discarded before it activates), installs, wakes owed identities,
                activates inserted actors, and only then drains the boot queue (@spec.Host.R18), so a queued send
                reaches whichever copy won, as a live actor. Ready failing, or disposal before ready, drops the
                staged payloads with the queue: nothing of them applies. A storage read that failed boots without
                persistence, and the payload then wins every actor row. After ready a payload is one driver step,
                `Hydrate`, beside `Boot` and `Adopt`.

    R9  Reapplying a payload inserts again only what ended
        source  @plan.ServerRendering.O5.
        must    A Runtime keeps the id of each payload it applied (the SHA-256 of its canonical text). A payload
                whose id it holds inserts again, through the table, each actor it recorded (S1) that runs no
                incarnation now, its recorded incarnation having ended; a younger saved record still wins, as
                at a first apply. It reports nothing again, lands no entry and fires no event beyond what any
                restore's activation does (R10); with nothing to insert it is no step: no evidence, no
                activation. Forget leaves no fact to read (an end by grace, disposal or forget writes the same
                `ended` row), so a replay inserts a forgotten actor again. A different payload goes through
                the table, which itself keeps a client's younger or equal data.
                **Applied ids kept** [decided: agent orchestrator 2026-11-29] Why: a back navigation must show
                the server's data, as TanStack Query's `hydrate` re-inserts a collected query. Reverse: a
                replay is no step.
                Case: the header unmounts with no consumer, its cart ends in its grace, and the page comes back
                with the same payload: the cart is the server's closed one; the wrong endings are the machine's
                default open cart, and the server's copy over an org the client renamed and saved.

    R10  Activation replays nothing
        source  @plan.ServerRendering.O5; @plan.Runtime.O5.
        must    An activated hydrated actor begins as a restored one (`Begin` from a record): no initial or input
                processing, queued event or finite work runs again, and an unchanged activity does not redeliver a
                value it already observed. Its context is compared once, as a restored actor's is at its `Start`:
                a provider whose current value differs from the saved `seen` (a client-live provider that won)
                raises one context change; an equal one raises none. Schedules subtract `max(0, clientNow -
                capturedAt)` from a running delay; a paused one keeps its `left`; an overdue one fires once, at
                activation, never in a burst and never merely because its baseline was restored; `keys` and `paused`
                are re-read silently. Streams open new sessions.
                **One compare for restore and hydrate** [decided: agent requirements 2026-11-29] Why: a consumer
                hydrated under a provider the client renamed would keep memory built from the old name. Reverse:
                hydrate compares at the provider's next publication. It answers @spec.Records' open item (g).

    R11  A lazy piece waits for the call that holds its machine
        source  @plan.LazyFeatures.O4; @spec.Host.R20.
        must    Server preparation with refs adopts synchronously (@spec.Host.R20). A piece of an entry not
                `Adopted` in the client is staged beside its dormant saved text and is provisional: no actor runs
                and a send drops `NotAdopted`. Adoption is @spec.Host.R20's holding call, and only it: the first
                attach, `ensureActor`, `createActor` or Story command holding the machine adopts at once, and its
                `Adopt` step merges the staged piece by R7 (a `Live` saved record wins). After `ready` resolves, and
                after a later payload commits, the host calls each staged entry's `load` in parallel, each bounded
                by `RuntimeDefaults.lazyLoadTimeout`; `ready` never waits for them. A load adopts nothing: it warms
                the code and checks it. A load that rejects or times out reports `EntryLoadFailed` with its cause;
                entry is `Inactive`, its piece staged and its saved data dormant, and the next holding call adopts. A
                load that settles after its entry was adopted, or after a reload or disposal, changes nothing, a
                failure included; one whose machine is another object than the bound one reports `EntryMismatch`. A
                Story never calls `load`. `hydration-gate.ts` (`lazyOf`, `malformed`, `adopting`, `replayOf`) covers
                staged `entity/*` & `answer/*` records explicitly in `lazyOf` (routing pre-`Adopt` lazy entities/answers
                to `S4` rather than discarding or rejecting `HydrationMalformed` until `Adopt`); for already-staged
                unloaded lazy `entity/*` records, `S4` stores fields per-field (`Map<FieldName, { value, version?,
                capturedAt, stale?: boolean, contested?: boolean }>`) and merges incoming fields monotonically via
                `compareEntityVersion` (`Greater` or newly populated optional field updates; `Lower` drops stale
                skew/partial-`Pick` payloads cleanly; `Equal` differing marks `contested` keeping earlier field;
                `Incomparable` keeps existing field and marks `stale`, NEVER clobbering!), while lazy `answer/*`
                records update only on newer `(asked/state)` / `capturedAt > staged.capturedAt`.
                **The holding call adopts** [decided: agent requirements 2026-11-29] Why: a ref carries its code
                (@plan.LazyFeatures.O1), so an attach waiting for a load would drop the user's sends meanwhile and
                need the loading lifecycle O1 forbids. Reverse: adopt at the later of load and attach. The user
                accepted it into @plan.LazyFeatures.Q1.

    R12  Story words for server data
        source  @plan.Testing.O7.
        must    `story.dehydrate(label, { within })` captures through R2 and R3 on the run's clock, moving time as
                `advance` does, deadline by deadline, until quiet or `within`; it stores the payload under the
                label and leaves the Runtime running. `story.hydrate(source, label?)` takes a payload or a source
                Story with the label it dehydrates; a source runs in this run's world and clock, may not set world,
                and its requests carry `via.tab: { name: "server", open }`: it runs in a tab of that name, booted
                from its own setup and fixtures over the run's fakes, its checkpoints ignored. A hydrate that comes 
                first in a tab's
                open (the Story's first step, the first step of `openTab`'s build, or the step right after that
                tab's `reload`, and each hydrate right after a leading one) is leading: it applies before that
                open's bootstrap and restore (R8). Any other hydrate is navigation. A source runs once per run, at
                its first hydrate, as one request (one token), and the run keeps every payload it dehydrates;
                `story.hydrate(label)` applies one the run already holds, as a prefetched or cached payload is,
                aged from its capture. `run.payloads` holds every payload the run and its sources stored. A Story's 
                hydrate is a boundary that stays mounted: it holds each actor it inserted, a navigation's
                included, until the Story's first `ensure` of it takes the hold over with its ref's wiring; the
                hold binds as the hydrated actor does, a payload that waits with a booting open holds once
                the boot is over, and disposing the actor ends the hold. The hold is R17's: a Story's
                hydrate is a mount that never unmounts.
                **A Story's hydrate holds** [decided: agent orchestrator 2026-11-29] Why: @plan.ServerRendering.O5
                requires a hold; a hydrated actor left free ends in its grace and loses the server's state.
                Reverse: hold nothing until the first ensure. A source cycle, a missing label or a source that
                sets world rejects before the run. Checkpoints show `hydration` evidence and staged lazy pieces.
                **Leading placement** [decided: agent requirements 2026-11-29] Why: a reload is where a persisted
                draft meets a payload, and the Plan's leading hydrate named only the run's start. Reverse: leading
                only as a Story's first step.

    R13  Entity rows, converged under @task.V3.T171
        source  @plan.ServerRendering.O3; @plan.ServerRendering.O5; @plan.EntityDomains.O1; @proposal.entity-store-rev3.
        must    **SSR entity merge** [decided: agent design-lead 2026-12-01] Why: SSR payloads transfer normalized
                entity fields and answers safely across client mutations, clock skew, and lazy boundaries. Reverse:
                keep raw list blobs.
                Never transfer claims, predictions, tombstones, uncertain marks, unconfirmed sets, contests, `Pending`
                answers, Schema-`sensitive` fields, `sensitive`-PK entities, or `Answer`s whose inputs, `.derivedFrom`
                schemas, or carried entities use `sensitive` fields/keys (eliminating PK leaks inside
                `SavedAnswer.pages[].parts`; `@R4` / gate rejects leaked markers as `HydrationMalformed`).
                `world.entityHydrateDirty` resets at `Boot` and flips true on any post-ready entity delta, claim, mark,
                or queued write.
                Merge (`MergeTable`):
                - Entity fields (`inF` vs `stF`): absent `stF` installs `inF` (leaving `settled` so live predictions
                    replay). Against client `Tombstone(version: None)` keeps `Tombstone`; against `Tombstone(version:
                    Some(v))` installs iff `compareEntityVersion(inVer, v) === "Greater"`, else keeps `Tombstone`.
                    Against `Present`: `Greater` installs `inF` and closes open `ContestedField` on that field; `Lower`
                    keeps `stF`; `Equal` keeps `stF` and opens/absorbs `ContestedField` when differing; `Incomparable`
                    keeps `stF` (marking unversioned mismatch stale).
                - Normalized `Answer`: `landedAt = now - (max(0, capturedAt - savedAnswer.at) + max(0, now -
                    capturedAt))`. If client already holds `Answer(aid)` as `Landed | Gone | Denied`, keep client pages
                    and mark `staleAfter = Marked("hydrate")` if incoming state, `.derivedFrom` `value`, `Gone`/`Denied`
                    `error` tag, `parts`, cursors, or `hasMore` differ. If client holds `Pending`, install incoming SSR 
                        `Landed` pages (stamping `pages[0].asked = 0 <= client
                    L1.asked` so in-flight client page 1 replaces it on landing) / `Gone` / `Denied` right away and
                    mark `staleAfter = Marked("hydrate")` when `world.entityHydrateDirty` or covering any
                    claim/unconfirmed record so client renders SSR immediately while background request completes.
                    Otherwise install with `landedAt` and set `staleAfter = Marked("hydrate")` when
                    `world.entityHydrateDirty` or covering claimed/uncertain records, else `At(landedAt + staleTime)`.
                - Lazy pieces for unloaded entities/domains stage in `S4` (entities + answers) and merge identically
                    inside `Adopt`. React `src/host/react-overlay.ts` `Overlay` extends `emptyWorld(false)` with 
                        decoded SSR
                    `entities` and `answers` alongside `actors` during server & pre-apply client render so
                    `Entity.get` / `Domain.entry.get` show SSR truth with zero hydration flash. Client predictions
                    stay applied over the merged base.

    R14  The stream rows' cut members
        source  @spec.Inspection.Q12; @plan.Inspection.O1.
        must    Each stream row of the Runtime cut gains `last` (the latest value and when, or none), `bookmark`
                (the position held, or none), `filled`, `owesMissed` (a missed notice is owed) and `reconnects`
                (the attempt count since the last `Live`). Its values follow @spec.Inspection.R10 on every way out.

    R15  The Hydrate boundary applies at its commit, before its children attach
        source  @plan.ServerRendering.O4; @plan.ServerRendering.O7; @spec.Host.R18.
        must    `<Hydrate payload>{children}</Hydrate>` from `flow-state/react` throws `HydrateOutsideProvider` (a
                Defect) in render outside a `FlowProvider`, renders its children and never suspends. Its render
                decodes the payload once per payload object and changes no store, starts no work and writes no
                evidence, so a render React discards applies nothing. Its commit, in a layout effect, calls
                `applyHydration` (R6 to R9: staged before ready, one `Hydrate` step after) and takes R17's hold;
                every layout effect of a commit runs before any passive effect, so a child's attach in the same
                commit meets the applied payload. A boundary committed after ready starts the loads of its own
                lazy entries (R11). A payload the gate refuses shows its overlay in the first render, then the
                client's own loading (R6): the boundary's commit learns of the refusal, or that a failed or
                disposing Runtime dropped it, and renders again without it. Version skew: an envelope that does
                not decode carries nothing, so `useNow` beneath it reads the next payload that decodes, else
                `null`; a piece the hook's machine does not decode is not carried, so the hook reads the next
                payload carrying the actor, else as with none. The server's build decoded what the client's may
                not, so that subtree's first render can differ and React renders it again on the client: skew
                costs a recoverable mismatch, never a throw or the server's copy decoded by the wrong Schema.
                **Skew carries nothing** [decided: agent builder 2026-11-29] Why: the overlay decodes with the
                client's machines, as the gate does, so it never shows data the client cannot read; an
                incompatible digest whose pieces still decode matches the server and is then refused, so the
                common skew (props, emits, lazy code) costs nothing. Reverse: an undecodable payload throws.
                **Apply in a layout effect** [decided: agent requirements-lead 2026-11-29] Why: React runs every
                layout effect of a commit before any passive one, and attaches are passive, so no attach queue per
                boundary is needed. Reverse: children beneath a boundary queue their attach until it applies.
                Case: the store header and its cart button in one commit after ready: the button shows the
                server's closed cart; the wrong ending is a fresh open cart the button's ensure made first, which
                then beat the payload's copy as "a live client incarnation wins".

    R16  The overlay: the first render reads props and ancestor payloads only
        source  @plan.ServerRendering.O4; @plan.React.O2; @plan.LazyFeatures.O4.
        must    A hook beneath one or more boundaries reads its actor from the nearest ancestor payload carrying
                it: always as React's server snapshot (a server render and the browser's hydration), and as its
                client snapshot while that payload's id is not among the Runtime's applied ids (S1); otherwise the
                live publication. With no ancestor payload carrying the actor, on the server and during hydration
                a lookup (`useActorByRef(ref)`) returns null and an ensuring hook shows @plan.React.O2's pre-attach
                view from props and input, never a live or restored copy. A lazy piece is decoded with the hook's
                ref machine as a staged piece is (`stagedSnapshot`): no adoption, no `load`. `useNow` returns
                `number | null`: in a server render and in hydration, the nearest ancestor payload's `capturedAt`,
                or `null` with no payload above, which the view renders as a placeholder; after hydration, and in a
                client render with no server render before it, the Runtime clock at once. One render reads one view: 
                selectors, context and 
                passive reads use the same overlay.
                The overlay never writes the Runtime, and a server render reads no Runtime data.
                A hook whose client view is an overlay re-reads once that payload applies, though its actor
                did not change then. React 19 runs the boundary's layout effect before any hook subscribes, so
                its apply is never late there; React 18 can subscribe first, and the red holds admission to
                force that order.
                **The server snapshot is the overlay** [decided: agent requirements-lead 2026-11-29] Why: React
                reads `getServerSnapshot` exactly on the server and while hydrating, then renders again when
                `getSnapshot` differs, which is O4's "a subsequent render, never a hydration mismatch". Reverse: a
                hydrating flag kept by the binding.
                **useNow's first view** is the orchestrator's ruling on @task.V3.T116. Traces with no payload: the
                Runtime clock prints the server's 12:00:00 and hydrates as the browser's 12:00:03, a text mismatch;
                the epoch matches but prints "56 years ago" in the server's HTML and makes `now >= trialEndsAt`
                false; a throw fails a whole server render for a clock; `null` matches, prints the view's
                placeholder, and the type makes every caller handle it, as a lookup with no payload returns null.
                Case, with no payload: the prices print their placeholder on the server and while hydrating, then
                the client's time; the wrong endings are `0`, the server's clock or the browser's clock in the
                first view.
                Case: the browser's cart is open and full when the closed header hydrates: the first render shows
                it closed and React recovers from nothing, then the open cart renders; the wrong ending is a
                mismatch (a text or an attribute), or the open cart in the hydrating render.

    R17  Hydrate holds what its payload inserted until a first consumer
        source  @plan.ServerRendering.O5; @plan.Runtime.O3.
        must    The merge records, per applied payload, each actor it inserted with its incarnation, as unclaimed
                (S1); a live incarnation or a saved record that won is never recorded. A mount (a `<Hydrate>` commit; a 
                Story's hydrate, which never unmounts) takes one `hydrate`
                use on each unclaimed live actor of its payload, once the boot is over. The first consumer use of
                that actor (a component's ensure, a Story `ensure`, a host's `ensureActor` use; never a provider's
                `context` use) claims it in one step: the actor gains the consumer's use with its ref's wiring and
                loses every `hydrate` use, and is marked claimed. An unmount releases the uses its mount took that
                remain; an end, a disposal or a forget of the actor ends the incarnation S1 recorded, so S1 reads
                it as gone, and its uses go with it. A Strict Mode remount takes the hold again.
                **Ended by incarnation** [decided: agent builder 2026-11-29] Why: an actor ends by grace, disposal,
                forget or the Runtime's disposal; S1 keeps the incarnation it inserted, and an actor whose live
                incarnation is another, or none, is read as dropped, so every end is one rule and no end path
                writes S1. Reverse: each end path drops its row.
                An actor a live incarnation or a saved record kept was not inserted, so nothing holds it; a staged
                lazy piece runs no actor until its holding call, which is its consumer, so nothing holds it.
                **One hold owner** [decided: agent requirements-lead 2026-11-29] Why: the merge already knows what
                it inserted; the Story's diff of incarnations held a saved winner and missed a hydrate queued in a
                held window, and a second set in the binding would be a second owner. Reverse: each host keeps
                its own inserted set.
                Case: the store header commits and its cart button mounts ten seconds later: the cart is closed;
                the wrong endings are an open cart after the free grace (no hold), a cart kept after the boundary
                unmounted with no consumer (a leaked hold), a session ended after its banner took the hold over and
                the boundary unmounted (the consumer's use lost), and a hold on a cart its saved record or its live
                incarnation kept (the page rendered with an add in flight; a reload with an add on the wire).

    R18  Hydration provenance in the cut
        source  @plan.Inspection.O1; @spec.Inspection.R5.
        must    `inspect(runtime).hydration` is `{ payloads, staged }`: per applied payload in apply order `{ id,
                capturedAt, inserted, held }` (the actors it inserted that still live, claimed or not, and those a
                `hydrate` use still holds), and
                per staged lazy piece `{ key, capturedAt }`. It is derived from S1, S4 and the uses, stores nothing
                of its own, and follows @spec.Inspection.R10 on every way out.
                **Provenance derived** [decided: agent requirements-lead 2026-11-29] Why: the facts exist for the
                merge and the hold; a per-actor field would store them twice. Reverse: an actor row's `from`.
                Case: the header committed with no button: the payload lists the mini cart inserted and held; once
                the button shows it, held is empty; once the cart ends, inserted is empty too; the wrong ending is
                no payload listed, a claimed actor still listed held, or an ended one still listed.

    R19  Real hosts run the proofs
        source  @plan.ServerRendering.O7; @plan.ServerRendering.V10; @plan.Package.O1.
        must    Three minimal hosts in `packages/flow-state-v3/hosts/`, each over the packed package, run in Chrome
                under `nub run test:next`: Next 16.4.6's App Router on React 19 (a layout and two Suspense-streamed
                segments, each with its own payload; a client navigation to a page with its own payload; a
                router-cache replay (back); a draft reload); Next 15.5.29's Pages Router on React 18.3.1 (request
                render in `getServerSideProps`, hydrate, `next/link` navigation, a draft reload); and a plain React
                18.3.1 host streaming with `renderToPipeableStream` and hydrating with `hydrateRoot` (two
                Suspense segments resolving out of order, each under its own boundary with the request's one
                payload, and a later boundary over a payload the browser fetches after ready). Each page reports
                no mismatch: the server's first element is still in the document after hydration and no
                hydration error was logged; each note shows the server's text, and each badge shown after the
                free grace too. A fault planted in the packed hydrate path fails every host: no hold
                (`hold-dropped`) and the payload applied in a passive effect (`apply-late`). Safari is an
                attended run.
                **One capture per first load on React 18** [decided: agent builder 2026-11-29] Why: React 18
                has no request cache, so each `dehydrate` is its own request and a never-readied client refuses
                a second one (R6, `dehydrate`'s gotcha); the plain host and the Pages Router capture a first
                load once, and the plain host proves a payload of its own after ready with the fetched
                boundary. Reverse: a token a host passes to `dehydrate`.

open
    Q1  The Plan's sentences on lazy loads [decided: user 2026-11-29, merged into @plan.LazyFeatures.O4] R11 reads 
        @plan.LazyFeatures.O4's adoption as the holding call's, since an attach holds the code; the Plan now says so.

model
    StateInventory = Each state has one owner and one writer.
        S1  Applied payloads, per Runtime: per id, its `capturedAt` and each actor it inserted that still lives,
            with its incarnation, `Unclaimed | Claimed`. Owner the merge table module (`core/hydrate-merge.ts`).
            Writers the `Hydrate` and `Boot` steps (insert) and the claim; an actor whose incarnation ended reads
            as dropped (R17). Readers the gate (R9), the hold step (R17), inspection (R18). Not saved. An actor
            `Adopt` inserts from a staged piece is its holding call's, so no payload records it.
        S2  Accepted token: none or the one token a never-readied Runtime accepted. Owner the host's gate. Writer
            the gate. Reader the gate (R6). Not saved; ignored once ready.
        S3  Staged payloads: decoded, gated payloads waiting for the `Boot` step. Owner the host's gate. Writer
            a hydrate before ready; consumed by `Boot`; dropped when ready fails or disposal starts. Not saved.
        S4  Staged lazy pieces: per record key of an entry not `Adopted` — the first hydrated piece and `capturedAt`
            for positions and plain read entries, while unloaded lazy `entity/*` records stage per-field via
            `compareEntityVersion` (preventing partial-`Pick` / clock-skew overwrites) and lazy `answer/*` records
            update when newer (`R11`). Owner `core/hydrate-merge.ts`. Writers `Hydrate`, `Boot`; consumed by `Adopt`.
            Readers `Adopt`, inspection, checkpoints. Not saved.
        S5  Load attempts: per staged entry, `Idle | Loading | Failed(cause)`. Owner the host's loader. Writer the
            loader. Reader the `EntryLoadFailed` report. Not saved; dies with the Runtime.
        S6  Story payloads: per label, a payload. Owner the Story run. Writer `dehydrate`. Reader `hydrate`.
        S7  Hydrate uses: `hydrate` entries in the World's `uses`, one per mount holding an actor. Owner the use table
            (`core/incarnations.ts`), the one owner of liveness and grace. Writers the hold step a mount offers, the
            claim, the unmount's release, an end. Readers the grace (`graces`), inspection.
        S8  Overlay, per boundary render: the decoded payload (`actors`, `entities`, `answers`), cached by payload
            object. Owner `src/host/react-overlay.ts`. Writer render; never in the World, never saved.
        S9  A mount's taken holds: the payload id its hold step held, whose actors' holds its cleanup gives
            back. Owner that mount's effect. Not shared. The id names the actors exactly: once the boot is over
            a payload's inserted set only shrinks, and each actor is inserted by one payload.
        S10 Entity hydrate dirty bit: `world.entityHydrateDirty: boolean`, reset at `Boot`, set on any post-ready
            entity delta, claim, uncertain mark, or queued write. Owner `core/entity-store.ts` (read by merge).
            Not saved.
        Facts the table reads and does not own: the World's incarnations, records and fates (@spec.Records, state items
        S2 to S5), entries and their pending writes and lookups (@spec.Operations), lazy entry states (@spec.Host, state
        item S20).

    MergeTable = Rows are kinds; columns are what the client holds for the piece's identity: a live incarnation
        or entry / a saved record or entry, not started / the identity is `Dormant` / none. The table is total.
        actor:        keep live / keep saved if `Live`, else install hydrated / stage (S4); at `Adopt`, saved `Live`
            wins / install, activate.
        draft:        an actor row: a `Live` saved record keeps its memory, whatever it holds.
        stream row:   the actor's cell; installed rows show `last`, `Connecting`.
        entry:        keep if a write is pending or a lookup in flight; else younger `at` wins, equal keeps the
            client's / younger wins, a restored winner stays stale / staged (S4) when only an entry not
            `Adopted` declares its contract; at `Adopt` this row against the dormant entry / install,
            fresh by age.
        lazy entry:   an entry not `Adopted` is always the `Dormant` column of its actors; `Adopted` entries use the
            first two columns as eager ones do.
        prediction:   never in a payload; the client's stay applied.
        work:         impossible: a payload has no work kind (type).
        answer: keep client pages/state, mark `Marked("hydrate")` when state, `.derivedFrom` `value`, `Gone`/`Denied` 
            `error` tag, parts, cursors, or `hasMore` differ; on
            client `Pending`, install incoming SSR `Landed` (stamping `pages[0].asked = 0 <= client L1.asked`) or
            `Gone`/`Denied` immediately / discard if corrupt, else install with clock-skew `landedAt`
            (`Marked("hydrate")` if `entityHydrateDirty` or touching claimed/uncertain record) / stage in `S4` (updating
            when newer), merged at `Adopt` / install fresh (`At(landedAt + staleTime)` or `Marked("hydrate")` if
            `entityHydrateDirty`).
        entity field: R13 comparator: `Tombstone(version: None)` stays deleted; `Tombstone(version: Some)` resurrects
            iff `Greater`; `Present` takes `Greater` (closing contest), keeps `Lower`/`Incomparable`, and opens
            `ContestedField` on differing `Equal`; missing fields install while keeping predictions over merged base.

    HoldTable = S1's claim mark and S7 for one inserted actor, which R15 and R17 write; each line is a word,
        then from state to state and the work.
        merge inserts it:          absent to Unclaimed with no hydrate use; a winner that was kept is never here.
        a mount's hold step:       Unclaimed with n uses to n + 1, once the boot is over; the mount notes it (S9).
        first consumer use:        Unclaimed to Claimed: the consumer's use with its wiring, no hydrate use.
        a mount unmounts:          Unclaimed with n > 0 uses to n - 1, its grace starting at 0; Claimed, nothing.
        a mount remounts:          as a mount's hold step; Claimed, nothing.
        end, disposal or forget:   its incarnation ends, so S1 reads it as dropped; its uses go with it.

    Order = One step each; the driver serializes them. Before ready: gate, stage (S3). `Boot`: admit store, admit
        staged, merge, install, wake, activate, drain the queue, then ready's waiters, then loads (S5). After ready:
        `Hydrate`: gate, merge, install, activate, then loads. `Adopt`: R20's closure plus its staged pieces by the
        table. A load's settling offers no step.

invariants
    I1  No payload holds a work kind, a local actor, props, emits, a queued event, an optimistic value or a prediction. 
        [@R3]

    I2  No sensitive value, nor a digest of one, appears in a payload, and none enters the client base. [@R4]

    I3  A payload whose gate fails changes no World fact, no store key and no evidence beyond its one diagnostic. [@R6]

    I4  After a merge, each identity has one position and each entry one value; a live client actor's position and an 
        entry with a pending write or lookup are unchanged. [@R7]

    I5  Applying one payload twice equals applying it once while every actor it inserted still runs. [@R9]

    I6  Activation raises no event other than one context change per differing slot and one fire per overdue schedule. 
        [@R10]

    I7  No `load` result adopts; only a holding call does. [@R11]

    I8  A render, a discarded one included, changes no World fact, store key or evidence. [@R15, @R16]

    I9  In a server render and in hydration, a hook's result is a function of its props and ancestor payloads. [@R16]

    I10  An actor has a `hydrate` use only while it is unclaimed in S1 and a mount of its payload holds it; a claimed
        actor has none. [@R17]

    I11  The cut's `hydration` equals what S1, S4 and the uses determine. [@R18]

coverage
    @R1    enforced_by [@I3]     proven_by [@T1]
    @R2    enforced_by [@I1]     proven_by [@T2]
    @R3    enforced_by [@I1]     proven_by [@T1, @T3]
    @R4    enforced_by [@I2]     proven_by [@T4]
    @R5    enforced_by [@I3]     proven_by [@T5]
    @R6    enforced_by [@I3]     proven_by [@T5]
    @R7    enforced_by [@I4]     proven_by [@T6]
    @R8    enforced_by [@I4]     proven_by [@T6]
    @R9    enforced_by [@I5]     proven_by [@T6]
    @R10   enforced_by [@I6]     proven_by [@T7]
    @R11   enforced_by [@I7]     proven_by [@T8]
    @R12   enforced_by [@I3]     proven_by [@T9]
    @R13   enforced_by [@I4]     proven_by [@T6]
    @R14   enforced_by [@I2]     proven_by [@T7]
    @R15   enforced_by [@I8]     proven_by [@T10]
    @R16   enforced_by [@I9]     proven_by [@T11]
    @R17   enforced_by [@I10]    proven_by [@T12]
    @R18   enforced_by [@I11]    proven_by [@T12]
    @R19   enforced_by [@I9]     proven_by [@T13]

tests
    T1  Capture (`tests/hydration/capture.test.ts`): the product page payload, equal bytes, persistence refused, bad 
        `within`, a throwing and an async `prepare`, cleanup kept. [@R1, @R3]
    T2  Settle (`merge.test.ts`): a read held past `within`. Left: a send cycle drains within its step (the loop guard 
        refuses an endless one), and no fixture chains reads; the bound is the timeout. [@R2]
    T3  Transfer (`capture.test.ts`): what a payload holds and never holds, the add in flight. [@R3]
    T4  Sensitive (`capture.test.ts`, `sensitive.test.ts`): the wallet, the Redacted card, the nursery's readings, an 
        encoded-side mark, a class field. [@R4]
    T5  Gate (`gate.test.ts`, `codes.test.ts`): each code, two segments of one request, nothing applied. A server clock 
        ahead and behind (`skew.test.ts`). [@R5, @R6]
    T6  Merge (`merge.test.ts`): one Story per cell over client work, each with its wrong ending, a prefetched payload 
        older than the client's read. [@R7..@R9]
    T7  Activation and cut (`activation.test.ts`): schedules, context, the readings row. [@R10, @R14]
    T8  Lazy (`lazy.test.ts`): billing staged, adopted by its holding call, loads bounded and failing. [@R11]
    T9  Story words (`story-words.test.ts`, `tests/types/hydration.test-d.ts`). [@R12]
    T10  Boundary (`tests/hydration/boundary/boundary.test.ts`, `version-skew.test.ts`, `catalog.test.ts`):
            outside a provider, a child in the same commit, a discarded render, a later boundary's loads, version
            skew, search's page and kanban's board. [@R15]
    T11  Overlay (`overlay.test.ts`): hydration over an open client cart, a lookup no payload carries, `useNow`, a
            lazy piece, a render Runtime's own data. [@R16]
    T12  Hold, replay and provenance (`hold.test.ts`, `replay.test.ts`, `provenance.test.ts`, `winners.test.ts`;
            Story `session/guest-kept`): later consumer, before ready, Strict Mode, unmount, claim, saved and
            live winners, a replay after the end. [@R9, @R17, @R18]
    T13  Real hosts (`hosts/`, `nub run test:next`): streaming, navigation, replay, draft reload, the planted fault.
            [@R19]
