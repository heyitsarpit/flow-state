---
proposal presentation-routes
status proposed 2026-11-29
description Asks for the Package.plan route amendment T108 needs before code, and seven API calls its requirements found.
---
# Presentation: the route amendment and the calls T108's requirements found

**Bottom line:** @task.V3.T108 cannot build until the user says yes to Q1, the exact Package.plan amendment below.
Q2 to Q8 are calls the requirements found while pinning types and writing reds; each has a recommendation, and the
reds (`packages/flow-state-v3/tests/pending/presentation/`) use it.

**Why now:** T108's acceptance asks for the user's yes on @plan.Package.O1's lists before any code
(@plan.Presentation.O10).

**Read first:** @spec.Presentation, @plan.Presentation.O10, @plan.Package.O1.

## Q1. The Package.plan amendment

The lists in @plan.Package.O1 gain these names. `.from` is not listed: event constructors already have it (Q3).

```text
- flow-state: … existing …, handle (DOM event names, with handle.declare, handle.callback, handle.skip and
  handle.presenting), connect (with connect.all), surfaceOf; types Surface, Origin.
- flow-state/react: FlowProvider (now also taking `surface`), useActorByRef, useActor, useView, useNow, Hydrate,
  handle (React prop names, with the same four members).
- flow-state/testing: … existing …, StoryFrame, StoryPlayer, definePresentation, observe, play, frameSurface;
  types Connection, Fired, PlaybackReport, Playing, Presentation.
```

- A (recommended): amend as written.
- B: as written, plus `source` on the root (the Plan's word; Q5 argues it out).

## Q2. The element type parameter loses the actor's event check

@plan.Presentation.Q1 chose `handle<HTMLInputElement>(search, rows)`. TypeScript infers no type argument once one
is given, so that form cannot read `search`'s events: its rows accept any event, which @convention.public-types
PT4 forbids. Typed both ways, the second overload also swallows every error of the first.

```ts
handle<HTMLInputElement>(search, { onClick: RowMenu.E.Archive() });  // compiles: another actor's event
handle(search, { onChange: MailSearch.E.QueryChanged.from((e) => ({ query: e.currentTarget.value })) });
// NEW: no type argument; onChange's element defaults to the form controls, so `.value` types
```

- A (recommended): no type parameter. Each prop has a default element (`onChange`, `onInput`: input, textarea or
  select; `onSubmit`, `onReset`: form; else `HTMLElement`); a checkbox narrows with `instanceof HTMLInputElement`.
- B: keep `<El>` and accept unchecked rows in that form, with a run-time `WrongActor` refusal.

## Q3. `.from` already exists; `null` needs a typed form

`Def.E.X.from(map)` is today's mapping for endings and context changes
(code:packages/flow-state-v3/src/event-tokens.ts#MappedEvent): tag first, map second, exactly the Plan's UI shape,
so the reds reuse it. Its map may not return `null`, which @plan.Presentation.O2 uses to send nothing.

- A (recommended): a mapping may return `null`; such a mapping carries a mark, and an ending or context-change slot
  refuses a marked mapping (an ending must produce its event).
- B: a separate builder word for UI rows (`Def.E.X.build`), leaving `.from` unchanged.

Also found: in the `{ send, also }` form the builder's `e` does not infer (`unknown`); the type pins hold a limit
pin the build must turn green, or the form needs an annotation.

## Q4. How a Surface is made

The Plan names `Surface` and `Surface.ensure` but no constructor.

- A (recommended): `surfaceOf(runtime)` on the root and `frameSurface(frame, { tab? })` on `flow-state/testing`.
- B: `Runtime` itself is a Surface (it gains `ensure` with a release), and `frameSurface` as in A.

## Q5. `source()` moves out

The Plan adds `source()` so anyone can write a renderer source, but gives it no signature and no second renderer to
prove it against; Flow's own `react` and `dom` sources need none of it public.

- A (recommended): move `source()` out until a third renderer (React Native, a terminal UI) needs it; the two
  sources stay internal. Reopen if: a renderer outside React and the DOM is presented.
- B: design and ship it now from the two built-in sources.

## Q6. StoryFrame moves into T108

@spec.Stories.R27 (StoryFrame) is proposed to move here, and its red is pending
(`tests/pending/stories/story-frame.test.ts`). StoryFrame is `FlowProvider` over a frame Surface (@plan.Presentation.Q7),
so it is built with R7 and R8 of @spec.Presentation.

- A (recommended): T108 takes @spec.Stories.R27 and @plan.Testing.O4's StoryFrame sentences.
- B: a separate Task after T108.

## Q7. The React Story tier stays out; the seam it would use

@proposal.react-story-tier (proposed) suggests a React render step in Stories. Not in T108's scope. The seam T108
leaves: a frame Surface renders any React tree headlessly, and `observe` sees its Connections, so a later Story step
could render the app at a checkpoint and assert "a control sends the next step" without a browser. It would add a
Story word, React in the Story runner and a happy-dom host; none is built here.

- A (recommended): leave it out; decide @proposal.react-story-tier on its own.

## Q8. Base UI as a declared development dependency

The inbox's row menu uses Base UI (@plan.Presentation.O4). `@base-ui/react` 1.9.0 resolves only because it is
hoisted, and its types load a second copy of React's types, so its parts reject our spreads. The reds route spreads
through a typed shim (`baseUi` in `mail-view.tsx`).

- A (recommended): add `@base-ui/react` as a root development dependency sharing the workspace's `@types/react`,
  and delete the shim.
- B: keep the shim; the library path is shown only in the real-browser run.
