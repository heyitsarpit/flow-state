---
page docs-rubric
description Rubric for reviewing Flow State docs with Hydrogen agents and whole-site structure inspired by Effect UI, Effect v4 onboarding, and Alchemy.
---
# Docs quality rubric and site structure (dev only)

**Bottom line:** every docs page is written for a TypeScript + React developer seeing Flow State for the first time.
Reviewers (4 parallel Hydrogen agents, each on one angle) score pages against the six criteria below and return
`file:line` findings. Once scores are strong, fresh Hydrogen agents undergo blind comprehension interviews using only
the docs.

## Whole-site structure

Inspired by `react.dev/learn`, `react.dev/reference/react`, `ui.effect.website`, `effect.website/docs/v4/onboarding`, and
`alchemy.run`: separate the conceptual overview from hands-on setup, lead with UI and network syncing, make per-section
human readability and code exposition top priority, and push operational concerns (persistence, SSR, diagnostics) to
the end.

1. **Start Here**
   - **What is Flow State?** (`/`, `index.mdx`): conceptual one-pager for fresh eyes—network-to-state syncing thesis,
     React-first progressive tour, static analysis, composition, invariant-driven development, inert Stories, and
     "Also included" (persistence, SSR/Next.js, lazy features, diagnostics).
   - **Getting Started** (`/getting-started`): install, first working React + network machine, first Story, first
     `flow check`.
2. **Core Concepts**
   - **Machines** (states, memory, events, guards, timers, rules)
   - **Syncing Network Data** (reads, writes & lanes, honest uncertain endings, streams)
   - **Composing with Fragments** (traits, subroutines, shared context)
   - **React** (provider, actors, consistent views, emits, time)
   - **App & Runtime** (Effect Layer services, lifecycle & cleanup)
3. **Verification & Tooling**
   - **Stories** (inert declarative scripts + Fakes)
   - **Testing & Invariants** (deterministic runs, rules & coverage, property tests, traces)
   - **Presentations & the UI Bridge** (`handle` + playing Stories over real React UI)
   - **Inspection & the CLI** (static graph, live inspector, redaction, `flow` commands)
4. **Production & Operations**
   - **Persistence & Reload** (opt-in durability, IndexedDB, custom stores, second tabs)
   - **Server Rendering & Lazy Features** (SSR / Next.js hydration, lazy loading)
   - **Errors & Diagnostics** (`FlowError`, safe rendering, `/errors`)
5. **API Reference** (generated from doc comments)
   - Core, React, Testing, Inspect, Persistence, Server

## Review rubric (0–3 per criterion, max 21)

| Criterion                              | 0 (Fails)                                                                 | 1 (Weak)                                                                         | 2 (Good)                                                                                          | 3 (Strong)                                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **1. Fresh-eyes clarity**              | Assumes insider knowledge; drops unexplained project/Effect jargon.       | Explains most terms, but 3+ concepts assume prior context.                       | Clear to a TS/React dev; at most 1–2 minor jumps.                                                 | Every new term is earned by the problem before it; zero insider assumptions.                                |
| **2. Thesis & React-first flow**       | Core problem buried; floating non-UI snippets go nowhere.                 | Mentions network syncing late or mixes UI and non-UI unevenly.                   | Network-to-state thesis up front; UI-first flow with minor detours.                               | Opening nails network-outcome syncing; every early section lands in UI; progressive order feels effortless. |
| **3. Prose cleanliness (no API soup)** | Paragraphs rattle off 4+ API names/flags per sentence.                    | Several paragraphs read like an API index.                                       | Plain English prose; rare inline API clutter.                                                     | Prose explains ideas cleanly; API names appear only where earned or inside code blocks.                     |
| **4. Code exposition & pacing**        | 40+ line walls of code or cramped golfed snippets that read like tests.   | Several blocks exceed ~25 lines, feel mechanical, or teach 3+ ideas at once.     | Blocks are ~8–22 lines, human-formatted, focused, with helpful callouts/highlights.               | Every code block reads like `react.dev`: natural names, spacious layout, teaches one idea clearly.          |
| **5. Human readability (per section)** | Dry spec prose or AI-template phrasing; sections feel robotic.            | Readable overall, but multiple sections feel terse, dense, or formulaic.         | Warm, direct, human-written voice across most sections; clear why-before-how.                     | Every section reads like a thoughtful human engineer teaching a peer (`react.dev/learn` quality).           |
| **6. Accuracy & pillar coverage**      | Invents unbuilt APIs or misses core pillars.                              | Covers features accurately but misses a core pillar or misorders Stories/handle. | Accurate v3 APIs; covers static analysis, composition, invariants, honest endings, inert Stories. | 100% real v3 APIs; every core pillar shines without over-explaining edge cases.                             |
| **7. Site fit & handoff**              | Includes mechanical detours (package maps, early hydration) or dead ends. | Minor scope creep or weak links to next steps.                                   | Right altitude for the page's role; clear next links.                                             | Exact right altitude; reader knows what Flow State is and where to click next.                              |

## Four review angles (parallel Hydrogen sidecars)

1. **Fresh-eyes reader** (Criteria 1 & 2): flag every sentence, term, or code line that assumes prior Flow State
   knowledge, or any example that does not connect to a real UI outcome.
2. **Human readability & prose editor** (Criteria 3 & 5): review **section by section** for human readability—flag any
   paragraph that sounds robotic, dry, spec-like, or packed with API soup, and compare against `react.dev/learn`
   exposition (why before how, warm direct voice, concrete mental models).
3. **Code exposition & pacing reviewer** (Criterion 4): review **every code block** as human teaching material—flag
   cramped formatting, awkward test-style variable names, blocks over ~22 lines, blocks teaching multiple ideas at once,
   or missing/noisy highlights and comments. Code exposition is top priority.
4. **Architecture & v3 accuracy auditor** (Criteria 6 & 7): check every snippet against `packages/flow-state-v3` and
   `apps/docs/examples/`, verify all core pillars are present in the right progressive order, and flag scope creep.
