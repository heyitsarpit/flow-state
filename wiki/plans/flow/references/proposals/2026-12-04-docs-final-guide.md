---
proposal docs-final-guide
status merged user 2026-12-04 [@page.docs-site-plan]
    accepted user 2026-12-04
    proposed 2026-12-04
description Merges the Opus and Neon docs design answers into one guide for building the docs: thesis, sidebar, illustration rules, examples, page anatomy, tone and Effect policy.
---
# Docs final guide (2026-12-04)

**Bottom line:** the rules every docs page and illustration is built from. They merge
@proposal.docs-design-questions-for-opus and @proposal.docs-design-responses-neon, with the user's nine answers
(all recommendations accepted, 2026-12-04). Sections marked proposed are still open; the rest are decided. Folding
this into @page.docs-site-plan and @page.docs-rubric waits for the user's yes.

## 1. Thesis and reader journey

**Thesis** [decided: user 2026-12-04]: "Every way a feature can end is a named state you handle." A feature is an
actor that owns one lifecycle. Clicks, replies, timeouts, lost replies and refused second clicks all arrive as typed
events. Static analysis, rules, Stories and presentations are the payoff of that idea, not separate pillars.

`/` contrasts the `useMutation` + `useState` version (flags and an implicit state machine) with the Flow version,
where the endings are part of the type.

**Taught first** [decided: user 2026-12-04]:

1. A machine: states, events, memory.
2. A write with all its endings, including `notSent` and `unknown`.
3. React wiring: `FlowProvider`, `useActorByRef`, `useView`.
4. A Story with `Fake.server`.

**Held back until earned (in Getting Started and the guides):** traits, subroutines, context, rules, domains,
schedule options, persistence, SSR, presentations, inspection APIs and property tests. `/` is the exception: it shows
all of them.

**What the reader can do** [decided: user 2026-12-04]:

- **After `/`:** say what Flow is for ("a feature whose writes can overlap or get lost") and name everything it
  ships. They have seen the double-charge fix, the Story that proves it, and a quick look at every other feature.
- **After `/getting-started`:** ship one Deposit button. The order is: a 20-line working button first, then the
  `transaction` and service, then the dropped reply proven with `Fake.server` and `flow check`. Bookmark is
  replaced by Deposit.
- **After the concept guides:** model a whole feature with no `useEffect`, and decide what is a state and what is
  data.

**`/` is an announcement post** [decided: user 2026-12-04]: it stays one long page that tours every pillar on the
Bank app, like a launch post. It replaces the earlier "shrink `/` to about 160 lines".

- **Order:** the thesis paragraph, then the Writes illustration, then the `useMutation` before/after. After that,
  one section per feature in sidebar order.
- **Sections are short:** each one teaches by showing, not by covering. It has one idea, one code block of
  ≤ 20 lines, and ends with a link to its guide. Edge cases and option lists stay in the guides.
- **The rest still applies:** the section 3 rules govern any illustration on `/`, and section 6 governs its prose and
  code. CLI output stays in `<details>`.
- **Learners start at Getting Started.** `/` says so near the top, so a reader who wants to build is not made to read
  the whole tour first.

## 2. Sidebar

**The sidebar** [decided: user 2026-12-04]: 24 guides. Group names are ≤ 13 chars and page titles ≤ 19.

```text
Start Here      What is Flow State? · Getting Started · Thinking in States · Effect Basics
Machines        States & Events · Guards · Schedules · Rules · Fragments
Network Data    Reads · Writes · Streams · Entities & Domains
Apps & React    App & Runtime · React · Context
Testing         Stories & Fakes · Testing · Presentations · CLI · Inspection
Production      Persistence · Server Rendering · Privacy · Errors
API Reference   (15 pages, flat /reference/core-* routes as reference.ts generates them)
```

Changes from @page.docs-site-plan:

- **New pages:**
  - `Thinking in States`: deciding what is a state, what is data, and where actor boundaries go. Built from
    `.agents/skills/state-modeling/SKILL.md`, with one before/after refactor of a TanStack form with flags.
  - `Effect Basics`: the six Effect things a Flow user writes, ≤ 10 lines each, with links out.
- **Split:** `Reads & Writes` → `Reads` (cache, keys, staleness, invalidation) and `Writes` (all four lanes and the
  honest endings).
- **Merged:** `Traits` + `Subroutines` → `Fragments`, which opens with a "trait or subroutine?" table.
- **Renamed:** `Machines` → `States & Events`; `Privacy & Redaction` → `Privacy`, moved to Production.
- **Folded:** `Lazy Loading` into App & Runtime as "Splitting the app".
- **Narrowed:** `Errors` covers `FlowError` at the boundaries, plus a troubleshooting list built on
  `npx flow explain`. Expected failures belong in Writes.
- **Unchanged:** Guards, Schedules and Rules stay separate pages; CLI and Inspection stay separate.

## 3. Illustrations

**Budget** [decided: user 2026-12-04]: each illustration has:

- one idea;
- at most three visual elements;
- one control, plus Reset;
- one or two live code lines under the picture, highlighted as it plays;
- a one-sentence caption that changes to say what just happened.

A real machine runs underneath. With `prefers-reduced-motion`, auto-play becomes a button.

**Visual grammar, readable without a legend** [decided: user 2026-12-04]:

| Kind           | Shape                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------- |
| State          | Sharp UPPERCASE box; the active one is filled. Nested states sit inside their parent          |
| Event          | Verb chip on an arrow or button; the button *is* the event                                    |
| Network / time | Left = client, right = server, the gap = the wire; a timer is a draining bar inside its state |
| Outcome        | Mark where the wire or timer lands: ✓ success, ✗ refused or cancelled, ? unknown, ⊘ not sent  |

Colour only repeats the mark (green ✓, red ✗, amber ? ⊘), so cards read in greyscale. Replace the `↻` "done" mark in
`diagram-kit.tsx` with `✓`.

**Cut from every card** [decided: user 2026-12-04]:

- `DiagramLegend`;
- `StateTile` grids;
- event and attempt logs;
- raw `WriteRow` flags;
- manual server-reply buttons;
- mode switchers;
- Play/Pause/Step;
- summary sentences that repeat the picture.

When variants need comparing, stack them and drive them all with one input. The full inspector-style views belong
only in Inspection.

**Acceptance test:** a fresh reader shown a screenshot taken after the one click says the caption back within about
3 seconds. The blind interview in @page.docs-rubric runs this test.

**Card list** [proposed: agent builder 2026-12-04]: each item names the card's elements and its one control. It
replaces Part 5 of @page.docs-site-plan.

- **`/`, Writes (1):** four stacked lane tracks (`reject` `latest` `serialize` `cancel`), each with attempt dots
  and marks. *Control:* Click 3× fast.
- **Writes (2), Getting Started:** client box (`SENDING`/`DONE`/`CHECKING`), wire, bank balance. *Control:* click
  the wire to cut it.
- **States & Events:** `OFF` box; `ON` box holding `PLAYING` and `PAUSED`; a mark on the remembered child.
  *Control:* click an arrow (only legal ones live).
- **Reads:** two views of one key; one cache slot with a staleness bar. *Control:* Refetch.
- **Streams:** three widgets merging into per-key pipes; one socket. *Control:* toggle a widget.
- **Entities & Domains:** two lists; one shared record; an optimistic mark. *Control:* edit the record.
- **Guards:** one arrow; a labelled wall (`WrongCode`). *Control:* Submit code.
- **Schedules:** a state box with a draining bar. *Control:* press a key (restarts the bar).
- **Rules:** machine box; a rule light per turn. *Control:* send a buggy event.
- **Fragments:** host box; trait slot; subroutine box with exits. *Control:* type in the host.
- **Context:** parent box; two readers that update. *Control:* toggle theme.
- **Stories & Fakes:** the Story's step list; client box; bank balance. *Control:* Step.
- **Persistence:** two tab boxes; one store. *Control:* Reload tab 1.
- **Server Rendering:** server box → payload → client box. *Control:* Hydrate.

Pages not listed (React, App & Runtime, Testing, Presentations, CLI, Privacy, Errors) use a static figure or a
`<details>` output until a card earns its place.

## 4. Examples

**One domain** [decided: user 2026-12-04]: Bank is the default everywhere.

- Names are stable site-wide and come from one module, `apps/docs/examples/bank/` (`Deposit`, `deposit`, `BankApi`,
  `VerifyCode`, …). A page may show a smaller version, but never a different meaning under the same name.
- Use another domain only where Bank would be contrived (likely: the media player for history), and never more than
  one domain per page.
- A page's first example is self-contained: it includes its imports, runs alone, and is ≤ 15 lines. Never assume a
  symbol from another page.
- Repeated setup collapses behind "Show setup".
- A capstone "Tutorial: a bank app" comes later, under Start Here.

## 5. Page anatomy

**Every guide uses this anatomy** [decided: user 2026-12-04]:

1. **Hook:** one paragraph naming the real UI bug.
2. **Illustration** (section 3).
3. **At a glance** (collapsed): imports by package route, the Effect types used, and the rules the runtime enforces.
4. **Task sections**, titled as the reader's goal ("Refuse a second click"). Each runs why → code → result.
5. **Pitfalls**, each headed by its symptom ("My second click vanished").
6. **Recap**, then Next and the reference links, then the full runnable file collapsed (taken verbatim from
   `apps/docs/examples/`).

The cloned "In this guide, you will learn" box is dropped. Only At a glance, Pitfalls and Recap are fixed labels.

## 6. Tone, code and Effect

**Tone and code rules** [decided: user 2026-12-04]:

- Bug before mechanism. Write in second person and present tense, with contractions and one idea per paragraph.
- Use at most two API names per sentence.
- Code blocks:
  - ≤ 20 lines;
  - real names (no `b`, `e`, `m`);
  - imports on each section's first block;
  - one highlighted idea;
  - the result shown as a comment (`// → "CHECKING"`).
- No test scaffolding (`runRules: []`, `assert.equal`) and no internal jargon ("owed ending").
- Where a concept replaces a `useState`, `useEffect` or `useMutation` pattern, show that pattern first.
- Guides teach the common 20% of the API. Every other API gets one line that links to Reference; coverage is
  measured on Reference.
- Durations are strings (`"3 seconds"`) in early guides.

**Effect, in three tiers** [decided: user 2026-12-04]: drop the "assumes familiarity with Effect" banner.

1. **One-line gloss on first use, then a link:** `Schema` (like Zod), `Effect`, `Layer`, `Context.Service`.
2. **A collapsed "Effect note"** where Flow depends on the detail: `Schema.TaggedError`, `catchTag`,
   `Schema.Redacted`, `withDecodingDefaultKey`.
3. **A link only:** `Stream`, `Schedule`, `Scope`, `Effect.gen`, error-channel combinators.

**For AI readers** [decided: user 2026-12-04]: generate `/llms.txt` and `/llms-full.txt`. The At a glance box and the
collapsed runnable file give agents the exact contracts.

## 7. Fixes to the current docs

**Fixes to make first** [decided: user 2026-12-04]: these come from the audit in @proposal.docs-design-responses-neon.

- `operations.mdx` says "three concurrency lanes"; there are four.
- @page.docs-site-plan says no component imports `flow-state`, but they do. Its nested `/reference/core/...` routes
  don't match the flat routes `reference.ts` generates. Fix `"Errors & Diagnostics"` (over 18 chars) and the stale
  `guideLink` entries.
- Cross-page mismatches: `Cart` memory is `items` on one page and `skus` on another; the Stories page uses
  `Account.E.Deposit` where `/` uses `Deposit.E.Send`; `Account.M.who` is undefined.

## 8. Out of scope

**Separate proposals** [decided: user 2026-12-04]: these change the package, not the docs. Each becomes its own
proposal and does not block writing.

- **A browser-safe `Story`/`Fake` layer.** `apps/docs/vite.config.ts` blocks `flow-state/testing` in the browser,
  and `presentation-demo.tsx` fakes its scenes. Under section 3 most cards need only a runtime and a controllable
  service; the Stories & Fakes and Presentations cards wait for this layer or use plain machines.
- **A React prop-default helper** to replace `withDecodingDefaultKey(Effect.succeed(...))`, and **optional
  `runRules`** in `Story.app`.
