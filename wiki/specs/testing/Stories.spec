spec Stories
status        proposed
basis         A guide for the test tooling, written with skill:to-spec and skill:to-design; revisable whenever
              building shows it wrong, each change logged in wiki/specs/specs.log.
location      packages/flow-state-v3/src/host/testing
derives_from  [@plan.Testing.O1, @plan.Testing.O2, @plan.Testing.O3, @plan.Testing.O4, @plan.Testing.O6,
              @plan.Testing.O8, @plan.Inspection.O1, @plan.Inspection.O4, @plan.CommandLine.O1,
              @plan.CommandLine.O2, @plan.CommandLine.O4, @plan.EntityDomains.O4, @plan.Pending.D7]
provides      Story, Story.Step, Fake.server, Fake.call, Fake.control, Fake.world, Fake.Lost, Fake.Refused,
              Fake.Closed, Fake.http, Fake.storage, Fake.network, the run, run.frames, together, the advance
              forms, setContext, reset, checkpoint at a settlement, StoryFrame, the named Story errors,
              propertyTest's quietWithin, the Runtime options repairSlots and checkReplays, story describe, story list 
              --coverage, story run --trace-output with
              --overwrite, trace --at and trace <artifact> queries,
              checkpoints, the runtime cut inspect(runtime), the trace run.trace and render(trace, "text"),
              forkReloads

requirements
    R1  A Story is an inert chain
        source  @plan.Testing.O1.
        must    `Story.app(setup, { id, fixtures, world })` takes the app's own `runtimeSetup` and returns a Story
                with no steps. Each step word (R3) returns a new Story with one more step; the Story it was called
                on is unchanged, so a prefix can branch into several Stories. Building a Story, a step, a fake server
                or a fixture starts no Runtime, fiber, tab or fake and builds no Layer. `id` is a nonempty string.

    R2  Story.Step is the chain's data form
        source  @plan.Testing.O1; Pending D5 (merged; text at accf8012d).
        must    `story.steps` is the Story's ordered array of `Story.Step` values, one per chained step, each tagged
                with its step word's name and holding that word's arguments as data. `run({ steps })` runs the
                Story's setup, fixtures and `world` over the given array in place of the Story's own steps;
                `run()` is `run({ steps: story.steps })`.

    R3  The step words
        source  @plan.Testing.O1; @plan.Runtime.O3; @plan.Runtime.O6; Pending D6 (merged; text at accf8012d).
        must    `ensure(ref)` attaches one use of the actor, creating or restoring it; `detach(ref)` ends one use;
                `send(ref, event)` sends a public event, restoring the actor from its record but never creating one;
                `dispose(ref)` is `disposeActor`, and `dispose(ref, { how: "forget" })` is forget, which forgets the
                identity and its record; `disposeRuntime()` runs the Runtime's public `dispose()`, and
                `disposeRuntime({ forget: true })` its `dispose({ forget: true })` (@spec.Restore.R10);
                `world(...words)` applies fake controls, wire words, storage words and network words (R17) in order;
                `advance(duration)`
                moves time (R5); `reload()` abandons the tab's open and boots its next (R13), and `reload({ reattach: 
                false })`
                does so without ensuring the Story's actors again (Pending D10 (merged; text at accf8012d)); 
                `checkpoint(name)` records a
                cut (R12). Each Runtime word does what the public Runtime does for the same input
                (@spec.Actors.R20, @spec.Actors.R21, @spec.Actors.R22), through the production driver
                and the same admission: an ensure or dispose the public call refuses (MissingContextProvider,
                ConflictingActorRef, BlockedByDependents) rejects the run with that FlowError, and an
                ensure again after a reload passes it with the context the ref first gave. After 
                `disposeRuntime()`, an ensure,
                detach, send or dispose before the next reload fails the run with StoryFailed.

    R4  run() is the one boundary
        source  @plan.Testing.O1, @plan.Testing.O2.
        must    `run()` returns a Promise of a StoryRun: `steps`, `evidence` (every Runtime evidence record in
                order, every operation ending among them with its operation, Attempt, channel and reason), 
                `checkpoints` by
                name, `end`, a cut after the last step, `frames` (R19) and `trace` (R16). Each call runs in a fresh
                world: an empty store, the
                server registry at each server's `initial`, a Runtime of its own, time 0. A fault of the script, not
                of the app, rejects the Promise with the named error R25 gives it (a word that finds nothing held, a
                step on a tab in the wrong life, a step after `disposeRuntime()`, a handler or control that throws);
                a malformed Story (a repeated checkpoint name in a step array, a word a scope may not hold, malformed
                rules options) or a tab that does not boot (a fixture's Layer fails to build, or the Runtime's boot
                fails) rejects with StoryScriptFault. A hold, drop or refuse that no call or write used by the run's
                end is the verdict's UnusedWireRule (@spec.Host), not a rejection.
                **Named errors replace StoryFailed's reasons** [decided: agent requirements 2026-11-29] Why: the
                built runner rejects script faults with StoryScriptFault and a free-text problem, and @plan.Testing.O8
                names the errors; a verdict alone is StoryFailed. Reverse: one StoryScriptFault with a problem text.

    R5  A step settles; time moves only by advance
        source  @plan.Testing.O2.
        must    Every step applies its input, then runs the tab's queued tasks until none is left, before the next
                step. After every step the tab is idle: no task queued and no input waiting in the driver.
                `advance(d)` moves the tab's time to now plus d, waking each sleep due on the way in time order and
                settling after each; nothing else moves time (R21 gives every advance form). A checkpoint inside
                a tab scope (`openTab`, `inTab`) captures after the scope's earlier words have settled, as a
                top-level checkpoint does.
                A run never yields to the host and arms no host
                timer. A step's settle drains microtasks too: it runs the tab's queued tasks and every microtask
                they queue, a fiber resumed by a Promise (`Effect.promise`, `Effect.tryPromise`) among them,
                until one pass finds neither a task nor a microtask, and only then the step ends; no macrotask
                and no host timer is ever awaited. A Promise an adapter makes over Fake.http (R26) settles inside
                the step that made its call. A Promise that waits on the host (a real network, a host timer)
                never settles; the step then ends with the fiber parked, as a call no one answers does.
                **Microtasks drain inside the step** [decided: agent orchestrator 2026-11-29] Why: home's real
                adapter awaits `fetch`, and a Promise-based adapter must end inside the step it was called in.
                Reverse: the precondition that no fixture resumes from a host Promise.
                **The drain shares R6's settle cap, and a pending Promise carries** [decided: agent orchestrator
                2026-11-29] A pass ends after K hops in a row (64, a test-tooling default, @plan.Testing.O2) run
                no task and record nothing, since no API shows whether the microtask queue is empty. The step's
                tasks and hops share the settle cap: past 100,000 the run ends unfinished with reason Settle. A
                Promise still pending at a step's end ends in a later step's drain; after the last step the run
                gives it the cap's hops, and one that ends then breaks PromisePending, a tooling rule of its own
                that `off` switches apart from CleanupLeft. Forks (`forkReloads`) step and drain through the same
                runner as `run()`. Generated runs and sweeps step synchronously and do not drain: a read still
                waiting for its answer at their horizon is pending work, Inconclusive. Why: an exact drain needs a 
                macrotask boundary, which this rule
                forbids; that is the user's call. Reverse: a macrotask wait at each step's end.

    R6  The turn limit
        source  @plan.Testing.O2.
        must    Each step may run 10,000 turns per instant; past that the run ends unfinished with reason Turns,
                naming the step and the instant and keeping the evidence before the batch that holds the 10,001st
                turn (@I7); later steps do not run, and run() rejects StoryFailed with that verdict. A settle that
                does not end within 100,000 tasks, or an advance past more than 100,000 deadlines, ends the run
                unfinished with reason Settle, keeping the evidence so far. There is no StoryTurnLimit error and no
                `maxTurns` option (@plan.Testing.O2, decided by the user 2026-11-28).

    R7  Fixtures replace the setup's services
        source  @plan.Testing.O1, @plan.Testing.O3.
        must    `fixtures` are Effect Layers that together provide every service the app's contracts list; a
                missing service is a type error at `Story.app`, with no `Layer<any>` or cast. Two fixtures of one
                service are a type error too, since merged Layers would build both before either wins. A Story never 
                builds
                the setup's own services or store: each open of the tab gets the fixtures and `Fake.storage` instead, 
                and
                every other field of the setup as it is. A fixture may require only the run's server registry
                (`Fake.world`), which the run provides. The only path from the app to a fake server is a fixture
                that is a Layer of the app's own service (a port fake); a fake server provides no app service.

    R8  A fake server holds truth, endpoints and controls
        source  @plan.Testing.O3; @plan.Pending.D7.
        must    `Fake.server(name, { truth, initial, endpoints, controls, lost })` declares a server whose truth is
                a value of the `truth` Schema, starting at `initial`; `lost` (required) makes the error a lost
                answer fails with, the port's own (`() => new NoResponse()`), or `Fake.Lost` for a server behind no
                port. An endpoint is
                `Fake.call({ request, success, failure, handle })`: `handle(truth, request)` is pure and synchronous
                and returns `{ truth, exit }`, the next truth and an Exit typed by `success` and `failure`, which
                may be the port's error classes. Called from a port fake, an endpoint answers
                `Effect<success, failure | Lost>`, `Lost` the server's lost error, so a port fake passes calls
                through unmapped; a server with no `lost` is a type error. A control is
                `Fake.control(fields, (truth, input) => truth)`, used as a `world` word. Truth lives in the run's
                registry, created on first use and shared by every open of the tab and every port fake of the run.
                `Fake.world` is that registry as a Layer, so a port fake also runs outside a Story (a contract
                test), where each server starts at `initial`. An Exit of other types, an unknown endpoint or control,
                or a control input of the wrong shape is a type error.

    R9  The wire words
        source  @plan.Testing.O3.
        must    Wire words are `world` words on an endpoint. `hold({ at })` holds that endpoint's next call:
                at "request" (the default) before the server, so the handler runs only on release; at "response"
                after the handler ran, holding its answer. `release()` acts on the endpoint's oldest held call: it
                runs the handler if it has not run, and answers with the handler's Exit. `lose()` acts on the same
                call the same way but loses the answer: the caller fails with the server's lost error, logged
                dropped at response. `drop({ at })` makes the
                endpoint's next call fail with the server's lost error at once: at "request" (the default) the
                handler never
                runs; at "response" it runs once and its answer is lost. `refuse()` and `close()` are the connection's
                words (R26): the next call is refused at request (the handler never runs) or closed at response (it
                runs once), failing with Fake.Refused or Fake.Closed for a server whose `lost` is Fake.Lost, and
                with the server's lost error otherwise. A held call never released is never
                answered, so only the commit's own deadline ends it. When that deadline interrupts the waiter, the
                call stays held: a later `release()` acts on it, runs the handler if it has not run, and completes
                nothing. There is no word that answers with a given Exit: every
                answer is a handler's, and a different answer comes from a control that changes truth.

    R10  Every call is logged with what happened to it
        source  @plan.Testing.O3, @plan.Testing.O4.
        must    Every call of an endpoint is logged in arrival order with its request, tab (`{ name, open }`), the 
                index of
                the step during which it arrived (-1 at the tab's first boot) and status: held or
                dropped at request, handled, held at response, dropped at response, or answered. A call reaches the
                server, and changes truth, only when its handler runs. A call no wire word acts on is handled and
                answered at once.

    R11  The storage words
        source  @plan.Testing.O3; code:packages/flow-state-v3/src/host/host.ts#Store.
        must    Every run has one `Fake.storage`, shared by every open of its tab. A write lands at once unless a
                storage word was given: `Fake.storage.hold()` holds the next write until `Fake.storage.release()`,
                which lands the oldest held write of the live tab and answers it, or until a reload ends its tab
                (R13); `Fake.storage.refuseHeld()` fails the oldest held write StoreRefused, landing nothing;
                `Fake.storage.refuse()` makes the next write fail StoreRefused, landing nothing.
                `Fake.storage.refuseLoad()` makes the next open's load fail StoreRefused. `Fake.storage.put(key,
                text)` writes text under a key of the store at once, as another release or a damaged disk would
                leave it; key and text are raw strings, since the records it stands for (foreign, corrupt, of
                another format) are the ones no key builder makes, and a Story's run rules leave them unjudged.
                Every write batch is logged with its tab, purpose, keys and status: held, landed, refused or
                aborted.

    R12  A checkpoint is a cut
        source  @plan.Testing.O4; @plan.Inspection.O1; Pending D8 (merged; text at accf8012d).
        must    A checkpoint, and `end`, hold the tab's time (`now`), `inspection`, the result of
                `inspect(runtime)` at the step's end, every call each endpoint has logged with its status, each
                server's truth, and the store's records and write batches, as values captured then. Tests read a
                cut only through `read(ref)` (the actor's snapshot, typed by the ref's definition: `state` its leaf
                paths, `memory` its whole memory with private fields, each field its decoded value; undefined when
                absent), `read(server)` (its truth),
                `read(endpoint)` (each call it logged, with its status), `calls` (every call of every endpoint, named
                by server and endpoint), `records` (`stored`, the store's records,
                and `batches`, its write batches), `inspection` and `now`, and a run's endings through `run.evidence`,
                selected by event token: `turnsOf(run, Def.E.X, { actor? })` (that definition's turns on the event),
                `evidenceOf(run, Def.E.X, { actor? })` (every record naming it) and `publishedOf(run, ref)` (the
                actor's published snapshots, typed as `read`); a misspelt token, a name string, or with `actor`
                another definition's token is a type error.
                Checkpoint names are 
                typed: a duplicate name, a widened
                string or reading an unknown name is a type error. `inspect(runtime)` is the runtime cut of
                @plan.Inspection.O1: one passive read of the last committed state, starting no work and emitting
                no evidence. Its lanes carry the definition's `operation` name, the `contract` id and `state`
                (InFlight or Held; an Idle lane is not listed); its `lifecycle` is Open, Disposing or Disposed.

    R13  A reload is the tab's next open
        source  @plan.Testing.O3 (every tab and reload shares the fake server); @plan.Persistence.O1.
        must    `reload()` leaves the tab's current open as it is, never runs its tasks or moves its clock again,
                and boots the tab's next open over the same store and registry, at the same time, then ensures again
                every actor the Story ensured and has not detached, forgotten or disposed (`dispose`, which is
                disposeActor; a `disposeRuntime` forgets no use). `reload({ reattach: false })` ensures none of them,
                so only what the boot itself wakes is live. A store write still held at the reload is aborted then,
                as the Plan's "aborted on close" says, and leaves the held list, so a later release reaches only the
                live tab's writes; `reload({ inflight: "land" })` (@plan.Testing.O3, decided by the user
                2026-11-28; it was `heldWrites`) lands every held write of the
                dying open at the reload instant instead. Either way its waiter is never completed. Nothing from a
                dead tab writes to the store or is answered afterwards. Releasing a dead tab's held call runs the 
                handler if it has not run, so truth and the call's log
                entry may change; its waiter is never completed, so no code of the dead tab runs again: evidence,
                store records and `inspection` are equal before and after the release.

    R14  A run is reproducible
        source  @plan.Testing.O2.
        must    A Story run twice gives equal evidence, checkpoints and end. Each open's session seed is the Plan's
                tab seed from the tab name and open count (the run seed is Q1's `seed` option, cut), so open n's
                seed is fixed by n, and host
                time and randomness never choose an order.

    R15  The `flow-state/testing` route
        source  @plan.Package.O1; @plan.Testing.O1 (one public Story for apps and Flow's own tests).
        must    The package's `./testing` route exports Story, Fake, propertyTest, StoryFrame, the
                selectors, `traceView`, the named errors of R25 and every type their signatures name, built from
                `src/host/testing/index.ts`, so its declarations carry the types the source has (`Story.app` infers
                its definitions from the setup, @R20 to @R24 type as in the source). The root, `react` and
                `persistence` routes export none of it. Flow's own tests reach the same module by its path.

    R16  A run prints as a trace
        source  @plan.Inspection.O4; @plan.Testing.O4.
        must    `run.trace` is the finished run's trace as data: its `storyId` and its events in the order they
                happened, one for each step (at the step's start; a checkpoint is its step's event), each Runtime
                evidence record, each call an endpoint received (at arrival, with its status of R10 at the run's
                end) and each store write batch (at issue, with its status of R11 at the run's end). Each event
                carries the `tab` it came from (`{ name, open }`, printed `name:open`) and a run-wide `sequence`
                that starts at 1 and rises by 1, stamped by the run's own evidence sink in `src/host/`; the core is
                unchanged. `render(trace, "text")` prints one line per event in sequence order: a step with its
                arguments, a request with its server, endpoint, input and status, a write with its purpose, keys and
                status, and each evidence record with its fields, an ending's operation, Attempt, channel and reason
                included. Export, import, redaction, truncation and the Plan's other event fields and kinds
                (control, verdict, cleanup) are Q1's.

    R17  The network words
        source  @plan.Testing.O3; Pending D12 (merged; text at accf8012d).
        must    `Fake.network.offline()` takes the whole network down until `Fake.network.online()`. While offline,
                every call of every endpoint is lost at request: the caller fails with its server's lost error at
                once, the
                handler never runs, and the call is logged dropped at request. A wire word given meanwhile is not
                used by an offline call; it waits for the endpoint's next call once the network is back online.

    R18  A reload forks from a saved world
        source  @R13 (a dead open never runs again, so a reload keeps only the run's world); @R14 (the world
                before a step is the same in every run of the steps before it).
        must    `forkReloads(story, visit)` runs the Story's own steps once and, before each step and after the
                last, gives `visit` the position and `fork(reload, rest)`: the run `story.run({ steps })` gives for
                the Story's steps before that position, then `reload`, then `rest`. The saved world is all a reload
                keeps: the registry's truth, the call log, the waiting wire words, the held calls and the network;
                the store's records, batches and armed storage words; the actors the Story holds with their context
                and counts; the evidence, trace, frames and checkpoints so far; the open count and the time. The open
                itself is not saved, since a reload abandons it, so a fork starts with its reload. A fork never
                changes the Story's own run or another fork; a fault of the own run fails the whole call.

    R19  Frames
        source  @plan.Testing.O4.
        must    `run.frames` holds one frame for every publication a tab's Runtime commits, a settlement's
                included, in commit order across tabs, never collapsed: two publications at one instant are two
                frames. A frame holds its `step` (the index of the step that ran it, -1 at a tab's first boot),
                `tab` (`{ name, open }`), `now`, `cause` (the run-wide sequence of the evidence record whose commit
                published it, a Turn or a settlement's ending), `read(ref)` as a cut reads it, and `inspection`'s
                lanes and work at that commit. A frame refers to evidence by sequence and copies none. Every step
                ends with a step cut, its checkpoint when it names one: the step's latest frame of the tab plus the
                evidence position, fake truth, call log and store at the step's end, so a step that publishes
                nothing still reads its own effects (R12). A frame, once recorded, never changes; a reload adds no
                frame of the dead open; a rejected run keeps its frames on its trace.
                Case: draft's two uploads released in one step give two frames, each naming its own ending's
                sequence; the wrong ending is one frame for both, or a frame whose `read` shows an upload
                unsettled after its ending's sequence.
                **A frame is taken at its turns' Published record** [decided: agent builder 2026-11-29] Why:
                the slice's work (a refetch's call) starts after that record and before the publication's
                listeners, so R24's frame sees the calls as the turns left them; a publication whose turns
                show no snapshot change is framed at the publication itself, and one that ran no Turn or
                ending (a start, a page word) adds no frame. Generated runs and sweeps record no frames.
                Reverse: frame at the publication's listeners.

    R20  together
        source  @plan.Testing.O2.
        must    `together(...inputs)` takes one or more inputs, each a `send(ref, event)`, a control word or
                `{ advance: d }`, and is the only concurrency word. Admission is held in every live tab while the
                inputs arrive in list order: a send joins its actor's mailbox, a control changes truth at once, and
                `{ advance: d }` moves the world's time by d, each deadline due on the way joining its actor's
                mailbox behind the inputs listed before it. No turn runs and no publication happens while
                admission is held. Then admission resumes and the step settles once: the queued inputs run in
                arrival order. A checkpoint, reload, page word or another `together` is not an input (a type
                error). An input that would fault alone (R25) rejects the step before any input arrives. The
                trace shows one step with every input in its data form.
                Case: kanban's two cards moved in one `together`: both moves arrive before either turn, so the
                second move's guard reads the board before the first move's write; the wrong ending is the
                second turn seeing the first one's published board.
                **A deadline in together queues behind earlier inputs** [decided: agent requirements 2026-11-29]
                Why: admission is held, so a woken timer is an arrival like any other; list order is the only
                total order the Story states. Reverse: deadlines run first at their instants.

    R21  The advance forms
        source  @plan.Testing.O2.
        must    The world has one time cursor, `now`, written only by these words (table TimeCursor):
                - `advance(d)`: d a finite nonnegative Duration.Input; moves to now plus d, firing every running
                    deadline due at or before it in time order, each at its own instant, settling after each.
                - `advance({ to })`: an epoch millisecond at or after now; the same as `advance(to - now)`.
                - `advance({ next: address })`: moves to the earliest running deadline the address matches
                    (`actor`, `schedule`, `timer`, `key`, `tab`), firing every running deadline due on the way;
                    with no running match it rejects StoryInvalidCommand NoDeadline before moving.
                - `advance(d, { suspended: true })`: the default tab is a page in the background for d: no
                    deadline of its open fires inside the window; at now plus d every one due in it fires, in time
                    order, at that resume instant, settling after each. Other tabs move as under `advance(d)`.
                    Its page life does not change; a hidden page is `hide()`.
                A paused timer never fires under any form and its `left` does not shrink while paused. A commit's
                own deadline is a running deadline: it fires on the way, and under `suspended` at the resume
                instant, ending a held call's commit TimedOut then. Everything due in a `suspended` window (a
                timer, a commit's deadline, a `late` answer) fires at the resume instant in one order: by due
                time, then by the order its input arrived, so a commit's deadline, armed when the commit started,
                comes before a `late` answer of its own call due at the same time. A negative, infinite or NaN
                duration, an unparsable input or a `to` before now rejects InvalidDuration before time moves.
                Case: kanban's toaster with one toast paused by Hovered and one running: `advance({ next })`
                lands on the running one; with both paused it rejects NoDeadline at the same `now`; `advance("1
                hour")` leaves the paused one's `left` unchanged. The wrong ending is a paused toast expiring.
                `next` matches a schedule by its declared name and `timer` by its track's name; `key` is not
                built (Q1). **A late answer arms after its slice** [decided: agent builder 2026-11-29] Why:
                the host arms a commit's deadline once the commit's slice ends, after the call has arrived;
                the fake's `late` yields once before it arms, so a deadline due at the same time comes
                first. Reverse: arm the late answer at arrival.
                **suspended is the default tab only, stamped at resume** [decided: agent requirements 2026-11-29]
                Why: a background page's timers fire late and read the clock when they run; one tab is one page.
                Reverse: every live tab, or each deadline stamped at its own instant.

    R22  setContext and a machine Story's context
        source  @plan.Testing.O1; @plan.Runtime.O5; @plan.Machines.O7.
        must    `Story.machine(machine, { context })` takes the context the definition declares, required
                exactly when declared and typed by it; it is the subject's silent baseline. `setContext(value)`
                replaces the subject's context as a production provider update would: a value the Runtime's own
                context comparison finds changed runs `onContext` as an ordinary turn; an equal value is silent,
                with no turn and no evidence. The update is an input in arrival order, so a commit already in
                flight keeps running and its ending reaches the actor in its new context. After a reload the
                subject starts from the last value set, silently. `setContext` on a definition that declares no
                context, and on an app Story, is a type error.
                Case: home's Room with `mode` changed by setContext runs its `C.mode.change` turn once; set to the
                same mode again, no turn; the wrong ending is a turn on the equal value or the old mode after a
                reload.
                Not built [proposed: agent builder 2026-11-29]: a subject's context comes from a provider actor
                of the slot's definition, and a stand-in the Story sets needs a Runtime context-override seam
                that definition's own events cannot give. The reds stay pending.

    R23  reset(subject) of a trait
        source  @plan.Testing.O1; @plan.Machines.O1 (a trait's `resetOn`).
        must    A trait's fragment Story stands in for the host's `resetOn` value: `enter(input, { subject })`
                gives the first value, and `reset(subject)` gives the next. A value Equal to the current one is
                silent. A different value ends the incarnation exactly as a host's would (`whenAbandoned` runs,
                its work is kept or released by its declared policy) and starts a fresh one with that value; null
                or undefined leaves the trait unplaced until a later reset gives a value. `reset` before `enter`
                or after `leave` rejects StoryInvalidCommand NotEntered. `reset` on a subroutine's Story is a type
                error.
                Case: chat's thread trait reset to another thread while a send is held: `whenAbandoned` runs once
                and the held send's ending reaches no incarnation that did not make it.

    R24  A checkpoint at a settlement
        source  @plan.Testing.O4.
        must    `checkpoint(name, { at: { settled: O.x } })` names the frame (R19) of the publication that applied
                a settlement of operation O.x during the step before the checkpoint, with that step's truth,
                calls and store as they stood at that publication. O.x is a definition's operation handle (a
                string is a type error). No such settlement in that step rejects SubjectAbsent; two or more reject
                AmbiguousRead naming each, since a step that settles one operation twice cannot say which.
                Case: draft's save held while another tab edits the document, then released: the save fails
                Conflict, and the checkpoint at its settlement reads the conflict notice with the refetch it asks
                for not yet sent; the step's own cut has the refetch. The wrong ending is the frame showing the
                step-end call log.

    R25  The named Story errors
        source  @plan.Testing.O3; @plan.Testing.O8.
        must    run() rejects with one of these tagged errors, each carrying `step`, `now` and `trace` as
                StoryScriptFault does, and `reason` where it names one:
                - StoryInvalidCommand: a word that cannot act now. Reasons ActorAbsent (detach with no use held),
                    AlreadyEntered, NotEntered, NothingHeld (release, lose or a storage release with nothing held),
                    NoDeadline (R21), NoConnection (a stream word with no open connection), RuntimeDisposed (a
                    Runtime word after `disposeRuntime()`), and the tab table's reasons (TabOpen, TabClosed,
                    TabNotOpen, AlreadyHidden, AlreadyShown, NotHidden, AlreadyFrozen, NotFrozen, TabFrozen,
                    DuplicateTab, NotHolder).
                - SubjectAbsent: a step names something the run does not have: a machine the app does not run, a
                    server, endpoint or control outside its world, or a settlement R24 finds none of.
                - AmbiguousRead: R24's two settlements.
                - InvalidDuration: R21's invalid time.
                - StoryFakeError: a broken fake. Reasons NoRoute (Fake.http has no route), InvalidInput (a request
                    or control input its fields reject), Crashed (a handler or control throws), UnplacedStream (a
                    stream word for a stream no placement opened), InvalidRefusal (a handler's Exit carries
                    Fake.Lost, Fake.Refused or Fake.Closed: a handler decides the result, never the wire).
                - DuplicateFixture: duplicate service Tags among fixtures reject before either conflicting
                    provider is acquired (@plan.Testing.O3), for a caller the type error of R7 does not reach.
                    Built today: one fixture given twice. [open: 2026-11-29; recommend fixtures declare their
                    Tags] An Effect Layer names no service until it is built, so two different Layers of one
                    service (`loose([BankFake, PromiseBank])`) pass the run and the later one wins; only R7's
                    type error catches them. Holding the Plan needs fixtures that declare their Tags, or a
                    probe build, which breaks "before acquired".
                Every one rejects before the step changes anything it would have changed.
                **The family takes the built tab reasons and RuntimeDisposed** [decided: agent requirements
                2026-11-29] Why: T112's tab table already faults with these names; one family reads one way.
                Reverse: the Plan's eight reasons only, the rest StoryScriptFault.

    R26  Fake.http and the connection errors
        source  @plan.Testing.O3; @plan.Pending.D7.
        must    `Fake.http(server, routes)` is a Layer of Effect's `HttpClient` over one fake server: a request
                whose method and path match a route reaches that endpoint through the run's world, so every wire
                word acts on it; success and a declared failure answer as JSON with the route's status. A server
                behind no port names `lost: () => new Fake.Lost()`; its calls refused or closed fail with
                Fake.Refused or Fake.Closed (R9), and the binding maps Fake.Lost, Fake.Refused and Fake.Closed,
                and only those, to an HttpClientError TransportError. An unmatched route is StoryFakeError NoRoute
                and a body the endpoint's fields reject is InvalidInput. A Promise-based adapter (an SDK whose
                calls return Promises, given a fetch built over the same server) runs inside a Story's settle.
                Case: home's sensor adapter over Fake.http with the readings endpoint closed at response: the
                handler runs once and the poll ends with the transport failure the adapter maps; the wrong
                ending is a 200 answer or a second handler run.

    R27  StoryFrame
        source  @plan.Testing.O4.
        must    `<StoryFrame frame={frame} tab?>` renders real components from a frame with no attachment,
                restoration or operation start. An actor the frame holds reads its snapshot there; an ensuring
                hook for one it lacks returns the pre-attach snapshot and is reported as a gap of the frame; a
                lookup returns null; `useNow` returns the frame's `now`; a click sends nothing.
                Built by @task.V3.T108 [decided: agent orchestrator 2026-11-29] (@proposal.presentation-routes
                Q6): StoryFrame is `FlowProvider` over a frame Surface (@spec.Presentation.R8); the red stays
                pending until then.

    R28  Property-test options
        source  @plan.Testing.O6; @plan.EntityDomains.O4.
        must    `propertyTest(story, { quietWithin })` takes a finite nonnegative Duration.Input, by default 60
                seconds of virtual time (@plan.Testing.O6); pending work at that horizon is Inconclusive, never
                Pass; an invalid value rejects InvalidDuration before any run. Pending work is a held call whose
                drawn answer is due after the horizon, a held write, a lane in flight or a read still waiting
                for its answer (a Promise-based adapter's, which a run that steps synchronously never sees).
                Shrinking stops at 1,000 candidates, and a result that hit the
                bound says so (`shrinkBoundHit`). Stories and propertyTest run with `checkReplays` on.
                `domainPropertyOptions` moved to @task.V3.T171 with the entity store (orchestrator 2026-11-29).

    R29  The Runtime's test options
        source  @plan.Runtime.O2; @plan.EntityDomains.O1; @plan.EntityDomains.O4; @plan.EntityDomains.O5.
        must    `runtimeSetup({ repairSlots })` sets how many entity repairs run at once (a positive safe integer,
                the default `RuntimeDefaults.repairSlots`). `checkReplays: true` calls each recorded field function
                twice and compares, a difference a PredictionFault; off by default outside Stories. The `audit`
                option (HiddenFilter, UndeclaredEffect) moved to @task.V3.T171 with the entity store.
                `checkReplays` is admitted by the setup; the double call itself reads recorded field functions
                of the entity store, so it moves to @task.V3.T171 too [proposed: agent builder 2026-11-29].

    R30  The Story commands
        source  @plan.CommandLine.O1; @plan.CommandLine.O2; @plan.CommandLine.O3.
        must    Each prints text in the CLI's step-grouped layout (the T170 noise budget, the nearest accepted
                mockup) and one JSON envelope:
                - `story describe <story-id>` prints from the plan alone, starting nothing: the subject and its
                    kind, options, every step with its index in its data form, the checkpoints, and every fake
                    server the plan's world words name with its endpoints and controls and their fields.
                - `story list --coverage` lists what no Story reaches (transitions, exits, callbacks, ending
                    handlers, lane and stream cells, Flow reasons, pause reasons never active, emits never produced,
                    fan-out copies never skipped), as reached or not, never as checked.
                - `story run --trace-output <path>` checks the destination before the run and writes the run's
                    Trace artifact (@spec.Inspection R11) even after an execution failure, which stays primary. An
                    existing entry rejects unless `--overwrite` is given, and `--overwrite` without a destination
                    rejects InvalidUsage; publication is atomic (readers see the old bytes or the whole new
                    artifact), replaces a symlink's entry and never its target, never overwrites a racing creator,
                    and leaves no temporary file; `-` is not a destination. A failure to write is OutputFailed.
                - `trace <story-id> --at <checkpoint>` prints the run up to that checkpoint and its cut (mockup
                    10); an unknown name fails InvalidUsage UnknownCheckpoint before running.
                - `trace <artifact|->` reads an exported Trace and loads no app: `--attempt <id>` selects one
                    Attempt's records, `--read <domain.entry>` its repairs and causes, `--entity <Entity:key>` (split
                    at the first colon) its field sources, candidates, predictions, uncertainty and queued work at
                    the cut `--sequence <n>` names (entity queries only). An unknown selector in complete evidence
                    fails InvalidArtifactOperand UnknownSelector; in a truncated window it is insufficient evidence.
                    Every answer names its selection and completeness.

    R31  React rendering in Stories (`render`, `Heard` evidence, and React run rules)
        source  @proposal.react-story-tier, @plan.React.O2, @plan.React.O3, @plan.React.O4, @plan.React.O5,
                @spec.Host.R2, @spec.Host.R3, @spec.Host.R4, @spec.Host.R15, @spec.Changes.R19, @spec.Changes.R20,
                @spec.Stories.R27.
        must    `Story` (`Story.app`), `MachineStory` (`Story.machine`) and `TabScope` (`openTab` / `inTab`) expose
                `render(element, options?)`, where `element` is a `ReactElement` and `options` may pass
                `{ transition: true }` (`FragmentStory` and `together` expose none):
                - On an open's first `render`, the tab's runner mounts `element` in an isolated per-open `happy-dom`
                    window over a live Story `Surface` wrapping `surfaceOf(tab.runtime)` with `FrameContext === null` 
                        (so
                    `useActor`, `useActorByRef`, `useView`, `useOnEmit` and `useNow` execute Host S21-S24 against the 
                        live
                    open Runtime and virtual `tabClock` instead of R27's static playback `FrameContext`). Two live tabs
                    never share DOM windows or globals. R27's standalone `StoryFrame` keeps `FrameContext !== null` and
                    remains inert during playback (I32).
                - Later `render` steps update the same root (`startTransition` when `{ transition: true }`). Every DOM
                    render, publication fan-out and clock tick runs inside React `act(...)` paired with the runner's
                    microtask settle loop so layout props, attaches, passive sends and `useOnEmit` work drain within the
                    step without leaking host timers.
                - `StepData.render` retains `{ element, options }` in memory for `steps` replay and `forkReloads` while
                    `stepText`, `story describe`, `trace-redact` and `trace-artifact` project it to a pure JSON 
                        descriptor
                    (component name + `transition` flag, omitting closures and React elements).
                - Teardown (`root.unmount()` and `window.happyDOM.close()`) runs unconditionally in guaranteed cleanup
                    on `reload`, `closeTab`, `disposeRuntime`, normal run end, and every script fault, verdict failure 
                        or
                    uncaught render throw.
                - Reads show the Runtime's published memo snapshot and virtual clock `now`; `now` ticks re-render
                    `useNow` without appending extra `run.frames` rows (I24).
                - Every React commit inside `render` appends `TraceRecord.Commit { version, frame: Option<number>,
                    cause, nowReads }`; `flow trace` renders each commit beside its turn in step-grouped text and JSON
                    (`TraceViewEvent` kinds `"commit"` with `frame: number | null` and `"heard"`).
                - Every `useOnEmit` handler call in a commit appends `Evidence.Heard { actor, address, name, payload,
                    handler, turn, commit }` (redacted like `Emitted`), ordered after both the emitting `Turn` and its
                    `Commit`, where `turn` and `commit` carry their `TraceEvent` sequences and `handler` is a
                    deterministic per-open numeric hook ordinal.
                - Any throwing `useView` selector inside `render` records `TraceRecord.SelectorThrow { actor, selector,
                    snapshot, cached }` once per throw or cached rethrow (projected to `TraceViewEvent` 
                        `"selectorThrow"`,
                    no raw thrown error text in compact trace).
                - The four React binding rules (`Emits after commit`, `Props from a render`, `Selector failure cache`,
                    `useNow` virtual clock) run as pure `Rule`s in `fixtures/rules.ts` (`runRules`) and `tests/rules/`;
                    only the happy-dom unit suites whose behaviors are covered by Story tests (`tests/react/{props,
                    emits,views}.test.ts`) stay skipped behind `switchedOn("FLOW_REACT_DOM_TESTS")` once promoted.

open
    Q1  Still cut from @plan.Testing after @task.V3.T29.
        outcome  Hydration (`dehydrate`, `hydrate`, `run.payloads`) is @task.V3.T115's and @task.V3.T116's;
                 `serverView(label)` reads a payload label, so it moves with them (proposed: agent requirements
                 2026-11-29, for the orchestrator). StoryPlayer and `definePresentation` are @task.V3.T108's. The
                 address scheme beyond R21's `next` fields, the cut reads `lane`, `attempt` and `operations`, the
                 `storage` and `seed` constructor options, the finishing horizon and HostTimeWait are not built.

    Q2  Batches out are the persistence edge's, not the world's.
        outcome  The runtime cut shows no batch out; the fake store's batch log shows each held write.

    Q3  A fiber resumed by a host Promise.
        outcome  Closed by R5's microtask drain [decided: agent orchestrator 2026-11-29]. The drain shares R6's
                 settle cap (100,000 tasks and microtasks, then unfinished with reason Settle); a fiber parked on
                 the host past the last step is HostTimeWait's, still cut (Q1).

    Q4  Run rules and the reload sweep.
        outcome  They live in `tests/rules/` as plain functions named by the core Spec rule each checks, applied to
                 every Story run, and need no Spec of their own.

model
    Tab = `{ name, open }`, the run's one tab `main`; each open is one boot: its own task list, its own clock and
        one Runtime over the run's store and registry. A reload is the tab's next open.

    DeadTab = a tab's open a reload abandoned.

    Registry = the run's fake servers' truth, one per server, created on first use.

    Call = one call of an endpoint, with a status of @R10.

    Batch = one store write, with status held, landed, refused or aborted.

    Cut = now, inspection, calls, truth, store records and batches, captured at one step's end.

    StateInventory = Each state of a run has one owner, its only writer. [decided: agent requirements 2026-11-29]
        S1  Time cursor `now`, the world's instant. Owner the time words of R21 and together's `{ advance }`.
            Readers each open's clock, cuts, frames. Kept by a fork (R18).
        S2  Each live open's clock. Owner the run's clock move, which brings it to S1 (a frozen open at its
            resume, the default tab under `suspended` at the window's end). Readers that open's fibers.
        S3  Admission gate, `Open | Held`, one per run. Owner `together`, which holds it from its first input to
            its last. Readers every tab's driver: no turn starts while Held.
        S4  Frame log `run.frames`, append-only. Owner the run's publication sink in `src/host/`. Readers step
            cuts, R24's checkpoints, StoryFrame, the trace.
        S5  Checkpoints by name. Owner the checkpoint step. Reader `run.checkpoints`.
        S6  A call's status (R10). Owner the fake world's wire step (table CallState). Readers `read(endpoint)`,
            `calls`, the trace.
        S7  Each endpoint's waiting wire words, a queue. Owner `world` words (append) and a call's arrival
            (take one, never while offline).
        S8  A machine Story's subject context. Owner the `context` option, then `setContext`. Readers the
            subject's provider stand-in, and the next open after a reload.
        S9  A trait Story's reset value. Owner `enter`'s `subject`, then `reset`. Reader the stand-in host.
        S10 Render mount, per live `(tab, open)`: `Unmounted | Mounted { window, root, container, surface }`. Owner the
            render step driver (`run.ts`). Writers first `render` on that open, and unconditional cleanup (`finally`) on
            `reload`, `closeTab`, `disposeRuntime`, normal run end, or script/verdict/render fault (`root.unmount()` +
            `window.happyDOM.close()`). Readers subsequent `render`, publication/clock settling (`act`).
        S11 Render ledger & commit counter, per `S10` mount: deterministic commit counter, 1-based hook slot ordinals
            (`handler`), and `(snapshot, selector)` identity maps. Owner the render mount session. Writers `render`
            commits, `useOnEmit` delivery flush, and `useView` throw reporter. Reset whenever `S10` unmounts.
        S12 Live Story `Surface` bridge, per `S10` mount: wraps `surfaceOf(tab.runtime)` (`ProviderContext` with
            `FrameContext === null`) attaching the render ledger's commit, `Heard`, `SelectorThrow` and `nowReads`
            observers. Owner `run.ts`. Readers mounted components via `FlowProvider` (`Host` S21-S24 live bindings).
            Standalone `StoryFrame` (`R27`) remains isolated on `frameSurface` with `FrameContext !== null` (`I32`).

    RenderMount = `S10`, `S11` and `S12` transitions per `(tab, open)`:
        Unmounted -- render(el) ------------------> build `S12` live Surface over `tab.runtime`; mount in isolated
            `happy-dom` window inside `act`; `Mounted`; commit writes `Commit`
        Mounted   -- render(el, { transition? }) -> update same root inside `act` (`startTransition` if set);
            discarded transition writes no `Commit` / `PropsChanged`; drain
        Mounted   -- Runtime publish (version v) -> subscriber + `act` commit writes `Commit { frame: some(idx) }`,
            flushes layout `PropsChanged` then passive sends then `Heard`
        Mounted   -- `advance` / `tabClock` tick -> `useNow` wakes on `tabClock`, commits with `nowReads` (`O4`);
            `run.frames` untouched (`I24`)
        Mounted   -- `useView` selector throws ---> records `SelectorThrow { actor, selector, snapshot, cached }`
        Mounted   -- reload/close/dispose/end/fault -> `finally`: `root.unmount()`; `window.happyDOM.close()` ->
            `Unmounted`; zero host timers left

    TimeCursor = S1 and S2 by input. A cell names what moves and what fires.
        advance(d)            S1 to now+d. Running deadlines due at or before it fire at their instants, in
            order, settling after each, a commit's own deadline among them. Paused: never; `left` kept. A frozen
            open's clock stays until its resume.
        advance({ to })       As advance(to - now). to before now: InvalidDuration, nothing moves.
        advance({ next: a })  S1 to the earliest running deadline a matches; every running deadline due on the
            way fires as under advance(d). No running match (none, or all paused): NoDeadline, nothing moves.
        advance(d, { suspended: true })  S1 to now+d. The default tab's open fires nothing inside the window;
            at now+d each of its running deadlines due in the window fires at now+d, in due order, settling after
            each; a held call's commit deadline ends it TimedOut at now+d. Timers, commit deadlines and `late`
            answers due in the window run by due time, then input order (R21). Other opens: as advance(d).
            Paused: never.
        together(..., { advance: d }, ...)  S3 Held. S1 to now+d; each deadline due joins its mailbox behind
            the inputs before it. On resume they run in arrival order, at S1.
        invalid duration      InvalidDuration before S1 or S2 moves, under every form.
        reload                S1 unchanged; the next open starts at S1 (I6).

    CallState = S6 for one call, by what reaches it. Statuses are R10's.
        arrives, no word, online   handled, then answered.
        arrives, offline           dropped at request; S7 untouched (R17).
        arrives, a waiting word    the word's own status (R9): held, dropped, refused or closed at request or
            response, late, never, or a duplicate's second entry.
        release                    the oldest held call of the endpoint: handler runs if it has not; answered
            if its tab is live, handled and never answered if dead (R13). Nothing held: NothingHeld.
        lose                       as release, but the answer is lost: dropped at response.
        commit deadline fires      the waiter ends TimedOut; the call keeps its status (R9).
        suspended window ends      a `late` answer due inside the window answers at the resume instant, after
            every deadline due before it, and after its own commit's deadline when both fall due together (R21).
        together                   no call arrives while S3 is Held (no turn runs); a control in it changes
            truth before any call of the step.
        trait reset or leave       the abandoned incarnation's call keeps its status; its ending follows the
            commit's own release policy, never a Story word.

    FrameLog = S4 and S5 by input.
        publication committed       append one frame: step, tab, now, cause, reads, lanes and work, and the
            positions of the call log, the store's batches and each server's truth at that commit, so a read of
            the frame sees them as they stood then, before anything later in the step.
        step ends                   its step cut: the latest frame of the tab plus the evidence position,
            truth, calls and store at the step's end.
        checkpoint(name)            S5[name] := the step cut; a repeated name: StoryScriptFault.
        checkpoint(name, { at })    one settlement of O.x in the step before: S5[name] := its frame with
            that publication's truth, calls and store. None: SubjectAbsent. Two or more: AmbiguousRead.
        together arriving           nothing: S3 Held, no publication.
        reload                      the dead open's frames stay; it adds none.
        run rejects                 the frames so far stay on the rejection's trace; no end is made.

invariants
    I1  Building a Story, chaining a step, or declaring a server, endpoint, control or fixture builds no Layer and 
        starts no Runtime; the first Layer is built inside run(). [@R1, @R7]

    I2  Chaining a step onto a Story leaves that Story's `steps` unchanged, so two Stories chained from one prefix 
        share it and differ only after it. [@R1, @R2]

    I3  For every Story s, `s.run()` and `s.run({ steps: s.steps })` give equal evidence, checkpoints and end. [@R2]

    I4  For every completed step, the tab's current open has no queued task and its driver no waiting input. [@R5]

    I5  During run(), no host setTimeout, setInterval or setImmediate is called. [@R5]

    I6  A tab's time changes only by advance; a reload's next open starts at the dead open's time. [@R5, @R13]

    I7  Each step may run 10,000 turns per instant; the driver's batch that holds the 10,001st ends the run unfinished 
        with reason Turns, naming the step and the instant, before any of the batch executes; later
        steps do not run
        and the evidence before that batch survives, so up to the 10,000th turn when each batch is one turn.
        Decision (agent, 2026-11-16): the bound is judged per batch, as built. Why: a batch is applied whole, so
        part of it cannot run. Reverse: split a crossing batch at the bound in the driver. [@R6]

    I8  A handler runs at most once per call: once for a call handled, held at response, dropped at response or 
        released from request, and never for a call dropped at request or held at request and not released. [@R9,
        @R10]

    I9  A server's truth changes only by a handler's returned truth or a control, never by a dropped-at-request call. 
        [@R8, @R10]

    I10  A held call is answered at most once, only by release, and only while its tab is alive. [@R9, @R13]

    I11  Every ending in `run.evidence` comes from a handler's Exit through the commit's own mapping, a server's lost 
         error, the commit's own deadline, or a lifecycle step; no Story word supplies an
        ending. [@R9]

    I12  Every call of an endpoint appears exactly once in `read(endpoint)`, in arrival order, with the status of R10 
         at the cut. [@R10]

    I13  A held write lands only on release while its tab is alive, or at its tab's reload with heldWrites "land"; at 
         any other reload it is aborted. A refused write changes no record. [@R11, @R13]

    I14  After reload(), no store record changes because of a dead tab and no evidence comes from it: a step that 
         releases a dead tab's held call leaves the evidence, the store records and `inspection` equal to
        the cut just before it; only the call's log entry and truth may change. [@R13]

    I15  A cut, once taken, never changes; reading it starts no work and changes no later cut. [@R12]

    I16  Taking `inspection` adds no evidence and changes no Runtime state: two reads at one point are equal. [@R12]

    I17  Every hold, drop and refuse given is used by a call or a write before the run ends; every release finds a held 
         item. [@R4, @R9, @R11]

    I18  Two runs of one Story give equal evidence, checkpoints and end. [@R14]

    I19  A Story's tab is built from its fixtures and `Fake.storage` only: no Layer from the setup's own services and 
         no external store is built in a run. [@R7]

    I20  Every step, evidence record, endpoint call and store write batch of a run is exactly one event of `run.trace`, 
         in the order it happened; sequences are 1 to n with no gap; the trace's evidence records, in
        order, equal `run.evidence`. [@R16]

    I21  Two runs of one Story give equal traces and equal text. [@R14, @R16]

    I22  Every call that arrives while the network is offline is logged dropped at request and changes no server's 
         truth. [@R17]

    I23  For every Story s, position p, reload r and steps x, the fork at p of r then x and `s.run({ steps: 
         [...s.steps.slice(0, p), r, ...x] })` give equal evidence, checkpoints, end and trace, or
        reject alike; `forkReloads`' own run equals `s.run()`. [@R13, @R14, @R18]

    I24  `run.frames` has one frame per committed publication, in commit order; each frame's `cause` is the sequence of 
         an evidence record of `run.evidence`, causes never decrease, and no frame changes after it
        is recorded. [@R19]

    I25  While a `together` step's inputs arrive, no turn runs and no frame is recorded; its queued inputs then run in 
         list order. [@R20]

    I26  Only R21's words and together's `{ advance }` move `now`; a paused timer never fires and its `left` is 
         unchanged by any advance; an advance that rejects leaves `now` and every open's clock unchanged. [@R21]

    I27  A machine Story's `setContext` with an equal value adds no evidence; with a changed one, exactly one 
         `onContext` turn; after a reload the subject's context is the last value set. [@R22]

    I28  A trait Story's `reset` with an Equal value adds no evidence; with a different one, the incarnation ends once 
         (one `whenAbandoned`) and one fresh incarnation starts. [@R23]

    I29  A checkpoint at a settlement reads the frame whose cause is that settlement's ending, and only when the step 
         holds exactly one. [@R24]

    I30  Every named error of R25 rejects before its step changes any state of the inventory. [@R25]

    I31  A call through Fake.http reaches its endpoint exactly as a port fake's call does: one log entry, the same 
         status, the handler run at most once. [@R26]

    I32  Rendering a StoryFrame starts no attachment, restoration, operation or send. [@R27]

    I33  A Story command that reads a plan or an artifact starts no Runtime, actor, fixture or fake; a failed 
         `--trace-output` publication leaves an existing destination's bytes unchanged. [@R30]

    I34  A Story's `render` mount owns one isolated `happy-dom` window and root per live `(tab, open)`, disposes them 
         unconditionally in cleanup on reload, `closeTab`, `disposeRuntime`, end or fault with zero host timers
        leaked, preserves `I24` frames on clock-only ticks and keeps two runs of the same script equal (`I5`). [@R31]

    I35  Every `Heard` record follows both its emitting `Turn` and a `Commit` at or after that turn's publication 
         (`commit.sequence < heard.sequence` and `commit.version >= turn.publicationVersion`), fires at most once per
        `(handler, turn, emit)` in turn order, never fires before first commit, after unmount/dispose, or from
        `renderToString`. [@R31]

    I36  Local `PropsChanged` from a rendered view runs only inside a `Commit` layout effect (never on attach commit, 
         equal props, or a discarded transition) and before any passive-effect `Turn` in that commit; `SelectorThrow`
        runs each selector identity at most once per snapshot object; every `useNow` read in a `Commit` equals that
        commit's virtual clock `now`. [@R31]

    I37  Every React commit records `TraceRecord.Commit`, `flow trace` renders commits beside their turns in text and 
         JSON, `StepData.render` redacts/exports as pure JSON metadata, and `Heard` payloads redact through `emitAt`.
        [@R31]

composition
    flow
        Design note. A Story's run boots open 1 of its tab at time 0 and applies the steps in order. A step drives
        the tab's Runtime through the production driver (`code:packages/flow-state-v3/src/host/testing/run.ts`), then
        the tab settles. The run, not a tab, owns the
        registry, the call log and the store, so a reload keeps them and only the open is new. A dead tab is never
        closed, as a killed one is not; it is only never drained again.

realization typescript
    Effect prior art, checked against the installed effect 4.0.5 with the `effect-api-documentation` skill:

    - Time: `TestClock.layer` (effect/testing), built per open with `warningDelay` infinite so no live timer is
        armed; `TestClock.adjust` wakes sleeps in timestamp order and waits for each woken fiber to suspend;
        `TestClock.setTime` starts a reloaded tab at the dead open's time. Used: it is the one clock
        (`code:packages/flow-state-v3/src/host/testing/clock.ts#tabClock`), shared by the runner and the host
        tests' seam, so no hand clock is left.
    - Event loop: `Scheduler.MixedScheduler` with its host hook replaced by a push onto the tab's task list;
        TestClock's layer wraps it and provides it as the tab's Scheduler, which every Runtime fiber inherits.
        Draining the list is settling. Effect has no run-to-idle call and needs none: only scheduler hops queue
        tasks.
    - Held calls and writes: `Deferred` per held item, completed by the step that releases it; a dropped answer,
        or one whose tab is dead, is never completed.
    - Fakes: a fake server is an `Effectable.Class` whose Effect reads the run's `FakeWorld` service and gives
        each endpoint as a function returning an Effect, with its endpoints' wire words and its controls' words as
        properties; a port fake is a plain `Layer.effect` of the app's service over it. Endpoints return `Exit`.
    - Faults of the script: `Data.TaggedError` (StoryFailed, StoryTurnLimit); the run's Promise rejects with it.
    - The run's Promise: `Effect.runPromise` of `Effect.try` over the synchronous run, which maps any throw to
        StoryFailed. Skipped: `ManagedRuntime` (a tab is driven by `Effect.runForkWith` on its own scheduler, then
        settled); `FiberMap` and `Scope` for tabs (a dead tab is never closed); `it.effect` (a run is a Promise and
        the Story test is a plain test).

coverage
    @R1    enforced_by [@I1, @I2]                                                                 open_by [@Q1]
    @R2    enforced_by [@I2, @I3]                                                                 open_by [@Q1]
    @R3    enforced_by [@I4], the step-word Story tests                                           open_by [@Q1]
    @R4    enforced_by [@I17], the script-fault Story tests                                       open_by [@Q1]
    @R5    enforced_by [@I4, @I5, @I6]                                                            open_by [@Q3]
    @R6    enforced_by [@I7]                                                                      open_by [@Q1]
    @R7    enforced_by [@I1, @I19], the type of `Story.app`                                       open_by [@Q1]
    @R8    enforced_by [@I9], the types of `Fake.server`, `Fake.call` and `Fake.control`    open_by [@Q1]
    @R9    enforced_by [@I8, @I10, @I11, @I17]                                                    open_by [@Q1]
    @R10   enforced_by [@I8, @I9, @I12]                                                           open_by [@Q1]
    @R11   enforced_by [@I13, @I17]                                                               open_by [@Q1]
    @R12   enforced_by [@I15, @I16], the type of `checkpoints`                                    open_by [@Q1, @Q2]
    @R13   enforced_by [@I6, @I10, @I13, @I14]                                                    open_by [@Q1]
    @R14   enforced_by [@I18]                                                                     open_by [@Q1]
    @R15   enforced_by the package's routes and their built declarations      proven_by [@T13]
    @R16   enforced_by [@I20, @I21]                                                               open_by [@Q1]
    @R17   enforced_by [@I22]                                                                     open_by [@Q1]
    @R18   enforced_by [@I23]                                                 proven_by [@T16]
    @R19   enforced_by [@I24]                                                 proven_by [@T17]
    @R20   enforced_by [@I25]                                                 proven_by [@T18]
    @R21   enforced_by [@I6, @I26]                                            proven_by [@T19]
    @R22   enforced_by [@I27]                                                 proven_by [@T20]
    @R23   enforced_by [@I28]                                                 proven_by [@T20]
    @R24   enforced_by [@I29]                                                 proven_by [@T21]
    @R25   enforced_by [@I30]                                                 proven_by [@T22]
    @R26   enforced_by [@I31]                                                 proven_by [@T23]
    @R27   enforced_by [@I32]                                                 proven_by [@T24]
    @R28   enforced_by the propertyTest result and the options' types         proven_by [@T25]
    @R29   enforced_by the setup's types and the domain Stories               proven_by [@T25]
    @R30   enforced_by [@I33]                                                 proven_by [@T26]
    @R31   enforced_by [@I34, @I35, @I36, @I37], the `render`/`Heard` pins                        open_by [@Q1]

tests
    T1  Inert chain: a fixture whose Layer counts its builds is in a Story; the count is 0 after building the Story and 
        two branches from one prefix, and one per open after run(); the prefix's `steps` are unchanged by the
            branches; `run({ steps: story.steps })` equals `run()`. A setup whose own services Layer counts its
            builds runs in a Story with that count 0, and no external store is opened. [@I1, @I2, @I3, @I19]
    T2  Types, checked by `nub run check` with `@ts-expect-error`: a missing fixture for a contract service, two 
        fixtures of one service, a
            duplicate, widened or unknown checkpoint name, an endpoint Exit of other types, an unknown endpoint or
                control, a control input of the wrong shape, and an `answer` word on an endpoint; no cast in fixtures or
                tests (grep). [@R7, @R8, @R9, @R12]
    T3  Script faults: run() rejects with StoryFailed for a release with nothing held, an unused hold, drop, storage 
        hold and refuse, a repeated checkpoint name in a step array, a throwing handler, a fixture whose Layer
            fails to build (the tab does not boot) and a send after disposeRuntime; each beside a control that lands
            a transfer. [@R4, @I17]
    T4  Step words, each on the transfers fixture with its expected result from @spec.Actors and @spec.WriteLanes: 
        ensure and send land a transfer; detach ends the use, so no schedule fires (@spec.Turn.I23); dispose with `how: 
        "forget"` removes
            the actor's record from the store (@spec.Actors.R21); dispose removes the actor from `inspection`
            (@spec.Actors.R20); disposeRuntime moves `inspection`'s lifecycle to disposed, and with a call on the wire
            ends it unknown Disposed at the 5 s bound (@spec.Actors.I35); world applies a control; advance fires the
            nudge at 20 s and the deadline at 30 s, in that order, and not at 19,999 or 29,999 ms; reload ensures
            again; a checkpoint holds now, inspection, calls, truth and store. [@I4, @I6]
    T5  Settle and turn limit: a machine that sends itself an event every turn ends unfinished with reason Turns naming 
        the step and instant, with the turns before the crossing batch in the evidence (10,000 when each
            batch is one turn); a commit that yields forever, and a schedule due every millisecond advanced past
            100,000 deadlines in one step, end unfinished with reason Settle. [@R6, @I4, @I7]
    T6  Fake server: a control changes truth and the next call is answered by the handler's rule (a limit control makes 
        the next transfer Declined); `read(server)` shows truth after each; the transfers port fake passes the
            bank contract test over `Fake.world`, outside a Story. [@I9]
    T7  Wire words: hold at request then release runs the handler once at the release and delivers success; hold at 
        response runs the handler at once and release delivers its answer; drop at request leaves truth unchanged
            and the port's NoResponse ends the write unknown; drop at response changes truth once and ends the write
            unknown; hold at response never released ends the write unknown TimedOut at the commit's deadline; each
            call's status in `read(endpoint)` matches, and a release after that deadline runs no code of the
            commit. [@I8, @I10, @I11, @I12]
    T8  Storage words: while the acknowledging write is held no call reaches the fake (@spec.WriteAhead.R13), and 
        release lets the transfer go; a refused acknowledgement ends the write NotSent and no call is made; both
            batches are logged. [@I13]
    T9  Dead tab: a write held across a reload is aborted at the reload, and a later release reaches only a write the 
        live tab holds; a call held at request across a reload and released after it is handled once, leaving the
            evidence, the store records and `inspection` equal to the checkpoint just before it (planted faults: the
            abort completes the waiter; the abort leaves the write held);
            advancing after the reload fires no deadline of the dead tab. [@I10, @I13, @I14]
    T10  Reproducible and timer-free: every fixture Story run twice gives equal evidence, checkpoints and end, with 
         host setTimeout, setInterval and setImmediate never called; reading `inspection` twice at one
             checkpoint gives equal values and the evidence position is unchanged. [@I5, @I15, @I16, @I18]
    T11  Pay across a reload, captures written at once (captureMs 0): a confirm held at response and never released, so 
         the shop's handler runs and the confirm is never answered; 61 s, past the commit's 60 s deadline; a reload.
             The payment's row reads uncertain and not pending, its lane is Held, its endings in `run.evidence` are
             unknown TimedOut then unknown Restored (@spec.Restore.R3, @spec.Restore.I6), and `read(endpoint)` shows
             one confirm, held at response; still one
             10 s later, when the reconcile has read the intent as `requires_capture` and placed the order, which
             re-sends nothing. [@I8, @I14]
    T12  The long transfers Story (about 100 steps over two accounts with reloads) runs, and every request of one 
         transfer carries one idempotency key (@spec.WriteLanes.I6). [@I18]
    T13  The testing route: the built `./testing` declarations export Story, Fake, propertyTest, StoryFrame and the 
         named errors; the root route names neither the tooling nor inspect. [@R15]
    T14  Trace of `transfers/lost-then-reload`: filtered to steps, requests, endings and writes, it equals a list 
         stated by hand from @spec.WriteAhead.R10, @spec.WriteAhead.R13, @spec.Restore.R1, @spec.Restore.R3, 
         @spec.Codec.R5's record kinds, and
             this Spec's R10 and R11 statuses; sequences are 1 to n; its evidence equals `run.evidence`; two runs 
                 render equal text; the text is
             kept as a file snapshot, a change detector only (planted fault: the trace leaves out requests).
             [@I20, @I21]
    T15  Network words: offline with a hold given, two transfers are dropped at request with no receipt and end unknown 
         NoResponse; once online, the next transfer is held by the waiting hold and its release answers it
             (planted fault: the offline word reaches the servers). [@I9, @I22]
    T16  Forked reloads: on the median-length Story with a held call, a held write, the network down and a reload, the 
         fork at every position in each reload mode gives the replay's evidence, trace, checkpoints, end
             time, inspection, records and calls, and the own run equals `run()`; this fork test catches the planted
             faults (a fork that starts the store empty, the servers fresh, the actors dropped or the clock at 0).
             Under FLOW_REPLAY_SWEEP=true the reload sweep also runs the replay and fails at any position whose
             verdict differs. [@I23]
    T17  Frames (`draft/uploads-together`, red first): two uploads released in one step give two frames whose causes 
         are their endings' sequences, in order; a step that publishes nothing has a step cut and no frame;
             a reload adds no frame of the dead open. Wrong ending: one frame for two publications. [@I24]
    T18  together (`kanban/moves-together`, `chat/sends-together`): both inputs arrive before either turn; a deadline 
         inside it queues behind the earlier input; a checkpoint as an input is a type error. Wrong
             ending: the second turn reads the first one's publication. [@I25]
    T19  Time (`kanban/toaster-next-paused`): `advance({ next })` skips a paused toast; all paused is NoDeadline at an 
         unchanged `now`; `advance("1 hour")` keeps `left`; `advance({ to })` backwards and `advance(-1)` are
             InvalidDuration; `advance(d, { suspended: true })` fires an overdue toast at the resume instant and ends
             a held call TimedOut there. Wrong ending: a paused timer firing. [@I26]
    T20  setContext and reset (`home/room-set-context`, `chat/thread-reset`): one `onContext` turn on a change, none on 
         an equal value, the value kept across a reload; reset to another thread ends the incarnation
             once, an Equal reset is silent, reset before enter is NotEntered. [@I27, @I28]
    T21  A checkpoint at a settlement (`draft/upload-settled-at`): reads that frame; two settlements are AmbiguousRead; 
         none is SubjectAbsent. [@I29]
    T22  Named errors: each reason of R25 from one Story, beside a control Story that passes; the time and world are 
         unchanged at the rejection. [@I30]
    T23  Fake.http (`home/sensors-closed`): a route reaches its endpoint once; refused and closed fail Fake.Refused and 
         Fake.Closed and map to TransportError; no route is NoRoute; a bad body is InvalidInput; a handler
             answering Fake.Lost is InvalidRefusal; a Promise-based adapter settles inside the step. [@I31]
    T24  StoryFrame renders a frame's actors with no start, reports a gap for an absent actor, `useNow` is the frame's 
         now and a click sends nothing. [@I32]
    T25  Options: `quietWithin` 0 makes pending work Inconclusive; a property whose shrink never converges stops at 
         exactly 1,000 candidates and says so; `repairSlots: 1` runs one repair at a time; `checkReplays`
             reports PredictionFault.
    T26  Story commands: `story describe` prints the plan in data form with no Runtime started; `story list --coverage` 
         lists unreached transitions; `--trace-output` writes an artifact that imports, refuses an
             existing file without `--overwrite`, and leaves it unchanged on a failed write; `trace --at` stops at the
             checkpoint; `trace <artifact> --attempt/--read/--entity --sequence` answer from the file alone, and an
             unknown selector is UnknownSelector. [@I33]
    T27  `render` in Stories: synthetic wrong endings break each of the four React run rules in `runRules`; Story 
         render scripts across `kanban`, `number-input`, `search`, `sign-in` and `command-palette` plus wrong-ending
             verdict checks prove emits after commit (`Heard` with numeric `handler`, `turn` and `commit`), pre-attach/
             discarded/committed-transition/layout/relay/`PropsRefused` `props`, stable and inline `useView` selector
             errors, virtual `useNow` (`ResendCountdown`, zero extra `run.frames` under `I24`), 
                 `closeTab`/`disposeRuntime`/
             unmount/fault teardown with zero host timers and isolated tabs, `renderToString` control over 
                 `<FlowProvider>`,
             `emitAt` redaction and JSON-pure `StepData.render`, `flow trace` text/JSON commit lines beside turns, 
                 two-sided
             PT4/PT7/PT8 pins on public routes (`Story.render`, `Heard`, `TraceViewEvent`), and `FLOW_REACT_DOM_TESTS`
             switch behavior across `{props,emits,views}.test.ts`. [@I34, @I35, @I36, @I37]
