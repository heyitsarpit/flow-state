---
proposal next-host-proofs
status proposed 2026-11-29
description Asks which host proves React 18, since Next's App Router needs React 19; records how the Next proofs run.
---
# Next.js host proofs (proposed)

**Bottom line:** @task.V3.T116's acceptance asks for request render and hydrate on a Next.js host "on React 18 and
19, with streaming and navigation". Next.js 15 and 16 run the App Router on React 19 only (the version 15 upgrade
guide: "The minimum versions of `react` and `react-dom` is now 19"; their peer range admits 18 for the Pages Router).
So React 18 cannot run on the host @plan.ServerRendering.O7 names. Q1 asks which React 18 host replaces it. The
rest of this file records how the proofs run, decided for the requirements of @task.V3.T116.

## Q1. The React 18 host [open: 2026-11-29; recommend A]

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

Why A: it keeps a real Next.js host on both majors, and Pages Router apps are where React 18 still lives. B adds a
host whose only new claim is streaming on 18. The acceptance item changes its words either way, so this needs the
user.

## How the proofs run

- **Two host folders, outside the install** [decided: agent requirements-lead 2026-11-29]
  `packages/flow-state-v3/hosts/next/` (React 19) and `hosts/next-pages/` (React 18, by Q1), each a minimal app with
  its own `package.json` of exact pins and its own lockfile, not a workspace member. Why: one `node_modules` holds
  one React, so a root dev dependency cannot serve both majors, and `next` with its compiler binaries would join
  every install while the default suite never needs it. Reverse: `next` as a root dev dependency, React 19 only.
- **Pins** [decided: agent requirements-lead 2026-11-29] `next` 16.4.6 with `react` and `react-dom` 19.2.7 (the
  repo's React); `next` 15.5.29 with 18.3.1. Each is at least two weeks old. Why: the latest of each line that
  admits its React. Reverse: one Next line for both.
- **One runner, over the packed package** [decided: agent requirements-lead 2026-11-29] `nub run test:next` runs
  `tools/next/run.ts`: packs the library, installs the tarball into each host (frozen; the network only on a first
  run), runs `next build` and `next start` on a free port, then the Chrome trials through `tools/browser/provider.ts`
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
- **The React peer** [decided: agent requirements-lead 2026-11-29] The build widens `react` to `^18.3.1 || ^19.0.0`,
  as @plan.Package.O1 already says (majors 18 and 19); @task.V3.T152's packed checks keep it. Why: the React 18 host
  cannot install the package otherwise. Reverse: React 19 only (Q1 C).

## Considered and dropped

- Next 14.2.35's App Router for React 18: its app directory runs a vendored React canary, not 18, and the line is out
  of support.
- A fake page in happy-dom as the host proof: the acceptance's false pass.

## Risks

- A first run needs the network for two installs; a run without it fails at install, never passes.
- The Pages Router host proves no streamed segment on React 18 (Q1 B covers it).
