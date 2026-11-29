---
page T49-inspection
description Inspection (T49): inspect(app) and inspectWith, the whole runtime cut, trace export/import and tools, a buffered inspector, hmac digests by Schema position on every way out, the flow-state/inspect route.
---
# Inspection: what an app author notices (slice T49; 2026-11-29)

**Bottom line:** Flow has one public way to look inside an app: `inspect(app)` reads its whole structure without
running anything, `inspect(runtime)` reads a live Runtime's full cut, traces export and import, and a buffered
inspector feeds devtools. No sensitive value leaves the process raw: every value marked `Redacted` or
`sensitive: true` is replaced by an `hmac:` digest wherever output is built.

## What you notice

- **`inspect(app)`** (and the internal `inspectWith(app, facts)` the CLI uses): a plain Model of every machine, lazy
  entries loaded, equal bytes for equal code; it carries what `flow graph` and `flow explain` print.
- **`inspect(runtime)`:** the whole cut (sequence, clock, pending work, props, placements, issues, entries, streams).
- **Traces:** `trace.export`, `trace.import` (rejects a bad file), `sections`, `summary`, `compare`, `coverage`.
- **`attachInspector`:** buffered, with `drain`, `snapshot`, capacity and overflow; its callback gets digested records.
- **Digests:** `defineConfig({ digestKey })` makes Story digests repeat across runs; without it, a per-process key and
  a `NoDigestKey` warning; live Runtimes use a random key. One owner (`redact.ts`) digests by Schema position.
- **Route:** `flow-state/inspect` stays out of root, react and persistence bundles.
- **Streams:** `ValuesWhileDown` now fires (values after `Down` were dropped unseen); `FillsUntouched` is built.

## Calls made

- Orchestrator: `inspectWith`; the project `digestKey` (revised after review); `trace.import` rejects as the Plan says
  (a `Result` waits on the user); the new names.
- Builders: redaction redesigned once after three rounds (digest by Schema position); a pure synchronous SHA-256/HMAC,
  checked against FIPS 180-4 and RFC 4231, because the Spec's export and fingerprints are synchronous in every runtime.

## Left

- Safari needs an attended run (it hangs unattended with the display asleep); a flaky cut test is owed to T29.
- A loader error quoting a secret Flow never learned prints raw (R10 covers Schema-marked values only).

## Review the diff

- The whole slice: `hunk diff 416635f58 6eeb8a1d4 -- packages/flow-state-v3 wiki/specs`
