---
page T72-ui-primitives
description A toaster, a card menu with submenus and a number stepper are now whole Flow apps ported from ui-sdk, and two runtime gaps they exposed are fixed.
---
# UI primitives, second wave: what an app author notices (slice T72; 2026-11-24)

**Bottom line:** three real UI components now run on Flow the way an app author would write them, ported from
ui-sdk's own tests: a toaster, a kanban card menu with submenus, and a number stepper. Building them fixed two runtime
gaps, and the stepper settles how a controlled value works with props and emits.

## What you notice

```ts
// existing: props, emits, onEmit, trait, subroutine, .each, schedules   user-defined: Stepper, qty, setQty, clamp
// NEW in the fixtures (not Flow API): Undoing pause reason, DismissedAll, NotArchived, AboutACard
const Stepper = definition({
  id: "Order/Stepper",
  props: { value: Schema.NullOr(Schema.Number), min: Schema.Number, max: Schema.Number, step: Schema.Number },
  emits: { Change: { by: Schema.Number } },              // per step, wheel turn, key and parsed text
  // …
});
stepper.onEmit({ Change: ({ by }) => setQty((q) => clamp((q ?? 0) + by)) });   // the parent owns the value
```

- **Controlled values** (your Q1 B): the stepper's value is a prop and each step emits its intent; the parent is the
  one owner, so a held button never outruns the parent's render.
- **Toaster:** a toast's timer pauses for any of `Hovered`, `Hidden`, `Pressing` or `Undoing` and resumes when all
  clear; close-all clears every toast, past the 50 shown, and emits `DismissedAll { ids }`. A card has at most one
  toast, and its words are derived from the card's archive, so no event can leave them stale.
- **Card menu:** "Move to" loads its boards, shows an empty list on failure instead of loading forever, and reloads
  on reopen; archive runs as a subroutine with undo; a refused or lost archive is told (`NotArchived`).
- **Runtime fixes:** an event entering a state now reaches the subroutine it starts in that turn; a schedule start
  that stays refused no longer raises a fresh issue on every tick.

## Calls made for you (tagged on @task.V3.T72 and its children, reversible)

- A preferences change applies at once to visibility and to toasts shown after it; running toasts keep their length.
- The toaster owns archive and undo; Undo is offered only once a card is archived; the menu tells its view `Moving`.
- A second button's open is refused; a step of 0 and a min above the max are refused; a quantity change waits for its
  line's stock.
- One toast per card with derived words, after a third finding in that area (the convergence rule).
- `number-input/load-order-many` leaves the default reload sweep, as the other load Stories did.

## Dropped upstream scenarios

Toaster 11 (framework content, overlay host, swipe geometry, stack offsets, confirm dialogs, logging, text selection);
menu 15 (DOM select events, promise hooks, view vetoes on closing, menubar, renderer checks, destructive items). Each
is a view or DOM concern; the full list with reasons is on @task.V3.T129 and @task.V3.T130.

## Review the diff

- The whole slice: `hunk diff 951d5f8c 3ec8d31f -- packages/flow-state-v3`
- Requirements and their rounds: `hunk diff 951d5f8c ba7a6e00 -- packages/flow-state-v3`
- Build: `hunk diff ba7a6e00 0a3ac3d6 -- packages/flow-state-v3`
- Fix rounds: `hunk diff 0a3ac3d6 a251a24a`, `hunk diff a251a24a 756426d6`, `hunk diff 756426d6 3ec8d31f` (each
  `-- packages/flow-state-v3`)
- Each Task: the toaster and menu `hunk diff ba7a6e00 d182fa1b`; the stepper and order form `hunk diff d182fa1b
  7ee85293` (each `-- packages/flow-state-v3`)
