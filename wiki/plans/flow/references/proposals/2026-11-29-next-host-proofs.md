---
proposal next-host-proofs
status merged user 2026-11-29 [@task.V3.T116]
    proposed 2026-11-29
description Proves React 18 on Next's Pages Router and a plain streaming host, since the App Router needs 19; asks the user to accept the acceptance's new words.
---
# Next.js host proofs (proposed)

**Bottom line:** @task.V3.T116's acceptance asks for request render and hydrate on a Next.js host "on React 18 and
19, with streaming and navigation". Next.js 15 and 16 run the App Router on React 19 only (the version 15 upgrade
guide: "The minimum versions of `react` and `react-dom` is now 19"; their peer range admits 18 for the Pages Router).
So React 18 cannot run on the host @plan.ServerRendering.O7 names. Q1 is settled for the build as A and B; Q2 asks
the user to accept the acceptance's new words. The rest records how the proofs run.

## Q1. The React 18 host [decided: agent orchestrator 2026-11-29]

A and B. Why: A keeps a real Next.js host on React 18 (request render, hydrate, navigation), and only B's plain
`renderToPipeableStream` host proves streaming on 18; the review checked that Next 14.2.35's App Router runs a vendored
18.3 canary, so it proves nothing for a React 18.3.1 user. Reverse: A alone, streaming claimed on 19 only.

```text
// Today (acceptance): "on a Next.js host, on React 18 and 19, with streaming and navigation"
// Next 16.4.6 App Router + react 18.3.1: refused (App Router needs React 19)
```

- **A (recommended):** React 19 on Next 16.4.6's App Router (layout, two streamed segments, navigation,
  router-cache replay, draft reload); React 18 on Next 15.5.29's Pages Router with react 18.3.1 (request render in
  `getServerSideProps`, `next/link` navigation, draft reload). Streaming is claimed on React 19 only.
- **B:** A, plus a plain React 18 host (`renderToPipeableStream` and `hydrateRoot`, @plan.ServerRendering.O7's
  other host) for streaming and selective hydration on 18. One more folder and install.
- **C:** React 19 only; the acceptance and @plan.Package.V2 drop React 18 hosts.

## Q2. The acceptance's words [decided: user 2026-11-29]
Why: Next's App Router needs React 19, so streaming on 18 is proven on a plain React host. Reverse: a React 18 streaming host on Next.

```text
// Before (@task.V3.T116): Request render and hydrate run without a mismatch on a Next.js host, on React 18 and 19,
//   with streaming and navigation (@plan.ServerRendering.O7).
// After:  Request render and hydrate run without a mismatch on Next.js hosts: React 19 on the App Router with
//   streaming and navigation, React 18 on the Pages Router with navigation; streaming on React 18 is proven on a
//   plain React host; Next's App Router needs 19 (@plan.ServerRendering.O7).
```

The user accepts or changes these words; until then the Task keeps its own and the build proves the "after".

## How the proofs run

- **Three host folders, outside the install** [decided: agent requirements-lead 2026-11-29]
  `packages/flow-state-v3/hosts/next/` (React 19), `hosts/next-pages/` (React 18) and `hosts/react-stream/` (plain
  React 18 streaming, by Q1), each a minimal app with its own `package.json` of exact pins and its own lockfile, not
  a workspace member. Why: one `node_modules` holds
  one React, so a root dev dependency cannot serve both majors, and `next` with its compiler binaries would join
  every install while the default suite never needs it. Reverse: `next` as a root dev dependency, React 19 only.
- **Pins** [decided: agent requirements-lead 2026-11-29] `next` 16.4.6 with `react` and `react-dom` 19.2.7 (the
  repo's React); `next` 15.5.29 with 18.3.1; the plain host `react` and `react-dom` 18.3.1, its browser bundle built
  by the repo's `vite`. Each is at least two weeks old. Why: the latest of each line that
  admits its React. Reverse: one Next line for both.
- **One runner, over the packed package** [decided: agent requirements-lead 2026-11-29] `nub run test:next` runs
  `tools/next/run.ts`: packs the library, installs the tarball into each host (frozen; the network only on a first
  run), builds and starts each host on a free port (`next build` and `next start`; the plain host's node server), then the Chrome trials through `tools/browser/provider.ts`
  (DevTools protocol, nothing downloaded), capped at 10 minutes, ending only the processes it started, as
  `tools/browser/run.ts` does. Why: a consumer's view (@plan.Package.V2), and the provider already drives a page in
  its own tab. Reverse: Playwright's `webServer`, as TanStack Router's e2e does.
- **Detecting a mismatch** [decided: agent requirements-lead 2026-11-29] An inline script before hydration keeps the
  server's first element of each boundary and wraps `console.error`; after hydration the page reports whether that
  element is still in the document and every hydration error logged (production builds log React's minified #418 and
  #425 codes). Why: React 19 regenerates a mismatched tree and reports an attribute mismatch only on the console, so
  an error callback alone misses one. Reverse: text checks only.
- **The planted fault** [decided: agent requirements-lead 2026-11-29] `--plant hold-dropped` and `--plant
  apply-late` patch the packed `react` route's text before `next build` (no hold; the payload applied in a passive
  effect), as `FLOW_BROWSER_PLANT` patches a served file; the run must fail on each. Why: the acceptance's fault in
  the hydrate path, caught on the real host. Reverse: plants in the source.
- **Off the default suite and `verify`** [decided: agent requirements-lead 2026-11-29] The default suite keeps the
  happy-dom reds (`tests/pending/hydrate/`, under a second each); `test:next` runs at the Task's close and each phase
  close, beside `test:browser`, with its result in the Task's comments. Why: an install and two production builds
  take minutes and need the network once. Reverse: `verify` runs `test:next`.
- **The React peer** [decided: agent requirements-lead 2026-11-29] `react` is `^18.3.1 || ^19.0.0` (widened in the
  requirements fix round), as @plan.Package.O1 already says (majors 18 and 19). Why: the React 18 hosts cannot install
  the package otherwise. Reverse: React 19 only (Q1 C).

## Considered and dropped

- Next 14.2.35's App Router for React 18: its app directory runs a vendored React canary, not 18, and the line is out
  of support.
- A fake page in happy-dom as the host proof: the acceptance's false pass.

## Risks

- A first run needs the network for two installs; a run without it fails at install, never passes.
- The happy-dom reds run on React 19 only; React 18 is proven on the hosts alone.
