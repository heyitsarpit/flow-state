---
page T108-presentation
description Story presentation and the UI bridge (T108): handle maps props to sends, a frame Surface renders real components from a run, and play or StoryPlayer walks a Story over the app's own UI without running it again.
---
# Story presentation and the UI bridge: what an app author gets (slice T108; 2026-11-29)

**Bottom line:** spread `handle(actor, { onSubmit: E.X.from((e) => fields) })` on your elements and a recorded Story
can play over your real screens: each step's control is found, judged against the machine and highlighted, and a
viewer can click through it, with no Runtime behind the player.

## What you get

- **`handle` (React and DOM):** `handle(actor, rows, userProps?)` from `flow-state/react` returns the prop handlers
  and a `ref`. A row is a fixed event, `E.X.from((e) => fields)` (return `null` to send nothing), or
  `{ send?, also? }`. Your own handler runs first, then `also`; `handle.skip(e)` stops the send, and
  `handle.presenting(e)` is true inside a player. `handle.declare` names a control a library listens on, and
  `handle.callback(actor, build, { sends })` wraps a library callback such as Base UI's `onOpenChange`. The raw DOM
  form on `flow-state` takes DOM event names and `connect(el, declared)`. In a component a presentation shows that
  may skip renders, `handle.useCallback` holds the callback for the component's lifetime.
- **Surfaces:** `surfaceOf(runtime)` (root) and `frameSurface(frame)` (`flow-state/testing`); `FlowProvider` takes
  `surface`, and `<StoryFrame frame>` renders your components from one frame of a run, starting nothing.
- **Players:** `definePresentation(story, { scenes, pacing })` names scenes by the Story's checkpoints (a wrong name is a
  type error, and `InvalidConfiguration` untyped). `play(presentation, { root, mount })` returns `{ stop }`; the
  overlay's buttons are Play, Pause, Previous/Next frame, Previous/Next scene and Restart, and it is `aria-busy`
  while a frame settles. `<StoryPlayer presentation>` is the React form.
- **Reports:** each step's report says whether its control was found, ambiguous, built from a different payload,
  sent by a library callback or missing (with the cause), and whether a disabled control disagrees with the machine.
- **Observing:** `observe(surface)` lists every declared control and each gesture's send with its origin (mouse,
  keyboard, virtual or programmatic, trusted or not). A live Runtime's inspector trace gets an `Origin` record ahead
  of each such send's evidence, so a browser test or a live app's trace says where an event came from.
- **Your real views use it:** session's workspace header, shop's checkout step and number-input's order view send
  through `handle`. A Story whose run fails shows the failure on the overlay; a `speed` that is not positive is
  refused.
- **Private event fields:** `Flow.private(Schema.String)` in an event keeps the value out of exported evidence.
- **Cost:** the bridge adds 2.8 KB gzipped to the root route (8.0 KB minified). 1,000 re-renders of six bridged
  buttons with no observer take about 68 ms against 47 ms with plain handlers, about 3.5 µs per element per commit.
- **Your presentations live in fixtures:** session's `presentations/mail.ts` and `presentations/header.ts` sit beside
  its Stories and in its manifest, as an app would write them.

## Waiting on the user

- @plan.Presentation V16 says Base UI calls `onOpenChange(false, "focus-out")` when a frame closes its menu. It calls
  nothing for a controlled close; the rule is tested with an effect-driven callback instead.
- The attended Safari run, with the new trusted `press` page command. Chrome passed 69 of 69.
- @plan.Testing.O4 still writes `<StoryFrame frame tab?>`; the build dropped `tab` (a frame is of one tab).
- Base UI calls `onOpenChange` twice for one outside press when `open` is controlled and its update lags (pointerdown,
  then mousedown); the machine ignores the second Close.

## Review the diff

- The whole slice: `hunk diff c9935fc5d HEAD -- packages/flow-state-v3 tools/browser package.json nub.lock wiki`
