---
page docs-start-page-outline
description Dev-only outline for the Flow State docs start page: fresh-eyes, React-first, network-syncing thesis.
---
# Docs start page: fresh-eyes outline (dev only)

**Bottom line:** `apps/docs/src/pages/index.mdx` is a conceptual one-pager for a TypeScript + React developer seeing
Flow State for the first time. It follows @page.docs-rubric: plain English prose (no API soup), short commented code
blocks (~8–20 lines), React-first examples, and the network-outcome syncing thesis right at the top.

1. **Opening ("What is Flow State?"):** State the core problem in one sentence—syncing the outcomes of network events
   with the state management logic of web apps—plus SSR / Next.js support. Summarize the four big ideas in plain English
   (one compiled graph for static analysis, composable fragments, invariant-driven development, one inert Story for
   tests/CLI/UI).
2. **Start with a Machine and a View:** Split into two tiny blocks—(a) a minimal counter machine, (b) rendering it in
   React (`FlowProvider`, `useActorByRef`, `useView`)—so the reader immediately sees state driving UI.
3. **Syncing Network Outcomes with State:** Put right near the top! Use a raw `fetch` inside `transaction` (no hidden
   service import) showing all four outcomes (`Outcome.success`, `Outcome.failure`, `Outcome.unknown`, plus `notSent`
   from the concurrency lane), then wire into the machine and React UI.
4. **Guards:** Small, focused section on refusing invalid transitions with `deny("Reason")`.
5. **Schedules and Timers:** Dedicated section on state-bound timers that auto-cancel on exit and advance
   deterministically in Stories.
6. **Invariants and Rules:** Dedicated section on `.rules(...)` with both `invariants` and `turns` rules.
7. **Composing with Fragments:** Explicitly state that fragments come in two styles—**traits** and **subroutines**—with
   one focused code example each.
6. **React Beyond Snapshots:** Briefly cover one-shot emissions (`useOnEmit`) and synced time (`useNow`)—still keeping
   `handle` for Presentations.
7. **Stories: One Inert Script for Everything:** Explain that a Story is an inert script over your real app paired with
   fake servers/streams, so the exact same script runs as a test, slices into CLI traces, and plays over your real UI.
8. **Testing and Invariant Verification:** One short block showing a fake server dropping a response and the Story
   proving the machine reached its uncertain state while checking invariants. Mention property tests and trace data
   briefly.
9. **Presentations and the UI Bridge:** Introduce `handle` (binding DOM events to typed sends) and playing the same
   Story live over your real React UI (`definePresentation`).
10. **Static Analysis, Inspection, and the CLI:** Pay off "one compiled graph" with a 5-line `flow` CLI block (`check`,
    `explain`, `graph`, `story`, `trace`) plus a short note on automatic redaction of sensitive fields.
11. **Also Included (Production & Shipping):** Compact, fresh-eyes summary of opt-in persistence & reload, SSR /
    Next.js & lazy loading, and actionable `FlowError` diagnostics—linking to their dedicated pages instead of dumping
    code for everything on page one.
12. **Where to Go Next:** Clean links to guides, API reference, and error codes.
