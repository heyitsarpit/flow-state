---
page T116-hydrate-boundary
description The Hydrate boundary (T116): the first client render matches the server's, hydrated actors are held until a consumer shows them, provenance in the cut, and three real hosts in Chrome.
---
# The Hydrate boundary: what an app author gets (slice T116; 2026-11-29)

**Bottom line:** wrap each server-prepared subtree in `<Hydrate payload={…}>` and the browser's first render
matches the server's HTML, the server's data takes over at commit, and nothing it brought ends before a component
shows it.

## What you get

- **The boundary:** `<Hydrate payload={await dehydrate(setup, prepare, { within: "2 seconds" })}>` inside a
  `FlowProvider`; a layout and each streamed segment may pass their own. Outside a provider it throws
  `HydrateOutsideProvider`.
- **No mismatch:** hooks beneath it read the nearest payload on the server and while hydrating, then the
  Runtime's data. A lookup no payload carries is `null` on both sides; `useNow` shows the payload's capture time,
  or `null` with no payload above, so render a placeholder then.
- **Held until shown:** each actor the payload inserted is held from the boundary's commit until the first
  component (or Story `ensure`) uses it, or the boundary unmounts. Saved drafts and live client actors win and are
  never held. A page that comes back with the same payload (a back navigation) shows the server's copy again for
  each actor that ended meanwhile, unless the client saved its own.
- **Version skew:** a payload another build wrote shows what this build can decode, then the client's own data;
  one it cannot decode carries nothing and throws nothing.
- **Inspection:** `inspect(runtime).hydration` lists each payload, the actors it inserted and those still held,
  and staged lazy pieces. A held actor's use is `hydrate`.
- **Real hosts:** `nub run test:next` builds Next 16 (App Router, React 19), Next 15 (Pages Router, React 18) and a
  plain React 18 streaming host over the packed package and checks them in Chrome. On React 18, capture a first
  load once: it has no request cache.

## Waiting on the user

- Proposal Q2 in `2026-11-29-next-host-proofs.md`: the acceptance says streaming on React 18 is proven on a plain
  React host, since Next's App Router needs React 19.
- The attended Safari run. Chrome and Node passed.

## Review the diff

- The whole slice: `hunk diff 3b90cc342 f129b6b20 -- packages/flow-state-v3 tools/next wiki`
