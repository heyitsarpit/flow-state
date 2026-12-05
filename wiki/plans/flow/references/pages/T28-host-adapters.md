---
page T28-host-adapters
description Host adapters (T28): one boot queue per Runtime, layerIndexedDb finished, layerMemory exported, scope refused when empty; real Chrome and Safari runs.
---
# Host adapters: what an app author notices (slice T28; 2026-11-28)

**Bottom line:** words sent before `ready` wait in one queue and run in the order made, and the IndexedDB store now
fails honestly: a blocked open is reported instead of hanging, a failed request aborts its batch instead of closing
the store, and answers come back in the order asked. Chrome and Safari 26.6 pass all 58 browser cases, including a
real bfcache restore after a batch written in `pagehide`.

## What you notice

- **Boot queue:** sends, creates and attaches made before `ready`, from any handle or a React component, run once at
  ready in the order made; a detach takes back a still-queued attach, as an unmount does. A failed ready, a disposal
  while booting or a page death drops the queue, and every dropped word gets its ending.
- **`layerIndexedDb({ database? })`:** opens inside the load; a blocked open reports `StorageSilent` and ready fails
  `RuntimeDisposed`; a throw while a batch is built aborts it; a failed request is `aborted`, never `closed`.
- **`layerMemory`** is exported from `flow-state/persistence`; `Fake.storage` wraps it.
- **Setup:** persistence with a missing or empty `scope` is refused, so data never runs unsaved or lands in a shared
  partition.

## Calls made

- Orchestrator: T28 before T138 (hydrate reads the boot queue); the empty-scope refusal from the Plan-delivery audit;
  a test-only `pending` exclusion with `FLOW_PENDING=1`.
- Builder, tagged in @spec.Host R18 and R19: an attach queues ahead of its own handle's sends; a queued word that
  throws stops only itself; Chrome's D1-shaped case is answered by the request's error name, Safari's real bfcache
  case is the D1 evidence.

## Left

- The two throw cases (a queued word, an attach after its ensure) have no test; no fixture can make them throw.

## Review the diff

- The whole slice: `hunk diff 2cd377b8b ffb6afea4 -- packages/flow-state-v3 wiki/specs tools/browser`
- Requirements: `hunk diff 2cd377b8b 13b45a18f`
- Build: `hunk diff 13b45a18f 806b00a88 -- packages/flow-state-v3 tools/browser`
- Fix round: `hunk diff 6e73cc2df 3b6f1cd18 -- packages/flow-state-v3 wiki/specs`
