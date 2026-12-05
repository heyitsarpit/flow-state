---
proposal react-ui-instrumentation
status superseded 2026-11-27 [@proposal.ui-bridge]
    proposed 2026-11-27
description Single-source UI controller for React UI, Stories & StoryPlayer without fiber internals.
---
# React UI Instrumentation for Stories, `StoryFrame` & `StoryPlayer`

**Bottom line:** Replace duplicated `definePresentation.controls` + `flowControl` wiring with a
**single-source-of-truth UI controller** written once in React, paired with commit-only `useView` attribution and inert
`StoryFrame` capture:

1. **Single-source UI controllers (`useControl` & `useDocumentControl` in `flow-state/react`):** Written **once** in the
   component, merging into **both**:
   - **Production UI:** plain React DOM props (`onClick`, `onChange`, `onSubmit`, `disabled`, `"aria-disabled"`) or
     SSR-safe `document`/`window` listeners, plus reactive `check(s, event)` eligibility with zero observer overhead.
   - **`StoryFrame` / `StoryPlayer` presentation:** commit-only registration of live DOM nodes (including `createPortal`
     modals), exact `(actor, event)` identity, shortcuts/labels, and `check(s, event)` denial reasons — with **zero**
     CSS selectors and **zero** duplicated handlers in `definePresentation`.
2. **Commit-only `useView` attribution:** `ObserverContext` + `useLayoutEffect` + `React.useId()` obeys React Condition
   1 (discarded StrictMode/Suspense renders leave zero trace) and separates `"flow"`, `"react"`, and `"flow+react"`.
3. **Pure `definePresentation(story, { scenes, pacing? })`:** Keeps @plan.Testing.O9 exact — Stories hold events,
   `definePresentation` holds only scenes and pacing, and `StoryPlayer` matches Story steps directly to controllers.

**Why now:** @task.V3.T108 (`StoryPlayer` and `definePresentation`, @plan.Testing.O9) cannot rely on Fiber hook patching
(`__REACT_DEVTOOLS_GLOBAL_HOOK__` / `bippy`), hidden `el.click()` probing, or duplicated control descriptors across
components and `presentation.ts` without breaking Next.js App Router, `sideEffects: false`, React Condition 1,
portals, keyboard/document listeners, PT4 type census, and trace privacy.

**Read first:** @plan.Testing.O4, @plan.Testing.O9, @plan.React, @plan.Package.O1, @plan.Package.O2,
@plan.CommandLine.O1, @plan.CommandLine.O3, @convention.public-types,
code:packages/flow-state-v3/src/react/index.ts,
code:packages/flow-state-v3/src/host/check.ts,
code:packages/flow-state-v3/src/host/trace-sanitize.ts,
code:packages/flow-state-v3/src/host/trace-view.ts,
code:packages/flow-state-v3/src/host/cli/main.ts,
code:packages/flow-state-v3/tests/types/census.test-d.ts,
code:wiki/plans/flow/references/checkout/app/presentation.ts,
code:wiki/plans/flow/references/checkout/app/demo.tsx.

---

## 1. Package & Bundler Architecture (@plan.Package.O1 / @plan.Package.O2)

- **Six closed routes only:** Keep `flow-state`, `flow-state/react`, `flow-state/testing`, `flow-state/inspect`,
  `flow-state/server`, and `flow-state/persistence`. Add **zero** 7th subpath route (no `flow-state/devtools`, no
  `flow-state/vite`, no deep import).
- **Recommended route boundary (`Q1 A`):** Place React hooks and components (`useControl`, `useDocumentControl`,
  `FlowRegion`, `StoryFrame`, `StoryPlayer`) on `flow-state/react`, while keeping `definePresentation`, `Story`, `Fake`,
  `traceView`, `Frame`, and `UiFrameReport` types on `flow-state/testing`.
  - Why: `flow-state/react` already starts with `"use client"` and declares `"react"` as an optional peer dependency;
    `flow-state/testing` stays **100% React-free** so Node ESM `flow.config.ts`, `Story` scripts, CLI runs, Edge
    workers, and Next.js Server Components work when `react` is not installed.
  - `flow-state/react` imports only **types** from `testing` (`Cut`, `Frame`, `StoryRun`, `Presentation`) plus shared
    pure-JS helpers (`trace-sanitize.ts`, `trace-view.ts`), pulling **zero** `@effect/platform-node`, `oxc-parser`, or
    `Fake` server code into client bundles.
  - Alternative (`Q1 B`): Keep `StoryFrame`/`StoryPlayer` on `flow-state/testing` via a pure-JS slot populated when
    `flow-state/react` loads, which breaks if a test mounts `<StoryPlayer>` without importing `flow-state/react` and
    cannot carry `"use client"` on `testing`.
- **`sideEffects: false` & dead-code elimination:** Production imports (`FlowProvider`, `useActor`, `useActorByRef`,
  `useView`, `useNow`, `useOnEmit`, `Hydrate`, `useControl`, `useDocumentControl`) never import overlay UI or
  `traceView`; when `<StoryFrame>` and `<StoryPlayer>` are unused, `ObserverContext` stays `null` and overlay code
  tree-shakes away completely.
- **No `import.meta.env.DEV` & load-order independent:** Uses zero bundler-specific env globals and never reads or
  monkey-patches `__REACT_DEVTOOLS_GLOBAL_HOOK__` or `react-dom` internals. Works identically in Next.js App Router
  (RSC + client), Webpack, Turbopack, Vite, Vitest (`happy-dom` and browser), and Node ESM.
- **React 18 / 19 / 20 safe & `lint-bomb` clean:** Uses only stable React APIs (`createContext`, `useContext`, `useId`,
  `useRef`, `useState`, `useEffect`, `useLayoutEffect`, `useSyncExternalStore`, `createElement`); ref callbacks return
  `undefined` (same behavior in React 18 and 19); DOM/document listeners sit in `src/host/` (`no-host-apis` exempt).

---

## 2. Single-Source UI Controller & React Semantics

### 2.1 How `useControl` & `useDocumentControl` Merge into UI and Presentation

Instead of scattering one interaction across JSX handlers, manual `check(s, event)` selectors, DOM `data-*` attributes,
and `definePresentation.controls`, each interaction has **one controller call** in the component:

1. **`useControl(actor, eventOrToken, options?)`** binds one DOM element trigger (`"click"`, `"change"`, `"submit"`,
   `"keydown"`, `"keyup"`, `"pointerdown"`, `"pointerup"`, `"pointerenter"`, `"pointerleave"`, `"focus"`, `"blur"`):
   - **Production mode (`ObserverContext === null`):**
     - Returns `{ props, merge }` (plus `{ outcome, allowed, denied, reasons }` when `disableWhen` is `"denied" |
       "ineligible"` or `check: true` is passed).
     - `props` contains **only plain React DOM props** for that trigger (for `"click"`: `{ onClick }` or `{ onClick,
       disabled }` — **no** `ref` callback, **no** `data-flow-*` attributes, **no** observer bookkeeping).
     - When neither `disableWhen` nor `check: true` is passed in production, `useControl`'s internal `useView` selects
       a constant sentinel (O(1) `Object.is` short-circuit -> **zero `check()` calls, zero extra re-renders**).
     - `merge(extraProps)` composes user `onClick`/`onChange`/etc. (runs user handler first; skips `actor.send` when
       `defaultPrevented`), `disabled` (`||`), `"aria-disabled"` (`||`), `ref`, `className`, and `style`.
   - **Presentation mode (`ObserverContext !== null` inside `<StoryFrame>` / `<StoryPlayer>`):**
     - Render phase calls **zero** observer hooks (React Condition 1).
     - Commit phase (`useLayoutEffect` + void-returning commit `ref` callback attached to `props.ref`) registers
       `{ id, actor, eventTag, event, trigger, shortcut, label, match, outcome, node, anchorNode }` on the owning
       `StoryPlayer`'s `ObserverContext` (flowing directly across `createPortal` boundaries!).
     - Even when the component omitted `disableWhen` / `check: true`, `ObserverContext !== null` enables `check(s,
       event)` inside `useView` so `StoryPlayer` always knows exact `GuardOutcome` and denial reasons.
     - Cleanup in `ref(null)` (portal/conditional unmount) and `useLayoutEffect` return (component unmount) detaches
       the control cleanly with zero stale entries.

2. **`useDocumentControl(actor, eventOrToken, options)`** binds global `"keydown"`, `"keyup"`, `"pointerdown"`, or
   `"pointerup"` listeners on `document` or `window`:
   - **Production mode:** Attaches the listener in `useEffect` (100% SSR-safe) when `enabled` is true (default `true`)
     and calls `actor.send(...)` when `key` or `when(e)` matches.
   - **Presentation mode:** Registers `{ target: "document" | "window", trigger, shortcut, label, enabled, anchorNode,
     outcome }` at commit (`useLayoutEffect`). `StoryPlayer` renders a truthful shortcut badge or outlines `anchorRef`
     (e.g. the menu/dialog for an outside-click dismiss) instead of fabricating a non-existent button box.

3. **Zero-selector `StoryPlayer` matching & inert send capture:**
   - When stepping to `.send(actor, event)`, `StoryPlayer` finds the matching controller in `ObserverContext`:
     1. Exact `(actorId, event)` match via Flow's `sameValue` for fixed-event controls (so two Pay buttons sending
        `{ methodId: "pm_visa" }` vs `{ methodId: "pm_apple" }` spotlight **only** the matching button!).
     2. `(actorId, eventTag, match?)` match for dynamic DOM controls (`<input>`, `<form>`) where payload comes from
        `from: (e) => ...`, evaluating `check(frameSnapshot, step.event)` directly against the frame's snapshot.
   - Before drawing a spotlight box over `node`, `StoryPlayer` inspects Flow's `GuardOutcome` (`Allowed`, `Denied`,
     `Unhandled`) AND DOM interactability (`:disabled`, `aria-disabled="true"`, `readOnly`, `inert`,
     `pointer-events: none`, visibility, `getBoundingClientRect()`). Blocked controls show a warning outline with denial
     codes and emit `ControlBlocked`; unmounted controls (`node === null`) emit `ControlUnanchored`.
   - Interactive clicks/inputs inside `<StoryFrame>` / `<StoryPlayer>` execute `useControl` -> tagged inert
     `actor.send(event)` -> `StoryPlayer` compares against the Story's next step without running Flow work and with
     **zero** global capture-phase `ownerDocument` listeners or cross-player collisions.

### 2.2 Placement Trade-Off: Separate UI Controllers (`Q2 A`) vs Definition-Declared Controls (`Q2 B`)

The user clarified that controls represent special UI events (which might or might not live on `definition`) captured
across **UI**, **Stories**, and **Presentations**. Both placements are evaluated below:

- **Option A (`Q2 A`, recommended): UI Controllers (`useControl` / `useDocumentControl`) bound to `Def.E`**
  - **Root `flow-state` (@plan.Package.O1):** Untouched. `definition` stays pure domain (`states`, `events`, `memory`)
    with zero DOM or UI concepts; `Compiled`, `inspect(app)`, `flow check`, @task.V3.T30, and @task.V3.T49 stay clean.
  - **UI (`flow-state/react`):** Written once at the component call site (`useControl` / `useDocumentControl`); props,
    `check(s, event)`, refs (`portalRef`), `enabled`, and `from(e)` extractors live together.
  - **Stories (`flow-state/testing`):** Stories stay pure `.send(actor, Def.E.Event(...))`; interactive `StoryFrame`
    runs capture `controlId`, `trigger`, and `label` inside `UiFrameReport`.
  - **Presentations (`StoryPlayer`):** Matches Story `(actor, event)` directly to live `useControl` /
    `useDocumentControl`; `definePresentation` needs zero `controls` config.
  - **Multi-UI & coverage:** Web, Mobile, and Admin widgets bind screen-specific labels and shortcuts independently;
    `flow story list --coverage` covers `Def.E` transitions directly.
- **Option B (`Q2 B`): Controls declared on `definition` (`controls` / `Flow.control`)**
  - **Root `flow-state`:** Expands `definition(...)` (`Def.C` / `Flow.control`), `Compiled`, `inspect(app)`, and
    `flow check` to model static UI control triggers and labels.
  - **UI (`flow-state/react`):** Still requires `useControl(actor, Def.C.x, { from, enabled, anchorRef })` in React
    for DOM event extraction, component state, and portal refs.
  - **Stories & Presentations:** Stories can pass `.send(actor, Def.C.x)` directly, recording control provenance in
    `Step.send`; `StoryPlayer` matches `(actor, controlId)` with zero `presentation` config.
  - **Trade-off:** Enables static coverage reports over declared `Def.C` controls, at the cost of coupling pure domain
    definitions to UI trigger kinds, shortcuts, and labels across platforms.

**Recommendation (`Q2 A`):** Keep `definition` pure and place UI controllers on `flow-state/react` (`useControl` +
`useDocumentControl`) bound directly to `Def.E`. In real apps, dynamic props (`methodId`), DOM extractors
(`e.currentTarget.value`), component state (`enabled: open`), and refs (`rootRef`, `portalRef`) only exist in React
anyway — splitting static metadata onto `definition` creates two places to edit per control for little gain when
`Def.E` already types every event across UI, Stories, and Presentations. (Example 6 shows Option B in full.)

### 2.3 Commit-Only `useView` Render Attribution (React Condition 1)

In production (`ObserverContext` is `null`), `useView` runs `useSyncExternalStore` and returns early from its commit
effect with zero observer overhead. When an observer is active (`<StoryFrame>` / `<StoryPlayer>`, or dev
`<FlowProvider observer={observer}>`):

1. **Render phase (100% pure):** `useView(actor, select)` computes `selected` via `useSyncExternalStore` without calling
   `observer` or mutating shared maps. StrictMode double-renders, Suspense aborts, and discarded renders leave **zero**
   trace.
2. **Commit phase (`useLayoutEffect`):** Compares `(snapOption, selected)` against `committedRef` (mutated only in
   `useLayoutEffect`), and removes the entry in cleanup (`onViewUnmount(viewId)`):
   - First commit -> `cause: "mount"`.
   - `snapOption` unchanged -> `cause: "react"` (parent prop, local `useState`, or context triggered the render).
   - `snapOption` changed: re-evaluates `select(prevSnap)` safely inside `Result.try` at commit:
     - `flowChanged = !slicesEqual(select(nextSnap), select(prevSnap))`
     - `reactChanged = !slicesEqual(select(prevSnap), committed.slice)`
     - Returns `"flow"`, `"react"`, or `"flow+react"` accurately, even when `select` closes over local `useState`.
3. **Identity & privacy:** Each view gets `viewId = useId()` plus optional `<FlowRegion name>` Context label and
   `select.name || null` (no `Error().stack`, no `_debugOwner`). `prevSlice` and `slice` pass through `toJsonValue`.

---

## 3. Complete Before / After Examples

### Example 1: Button + `check(s, event)` Denial & Payload Spotlighting (`Pay`)

Shared definition, machine, app, and Story (used identically in Before and After):

```ts
// pay.ts — existing Flow authoring (unchanged!)
// existing: actorRef, app, definition, deny, Flow, machine, runtimeSetup, Story
import { Schema } from "effect";
import { actorRef, app, definition, deny, Flow, machine, runtimeSetup } from "flow-state";
import { Story } from "flow-state/testing";

export const Pay = definition({                          // existing: definition
  id: "Shop/Pay",                                        // user-defined: "Shop/Pay"
  states: ["IDLE", "PAID"],
  events: { PayPressed: { methodId: Schema.String } },
  memory: { totalCents: Flow.initial(Schema.Number, 4900) },
});

export const PayMachine = machine(Pay, ({ S }) => ({     // existing: machine
  default: S.IDLE,
  states: {
    IDLE: {
      on: {
        PayPressed: {
          guard: ({ memory }) => memory.totalCents > 0 || deny("EmptyCart"),
          target: S.PAID,
        },
      },
    },
    PAID: {},
  },
}));

export const payRef = actorRef(PayMachine, "main");      // existing: actorRef
export const shopApp = app({ id: "shop", machines: { pay: PayMachine } });
export const shopSetup = runtimeSetup({ app: shopApp });
export const paidStory = Story.app(shopSetup, { id: "pay/paid" })
  .ensure(payRef)
  .checkpoint("card")
  .send(payRef, Pay.E.PayPressed({ methodId: "pm_apple" }))
  .checkpoint("paid");
```

Before (duplicated handlers across `presentation.ts`, `flowControl`, manual `useView(check)`, and `onClick`;
note also `flowControl` could not distinguish Visa vs Apple Pay because it dropped payload):

```tsx
"use client";
// BEFORE (superseded draft): duplicated handlers & selectors across component and presentation
import { check, GuardOutcome } from "flow-state";
import { flowControl, StoryPlayer, useActorByRef, useView } from "flow-state/react";
import { definePresentation } from "flow-state/testing";
import { Pay, paidStory, payRef } from "./pay.js";

export const payPresentationBefore = definePresentation(paidStory, {
  scenes: [
    { at: "card", caption: "Ready to pay", route: "/checkout" },
    { at: "paid", caption: "Paid" },
  ],
  controls: [                                            // DROPPED: duplicated control descriptor
    { event: Pay.E.PayPressed, actor: payRef, role: "button", name: "Apple Pay" },
  ],
});

export function CheckoutBefore({ termsAccepted }: { readonly termsAccepted: boolean }) {
  const checkout = useActorByRef(payRef, {});
  const total = useView(checkout, (s) => s.memory.totalCents);
  const visaOutcome = useView(checkout, (s) => check(s, Pay.E.PayPressed({ methodId: "pm_visa" })));
  const appleOutcome = useView(checkout, (s) => check(s, Pay.E.PayPressed({ methodId: "pm_apple" })));

  return (
    <section aria-label="Checkout">
      <p>{total}</p>
      <button
        {...flowControl(checkout, Pay.E.PayPressed)}     // DROPPED: manual data-* wiring
        disabled={!termsAccepted || !GuardOutcome.$is("Allowed")(visaOutcome)}
        onClick={() => checkout.send(Pay.E.PayPressed({ methodId: "pm_visa" }))}
      >
        Pay with Visa
      </button>
      <button
        {...flowControl(checkout, Pay.E.PayPressed)}     // collides with Visa in old flowControl
        disabled={!termsAccepted || !GuardOutcome.$is("Allowed")(appleOutcome)}
        onClick={() => checkout.send(Pay.E.PayPressed({ methodId: "pm_apple" }))}
      >
        Apple Pay
      </button>
    </section>
  );
}
```

After (single-source `useControl` merges plain `{ onClick, disabled }` in prod AND spotlights the exact
`pm_apple` button with `check(s, event)` reasons in `StoryPlayer`; `definePresentation` has zero `controls`):

```tsx
"use client";

import {                                                 // moved: StoryPlayer from "flow-state/react" (Q1 A)
  StoryPlayer,                                           // moved: StoryPlayer (Q1 A)
  useActorByRef,                                         // existing: useActorByRef
  useControl,                                            // NEW: single-source UI control hook
  useView,                                               // existing: useView
} from "flow-state/react";
import { definePresentation, type UiFrameReport } from "flow-state/testing"; // NEW: UiFrameReport
import { Pay, paidStory, payRef } from "./pay.js";

// Zero controls config in presentation: Story steps match useControl registrations directly.
export const payPresentation = definePresentation(paidStory, { // existing: definePresentation
  scenes: [
    { at: "card", caption: "Ready to pay", route: "/checkout" },
    { at: "paid", caption: "Paid" },
  ],
  pacing: { speed: 1, maxWait: "800 millis", minDwell: "120 millis" },
});

export function CheckoutScreen({ termsAccepted }: { readonly termsAccepted: boolean }) {
  const checkout = useActorByRef(payRef, {});
  const total = useView(checkout, (s) => s.memory.totalCents);

  // One call owns onClick, reactive check(s, event), disabled state, denial reasons, and StoryPlayer spotlight.
  const payVisa = useControl(checkout, Pay.E.PayPressed({ methodId: "pm_visa" }), {
    disableWhen: "ineligible",                           // NEW: drives disabled + StoryPlayer Blocked state
  });
  const payApple = useControl(checkout, Pay.E.PayPressed({ methodId: "pm_apple" }), {
    disableWhen: "ineligible",
  });

  return (
    <section aria-label="Checkout">
      <p data-testid="total">{total}</p>
      <button
        {...payVisa.merge({ disabled: !termsAccepted })} // NEW: merges local disabled without clobbering Flow
        title={payVisa.reasons[0]?.code}                 // NEW: exact GuardOutcome denial code (e.g. "EmptyCart")
      >
        Pay with Visa
      </button>
      <button
        {...payApple.merge({ disabled: !termsAccepted })}
        title={payApple.reasons[0]?.code}
      >
        Apple Pay
      </button>
    </section>
  );
}

export function CheckoutDemo({ onReport }: { readonly onReport?: (r: UiFrameReport) => void }) {
  return (
    <StoryPlayer presentation={payPresentation} onFrameReport={onReport}>
      <CheckoutScreen termsAccepted />
    </StoryPlayer>
  );
}
```

### Example 2: Controlled Input & Form (`SearchBox` — `onChange` & `onSubmit`)

Before (manual `onChange` + `onSubmit` + `check` + duplicated `controls` in `definePresentation`):

```tsx
"use client";

import { Schema } from "effect";
import { actorRef, app, check, definition, deny, Flow, GuardOutcome, machine, runtimeSetup } from "flow-state";
import { flowControl, StoryPlayer, useActorByRef, useView } from "flow-state/react";
import { definePresentation, Story } from "flow-state/testing";

export const Search = definition({
  id: "Shop/Search",
  states: ["READY"],
  events: { QueryChanged: { query: Schema.String }, Submitted: { query: Schema.String } },
  memory: {
    query: Flow.initial(Schema.String, ""),
    submitted: Flow.initial(Schema.String, ""),
  },
});

export const SearchMachine = machine(Search, ({ S }) => ({
  default: S.READY,
  on: {
    QueryChanged: {
      target: "self",
      updateMemory: ({ event }) => ({ query: event.query }),
    },
    Submitted: {
      guard: ({ event }) => event.query.trim().length > 0 || deny("EmptyQuery"),
      target: "self",
      updateMemory: ({ event }) => ({ submitted: event.query.trim() }),
    },
  },
}));

export const searchRef = actorRef(SearchMachine, "main");
export const searchApp = app({ id: "search", machines: { search: SearchMachine } });
export const searchSetup = runtimeSetup({ app: searchApp });
export const searchStory = Story.app(searchSetup, { id: "search/submit" })
  .ensure(searchRef)
  .send(searchRef, Search.E.QueryChanged({ query: "lamp" }))
  .checkpoint("typed")
  .send(searchRef, Search.E.Submitted({ query: "lamp" }))
  .checkpoint("submitted");

export const searchPresentationBefore = definePresentation(searchStory, {
  scenes: [
    { at: "typed", caption: "Query entered" },
    { at: "submitted", caption: "Search submitted" },
  ],
  controls: [
    { event: Search.E.QueryChanged, actor: searchRef, role: "searchbox", name: "Search products" },
    { event: Search.E.Submitted, actor: searchRef, role: "button", name: "Search" },
  ],
});

export function SearchBoxBefore() {
  const search = useActorByRef(searchRef, {});
  const query = useView(search, (s) => s.memory.query);
  const submitCheck = useView(search, (s) => check(s, Search.E.Submitted({ query })));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        search.send(Search.E.Submitted({ query }));
      }}
    >
      <input
        {...flowControl(search, Search.E.QueryChanged)}
        aria-label="Search products"
        value={query}
        onChange={(e) => search.send(Search.E.QueryChanged({ query: e.currentTarget.value }))}
      />
      <button
        {...flowControl(search, Search.E.Submitted)}
        type="submit"
        disabled={!GuardOutcome.$is("Allowed")(submitCheck)}
      >
        Search
      </button>
    </form>
  );
}
```

After (dynamic input `from: (e) => ...` + form `on: "submit"` with `check: true` + `anchorRef` onto submit button):

```tsx
"use client";

import { useRef } from "react";
import { StoryPlayer, useActorByRef, useControl, useView } from "flow-state/react";
import { definePresentation } from "flow-state/testing";
import { Search, searchRef, searchStory } from "./search.js";

export const searchPresentation = definePresentation(searchStory, {
  scenes: [
    { at: "typed", caption: "Query entered" },
    { at: "submitted", caption: "Search submitted" },
  ],
});

export function SearchBox() {                            // user-defined: SearchBox
  const search = useActorByRef(searchRef, {});
  const query = useView(search, (s) => s.memory.query);
  const submitBtnRef = useRef<HTMLButtonElement | null>(null);

  // Dynamic payload extracted from DOM event; EventToken infers e as ChangeEvent<Input|Textarea|Select>.
  const queryField = useControl(search, Search.E.QueryChanged, { // NEW: useControl dynamic token form
    on: "change",
    from: (e) => ({ query: e.currentTarget.value }),
  });

  // Form submit automatically calls e.preventDefault() and evaluates check(s, Submitted({ query })).
  const submitForm = useControl(search, Search.E.Submitted({ query }), {
    on: "submit",
    check: true,
    anchorRef: submitBtnRef,                             // NEW: spotlights Submit button when step sends Submitted
  });

  return (
    <form {...submitForm.props}>
      <input aria-label="Search products" value={query} {...queryField.props} />
      <button
        ref={submitBtnRef}
        type="submit"
        disabled={!submitForm.allowed}
        title={submitForm.reasons[0]?.code}
      >
        Search
      </button>
    </form>
  );
}

export function SearchDemo() {
  return (
    <StoryPlayer presentation={searchPresentation}>
      <SearchBox />
    </StoryPlayer>
  );
}
```

### Example 3: Keyboard & Document Outside-Click Listeners (`MenuButton` in @plan.React)

Before (`useEffect` listeners + `flowControl` + duplicated `definePresentation.controls`):

```tsx
"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { definition, machine } from "flow-state";
import { flowControl, FlowRegion, StoryPlayer, useActor, useView } from "flow-state/react";
import { definePresentation, Story } from "flow-state/testing";

export const Menu = definition({
  id: "Ui/Menu",
  states: ["CLOSED", "OPEN"],
  events: { Open: {}, Escape: {}, OutsideClick: {}, Archive: {} },
});

export const MenuMachine = machine(Menu, ({ S }) => ({
  default: S.CLOSED,
  states: {
    CLOSED: { on: { Open: S.OPEN } },
    OPEN: { on: { Escape: S.CLOSED, OutsideClick: S.CLOSED, Archive: S.CLOSED } },
  },
}));

export const menuStory = Story.machine(MenuMachine, { id: "menu/escape" })
  .checkpoint("closed")
  .send(Menu.E.Open())
  .checkpoint("opened")
  .send(Menu.E.Escape())
  .checkpoint("dismissed");

export const menuPresentationBefore = definePresentation(menuStory, {
  scenes: [
    { at: "closed", caption: "Closed" },
    { at: "opened", caption: "Portal menu open" },
    { at: "dismissed", caption: "Closed via Escape" },
  ],
  controls: [
    { event: Menu.E.Open, role: "button", name: "Menu" },
    { event: Menu.E.Escape, shortcut: "Escape", hint: "Press Escape to close menu" },
    { event: Menu.E.OutsideClick, hint: "Click outside menu" },
  ],
});

export function MenuButtonBefore() {
  const menu = useActor(MenuMachine);
  const open = useView(menu, (s) => s.state === "OPEN");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const portalRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") menu.send(Menu.E.Escape());
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!rootRef.current?.contains(target) && !portalRef.current?.contains(target))
        menu.send(Menu.E.OutsideClick());
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [menu, open]);

  return (
    <div ref={rootRef}>
      <button {...flowControl(menu, Menu.E.Open)} onClick={() => menu.send(Menu.E.Open())}>
        Menu
      </button>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <FlowRegion name="MenuPortal" elementRef={portalRef}>
            <div ref={portalRef} role="menu">
              <button {...flowControl(menu, Menu.E.Archive)} onClick={() => menu.send(Menu.E.Archive())}>
                Archive
              </button>
            </div>
          </FlowRegion>,
          document.body,
        )}
    </div>
  );
}
```

After (single-source `useControl` + `useDocumentControl` — zero `useEffect`, zero `flowControl`, zero `elementRef`,
zero `definePresentation.controls`):

```tsx
"use client";

import { useRef } from "react";
import { createPortal } from "react-dom";
import {
  StoryPlayer,                                           // moved: StoryPlayer (Q1 A)
  useActor,                                              // existing: useActor
  useControl,                                            // NEW: useControl
  useDocumentControl,                                    // NEW: document/window listener + StoryPlayer badge
  useView,                                               // existing: useView
} from "flow-state/react";
import { definePresentation } from "flow-state/testing";
import { Menu, MenuMachine, menuStory } from "./menu.js";

export const menuPresentation = definePresentation(menuStory, {
  scenes: [
    { at: "closed", caption: "Closed" },
    { at: "opened", caption: "Portal menu open" },
    { at: "dismissed", caption: "Closed via Escape" },
  ],
});

export function MenuButton() {                           // user-defined: MenuButton
  const menu = useActor(MenuMachine);
  const open = useView(menu, (s) => s.state === "OPEN");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const portalRef = useRef<HTMLDivElement | null>(null);

  const openMenu = useControl(menu, Menu.E.Open());
  const archiveItem = useControl(menu, Menu.E.Archive());

  useDocumentControl(menu, Menu.E.Escape(), {            // NEW: keyboard listener + StoryPlayer badge
    on: "keydown",
    key: "Escape",
    enabled: open,
    anchorRef: portalRef,
    label: "Close menu",
  });

  useDocumentControl(menu, Menu.E.OutsideClick(), {      // NEW: outside-click listener + portal outline
    on: "pointerdown",
    when: (e) => {
      const target = e.target as Node | null;
      return !rootRef.current?.contains(target) && !portalRef.current?.contains(target);
    },
    enabled: open,
    anchorRef: portalRef,
    label: "Click outside menu",
  });

  return (
    <div ref={rootRef}>
      <button {...openMenu.props}>Menu</button>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div ref={portalRef} role="menu">
            <button {...archiveItem.props}>Archive</button>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function MenuDemo() {
  return (
    <StoryPlayer presentation={menuPresentation}>
      <MenuButton />
    </StoryPlayer>
  );
}
```

### Example 4: Portal Modal Confirm Button (`createPortal` `RemoveItemDialog`)

Before (`<FlowRegion elementRef>` + `flowControl` + `definePresentation.controls`):

```tsx
"use client";

import { useRef } from "react";
import { createPortal } from "react-dom";
import { Schema } from "effect";
import { actorRef, app, check, definition, deny, Flow, GuardOutcome, machine, runtimeSetup } from "flow-state";
import { flowControl, FlowRegion, StoryPlayer, useActorByRef, useView } from "flow-state/react";
import { definePresentation, Story } from "flow-state/testing";

export const Cart = definition({
  id: "Shop/Cart",
  states: ["IDLE", "CONFIRMING", "REMOVED"],
  events: { AskRemove: { itemId: Schema.String }, ConfirmRemove: {}, CancelRemove: {} },
  memory: { pendingItemId: Flow.initial(Schema.NullOr(Schema.String), null) },
});

export const CartMachine = machine(Cart, ({ S }) => ({
  default: S.IDLE,
  states: {
    IDLE: {
      on: {
        AskRemove: {
          target: S.CONFIRMING,
          updateMemory: ({ event }) => ({ pendingItemId: event.itemId }),
        },
      },
    },
    CONFIRMING: {
      on: {
        ConfirmRemove: {
          guard: ({ memory }) => memory.pendingItemId !== null || deny("NoPendingItem"),
          target: S.REMOVED,
          updateMemory: () => ({ pendingItemId: null }),
        },
        CancelRemove: { target: S.IDLE, updateMemory: () => ({ pendingItemId: null }) },
      },
    },
    REMOVED: {},
  },
}));

export const cartRef = actorRef(CartMachine, "main");
export const cartApp = app({ id: "cart", machines: { cart: CartMachine } });
export const cartSetup = runtimeSetup({ app: cartApp });
export const removeStory = Story.app(cartSetup, { id: "cart/remove" })
  .ensure(cartRef)
  .send(cartRef, Cart.E.AskRemove({ itemId: "lamp-1" }))
  .checkpoint("prompt")
  .send(cartRef, Cart.E.ConfirmRemove())
  .checkpoint("removed");

export function RemoveModalBefore() {
  const cart = useActorByRef(cartRef, {});
  const pending = useView(cart, (s) => s.memory.pendingItemId);
  const canConfirm = useView(cart, (s) => check(s, Cart.E.ConfirmRemove()));
  const dialogRef = useRef<HTMLDivElement | null>(null);

  if (pending === null || typeof document === "undefined") return null;

  return createPortal(
    <FlowRegion name="RemoveModal" elementRef={dialogRef}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Confirm removal">
        <p>Remove {pending}?</p>
        <button {...flowControl(cart, Cart.E.CancelRemove)} onClick={() => cart.send(Cart.E.CancelRemove())}>
          Keep
        </button>
        <button
          {...flowControl(cart, Cart.E.ConfirmRemove)}
          disabled={!GuardOutcome.$is("Allowed")(canConfirm)}
          onClick={() => cart.send(Cart.E.ConfirmRemove())}
        >
          Remove
        </button>
      </div>
    </FlowRegion>,
    document.body,
  );
}
```

After (portal inherits `ObserverContext` through React Context; `useControl` registers the portal button node at commit
— zero `<FlowRegion>`, zero `elementRef`, zero sibling player collision):

```tsx
"use client";

import { createPortal } from "react-dom";
import { StoryPlayer, useActorByRef, useControl, useView } from "flow-state/react";
import { definePresentation } from "flow-state/testing";
import { Cart, cartRef, removeStory } from "./cart.js";

export const removePresentation = definePresentation(removeStory, {
  scenes: [
    { at: "prompt", caption: "Confirmation modal open in portal" },
    { at: "removed", caption: "Item removed" },
  ],
});

export function RemoveModal() {                          // user-defined: RemoveModal
  const cart = useActorByRef(cartRef, {});
  const pending = useView(cart, (s) => s.memory.pendingItemId);
  const cancel = useControl(cart, Cart.E.CancelRemove());
  const confirm = useControl(cart, Cart.E.ConfirmRemove(), { disableWhen: "ineligible" });

  // Hooks run unconditionally above; portal mounts/unmounts ref cleanly when pending toggles.
  if (pending === null || typeof document === "undefined") return null;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Confirm removal">
      <p>Remove {pending}?</p>
      <button {...cancel.props}>Keep</button>
      <button {...confirm.props} title={confirm.reasons[0]?.code}>
        Remove
      </button>
    </div>,
    document.body,
  );
}

export function RemoveModalDemo() {
  return (
    <StoryPlayer presentation={removePresentation}>
      <RemoveModal />
    </StoryPlayer>
  );
}
```

### Example 5: Mixed React `useState` vs Flow `useView` (`QuantityPicker` in @plan.React)

```tsx
"use client";

import { useState } from "react";
import { Effect, Schema } from "effect";
import { app, definition, deny, machine, runtimeSetup } from "flow-state";
import { FlowProvider, useActor, useControl, useOnEmit, useView } from "flow-state/react";
import type { UiFrameReport } from "flow-state/testing";

export const Stepper = definition({
  id: "Shop/Stepper",
  states: ["IDLE"],
  events: { Press: { by: Schema.Number } },
  props: {
    value: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
    max: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(10))),
  },
  emits: { Change: { by: Schema.Number } },
});

export const StepperMachine = machine(Stepper, ({ S, emits }) => ({
  default: S.IDLE,
  on: {
    Press: {
      guard: ({ event, props }) => props.value + event.by <= props.max || deny("AtMax"),
      emit: [emits.Change.from(({ event }) => ({ by: event.by }))],
    },
  },
}));

export const stepperApp = app({ id: "stepper", machines: { stepper: StepperMachine } });
export const stepperSetup = runtimeSetup({ app: stepperApp });

export function QuantityPicker({ stock }: { readonly stock: number }) {
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");
  const stepper = useActor(StepperMachine, { props: { value: qty, max: stock } });

  useOnEmit(stepper, { Change: ({ by }) => setQty((q) => Math.min(Math.max(q + by, 1), stock)) });
  const label = useView(stepper, (s) => `${s.props.value}:${note}`);
  const increment = useControl(stepper, Stepper.E.Press({ by: 1 }), { disableWhen: "ineligible" });

  return (
    <div>
      <input aria-label="Gift note" value={note} onChange={(e) => setNote(e.target.value)} />
      <button {...increment.props} title={increment.reasons[0]?.code}>
        + ({label})
      </button>
    </div>
  );
}

// Typing "hi" into Gift note commits: cause = "react", prevSlice = "1:", slice = "1:hi".
// Clicking + commits Change emit -> setQty(2) -> props update: cause = "flow", prevSlice = "1:hi", slice = "2:hi".
export function PickerObserved({ onReport }: { readonly onReport: (r: UiFrameReport) => void }) {
  return (
    <FlowProvider setup={stepperSetup} observer={{ onFrameReport: onReport }}>
      <QuantityPicker stock={3} />
    </FlowProvider>
  );
}
```

### Example 6: Option B Alternative for `Q2` (Controls Declared on `definition`)

For direct comparison in `Q2`, this is how Option B (`Flow.control` on `definition`) would look across `definition`,
`Story`, `UI`, and `Presentation`:

```tsx
// OPTION B (not recommended; shown for Q2 comparison):
// NEW on flow-state: definition({ controls }), Def.C control tokens
import { definition, machine } from "flow-state";
import { StoryPlayer, useActor, useControl, useDocumentControl, useView } from "flow-state/react";
import { definePresentation, Story } from "flow-state/testing";

export const MenuOptB = definition({
  id: "Ui/MenuOptB",
  states: ["CLOSED", "OPEN"],
  events: { Open: {}, Escape: {} },
  controls: {                                            // NEW (Q2 B): couples domain definition to UI triggers
    open: { event: "Open", trigger: "click", label: "Menu" },
    escape: { event: "Escape", trigger: "keydown", key: "Escape", label: "Close menu" },
  },
});

export const MenuOptBMachine = machine(MenuOptB, ({ S }) => ({
  default: S.CLOSED,
  states: { CLOSED: { on: { Open: S.OPEN } }, OPEN: { on: { Escape: S.CLOSED } } },
}));

export const menuOptBStory = Story.machine(MenuOptBMachine, { id: "menu/opt-b" })
  .send(MenuOptB.C.open())                               // Story references MenuOptB.C.open
  .send(MenuOptB.C.escape())
  .checkpoint("dismissed");

export function MenuOptBView() {
  const menu = useActor(MenuOptBMachine);
  const open = useView(menu, (s) => s.state === "OPEN");
  const openMenu = useControl(menu, MenuOptB.C.open);    // still needs React state & refs below
  useDocumentControl(menu, MenuOptB.C.escape, { enabled: open });
  return <button {...openMenu.props}>Menu</button>;
}

export const menuOptBPresentation = definePresentation(menuOptBStory, {
  scenes: [{ at: "dismissed", caption: "Closed via Escape" }],
});
```

---

## 4. Public Types, Privacy, Sanitization & CLI Alignment (`PT1`–`PT8`, @task.V3.T169)

Every exported type avoids `unknown` in report/telemetry models, `object`, `Container`, `Values`, `Option`, and
`TaggedEnum` wrappers (`code:packages/flow-state-v3/tests/types/census.test-d.ts` clean) and reuses `JsonValue` /
`JsonRecord` (`code:packages/flow-state-v3/src/host/trace-sanitize.ts`) and `GuardOutcome`
(`code:packages/flow-state-v3/src/host/check.ts`):

```ts
import type {
  AllHTMLAttributes,
  ChangeEvent,
  ChangeEventHandler,
  Duration,
  FocusEvent,
  FocusEventHandler,
  FormEvent,
  FormEventHandler,
  KeyboardEvent,
  KeyboardEventHandler,
  MouseEvent,
  MouseEventHandler,
  PointerEvent,
  PointerEventHandler,
  ReactNode,
  Ref,
  RefCallback,
  RefObject,
} from "react";
import type { AnyDefinition } from "../../definition.ts";
import type { EventOf, Parts, PayloadOf } from "../../derive.ts";
import type { EventToken } from "../../event-tokens.ts";
import type { GuardOutcome } from "../check.ts";
import type { Actor } from "../actor-handle.ts";
import type { JsonValue } from "../trace-sanitize.ts";
import type { Cut, StoryRun } from "./run.ts";
import type { Scripted } from "./story.ts";

export type PresentationPacing = {
  readonly speed?: number;
  readonly maxWait?: Duration.Input;
  readonly minDwell?: Duration.Input;
};

export type PresentationScene<Names extends string = string> = {
  readonly at: Names;                                    // literal checkpoint union (PT1)
  readonly caption?: string;
  readonly hold?: Duration.Input;
  readonly route?: string;
};

export type Presentation<
  Names extends string = string,
  Ds extends AnyDefinition = AnyDefinition,
> = {
  readonly "~presentation": "~flow-state/Presentation";
  readonly story: Scripted<Names, Ds>;
  readonly scenes: ReadonlyArray<PresentationScene<Names>>;
  readonly pacing: PresentationPacing;
};

export type DomTrigger =
  | "click"
  | "change"
  | "submit"
  | "keydown"
  | "keyup"
  | "pointerdown"
  | "pointerup"
  | "pointerenter"
  | "pointerleave"
  | "focus"
  | "blur";

export type DocumentTrigger = "keydown" | "keyup" | "pointerdown" | "pointerup";

export type DisableWhen = "never" | "denied" | "ineligible";
export type DisableWith = "disabled" | "aria-disabled";

export type DefaultElementFor<T extends DomTrigger> = T extends "change"
  ? HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  : T extends "submit"
    ? HTMLFormElement
    : Element;

export type DomEventFor<T extends DomTrigger, E extends Element> = T extends "change"
  ? ChangeEvent<E>
  : T extends "submit"
    ? FormEvent<E>
    : T extends "keydown" | "keyup"
      ? KeyboardEvent<E>
      : T extends "pointerdown" | "pointerup" | "pointerenter" | "pointerleave"
        ? PointerEvent<E>
        : T extends "focus" | "blur"
          ? FocusEvent<E>
          : MouseEvent<E>;

export type DocumentEventFor<T extends DocumentTrigger> = T extends "keydown" | "keyup"
  ? globalThis.KeyboardEvent
  : globalThis.PointerEvent;

export type ControlPropMap<E extends Element> = {
  readonly click: { readonly onClick: MouseEventHandler<E> };
  readonly change: { readonly onChange: ChangeEventHandler<E> };
  readonly submit: { readonly onSubmit: FormEventHandler<E> };
  readonly keydown: { readonly onKeyDown: KeyboardEventHandler<E> };
  readonly keyup: { readonly onKeyUp: KeyboardEventHandler<E> };
  readonly pointerdown: { readonly onPointerDown: PointerEventHandler<E> };
  readonly pointerup: { readonly onPointerUp: PointerEventHandler<E> };
  readonly pointerenter: { readonly onPointerEnter: PointerEventHandler<E> };
  readonly pointerleave: { readonly onPointerLeave: PointerEventHandler<E> };
  readonly focus: { readonly onFocus: FocusEventHandler<E> };
  readonly blur: { readonly onBlur: FocusEventHandler<E> };
};

export type ControlPropsFor<T extends DomTrigger, E extends Element> = ControlPropMap<E>[T] & {
  readonly disabled?: boolean;
  readonly "aria-disabled"?: boolean;
  readonly ref?: RefCallback<E>;
};

export type PublicEventTokenOf<D extends AnyDefinition, Name extends string, P> =
  Name extends keyof Parts<D>["Public"] & string
    ? EventToken<Name, P & PayloadOf<Parts<D>["Public"][Name]>, false, Parts<D>["Id"]>
    : never;

export type FixedControlOptions<
  T extends DomTrigger = "click",
  DWhen extends DisableWhen = "never",
  Checked extends boolean = false,
> = {
  readonly on?: T;
  readonly disableWhen?: DWhen;
  readonly disableWith?: DisableWith;
  readonly check?: Checked;
  readonly preventDefault?: boolean;
  readonly key?: string;
  readonly shortcut?: string;
  readonly label?: string;
  readonly anchorRef?: RefObject<Element | null>;
};

export type DynamicControlOptions<
  T extends DomTrigger,
  E extends Element,
  Name extends string,
  P,
> = {
  readonly on: T;
  readonly from: (event: DomEventFor<T, E>) => P | null;
  readonly match?: (event: { readonly _tag: Name } & P) => boolean;
  readonly preventDefault?: boolean;
  readonly shortcut?: string;
  readonly label?: string;
  readonly anchorRef?: RefObject<Element | null>;
};

export type DocumentControlOptions<T extends DocumentTrigger = "keydown"> = {
  readonly on?: T;
  readonly target?: "document" | "window";
  readonly enabled?: boolean;
  readonly key?: string;
  readonly when?: (event: DocumentEventFor<T>) => boolean;
  readonly preventDefault?: boolean;
  readonly shortcut?: string;
  readonly label?: string;
  readonly anchorRef?: RefObject<Element | null>;
};

export type GuardReason = Extract<GuardOutcome, { readonly _tag: "Denied" }>["reasons"][number];

export type MergeableProps<E extends Element> = AllHTMLAttributes<E> & { readonly ref?: Ref<E> };

export type ControlBinding<T extends DomTrigger = "click", E extends Element = DefaultElementFor<T>> = {
  readonly props: ControlPropsFor<T, E>;
  readonly merge: <P extends MergeableProps<E>>(
    extra: P,
  ) => Omit<P, keyof ControlPropsFor<T, E>> & ControlPropsFor<T, E>;
};

export type CheckedControlBinding<
  T extends DomTrigger = "click",
  E extends Element = DefaultElementFor<T>,
> = ControlBinding<T, E> & {
  readonly outcome: GuardOutcome;
  readonly allowed: boolean;
  readonly denied: boolean;
  readonly reasons: ReadonlyArray<GuardReason>;
};

export type FrameCause = "step" | "publication" | "settlement" | "end";

export type Frame<Ds extends AnyDefinition = AnyDefinition> = Cut<Ds> & {
  readonly index: number;
  readonly seq: number;
  readonly step: number;
  readonly cause: FrameCause;
};

export type UiBounds = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type UiViewRender = {
  readonly viewId: string;
  readonly region: string | null;                        // plain string | null (no Option)
  readonly actor: string;
  readonly selector: string | null;
  readonly cause: "mount" | "flow" | "react" | "flow+react";
  readonly changed: boolean;
  readonly slice: JsonValue;                             // sanitized via toJsonValue
  readonly prevSlice: JsonValue | null;
  readonly bounds: UiBounds | null;
};

export type UiControlReason = {
  readonly code: string;
  readonly context: JsonValue;                           // sanitized via toJsonValue (no unknown)
};

export type UiControlTarget = {
  readonly controlId: string | null;
  readonly actor: string;
  readonly event: string;
  readonly trigger: DomTrigger | DocumentTrigger | null;
  readonly matchedBy: "use-control" | "document-control" | "inert-send" | "unanchored";
  readonly interactable: boolean;
  readonly blockedReason:
    | "disabled"
    | "aria-disabled"
    | "readonly"
    | "pointer-events-none"
    | "hidden"
    | "listener-disabled"
    | "flow-denied"
    | "flow-unhandled"
    | null;
  readonly flowOutcome: "Allowed" | "Denied" | "Unhandled" | null;
  readonly reasons: ReadonlyArray<UiControlReason>;
  readonly shortcut: string | null;
  readonly label: string | null;
  readonly bounds: UiBounds | null;
};

export type UiFrameGap = {
  readonly kind: "MissingActor" | "TabClosed" | "ControlUnanchored" | "ControlBlocked" | "SendMismatch";
  readonly actor: string | null;
  readonly detail: string;
};

export type UiFrameReport = {
  readonly frameIndex: number;
  readonly seq: number;
  readonly step: number;
  readonly now: number;
  readonly tab: string;
  readonly renders: ReadonlyArray<UiViewRender>;
  readonly nextControl: UiControlTarget | null;
  readonly gaps: ReadonlyArray<UiFrameGap>;
};

export type UiObserver = {
  readonly onFrameReport: (report: UiFrameReport) => void;
};

export type FlowRegionProps = {
  readonly name: string;
  readonly children?: ReactNode;
};

export type StoryFrameProps<Ds extends AnyDefinition = AnyDefinition> = {
  readonly frame: Cut<Ds>;
  readonly tab?: string;
  readonly observer?: UiObserver;
  readonly children?: ReactNode;
};

export type StoryPlayerProps<
  Names extends string = string,
  Ds extends AnyDefinition = AnyDefinition,
> = (
  | { readonly run: StoryRun<Names, Ds>; readonly presentation?: never }
  | { readonly presentation: Presentation<Names, Ds>; readonly run?: never }
) & {
  readonly onFrameReport?: (report: UiFrameReport) => void;
  readonly onRouteChange?: (route: string) => void;
  readonly children?: ReactNode;
};

export type ControlResult<
  T extends DomTrigger,
  E extends Element,
  DWhen extends DisableWhen,
  Checked extends boolean,
> = Checked extends true
  ? CheckedControlBinding<T, E>
  : DWhen extends "denied" | "ineligible"
    ? CheckedControlBinding<T, E>
    : ControlBinding<T, E>;

export declare function useControl<
  D extends AnyDefinition,
  T extends DomTrigger = "click",
  E extends Element = DefaultElementFor<T>,
  DWhen extends DisableWhen = "never",
  Checked extends boolean = false,
>(
  actor: Actor<D>,
  event: EventOf<D>,
  options?: FixedControlOptions<T, DWhen, Checked>,
): ControlResult<T, E, DWhen, Checked>;

export declare function useControl<
  D extends AnyDefinition,
  T extends DomTrigger,
  E extends Element,
  Name extends string,
  P,
>(
  actor: Actor<D>,
  token: PublicEventTokenOf<D, Name, P>,
  options: DynamicControlOptions<T, E, Name, P>,
): ControlBinding<T, E>;

export declare function useDocumentControl<
  D extends AnyDefinition,
  T extends DocumentTrigger = "keydown",
>(
  actor: Actor<D>,
  event: EventOf<D>,
  options: DocumentControlOptions<T>,
): void;
```

- **PT1–PT7 checks:** `definePresentation(fragmentStory, { scenes })` is a compile-time error because
  `FragmentStory` does not satisfy `Scripted<Names, Ds>`. Misspelled `{ at: "payed" }`, foreign
  `useControl(checkout, Other.E.Foo())`, uncalled payload-taking `useControl(checkout, Pay.E.PayPressed)`, and wrong
  `from` payload fields (`{ qurey: "..." }`) all fail TypeScript checks. Reading `.reasons` without `check: true` or
  `disableWhen` is rejected by `ControlBinding` vs `CheckedControlBinding`.
- **Sanitization & redaction:** Every `UiFrameReport` passes strings through `escaped()` and values through
  `toJsonValue()` (`trace-sanitize.ts`), including `GuardOutcome.Denied` `reasons[].context`. `Flow.private` fields
  stay absent from outside snapshots (`useView`), and `Redacted` values mask cleanly. Zero `Cause`, stack traces,
  `process.cwd()`, or raw user paths ever appear.
- **No `/__open-in-editor`:** Neither `StoryPlayer` nor `apps/docs/` exposes local editor URLs or filesystem reads.
- **CLI alignment (@task.V3.T169, @plan.CommandLine.O1 / @plan.CommandLine.O3):** Keeps the closed CLI subcommands
  (`story list`, `story run`, `trace`, `check`) and `{ version: 1, command, status, data, diagnostics }` envelope; adds
  zero headless-browser dependencies to `flow` CLI. `StoryPlayer`'s Inspect panel embeds `traceView(run)` alongside
  `UiFrameReport`.

---

## 5. Real-World Stress Matrix

- **Portals (`createPortal`):** Context flows across portals; `useControl` binds the portal DOM node directly at commit
  (`ref` + `useLayoutEffect`), so `document.body` dialogs resolve to their exact owning `StoryPlayer` with zero CSS
  selectors and zero collision between sibling players (`demo.tsx`).
- **Keyboard & `document` listeners:** `useDocumentControl` attaches `keydown`/`pointerdown` in `useEffect` (SSR-safe)
  and registers shortcut/anchor metadata at commit; `StoryPlayer` renders truthful shortcut badges or `anchorRef`
  outlines without fake element boxes.
- **Controlled inputs, forms & disabled controls:** Dynamic `from: (e) => ...` controls register `(actorId, eventTag,
  match?)`; `StoryPlayer` checks `check(frameSnapshot, step.event)` plus `:disabled`, `aria-disabled`, `readOnly`,
  `inert`, `pointer-events: none`, and hidden rects, reporting `ControlBlocked` with exact denial codes.
- **`StrictMode` & `<Suspense>`:** Render phase calls zero observer functions; commit `useLayoutEffect` and
  void-returning `ref` callbacks pair symmetrically with cleanup by `useId()`, leaving zero trace on aborted renders.
- **Mixed `useState` vs Flow `useView`:** Commit effect evaluates `select(prevSnap)` vs `select(nextSnap)` cleanly to
  separate `"flow"`, `"react"`, and `"flow+react"`.
- **Next.js App Router (RSC / hydration):** `"use client"` on `flow-state/react`; `flow-state/testing` stays
  React-free; zero `import.meta.env.DEV`; production `useControl` emits zero extra DOM attributes so SSR HTML matches
  client hydration byte-for-byte; `react-dom` load order is irrelevant.
- **Vite / Webpack / Turbopack / Vitest / Node:** ESM + `sideEffects: false` tree-shakes `StoryPlayer` and overlay UI
  out of production; Node ESM configs run with zero `react` installed.
- **Headless CI & trace privacy:** `UiFrameReport` contains only sanitized `JsonValue`/`JsonRecord`; `Flow.private`
  stripped; terminal/bidi chars escaped; zero absolute local paths or `/__open-in-editor`.

---

## 6. Added, Changed & Dropped

- **Added:**
  - `flow-state/react`: `useControl`, `useDocumentControl`, context-only `FlowRegion`, `StoryFrame`, `StoryPlayer`
    (moved from `testing` under `Q1 A`), optional `observer?: UiObserver` prop on `FlowProvider`, commit-only
    `ObserverContext` telemetry in `useView`.
  - `flow-state/testing`: `Frame<Ds>` (`StoryRun.frames`), `Presentation`, `PresentationScene`, `PresentationPacing`,
    `UiFrameReport`, `UiViewRender`, `UiControlTarget`, `UiControlReason`, `UiFrameGap`, `UiObserver`.
- **Changed:**
  - `definePresentation(story, { scenes, pacing? })` returns to its pure @plan.Testing.O9 contract with zero
    `controls` config or event callbacks.
  - `StoryPlayer` control resolution matches live `useControl` / `useDocumentControl` registrations by `(actor, event)`
    instead of `definePresentation.controls`, `data-flow-*` attributes, or `ownerDocument` capture listeners.
- **Dropped (vs first draft):**
  - `definePresentation(..., { controls })` and `PresentationControl` (`{ selector }`, `{ role, name }`, `{ shortcut,
    hint }`, `{ hint }`).
  - `flowControl(actor, eventToken)` and `FlowControlAttributes` (`data-flow-actor`, `data-flow-event`).
  - `FlowRegion.elementRef` prop and DOM querying across `document.body` portals.
  - `StoryPlayer`'s 6 global capture-phase `ownerDocument` DOM listeners (`pointerdown`, `click`, `input`, `change`,
    `keydown`, `submit`).
  - Still excluded: any 7th route, `__REACT_DEVTOOLS_GLOBAL_HOOK__` / Fiber / `bippy`, `el.click()` probing,
    `import.meta.env.DEV`, `Error().stack`, raw local paths, `/__open-in-editor`, `unknown` fields in `UiFrameReport`,
    headless browser in `flow` CLI.
- **Scope phasing:**
  - @task.V3.T30 (**React & Next.js bindings**) & @task.V3.T49 (**`flow-state/inspect`**): Completely untouched.
  - @task.V3.T29 (**`StoryFrame` & `StoryRun.frames`**): Supplies passive `ProviderEntry` and inert `send` capture.
  - **P5 MVP (@task.V3.T108):** `useControl`, `useDocumentControl`, `StoryPlayer`, `definePresentation`, commit hook in
    `useView`, context-only `FlowRegion`, highlight overlay, Inspect panel (`traceView` + `UiFrameReport`), and gaps.
  - **Post-v3 / optional external plugin:** `@flow-state/vite-plugin` (Oxc/SWC dev AST transform injecting `useControl`
    / `FlowRegion` metadata for un-annotated JSX, stripped in prod) and Playwright locator helpers.

---

## 7. Decisions for the User

- **Q1. Route placement for `StoryFrame` & `StoryPlayer`** [open: 2026-11-27; recommend A]
  - **A (recommended):** Place `StoryFrame`, `StoryPlayer`, `useControl`, `useDocumentControl`, and `FlowRegion` on
    `flow-state/react`, keeping `definePresentation`, `Story`, `Fake`, and `traceView` on `flow-state/testing`. Keeps
    the 6 closed routes, keeps `flow-state/testing` 100% React-free in Node/CLI/RSC, gives `StoryPlayer` `"use client"`
    automatically, and tree-shakes cleanly in prod. Requires updating @plan.Package.O1 and `demo.tsx` imports.
  - **B:** Keep `StoryFrame` and `StoryPlayer` on `flow-state/testing` per current @plan.Package.O1 via an internal
    pure-JS slot registered when `flow-state/react` loads. Fails if a test mounts `<StoryPlayer>` with zero
    `flow-state/react` imports and requires `"use client"` in every Next.js caller file.

- **Q2. Where UI controls live across UI, Stories, and Presentations** [open: 2026-11-27; recommend A]
  - **A (recommended):** Separate UI controller hooks (`useControl` & `useDocumentControl` in `flow-state/react`) bound
    directly to existing `Def.E` events, while Stories stay pure `.send(actor, Def.E.Event(...))` and
    `definePresentation` stays `{ scenes, pacing? }`. Keeps `definition` 100% domain-pure and UI-free (`Package.plan`
    O1), supports multiple UIs/widgets per machine, keeps React props/refs/`from(e)` in one call site, and leaves
    `Compiled`, `Story`, `T30`, and `T49` untouched.
  - **B:** Declare UI controls on `definition(...)` (`controls` / `Flow.control`, `Def.C`) in `flow-state`, used by
    `useControl` in React, `Story` steps (`.send(Def.C.x)`), and `StoryPlayer`. Enables static `flow check` / Story
    coverage over declared controls, at the cost of coupling pure domain definitions to UI triggers/labels and
    extending `Compiled` and `inspect`.

- **Q3. Production `check(s, event)` evaluation & `FlowRegion` in `T108` MVP** [open: 2026-11-27; recommend A]
  - **A (recommended):** In production, `useControl` runs `check(s, event)` via `useView` only when `disableWhen`
    (`"denied" | "ineligible"`) or `check: true` is passed (always evaluated under `<StoryFrame>`/`<StoryPlayer>`), and
    keep `<FlowRegion name>` purely as an optional DOM-free Context label for read-only views in `UiFrameReport`.
  - **B:** Evaluate `check(s, event)` eagerly on every fixed-event `useControl` in production, and drop `<FlowRegion>`.

- **Q4. Landing order of `ObserverContext` & post-v3 AST plugin** [open: 2026-11-27; recommend A]
  - **A (recommended):** Keep @task.V3.T30 and @task.V3.T49 untouched; land `ObserverContext`, `useControl`,
    `useDocumentControl`, `StoryFrame`, and `StoryPlayer` in @task.V3.T108, and defer any optional zero-annotation dev
    JSX transform (`@flow-state/vite-plugin`) to post-v3.
  - **B:** Add the `ObserverContext` commit seam inside @task.V3.T30 before @task.V3.T108.
