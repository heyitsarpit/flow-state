---
page T177-react-story-render
description React render step in Stories (T177): render(element) mounts live views in happy-dom over surfaceOf(tab.runtime), Heard/Commit/SelectorThrow evidence and trace rows, React O2-O5 run rules, and FLOW_REACT_DOM_TESTS switch.
---
# React render step in Stories: what an app author gets (slice T177; 2026-12-01)

**Bottom line:** Stories can now mount real React views in happy-dom via `.render(element)` (on `Story.app`,
`Story.machine`, and `TabScope`), recording `Heard` evidence and `Commit` / `SelectorThrow` trace rows alongside
each turn so React binding rules (props, emits, selector failures, `useNow`) run as ordinary Story run rules.

## What you get

- **`render(element)` step:** mounts a React element inside an isolated per-tab happy-dom window over the live
  `surfaceOf(tab.runtime)` (`FrameContext === null`, preserving live `useOnEmit`, props, sends, and `useNow`),
  settled inside React `act` and torn down cleanly on `closeTab`, `forkReloads`, `disposeRuntime`, or fault.
- **`Heard` evidence & `Commit`/`SelectorThrow` trace rows:** handler calls record `Heard` evidence with turn and
  commit coordinates (redacting private `emitAt` values); `flow trace` shows commits beside their turns in text and
  JSON (`--format json`), and `trace.summary.actors` includes `SelectorThrow`.
- **React run rules (O2–O5):** props-from-render, emits-after-commit, selector-failure cache, and `useNow` virtual
  clock (including non-tick/mid-tick commits, multi-tab, and freeze/resume) are checked as Story run rules across 5
  promoted fixture harnesses (`command-palette`, `kanban`, `number-input`, `search`, `sign-in`). The older happy-dom
  DOM tests stay behind `FLOW_REACT_DOM_TESTS=1` (25/25 passing when enabled).
- **Zero static `react` in non-React routes:** `flow-state`, `./inspect`, `./server`, `./testing`, and the `flow`
  CLI import cleanly without `react` installed (verified in the packed consumer check).

## Review the diff

- The whole slice: `hunk diff c7a863b85 694cffd2f -- packages/flow-state-v3 scripts/check-packed-consumer.mjs wiki`
