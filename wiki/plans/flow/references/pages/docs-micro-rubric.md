---
page docs-micro-rubric
description Micro-level review rubric: code parity, 3s cause-effect visuals, layout/chrome, API ref, and browser sweep.
---
# Docs micro-review rubric (dev only)

**Bottom line:** complements the macro rubric in @page.docs-rubric and architecture in @page.docs-site-plan with binary
(`PASS` / `FAIL`) and `0–2` micro-checks across code parity, 3-second illustrations, typography/chrome, API reference
pages, and a live browser pixel sweep.

- **Scoring (`0–2` per check):** `2` = clean pass; `1` = minor polish (`P2`); `0` = concrete defect (`P0` or `P1`).
- **Severities:** **`P0`** (broken/wrong v3 API, unreadable or clipped UI, fixed overlay covering text/controls),
  **`P1`** (non-equivalent Before/After, abstract motion, misplaced highlight, heavy generic reference wall), **`P2`**
  (minor spacing, contrast, or wording polish).

---

## 1. Code equivalence and modeling correctness

Verify every code block against `packages/flow-state-v3/src/` and `code:.agents/skills/state-modeling/SKILL.md`:

- **M1 — Apples-to-apples `:::code-group` Before/After parity (`0–2`):** `Before` and `After` tabs must solve
  the exact same user task at the same altitude. Flag (`0`) any comparison pairing a full React component (`useState` /
  `useMutation` / `disabled` / error UI) against a bare `definition` (as in `code:apps/docs/src/pages/index.mdx`,
  `code:apps/docs/src/pages/thinking-in-states.mdx`, `code:apps/docs/src/pages/network/writes.mdx`) or bare `machine`
  (`code:apps/docs/src/pages/network/streams.mdx`), or dropping component props / loading states
  (`code:apps/docs/src/pages/network/reads.mdx`). Match full React-to-React parity (`PresetButton` in
  `code:apps/docs/src/pages/apps/react.mdx`).
- **M2 — `WriteRow` / `ReadRow` status vs. machine states (`0–2`):** Flag (`0`) any machine adding `SENDING`,
  `ASKING`, or `LOADING` solely to mirror `pending: true` when no local transitions, guards, `schedules`,
  `activities`, or distinct UI modes attach to that state (e.g., empty `SENDING: {}` with outcomes on root `on` and
  React checking `state === "SENDING"` just to disable a button). Teach and check v3's operation-row primitives:
  - `code:packages/flow-state-v3/src/core/rows.ts#WriteRow` carries `pending: boolean`, `retryCount: number`, optional
    `attempt` / `progress`, plus `uncertain` & `waiting` (non-`"cancel"` lanes) and `outstanding` (`"serialize"`).
  - `code:packages/flow-state-v3/src/core/rows.ts#ReadRow` is a `Data.TaggedEnum` (`Pending`, `Ready`, `Refreshing`,
    `Failure`, `Defect`, `Interrupted` with `key`, `data`, `predicted`, plus `error` on `Failure`).
  - Read rows with `O.<op>.get(snapshot.operations, key)` (or 1-arg `O.<op>.get(snapshot.operations)` when unkeyed;
    `code:packages/flow-state-v3/src/handle-types.ts#WriteHandle`) and guard transitions with
    `O.<op>.idle((...) => key)` instead of duplicating pending status in finite `states`. Keep `SENDING` / `CHECKING`
    when the state genuinely restricts legal events, owns timers/invariants, or marks `Flow.uncertain`.
- **M3 — Zero dropped details and exact API fidelity (`0–2`):**
  - **Preserve error/event payloads (`PASS`/`FAIL`):** if a `TaggedError` carries fields (`Declined` `{ code }`),
    `internalEvents` and `failure` mappers must preserve them (`Refused: { code: Schema.String }`,
    `E.Refused.from((e) => ({ code: e.code }))`) — never drop to `Refused: {}`.
  - **Exact signatures and arity (`PASS`/`FAIL`):** `ensureActor(ref)` takes one argument
    (`code:packages/flow-state-v3/src/host/runtime.ts#Runtime`) with input bound on `actorRef(Machine, input)` — flag
    `ensureActor(ref, { input })` (`code:apps/docs/src/pages/machines/states-and-events.mdx`). Keyed `O.<op>.idle` /
    `O.<op>.cancel` accept key-selector functions, not bare key objects.
  - **Prose matches code (`PASS`/`FAIL`):** state, event, and memory names cited in prose must match the code block
    directly above/below (never `"OPEN"` beside `states: ["EDITING", ...]`).
- **M4 — Exact highlight targeting and zero draft leaks (`0–2`):**
  - Every `// [!code hl]` must land on the exact teaching line (`PASS`/`FAIL`) — flag any highlight on a closing `},`,
    `);`, `)`, or standalone empty comment `// [!code hl]` (`code:apps/docs/src/pages/index.mdx`,
    `code:apps/docs/src/pages/network/reads.mdx`, `code:apps/docs/src/pages/network/domains.mdx`,
    `code:apps/docs/src/pages/machines/rules.mdx`).
  - Zero draft placeholders (`// Prose: TBD`, `TODO`) in visible blocks or collapsed `<details>` files (`PASS`/`FAIL`).

---

## 2. Illustrations and motion (micro-UX)

Check every interactive card in `apps/docs/src/components/` and `code:apps/docs/src/pages/_root.css` against
`code:apps/docs/src/components/diagram-kit.tsx#CardShell`:

- **V1 — Concrete cause → effect, never abstract motion (`0–2`):** Every card must prove *why* the feature matters
  within 3 seconds using real domain data, not generic counters or motion alone. Check card semantics:
  - **Schedules (`code:apps/docs/src/components/schedules-bar-card.tsx#SchedulesBarCard`):** must show typed input
    progression (`"5"` → `"50"` → `"500"`) resetting the timer so **1** `Settle` fires instead of 3 — not a
    `key ×N` counter on a lone draining bar.
  - **Writes lanes (`code:apps/docs/src/components/writes-lanes-card.tsx#WritesLanesCard`):** distinguish `"latest"`
    queue eviction from `"cancel"` in-flight abort instead of marking both with `✗`; indicate active flights.
  - **Lost reply (`code:apps/docs/src/components/lost-reply-card.tsx#LostReplyCard`):** wire pulse direction matches the
    caption (`←` returning reply while waiting to cut, vs `→` outbound request).
  - **Streams (`code:apps/docs/src/components/streams-hub-card.tsx#StreamsHubCard`):** show live updates per key across
    shared pipes rather than a static one-shot value; replace abstract `Trait A` / `Nested Trait B` labels in
    `code:apps/docs/src/components/recursive-fragments-diagram.tsx` with concrete Bank concepts.
- **V2 — Zero clipped code lines or visual overlaps (`0–2`):**
  - Bottom `fs-card-code` lines (`<= 2` lines) stay `<= ~72` chars so desktop cards never truncate horizontally behind
    hidden 3px scrollbars (`code:apps/docs/src/components/ssr-hydrate-card.tsx` 107-char line).
  - Zero overlapping text or wires: `.fs-wire-dot` must not pass behind centered `✂ Cut reply`; SVG labels (`TEA` /
    `OAT` in `PipesSvg`, connector arrows in `FragmentsDiagram`) clear borders cleanly; narrow `StateBox` columns hold
    `H` + `OutcomeMark` + long meta (`SecondTabNoPersistence`) without collision; `.fs-lane-rail` never slices wrapped
    pills below `748px`.
- **V3 — Light paper and dark chalkboard interaction contrast (`0–2`):**
  - Text, borders, and active boxes maintain `>= 4.5:1` contrast in both `:root` paper and dark chalkboard modes
    (watch `.fs-sbox[data-active="true"][data-tone="err"]` with `.fs-sbox-meta { opacity: 0.95 }`).
  - Crisp `:hover`, `:active` (`translateY(1px)` parity on `.fs-arrow-chip`), `:disabled`, and `:focus-visible` styles:
    `:hover` must not mimic `:focus-visible`, and focus outlines stay clear around `--fs-mark` active boxes and
    `.fs-lab` buttons.
- **V4 — Greyscale-readable marks (`0–2`):**
  - `code:apps/docs/src/components/diagram-kit.tsx#OutcomeMark` (`✓`, `✗`, `?`, `⊘`) stays clear without color
    (distinct glyphs, legible `H` history badge beside compact marks, and no shared `✗` where two cancellation causes
    are contrasted).
- **V5 — `prefers-reduced-motion` and SSR parity (`0–2`):**
  - Under `prefers-reduced-motion: reduce`, infinite dots and pulse rings stop, CSS disables transitions across *all*
    elements (including `.fs-machine-node`, `.fs-machine-edge`, and `Copy code`), and JS bursts/timers settle cleanly
    without *accelerating* intervals (`writes-lanes-card.tsx` `45ms`).
  - Pre-hydration SSR markup matches initial hydrated text and geometry with zero layout jump
    (`code:apps/docs/src/components/persistence-tabs-card.tsx`).

---

## 3. Page layout, typography, and chrome

- **L1 — Zero wrapped sidebar links at `240px` (`0–2`):** Every sidebar item in `code:apps/docs/vocs.config.ts` and
  `code:apps/docs/scripts/reference.ts` (`--vocs-spacing-sidebar: 240px`; group `<= 13`, guide `<= 19`, reference
  sub-page `<= 18` chars) renders on one clean line with active indicator dot aligned.
- **L2 — Right TOC visible at `scroll = 0` and clean line breaks (`0–2`):** Right outline (`240px`, `>= 1200px`) is
  visible at `scroll = 0` on every page; zero mid-word breaks caused by `overflow-wrap: anywhere` on long identifiers.
- **L3 — Zero fixed overlay collisions (`0–2`):** Bottom-right fixed chrome (`.fs-lab` `Theme lab` +
  `[data-v-ask-ai-container]` `Ask AI`, spanning `276px` at `17px` root vs `240px` gutter) never covers `Copy page
  for AI`, right TOC items, prose, or `.fs-card-caption` / `.fs-figure` captions at `1280×800` or `< 1200px`.
- **L4 — Editorial rhythm and crisp 1px dividers (`0–2`):** Uncrowded vertical spacing across headings, cards, and
  tables (`code:apps/docs/src/pages/_root.css`), crisp `1px solid var(--fs-rule)` / `--fs-rule-strong` hairlines with
  zero double borders, and uniform `---` section breaks on `/reference/*`.
- **L5 — Native Vocs directives and zero prose escape leaks (`0–2`):**
  - Guides use native `:::code-group`, `::::steps`, `:::file-tree`, `:::terminal` (shell commands) + collapsed
    `<details>` outputs, and one uniform `## Pitfalls` `:::warning` convention across all 25 guides (pick either
    titled `:::warning[Title]` or `### Heading` + `:::warning`, never mixing both).
  - Zero escaped `\{`, `\}`, or `\<` leaks in built pages or Markdown output (backtick JSX-sensitive tokens; verify
    `code:apps/docs/scripts/site.ts#mdxSafe`).

---

## 4. API reference micro-quality (zero-signature policy) [decided: user 2026-12-04]

- **R1 — Zero TypeScript signatures (`react.dev/reference/react` anatomy) (`0–2`):**
  Zero `**Signature**` blocks or TypeScript declaration walls (`declare function`, `export type`,
  `<details><summary>Full TypeScript signature</summary>`) anywhere in API Reference (`/reference/*`). Replace
  signatures entirely with **examples + inline field comments** and **field-by-field sections** in `react.dev` order:
  Summary → `**When to use**` → `**Parameters**` / `**Options**` / `**Fields**` / `**Returns**` / `**Variants**` →
  `**Example — <Title>**` → `**Gotchas**` / Caveats → `**See**`. Update `code:apps/docs/vocs.config.ts#EYEBROW_RE`
  for those eyebrows, and remove `CONCISE_SIGNATURES`, `summarizeLargeSignature`, and `renderSignatureSection` in
  `code:apps/docs/scripts/reference.ts`.
- **R2 — Titled, runnable `@example` sections & field comments (`0–2`):**
  Every primary export and namespace member carries at least one titled `@example <Title>` rendering as
  `**Example — <Title>**` (`code:apps/docs/vocs.config.ts`) with inline field comments showing how options and
  callbacks compose; zero untitled `**Example**` stubs, zero code examples buried inside `**Details**`, and parent
  examples rendered *before* child `####` members (never misattributed like `handle` onto `handle.presenting`).
- **R3 — Zero field-list / JSDoc drift vs. v3 source (`0–2`):**
  Every `**Parameters**`, `**Options**`, `**Fields**`, `**Returns**`, `**Variants**`, and `**Gotchas**` list matches
  `packages/flow-state-v3/src/` verbatim, verified against the TypeScript AST at doc-generation time (eliminating
  handwritten/drifted signatures like `WriteRow`, `FeedFailure`, `verdictOf`, `PropertyTestFailed`, `Entity`,
  `transaction.idempotency`, `Model`, and `Flow.Unknown`'s `"eight"` vs. 9 variants), with accurate `guideLink`
  routes and `<= 18`-char sidebar titles.
- **R4 — Anchorable `Flow.*` & `Feed.*` entries and clean `{@link}` resolution (`0–2`):**
  Render individual `####` anchorable entries (with clean `#slug` anchors and TOC entries) for `Flow.*`
  (`Flow.initial`, `Flow.input`, `Flow.private`, `Flow.uncertain`, `Flow.context`, `Flow.state`, `Flow.exit`,
  `Flow.callback`, `Flow.guard`, `Flow.optional`, `Flow.entry`, `Flow.ignore`, `Flow.NotSent`, `Flow.Unknown`) and
  `Feed.*` (`Feed.live`, `Feed.ping`, `Feed.down`, `Feed.more`, `Feed.done`, `Feed.gone`, `Feed.callback`,
  `Feed.multiplex`, plus types), as well as `Story.*` and `Fake.*`. Eliminate `#foo-1` value/type slug collisions and
  fail doc generation on unresolved `{@link}` tags.

---

## 5. Reusable micro-review runbook

Run this protocol on any single page or the full site (`25` guides, `15` reference pages, `14` illustrations):

1. **Phase A — 4 parallel Hydrogen (`flash`) read-only micro-angles:** Launch simultaneously (`file:line` findings +
   `P0`/`P1`/`P2` severity; zero edits, zero gate runs; Lead verifies every finding directly):
   - **Angle 1 — Code Equivalence & Modeling:** checks `M1–M4` against `packages/flow-state-v3/src/`.
   - **Angle 2 — Illustration Cause-Effect & Motion:** checks `V1–V5` across `apps/docs/src/components/` +
     `_root.css`.
   - **Angle 3 — Layout, Typography & Chrome:** checks `L1–L5` across `vocs.config.ts`, `_root.css`, `_slots.tsx`,
     and MDX.
   - **Angle 4 — API Reference & Hygiene:** checks `R1–R4` across `scripts/reference.ts`, `reference/*.md`, and
     JSDoc.
2. **Phase B — 1 live Browser (`flash`) pixel sweep at `1280×800` (light + dark):** Serve docs locally
   (`nub run --filter @flow-state/docs dev`, `http://127.0.0.1:5173`) and inspect via headless Chrome / browser
   automation (`apps/docs` bundles no Playwright dependency) in **light paper** and **dark chalkboard** at `1280×800`,
   plus a `< 748px` mobile spot-check on card pages:
   - At `scroll = 0`: verify zero sidebar wrap, right TOC visible, zero fixed overlay collision with `Copy page for AI`
     or headings.
   - Scroll cards and reference sections: verify zero bottom code clipping, crisp `1px` dividers, `:hover` vs
     `:focus-visible` contrast, and zero `\{` / `\}` prose leaks.
   - Execute each card's 1 gesture + `Reset`, verifying 3-second cause-effect clarity and
     `prefers-reduced-motion: reduce`.
3. **Phase C — Lead verification and defect ledger:** Log every verified defect as
   `Severity (P0/P1/P2) · Check ID · Target (file:line or route + theme/viewport/state) · Defect · Minimal Fix`
   (attaching screenshot evidence for Phase B visual findings).
   - **Ship gate:** `0` `P0`, `0` `P1`, and zero `0`-scored checks across `M1–M4`, `V1–V5`, `L1–L5`, `R1–R4`,
     and Phase B.
