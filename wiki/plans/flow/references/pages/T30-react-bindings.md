---
page T30-react-bindings
description React bindings (T30): props from render, useOnEmit after commit, selector failures cached, useNow, lazy refs read before adoption, saved-only lookups.
---
# React bindings: what a React author gets (slice T30; 2026-11-29)

**Bottom line:** a component now passes props to its actor, hears emits after commit and never from a discarded
render, and can read a lazy machine's server view before the machine's code is adopted.

## What you get

- **Props:** `useActor(machine, { input, props })` shows this render's props before attach. A changed value is queued
  from the layout effect, in order with sends. An invalid prop throws `InvalidProps` in that render.
- **Emits:** `useOnEmit` delivers an actor's emits after the commit of the first render at or after their turn, in
  order, never from a discarded render. An emit before the hook's first commit is never heard. A server render
  delivers no emit.
- **Selectors:** a selector that throws is cached beside the snapshot it read, and retried only on a relevant change.
- **`useNow(every)`** gives a ticking clock, `number | null`: none in a server render and while hydrating with no
  server payload above it, so render a placeholder then (changed by T116).
- **Lazy machines:** render and lookups never adopt. Before adoption, a hook holding the ref reads the server's
  transferred view.
- **Lookups:** an identity that only has a saved record, or has ended, is found (Host R15).
- **`runtime.disposeActor`** accepts a `useActor` handle; a remount makes a fresh local actor.

## Waiting on the user

- The name `InvalidProps` (your Pending D45 wording) or `PropsRefused`, which matches `InputRefused`.
- @proposal.react-story-tier: a React render step for Stories; the recommendation is to give it to T108.
- The attended Safari run. Chrome passed 68 of 68.

## Review the diff

- The whole slice: `hunk diff 3d089bee5 39297ebef -- packages/flow-state-v3 wiki`
