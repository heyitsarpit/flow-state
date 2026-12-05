---
page T50-package-routes
description Package routes and installed form (T50): 6 closed ESM routes, ./server ServerOnlyImport stub + CATALOG Defect pin, sideEffects false, Effect 4.1.4 & optional React 18/19 peers, root Attempt Schema + asc/desc, zero react/inspect leakage in non-react bundles & .d.mts, and planted-fault tarball gate.
---
# Package routes and installed form: what an app author gets (slice T50; 2026-12-04)

**Bottom line:** The published `flow-state` tarball now enforces all 6 closed ESM routes, keeps `react`, `server`,
`testing`, and `inspect` completely out of the root/non-React bundles and declaration closures, ships a browser/client
`ServerOnlyImport` stub on `./server`, and proves every contract on the packed tarball in `nub run build`.

## What changed

- **6 closed ESM routes (`K01`–`K04`):** `exports` exposes only `.`, `./react`, `./server`, `./persistence`,
  `./testing`, and `./inspect` (plus `flow` bin); deep imports fail. `./server` routes `react-server` and `node` to
  the server entry and `browser`/`default` to the `ServerOnlyImport` stub (`Defect` in `CATALOG`, pinned two-sided).
- **Peers, `sideEffects`, and root API (`K05`–`K09`):** `sideEffects: false`, `effect` peer `4.1.4`, optional
  `react`/`react-dom` `^18.0.0 || ^19.0.0`; root exports `Attempt` as a Schema value plus `asc` and `desc`;
  `InvalidConfiguration` prints replacement help; `FeedCatchUpResult` `.d.mts` cycle fixed via `tsconfig.pack.json` and
  DAG `codeSplitting` in `vite.config.ts`.
- **Tarball isolation & planted-fault gate:** `oxc-parser` AST scan across every `dist/` `.mjs` and `.d.mts` confirms
  zero `react`/`server`/`testing`/`inspect` leakage into `.` and `./persistence`. `scripts/check-packed-consumer.mjs`
  passes on the packed tarball (with and without `react`) and exits 1 when a route (`./server`) is removed.
- **Audit row 36:** `no-bare-export` and `rules-argument` remain internal lint rules in `tools/flow-state-lint/`.
- **Note for Docs (`apps/docs/`):** `apps/docs/scripts/generate.test.ts` reports the two newly added root exports
  (`asc`, `desc`) as unassigned in the docs catalog — ready for the Docs pass to assign.

## Review the diff

- The whole slice: `hunk diff 9f7c84102 366de66cb -- packages/flow-state-v3 scripts/check-packed-consumer.mjs vite.config.ts`
