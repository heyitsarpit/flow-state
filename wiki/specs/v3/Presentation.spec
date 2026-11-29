spec Presentation
status        proposed
basis         Pre-coding analysis, to follow as best-guess guidance and revisable whenever building shows it wrong;
              each change and its reason is recorded in wiki/specs/specs.log. Written from @plan.Presentation and
              @plan.Testing.O4, @plan.Testing.O9 for @task.V3.T108.
location      packages/flow-state-v3/src/host, packages/flow-state-v3/src/react, 
              packages/flow-state-v3/src/definition.ts
provides      handle (React and DOM), handle.declare, handle.callback, handle.useCallback (React), handle.skip, 
              handle.presenting, built events
              through the existing `.from`, connect, connect.all, Origin, Surface, observe, Connection, Fired,
              definePresentation, play, StoryPlayer, PlaybackReport, private event fields, StoryFrame
derives_from  [
              @plan.Presentation.O1,
              @plan.Presentation.O2,
              @plan.Presentation.O3,
              @plan.Presentation.O4,
              @plan.Presentation.O5,
              @plan.Presentation.O6,
              @plan.Presentation.O7,
              @plan.Presentation.O8,
              @plan.Presentation.O9,
              @plan.Presentation.O10,
              @plan.Presentation.O11,
              @plan.Testing.O4,
              @plan.Testing.O9,
              @task.V3.T108
              ]

requirements
    R1  The React `handle` maps a component's own props to sends
        source  @plan.Presentation.O4; @plan.Presentation.O8.
        must    `handle(actor, rows, userProps?)` from `flow-state/react` returns `{ [prop]: handler, ref }` for
                each React DOM handler prop in `rows`; a key that is not one is a type error. A row is a fixed
                event of the actor's own definition, a built event (R2) or `{ send?, also? }`. The handler runs
                the user's handler from `userProps`, then the row's `also`, then, unless one of them called
                `handle.skip(e)`, builds and sends through React's own handler; `e.preventDefault()` keeps only
                its browser meaning. A builder that throws is a defect: the user's code has run, nothing is sent
                and the error is rethrown. The user's `ref` is merged; both refs receive the element. A nested
                spread passed as `userProps` keeps its handlers (they run first) and its ref. `handle(null, …)`
                returns `userProps` unchanged. `handle.presenting(e)` is true only for a gesture inside a player.
                Element type: the event argument's element is the prop's default (`onChange` and `onInput`: the
                form controls; `onSubmit` and `onReset`: the form; else `HTMLElement`), with no type parameter
                (@plan.Presentation.Q1, @proposal.presentation-routes Q2).
                Case: the mail screen's Archive item with a `confirm` that answers no sends nothing, then yes
                archives Ada's message; the wrong ending is an Archive after the skip.

    R2  Built events reuse the constructor's existing `.from`
        source  @plan.Presentation.O2; @plan.Presentation.O8.
        must    A built row is `Def.E.X.from((e) => fields)`, the mapping event constructors already have
                (code:packages/flow-state-v3/src/event-tokens.ts#MappedEvent): its tag is known at registration
                and its map reads the prop's own event, inferred with no annotation; fields that are not the
                event's are a type error, and so is a mapping of another actor's event. A map returning `null`
                sends nothing (`Fired.event` is null). **No new `.from`** [decided: agent requirements-lead
                2026-11-29] Why: the Plan's `.from` has the same tag-first shape as the existing mapping, so one
                word serves endings, context changes and UI rows. Reverse: a separate UI builder word.
                A mapping that may return `null` carries a mark; ending and context-change slots refuse it
                (@proposal.presentation-routes Q3). The `{ send, also }` form infers the builder's event like the
                short form: a fixed row is typed as having no `send` or `also`, so a `{ send }` row is read as the
                kept form while the actor's events are still being inferred. A built row checks its tag against
                the actor's events and its fields against their payloads, not each tag's own payload.

    R3  Library callbacks and declared triggers
        source  @plan.Presentation.O4; @plan.Presentation.O6.
        must    `handle.declare(actor, event, userProps?)` returns `{ ref }` merged with `userProps` and sends
                nothing. `handle.callback(actor, build, { sends, name? })` returns a function with the callback's
                own signature, inferred from the library prop it is passed to; `sends` lists constructors of the
                actor's own events and registers one Connection with no element (`target: null`), keyed by its
                actor, name and listed events: the same callback made again in a later render, or in a sibling
                row, updates that one entry, which leaves when the Surface is released. A frame Surface drops every 
                callback entry as it applies
                a frame and gives its context a new value, so each component that reads Flow's context renders
                and registers its callbacks again, memo'd ones included. `handle.useCallback(actor, build, { sends, 
                name? })` on `flow-state/react` is
                the same callback held for its component's lifetime: a layout effect registers it at mount and
                when its actor, name or listed events change, keeps it through frame drops and removes it in
                cleanup. **handle.useCallback** [decided: user 2026-11-30] Why: a callback's Connection needs a
                component lifetime, and a plain callback has no cleanup. Reverse: drop-on-frame-change only, with
                the Gotcha on `handle.callback`. **Keyed 
                by declaration**
                [decided: agent builder 2026-11-29] Why: a callback has no element or ref, so nothing marks one
                instance across renders; registering each creation grows the registry every render. Reverse: a
                hook form that owns the callback's lifetime. A `build`
                returning `null` sends nothing; Flow never calls a library's `cancel()`. An event outside `sends`
                is a type error, and from an untyped caller it is not sent: observers get its Fired record and a
                player reports `UnlistedCallbackEvent`. **Unlisted is not sent** [decided: agent
                requirements-lead 2026-11-29] Why: V15 says nothing is sent; a send the declaration denies would
                make `sends` advisory. Reverse: send and report. `origin.name` is `name`, else `"callback"`;
                origin reads the first argument that is an `Event` or has `event` and `reason`.

    R4  The DOM forms on the root route
        source  @plan.Presentation.O5.
        must    `handle` from `flow-state` takes DOM event names (`submit`, `input`, `click`), with the same
                rows, merging, skip and `presenting` as R1; a React prop name is a type error. It returns a
                declaration that `connect(el, declared)` listens on, returning its disconnect;
                `connect.all(...disconnects)` returns one disconnect for all. Listening lives in `src/host/`;
                constructors stay pure (`tools/lint-bomb/FLOW-STATE.md`, "Scope").

    R5  Origin, payloads and private event fields
        source  @plan.Presentation.O5; @plan.Presentation.Q4.
        must    A send through R1, R3 or R4 carries `Origin` (`via`, `source`, `name`, `reason?`, `input`,
                `trusted`) when an observer is on: `pointerType` for pointer events, `keyboard` for key events,
                `virtual` for a click with `detail === 0`, `programmatic` for an untrusted event or no event. It
                rides on the Fired record observers hear, and a live Runtime's trace (its inspector sinks) gets an
                `Origin` record, noted before the send so it stands ahead of the turn's evidence, with the actor,
                the event tag and `after`, the last sequence then. It never enters the turn's input:
                `Actor.send(event)` keeps its signature and replay stays exact. **Origin in live traces**
                [decided: user 2026-11-27, "Origin now"] (@plan.Presentation.O5).
                Headless Story steps carry none. Origin holds ids and kinds only. A definition marks an event
                field private as it marks memory (`Flow.private(schema)`), which marks the field's Schema
                sensitive, so exported evidence digests it. A built row whose fields hold a DOM node is refused
                with `InvalidEvent` (`PayloadRefused`) before its constructor copies them, and nothing is sent.
                Connections and Fired records never enter evidence. Trusted input is claimed in Chrome only (the
                browser provider's `press` page command); Safari is the user's attended run. A submit a script's
                `button.click()` starts is trusted in Chrome (the browser's activation), so it reads `virtual`.

    R6  The registry exists only while observed
        source  @plan.Presentation.O4; @plan.Presentation.O7.
        must    A live Surface registers a Connection only while an observer is attached (attach it before the
                UI mounts; refs that already ran are not replayed); a frame Surface always registers. One held
                ref per element and prop, released a microtask after React detaches it unless it reattaches
                first, so Strict Mode's double mount and re-renders leave one entry and emit no release and
                register pair. An observer stays attached for the Surface's life. The registry is keyed by element and 
                prop; a re-render updates the entry's event in
                place (compared by `sameValue`); a released element leaves. A row with only `also` registers
                nothing. Liveness is checked at lookup (R11), never at registration.

    R7  Surfaces
        source  @plan.Presentation.O2; @plan.Presentation.O5; @plan.Testing.O4.
        must    A Surface is what a UI reads actors from: `surface.ensure(ref)` returns `{ actor, release }`.
                A live Runtime's Surface runs sends; a frame's Surface publishes that frame's snapshots, its
                sends are inert and reach only observers, and it republishes synchronously after each inert
                send so a controlled input returns to the frame's value. An actor the frame lacks reads its
                pre-attach snapshot and is a gap of the frame. `surfaceOf(runtime)` on the root makes a live one and
                `frameSurface(frame)` on `flow-state/testing` a frame's (@proposal.presentation-routes Q4). **No `tab`
                option** [decided: agent builder 2026-11-30] Why: a frame belongs to one tab, so the option had
                nothing to choose. Reverse: a player that filters a run's frames by tab.

    R8  FlowProvider over a Surface; StoryFrame
        source  @plan.Presentation.O7; @plan.Testing.O4; @spec.Stories.R27.
        must    `FlowProvider` takes `setup`, `runtime` or `surface`; `handle(actor, …)` finds its Surface
                through the actor. `StoryFrame` is `FlowProvider` over a frame Surface, so @spec.Stories.R27's
                pending red is built here (@proposal.presentation-routes Q6).

    R9  definePresentation names a Story's checkpoints
        source  @plan.Testing.O9.
        must    `definePresentation(story, { scenes, pacing? })` takes an app or machine Story; each scene's
                `at` is one of the Story's literal checkpoint names, inferred from the Story only, and any other
                name is a type error; a fragment-alone Story is a type error. An untyped scene naming an unknown
                checkpoint throws `InvalidConfiguration` with its path before anything plays [decided: agent
                requirements-lead 2026-11-29] Why: Package O3's refusal of a bad configuration, reused. Reverse:
                a named code of its own. A scene carries `caption`, `hold` (the least time its frame stays shown in 
                autoplay) and `route` and applies until the
                next scene. A presentation holds no event callbacks.

    R10  play and StoryPlayer
        source  @plan.Presentation.O7; @plan.Presentation.O10; @plan.Testing.O9.
        must    `play(presentation | { run }, { root, mount, mode?, onReport? })` records the presentation's
                Story once (or takes the run), mounts the UI once under a frame Surface and returns `{ stop }`,
                as @plan.Presentation.O10 accepted. The controls of @plan.Testing.O9 are the overlay's buttons,
                named Play, Pause, Previous frame, Next frame, Previous scene, Next scene and Restart; speed is
                `pacing.speed`. The overlay is `[data-flow-player]` inside `root`, and its `data-frame`,
                `data-step`, `data-scene` and `data-mode` say where playback stands; each step's report reaches
                `onReport`. The overlay is `aria-busy` while a frame settles and its control is looked up.
                Playback opens at the first scene's frame; a scene whose checkpoint comes before the run's first
                publication shows that checkpoint's recorded cut as its frame. A Story whose run fails leaves the 
                overlay as an alert naming the failure. **Controls on the overlay** 
                [decided: agent orchestrator 2026-11-29] Why: the user
                accepted `play` returning `{ stop }`; a viewer and a test press the same controls. Reverse: a
                controls object returned by `play`. `stop` removes the overlay, cancels a ghost press, unmounts
                the UI and releases the frame Surface. `<StoryPlayer presentation | run onReport?>` wraps `play`
                around its children, with the same overlay. Rendering and playing run no Flow work and never run
                the Story again.

    R11  Finding the next step's control
        source  @plan.Presentation.O7.
        must    After a frame settles (a commit, then running animations), the player looks up live
                Connections of the step's actor: connected, visible, no `inert` ancestor, a non-zero box; a
                callback's has no element. An equal fixed event is an exact match; else a built event of the same
                tag; else a fixed event of the same tag, noted `PayloadDiffers`. Several matches are all
                highlighted, reported `ControlAmbiguous`, and autoplay pauses there. An element is scrolled into
                view and spotlit; a callback-only step is a chip, `SentByCallback`; nothing is a `Gap` with a
                cause (`NotRendered`, `Hidden`, `Detached`, `Inert`, `ZeroBox`, a box judged only where the page
                has layout) once `maxWait` passed, in every mode. Reports carry the step's position, so they join
                trace steps, and the denial `reasons`
                [decided: agent requirements-lead 2026-11-29] Why: V5 asks for the reason and the Plan's report
                had no field for it. Reverse: reasons read from the trace by step. React and raw DOM give the
                same codes and expected events; causes and control names may differ.

    R12  UI and machine disagree
        source  @plan.Presentation.O1; @plan.Presentation.O7.
        must    The step's recorded outcome (allowed, or denied with reasons) is compared with the element's
                `disabled` and `aria-disabled` (an inert one is no live control, so a `Gap` with cause `Inert`):
                `Allowed` or `Denied`, and `Mismatch` when they
                disagree, both ways. A form's submit is judged by its submitter, its first submit button.

    R13  Autoplay and interactive playback
        source  @plan.Presentation.O7; @plan.Presentation.Q10.
        must    Autoplay advances by pacing with a ghost press and calls no user code. Interactive runs the
                user's handlers and the builder (builders must be pure), sends nothing, and on a match moves to
                the Story's own next frame, so the frame shows the Story's payload; a mismatch is
                `PressedOther` and nothing moves. A Fired record counts only after a viewer gesture: library
                callbacks while a frame is applied are ignored: the user's build runs, as the library calls it, and
                its record is dropped. The window is closed from the apply, the mount included, until the frame
                settles. Base UI calls no `onOpenChange` when a controlled `open` closes its menu, so the rule is
                shown with a callback a library makes from an effect. A backward move remounts the UI; a forward move
                keeps state outside frames. A press during autoplay is handled as interactive.

    R14  Pacing
        source  @plan.Presentation.O7; @plan.Testing.O9.
        must    `pacing.minDwell` is the least time a frame stays shown in autoplay; `pacing.maxWait` bounds the
                wait for a live Connection after a frame or route change before a `Gap` is reported; `speed`
                scales both and must be a positive number, else `InvalidConfiguration` at `pacing.speed` [decided: agent
                builder 2026-11-30] Why: refusing is predictable where a clamp hides the mistake. Reverse: clamp
                to a floor. Unless given, `minDwell` is 120 millis and `maxWait` 500 millis. Time is the host's
                Effect `Clock`.

open
    Q1  Settled by @proposal.presentation-routes (accepted): route lists, no element type parameter, marked `null` 
        maps, Surface constructors, `source()` deferred, StoryFrame here, no React Story tier, Base UI declared.

model
    StateInventory = Each state has one owner and one writer set; nothing here is saved or enters the World.
        S1  Registry, per Surface: one Connection per (element or callback, prop). Owner the host registry
            (`src/host/`). Writers S3's attach and release, a callback's creation, a re-render's update. Readers
            `observe`, the player's lookup (R11).
        S2  Observers, per Surface: the attached subscribers. Owner the Surface. Writers `observe`, an
            unsubscribe. Readers S1's gate on a live Surface (R6), the Fired fan-out.
        S3  Held refs, per element and prop: `Attached | ReleasePending`. Owner the host's held ref, which the
            React adapter calls (`src/react/` only adapts props). Writers React's ref calls and the microtask.
        S4  Origin, per send: on its Fired record and, for a live Runtime, an `Origin` inspector record.
            Writer the bridge's send path. Readers observers and inspector sinks. Never in turn input.
        S5  Frame publication: the shown frame and its republish count. Owner the frame Surface. Writers the
            player's apply, an inert send (republish, same frame). Readers `useView`, `getSnapshot`.
        S6  Playback position and mode: `{ frame, step, scene, mode }`. Owner the player. Writers in
            PositionTable.
        S7  Gesture window: `Applying | Viewer`. Owner the player. Writers the apply's start and end. Reader the
            Fired gate (R13).
        S8  Pacing: the frame's shown-at time and the lookup deadline. Owner the player, on Effect `Clock`.
        S9  Reports: append-only per `play` call, told to `onReport`. Owner the player.
        S10 Recording: the one run. Owner the player, written once at mount or given; never re-run.
        Facts read and not owned: the run's frames and evidence (@spec.Stories), the Runtime's actors.

    HeldRefTable = S3 and S1 for one element and prop; each line is an event, then from state to state and the work.
        ref(el), absent:            to Attached; register in S1 if S2 is non-empty or the Surface is a frame.
        ref(null):                  Attached to ReleasePending; queue one microtask.
        ref(el) while pending:      ReleasePending to Attached; no S1 change (the event updates in place).
        microtask while pending:    ReleasePending to absent; S1 drops the entry.
        re-render, new row event:   Attached stays; S1's entry event replaced when not `sameValue`.

    PositionTable = S6 and S7; each line is an event, then the mode change and the work.
        mount:                      to `paused`, or the mode given, at the first scene's frame once S10 is
            recorded; S7 Applying through the mount, Viewer once it settles.
        resume, or play:            to `autoplay`; ghost press after S8's minDwell, then next.
        next or seek forward:       mode kept; apply the frame (S7 Applying, then Viewer); look up (R11).
        previous or seek back:      mode kept; unmount and remount, apply the frame; look up.
        lookup ambiguous or gap:    `autoplay` to `paused` (the gap after S8's maxWait).
        viewer gesture, match:      to `interactive`; next.
        viewer gesture, no match:   to `interactive`; report `PressedOther`; frame kept.
        pause:                      to `paused`.
        stop:                       ends; overlay removed, ghost cancelled, UI unmounted, S5 released.

invariants
    I1  Playing, stepping and scrubbing construct no Runtime and add no evidence to the run. [@R10, @R13]

    I2  A presentation's Story runs once per mount, before the first frame. [@R10]

    I3  Every frame shown is one the Story recorded; no viewer action creates one. [@R13]

    I4  A live Surface with no observer has no registry entries. [@R6]

    I5  A Surface holds at most one Connection per element and prop. [@R6]

    I6  Origin holds no DOM node and no field value; Connections and Fired records never enter evidence. [@R5]

    I7  The core's turn input is the same with or without the bridge. [@R5]

    I8  A Fired record exists only for a viewer gesture or a live send. [@R13]

coverage
    @R1    enforced_by [@I5]         proven_by [@T2, @T7, @T10]
    @R2    enforced_by [@I7]         proven_by [@T1, @T5]
    @R3    enforced_by [@I8]         proven_by [@T1, @T5]
    @R4    enforced_by [@I5]         proven_by [@T1, @T3]
    @R5    enforced_by [@I6, @I7]    proven_by [@T5, @T8, @T10]
    @R6    enforced_by [@I4]         proven_by [@T2]
    @R7    enforced_by [@I1]         proven_by [@T2, @T5]
    @R8    enforced_by [@I1]         proven_by [@T1, @T6]
    @R9    enforced_by [@I2]         proven_by [@T1, @T6]
    @R10   enforced_by [@I1]         proven_by [@T6]
    @R11   enforced_by [@I3]         proven_by [@T3, @T7]
    @R12   enforced_by [@I3]         proven_by [@T3]
    @R13   enforced_by [@I8]         proven_by [@T3, @T6]
    @R14   enforced_by [@I1]         proven_by [@T6]

tests
    T1  Types (`tests/types/presentation.test-d.ts`): every public word two-sided against 
        `tests/pending/presentation/{root,react,testing}.ts`, and limit pins that flip when the routes export them.
    T2  Registry (`tests/pending/presentation/registry.test.ts`): V1 in React and raw DOM, V2, V10, null actors.
    T3  Lookup (`lookup.test.ts`): V3, V4, V5, V6, V13, V16, SentByCallback.
    T4  Fixture stories (`tests/session/mail.test.ts`, green): the mail and header Stories reach their checkpoints.
    T5  Sends (`sends.test.ts`): V7, V8, V9's untrusted half, V15 on a live Runtime and the player.
    T6  Playback (`playback.test.ts`): Testing V9, V11, V12, Q10, pacing, stop, StoryPlayer.
    T7  The fixture views (`fixture-views.test.ts`): @plan.Presentation.O8 cases 1 to 6.
    T8  Real browser (`origin.browser.test.ts`, Chrome, run by `FLOW_BROWSER_INCLUDE`): V9's trusted half.
    T10  Payloads (`payloads.test.ts`): private-field redaction in exported evidence (V9's wrong ending), a DOM
            node refused, a throwing builder, the same evidence through `handle` as through `Actor.send` (I7).
    T9  Measurements, recorded at the build in this row: the root route's packed size with and without `handle`, 
        `connect` and `.from` rows (the `vp pack` output, bytes minified and gzipped), and the cost of
            1,000 re-renders of the mail screen with no observer against none of the bridge (time and allocated
            bytes, `performance.measureUserAgentSpecificMemory` not needed: heap delta after GC in Node). V14's
            5,000-row run is the bench's (@task.V3.T14), not this Task's.
