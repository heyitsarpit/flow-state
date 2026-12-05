---
proposal docs-design-questions-for-opus
status merged user 2026-12-04 [@page.docs-site-plan]
    proposed 2026-12-04
description Design questions for Opus on Flow State docs tone, mental models, page granularity, running examples, and simpler interactive illustrations.
---
# Docs design questions for Opus (2026-12-04)

**Goal:** Get a fresh, independent design perspective before writing all 24 documentation guides. We want Flow State's
docs to feel unmistakably clear, human-written (`react.dev/learn` + `react.dev/reference/react` bar), and genuinely
useful to a TypeScript + React developer — especially fixing our interactive illustrations, which currently feel too
complex to grasp at a glance.

## Context to read first

- Revised site plan (24 guides + 15 API reference pages): `wiki/plans/flow/references/pages/docs-site-plan.md`
- Quality rubric & review angles: `wiki/plans/flow/references/pages/docs-rubric.md`
- Current landing page & walkthrough: `apps/docs/src/pages/index.mdx`
- Current interactive components (all backed by real `flow-state` machines): `apps/docs/src/components/`
  (`diagram-kit.tsx`, `concurrency-demo.tsx`, `machine-stepper.tsx`, `theme-context-demo.tsx`,
  `multiplex-hub-diagram.tsx`, `schedule-timeline-demo.tsx`, `presentation-demo.tsx`, `persistence-tabs-demo.tsx`)
- External inspirations: `https://react.dev/learn`, `https://react.dev/reference/react`, `https://effect.kitlangton.com/`,
  `https://effect.website/docs/v4/api`

---

## Q1. Radical simplicity for interactive illustrations

**The problem:** Our current interactive demos (`ConcurrencyDemo`, `MachineStepper`, `MultiplexHubDiagram`,
`ScheduleTimelineDemo`, `PresentationDemo`) are backed by real `flow-state` machines, but they feel **far too complex
to understand at a glance**. They try to display state boxes, lane gates, server truth, event logs, mode switchers, and
synced code all at once.

**Question:**
How should we design interactive illustrations for Flow State so a reader understands the concept in **3 seconds with
one click**?
- What is the right visual vocabulary (what belongs on screen, and what should be ruthlessly cut)?
- How should we distinguish **State**, **Event**, **Network/Time**, and **Outcome** visually without needing a legend?
- Give 2–3 concrete redesign sketches — especially for **Concurrency Lanes & Honest Endings** (the hardest one to read
  today) and **Machines / Nested History** — specifying the exact 2–3 visual elements and the 1 interaction.

### Opus response

**Recommendation (proposed):** one illustration shows one idea. It has at most three elements and one control,
and a one-sentence caption that changes to say what just happened. The real machine still runs underneath, but none of
its wiring (code panel, event log, lane picker, play/step controls, `RuntimeCut` lists) appears on the card. Code
belongs in the page, directly below the card, with the one line that matters highlighted.

**Visual vocabulary: encode kind by shape, not colour, so no legend is needed.**

| Kind           | Shape                                                                       | Example   |
| -------------- | --------------------------------------------------------------------------- | --------- |
| State          | UPPERCASE rectangle; only the current one is filled, the rest are hairlines | `SENDING` |
| Event          | Rounded verb chip that travels along an arrow into a state                  | `Deposit` |
| Network / time | Horizontal track: a wire with a moving dot, or a draining timer bar         | `●───▶`   |
| Outcome        | Glyph at the track's end: ✓ success, ✗ refused, ? unknown, ⊘ not sent       | `?`       |

Colour only repeats the glyph (✓ green, ✗ red, ? amber), so the card still reads in greyscale or with colour
blindness.

**Cut:** synced code panels, event logs, mode switchers, Play/Pause/Step, server JSON, attempt-detail text and any
second control. When a concept needs a comparison, use **small multiples driven by one input**: stack the variants and
let a single click drive all of them, rather than a switcher that shows one at a time. The full inspector-style views
we have today move to the Debugging guide, where showing everything at once is the point.

**Acceptance test:** show a fresh reader a screenshot taken after the one click. They should say the caption's
sentence back within about 3 seconds. The blind Hydrogen interview in @page.docs-rubric can run this test.

**Sketch A: Writes, part 1 (lanes)**, which replaces the lane half of `<ConcurrencyDemo />`:

- Elements: (1) one button, **Click 3× fast**; (2) four stacked tracks labelled `reject`, `latest`, `serialize` and
  `cancel`; (3) an outcome glyph on each attempt dot.
- Interaction: the one button fires the same three clicks into all four lanes at once.
- What the reader sees: `reject` ✓⊘⊘; `latest` ✓ then one merged ✓; `serialize` ✓✓✓ one after another; `cancel`
  ✗✗✓ (cancelled, cancelled, success).
- Caption: "Same three clicks. The lane decides what reaches the server."

```text
           [ Click 3× fast ]
reject     ●━━━━✓   ⊘   ⊘
latest     ●━━━━✓        ●━━━━✓
serialize  ●━━━━✓●━━━━✓●━━━━✓
cancel     ●━━✗ ●━━✗ ●━━━━✓
```

**Sketch B: Writes, part 2 (honest endings)**, which replaces the dropped-response half:

- Elements: (1) the client state box (`SENDING` → `DONE`, or → `CHECKING`); (2) one wire, where a request dot goes
  right and a reply dot comes back; (3) the server's balance (`$0 → $5`).
- Interaction: deposits loop on their own. **Click the wire to cut it.** The next reply breaks mid-wire, the server
  still shows `$5`, and the client box stamps `?` and moves to `CHECKING`.
- Caption: "The bank took the money. The reply was lost. The UI says *unsure*, not *failed*."
- With `prefers-reduced-motion`, the loop becomes a **Deposit** button and the wire click works the same way.

```text
 ┌─────────┐   ●────────────▶   ┌──────┐
 │ CHECKING│?  ◀────✂ ─ ─ ─ ─    │ $5   │
 └─────────┘                    └──────┘
```

**Sketch C: Machines and nested history**, which replaces `<MachineStepper />`:

- Elements: (1) nested boxes, `OFF` beside `ON[PLAYING | PAUSED]`; (2) the arrows themselves are the buttons, each
  labelled with its event; (3) a small `H` ring inside `ON` that marks the child it will return to.
- Interaction: click an arrow. Only arrows leaving the current state can be clicked; the rest are greyed. That alone
  teaches that the state decides which events are legal.
- 3-second takeaway: go Pause → Stop → Power, and you land in `PAUSED`, not `PLAYING`.
- Caption: "`ON` remembered `PAUSED`."

The same recipe works for the other illustrations:

- **Schedules:** a state box with a timer bar draining inside it; one key restarts the bar, and leaving the state
  deletes it.
- **Guards:** one arrow that bounces off a labelled wall, `WrongCode`.

The rule for every new illustration: name its three elements and its one control before writing any code.

---

## Q2. The unifying mental model and narrative spine

**The problem:** Flow State spans explicit state machines, Effect services, keyed reads/writes/streams, honest uncertain
endings, traits/subroutines/context, inert Stories + Fakes, presentations, persistence, and SSR. It is easy for the docs
to sound like "XState + TanStack Query + Effect bolted together."

**Question:**
- What is the sharpest **single unifying mental model** and **reader journey** that makes a skeptical React + TanStack
  Query / Zustand developer immediately see *why* Flow State exists and what becomes effortless?
- What should the reader feel they can *do* after page 1 (`/`), page 2 (`/getting-started`), and the Core Concepts
  track?
- What concepts should be introduced early as load-bearing pillars vs. held back until the reader has earned them?

### Opus response

**Recommendation (proposed): "Every way a feature can end is a named state you handle."** A feature is an actor
that owns one lifecycle. Clicks, replies, timeouts, lost replies and refused second clicks all arrive as typed
events, and the machine must say where each one lands. Because that list is finite and lives in one graph, Flow can
check it, test it with a Story and replay it. Static analysis, rules and presentations are the *payoff* of that
idea, not separate pillars.

**Why it exists, for a TanStack Query or Zustand reader:** Query caches *data*. It does not own the *workflow* around
a write. The flags you stitch together today form an implicit state machine that nobody wrote down:

```tsx
// today: 4 flags, 16 combinations, a few of them legal
const m = useMutation({ mutationFn: deposit });
const [confirmed, setConfirmed] = useState(false);
// double-click? m.isPending guards it — unless two components share the mutation
// reply lost? m.isError — but the bank may have taken the money; retrying double-charges
```

```ts
// Flow: the endings are part of the type, and the compiler makes you place each one
deposit: deposit.outcomes({ success: E.Done, notSent: E.Busy, unknown: E.Unsure, failure: { Declined: E.Refused } })
```

**Reader journey (proposed):**

- **After `/`:** the reader can say what Flow is for ("a feature whose writes can overlap or get lost") and point
  to the one bug it removes: the double-charge or stuck spinner. They have seen the fix in about 30 lines and the
  Story that proves it.
- **After `/getting-started`:** they can ship one button backed by a real write, with all endings handled, one Story
  and a green `flow check`.
- **After Core Concepts:** they can model a whole feature (a form with autosave, a live feed, a list with one actor
  per item) with no `useEffect`, and decide what is a state and what is data.

**Load-bearing early (3):**

1. Actor and machine: states, events, memory.
2. An operation with outcomes, including `unknown` and `notSent`.
3. The Story.

**Held back until earned:** traits, subroutines, context, rules, domains, schedule options, persistence, SSR,
presentations, inspector APIs and property tests.

**A concrete change to `/`:** the four bullets in `index.mdx` today (graph, composition, invariants, Stories) answer
pains the reader does not feel yet. Replace them with the one problem, the three pillars above, and a line of payoff:
"Because it is one graph, you also get `flow check`, rules and replayable Stories for free."

---

## Q3. Page composition and split granularity (24 guides vs. fewer chapters)

**The problem:** We previously smooshed too many concepts onto one page (`Guards, Schedules & Invariants`, `Fragments &
Context`, `Inspection & CLI`). Our revised outline (`docs-site-plan.md`) split these into **24 guides** (`Guards`,
`Schedules`, `Rules`, `Traits`, `Subroutines`, `Context`, `Inspection`, `CLI`, `Privacy & Redaction`, `Persistence`,
`Server Rendering`, `Lazy Loading`, `Errors`, plus `Entities & Domains`).

**Question:**
- From an end-user reader's perspective, which splits in `docs-site-plan.md` genuinely clarify thinking, and which ones
  fracture one workflow into pages that are too thin or force awkward jumping back and forth?
- Specifically: should `Reads & Writes` stay one page or split (`Reads` vs. `Writes & Lanes`)? Should `Lazy Loading`,
  `Privacy & Redaction`, or `Errors` stand alone or live elsewhere?
- What is your recommended final sidebar structure (keeping every title short so a 240px sidebar never wraps)?

### Opus response

**Recommendation (proposed):** keep about 24 pages, but cut them by *the reader's question*, not by API owner.
Split the 12-page Core Concepts group into small groups, so that no group has more than 4 items.

**Splits that clarify:** Guards, Schedules and Rules each stand alone, since each is a different object. Traits and
Subroutines stay separate (no states vs. states with exits) but sit next to each other.

**Splits that fracture:** Inspection, CLI and Privacy each answer half of one question: "what happened, and what
leaves the machine?"

- **Reads & Writes: split.** `Reads` covers cache, keys, staleness and invalidation. `Writes` covers lanes and honest
  endings. Writes is the flagship idea and should not sit below `staleTime`.
- **Lazy Loading: fold** into App & Runtime as a "Splitting the app" section. It has four thin sections.
- **Privacy: keep** as a short standalone Production page. It is one search question, and its answer spans traces,
  the inspector and SSR.
- **Errors: keep**, but narrow it to `FlowError` at the boundaries. Expected failures belong in Writes.
- **Inspection + CLI → Debugging**, organized by task: "why did my Story fail?" (`flow trace`), "what does my app look
  like?" (`flow graph`, `inspect(app)`), and "watch a live runtime" (`attachInspector`). The full inspector-style
  illustrations live here.

**Proposed sidebar** (groups ≤ 13 chars, titles ≤ 19):

```text
Start Here          What is Flow State? · Getting Started · Thinking in States · Effect Basics
Machines            States & Events · Guards · Schedules · Rules
Network Data        Reads · Writes · Streams · Entities & Domains
Apps & React        App & Runtime · React · Context
Composition         Traits · Subroutines
Testing             Stories & Fakes · Generated Tests · Presentations · Debugging
Production          Persistence · Server Rendering · Privacy · Errors
API Reference       (unchanged, 15 pages)
```

Notes on the sidebar:

- **New:** `Thinking in States` (see Q6) and `Effect Basics` (see Q5).
- **Renamed:**
  - `Machines` → `States & Events`, so the page does not repeat its group's name.
  - `Testing` → `Generated Tests`, for property runs, pair sweeps and rule coverage.
  - `Inspection` + `CLI` → `Debugging`.
  - `Privacy & Redaction` → `Privacy`.
- **Folded:** `Lazy Loading` into App & Runtime.

---

## Q4. Running example strategy: one evolving app vs. small per-page examples

**The problem:** On `/` we walk through one continuous `Bank / Deposit` app. Across the guides, we currently mix
standalone mini-domains (`Bookmark`, `Player`, `Room`, `SearchBox`, `Ticker`, `Door`, `Toast`, `Cart`, `CardEntry`).

**Question:**
- Should the Core Concepts track evolve **one** real-world domain across chapters (so readers never re-learn setup
  boilerplate), or use **small standalone 10-line examples** tailored to each concept so any page works as an
  independent landing page from search?
- Or is there a hybrid pattern (e.g., standalone micro-examples for mechanics + one cohesive running app for
  composition/testing) that works better for `react.dev`-style learning?

### Opus response

**Recommendation (proposed): a hybrid within one domain.** Each page uses small standalone examples, all drawn
from **one** product universe (Bank), plus one capstone tutorial that builds the whole app. This is react.dev's own
pattern: Learn pages use small self-contained examples, and the tic-tac-toe tutorial builds one app end to end.

Bank covers every guide without strain, and money makes "lost reply = maybe double-charged" felt rather than abstract:

| Guide              | Bank example                                      |
| ------------------ | ------------------------------------------------- |
| Writes             | `deposit` with its lanes and `unknown` ending     |
| Reads / Streams    | the account balance, and a live balance feed      |
| Entities & Domains | the transactions list, with an optimistic row     |
| Schedules          | session timeout; retry cooldown                   |
| Traits             | debounce on the amount field                      |
| Subroutines        | `VerifyCode` (2FA) inside a transfer              |
| Context            | the selected account, read by many machines       |
| Persistence        | a pending transfer survives reload                |
| Server Rendering   | the account page                                  |
| History            | a transfer wizard that resumes after the 2FA step |

**Rules:**

1. Every page's first example is self-contained: it includes its imports, runs alone, and is ≤ 15 lines. A reader who
   lands from search never needs another page's code.
2. Names are stable site-wide. One canonical `apps/docs/examples/bank/` module defines `Deposit`, `deposit`, `BankApi`
   and the rest. A page may show a smaller version, but never a different meaning under the same name.
3. Repeated setup (`app`, `runtimeSetup`, `FlowProvider`) collapses behind a "Show setup" disclosure after its first
   appearance on a page.
4. Use at most two other domains site-wide, and only where Bank would be contrived. The media player for history is
   the likely one.
5. The capstone, "Tutorial: a bank app" (added later, under Start Here), evolves one app through writes → feed →
   2FA → Story → persistence. That is where composition and testing are taught as a whole.

---

## Q5. Tone, exposition, and handling Effect v4 friction

**The problem:** Flow State is built on Effect v4 (`Schema`, `Effect`, `Layer`, `Context.Service`, `Schema.TaggedError`,
`Schema.withDecodingDefaultKey`). Most React readers know TypeScript well, may know Zod, and may be new to Effect.
Meanwhile, our earlier guides sometimes slipped into dry spec prose or test-fixture boilerplate (`runRules: []`,
`assert.equal`).

**Question:**
- What concrete tone, structure, and code-exposition rules should every guide follow so it reads like a thoughtful human
  engineer teaching a peer (matching `react.dev/learn` quality) while still going **deep** on real-world edge cases?
- How much Effect v4 should we explain inline vs. gloss in one line vs. defer to Effect's docs?
- What repeating page anatomy (e.g., "Mental model" -> 3-second diagram -> "When to reach for this" -> deep code
  walkthrough -> "Pitfalls" -> "Next & related") would make all guides feel cohesive without becoming robotic?

### Opus response

**Recommendation (proposed):** write like a peer at a whiteboard. Start from a situation the reader has
lived, show the smallest code that fixes it, then go deep through symptom-titled pitfalls. Teach no Effect inline:
gloss it in one line and link out.

**Tone and exposition rules:**

1. **Open with a situation, not a definition.** Write "You click Pay twice…", not "A transaction is…".
2. **Voice:** second person, present tense, contractions, one idea per paragraph.
3. **Keep API names out of prose.** At most two API names per sentence; everything else goes in code.
4. **Shape every code block** like this:
   - ≤ 20 lines;
   - real Bank names;
   - one highlighted idea;
   - the result shown as a comment (`// → "CHECKING"`);
   - no fixture scaffolding (`runRules: []`, `assert.equal`). Test samples use `expect`.
5. **Show the replaced pattern first.** Where a concept replaces a `useState`, `useEffect` or `useMutation` pattern,
   show that "before" code first.
6. **Go deep without walls of text.** Edge cases go in `Pitfalls`, each headed by its symptom ("My second click
   vanished"). Internals go in a collapsed `<DeepDive>`, as react.dev does.

**How much Effect to teach (three tiers):**

- **Gloss in one line, on first use per page,** then link: `Schema` (like Zod), `Effect` (a lazy async function
  with typed errors), `Layer` (provides a service), `Context.Service` (a typed dependency).
- **Explain where Flow depends on it,** in 2–3 sentences in the Writes guide: `Schema.TaggedError` (why failures
  have tags) and `catchTag` (how outcomes are picked).
- **Defer to Effect's docs,** with a link only: `Stream`, `Schedule`, `Scope`, error-channel combinators.

**Effect Basics** (Start Here) is the one place that shows the six Effect things a Flow user writes, each in
≤ 10 lines, with links out.

**Page anatomy (proposed).** Only the three bold labels are fixed; every other heading is a task phrased as the
reader's goal, so the pages do not read as templated:

1. Title, then **You will learn** (3–4 bullets).
2. A hook paragraph: the situation.
3. The illustration (Q1 rules).
4. The smallest working example.
5. Task sections, e.g. "Refuse a second click", "Retry after a lost reply". Each runs why → code → result.
6. **Pitfalls**, headed by symptom.
7. **Recap** (3–5 bullets), then the next page and the reference links.

---

## Q6. Open floor: anything we missed or should rethink

**Question:**
After glancing at `docs-site-plan.md`, `index.mdx`, and `apps/docs/src/components/`, what is the single biggest blind
spot or highest-leverage improvement you would make that we did not ask about above?

### Opus response

**Biggest blind spot (proposed): the plan is coverage-driven, not reader-driven.** `docs-site-plan.md` starts
from the F1–F65 feature matrix and promises every API a home in a guide. The section lists show the result: Streams
alone names about 30 APIs. That inside-out pressure is the same root cause as the overloaded illustrations, because
each card tries to show every feature it is "responsible" for.

**The highest-leverage fix:**

1. **Guides teach the 20% of the API that covers 80% of cases.** Every remaining API gets one line in the guide that
   links to Reference. Measure coverage on Reference, not on the guides. Change the plan's rule from "every feature
   has a dedicated page" to "every feature has a reference entry and is reachable from one guide".
2. **Add `Thinking in States`**, the equivalent of react.dev's "Thinking in React". The docs teach the API, but not
   how to decide:
   - what is a state and what is data;
   - where an actor boundary goes;
   - when a list needs one actor per item;
   - how to spot an implicit state machine in an existing component.

   That decision is where new users fail, and `.agents/skills/state-modeling/SKILL.md` already holds its content. Turn
   one before/after refactor into a guide: a TanStack form with flags → states. It is the page that makes every later
   guide feel obvious.
