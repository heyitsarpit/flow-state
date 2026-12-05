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

Verify every code block against `packages/flow-state-v3/src/` and code:.agents/skills/state-modeling/SKILL.md:

- **M1 — Apples-to-apples `:::code-group` Before/After parity (`0–2`):** `Before` and `After` tabs must solve
  the exact same user task at the same altitude. Flag (`0`) any comparison pairing a full React component (`useState` /
  `useMutation` / `disabled` / error UI) against a bare `definition` or bare `machine`, or dropping component props /
  loading states. Require full React-to-React parity.
- **M2 — State vs. row (`0–2`):** Teach and check v3's operation-row primitives
  (code:packages/flow-state-v3/src/core/rows.ts#WriteRow, code:packages/flow-state-v3/src/core/rows.ts#ReadRow,
  code:packages/flow-state-v3/src/handle-types.ts#WriteHandle) using this exact test:
  - **Keep a state** when it owns something: a handler only legal there (e.g., `Abort`), a timer or activity, a distinct
    UI mode, or the landing for an `unknown` ending (`Flow.uncertain`). Its endings are handled on the state, not on
    the root `on`.
  - **Use the row** when the only difference is a spinner or a disabled button. Read
    `O.<op>.get(snapshot.operations, key)` (or 1-arg `O.<op>.get(snapshot.operations)` when unkeyed) through a status
    mapping (`pending`, `uncertain`, `waiting` on `WriteRow`, or `Data.TaggedEnum` variants on `ReadRow`), not bare
    `.pending`. Guard transitions with `O.<op>.idle((...) => key)`.
  - **Fail (`0`)** an example that routes `notSent` to `Busy: S.SENDING` just to stay put. A `"Rejected"` second click
    is absorbed (the `reject` lane already refused it); only other `notSent` reasons need handling.
- **M3 — Zero dropped details and exact API fidelity (`0–2`):**
  - **Preserve error/event payloads (`PASS`/`FAIL`):** if a `TaggedError` carries fields, `internalEvents` and `failure`
    mappers must preserve them via `.from((e) => ({ ... }))` — never strip them to `{}`.
  - **Exact signatures and arity (`PASS`/`FAIL`):** `ensureActor(ref)` takes one argument
    (code:packages/flow-state-v3/src/host/runtime.ts#Runtime) with input bound on `actorRef(Machine, input)`. Keyed
    `O.<op>.idle` / `O.<op>.cancel` accept key-selector functions, not bare key objects.
  - **Prose matches code (`PASS`/`FAIL`):** state, event, and memory names cited in prose must match the code block
    directly above/below.
- **M4 — Exact highlight targeting and zero draft leaks (`0–2`):**
  - Every `// [!code hl]` must land on the exact teaching line (`PASS`/`FAIL`) — flag any highlight on a closing brace
    or paren (`},`, `);`, `)`) or standalone empty comment.
  - Zero draft placeholders (`TBD`, `TODO`, stub comments) in visible blocks or collapsed `<details>` files
    (`PASS`/`FAIL`).
- **M5 — Closed loops (`PASS`/`FAIL`):** Every state an example introduces has a way out shown on the same page
  (`CHECKING: {}` with no reconciliation — a re-read, `O.<op>.retry`, or a user choice — fails).
- **M6 — Single source** [decided: user 2026-12-04]: (`PASS`/`FAIL`) every code block in a guide is included from a
  checked proof file with Vocs' `// [!include file.ts:region]`; hand-written blocks are allowed only for `"before"`
  code and CLI output.

---

## 2. Illustrations and motion (micro-UX)

Check every interactive card in `apps/docs/src/components/` and code:apps/docs/src/pages/_root.css against
code:apps/docs/src/components/diagram-kit.tsx#CardShell:

- **V1 — Concrete cause → effect, never abstract motion (`0–2`):** Every card must prove *why* the feature matters
  within 3 seconds using real domain data (Bank by default, or the page's single domain), never generic counters,
  abstract placeholder labels, or motion alone:
  - Distinct causes (e.g., queue eviction vs. in-flight cancellation) must look distinct rather than sharing one badge.
  - Wire pulse direction must match the caption (outbound request vs. returning reply).
  - Timer and stream cards must show live progression on concrete inputs rather than static snapshots or single
    one-shot values.
- **V2 — Zero clipped code lines or visual overlaps (`0–2`):**
  - Bottom `fs-card-code` lines (`<= 2` lines) stay `<= 72` chars so desktop cards never truncate horizontally behind
    hidden scrollbars.
  - Zero overlapping text, moving dots, badges, or wires across desktop and mobile (`< 748px`) viewports: SVG labels
    clear borders cleanly, narrow state boxes hold badges and outcome marks without collision, and lane tracks never
    slice wrapped attempt pills.
- **V3 — Light paper and dark chalkboard interaction contrast (`0–2`):**
  - Text, borders, badges, and active boxes maintain `>= 4.5:1` contrast in both light paper and dark chalkboard modes.
  - Crisp `:hover`, `:active` (pressed displacement parity on action chips), `:disabled`, and `:focus-visible` styles:
    `:hover` must never mimic `:focus-visible`, and focus outlines stay clear around active boxes and floating controls.
- **V4 — Greyscale-readable marks (`0–2`):**
  - code:apps/docs/src/components/diagram-kit.tsx#OutcomeMark (`✓`, `✗`, `?`, `⊘`) stays clear without color
    (distinct glyphs, accessible labels on compact badges such as history, and distinct marks whenever two outcome
    causes are contrasted).
- **V5 — `prefers-reduced-motion` and SSR parity (`0–2`):**
  - Under `prefers-reduced-motion: reduce`, infinite dots and pulse rings stop, CSS disables transitions across *all*
    animated elements and controls, and JS bursts/timers settle cleanly without accelerating intervals.
  - Pre-hydration SSR markup matches initial hydrated text and geometry with zero layout jump or intermediate flash.

---

## 3. Page layout, typography, and chrome

- **L1 — Zero wrapped sidebar links at `240px` (`0–2`):** Every sidebar item in code:apps/docs/vocs.config.ts and
  code:apps/docs/scripts/reference.ts (`--vocs-spacing-sidebar: 240px`; group `<= 13`, guide `<= 19`, reference
  sub-page `<= 18` chars) renders on one clean line with active indicator dot aligned.
- **L2 — Right TOC visible at `scroll = 0` and clean line breaks (`0–2`):** Right outline (`240px`, `>= 1200px`) is
  visible at `scroll = 0` on every page; zero mid-word breaks on long API identifiers or Pitfall tokens.
- **L3 — Zero fixed overlay collisions (`0–2`):** Bottom-right fixed chrome never covers `Copy page for AI`, right TOC
  items, prose, `Copy code` buttons, or card/figure captions at desktop (`1280×800`) or narrower (`< 1200px`,
  `< 748px`) viewports.
- **L4 — Editorial rhythm and crisp 1px dividers (`0–2`):** Uncrowded vertical spacing across headings, cards, and
  tables (code:apps/docs/src/pages/_root.css), crisp `1px solid var(--fs-rule)` / `--fs-rule-strong` hairlines with
  zero double borders, and uniform `---` section breaks on `/reference/*`.
- **L5 — Native Vocs directives and zero prose escape leaks (`0–2`):**
  - Guides use native `:::code-group`, `::::steps`, `:::file-tree`, `:::terminal` (shell commands) + collapsed
    `<details>` outputs, and one uniform `## Pitfalls` `:::warning` convention across all guides (either titled
    `:::warning[Title]` or `### Heading` + `:::warning`, never mixing both).
  - Zero escaped `\{`, `\}`, or `\<` leaks in built pages or Markdown output (backtick JSX-sensitive tokens; verify
    code:apps/docs/scripts/site.ts#mdxSafe).

---

## 4. API reference micro-quality (zero-signature policy) [decided: user 2026-12-04]

- **R1 — Zero TypeScript signatures (`react.dev/reference/react` anatomy) (`0–2`):**
  Zero `**Signature**` blocks or TypeScript declaration walls (`declare function`, `export type`,
  `<details><summary>Full TypeScript signature</summary>`) anywhere in API Reference (`/reference/*`). Replace
  signatures entirely with **hand-written titled examples** (with inline field comments) and **checker-derived contract
  sections** in this order [decided: user 2026-12-05]: Summary (one to three sentences) → `**When to use**` →
  `**Example — <Title>**` → one anchored section per parameter, option or field → `**Returns**` / `**Variants**` →
  `**Details**` → `**Gotchas**` → `**See**`, styled via code:apps/docs/vocs.config.ts#EYEBROW_RE. When to use names
  the situation and the alternative, never a file name; `**Returns**` appears only under
  @proposal.docs-book section 5's rule.
- **R2 — Titled, runnable `ts twoslash` `@example` blocks in doc comments (`0–2`):**
  Every primary export and `Flow.*` / `Feed.*` / `Story.*` / `Fake.*` member has at least one hand-written, titled
  `@example <Title>` block in the exported symbol's doc comment (`packages/flow-state-v3/src/`), importing only from
  public routes (`flow-state`, `flow-state/react`, …), runnable on its own, and `<= 20` lines.
  code:apps/docs/scripts/reference.ts emits each as a `ts twoslash` fence rendered as `**Example — <Title>**` and
  Vocs type-checks it at docs build (`nub run docs:build` fails on any type error). Zero untitled `**Example**` stubs,
  zero code examples buried inside `**Details**`, and parent examples render *before* child `####` members (never
  misattributed onto a child member).
- **R3 — Checker-derived field lists and zero JSDoc drift (`0–2`):**
  `**Parameters**`, `**Options**`, and `**Fields**` (alongside `**Returns**` and `**Variants**`) are generated
  directly from the TypeScript checker's properties against `packages/flow-state-v3/src/`. Conditional types emit one
  field list per variant (per concurrency lane for `WriteRow`). Doc comments may describe a field or option — and every
  public option property and record field requires a doc comment first so lists never render bare names — but doc
  comments may never add or rename a field: the build fails on any name not on the real type. Enforce accurate
  `guideLink` routes and `<= 18`-char sidebar titles.
- **R4 — Anchorable namespace/type entries and clean `{@link}` resolution (`0–2`):**
  Render individual `####` anchorable entries (with clean `#slug` anchors and TOC entries) for `Flow.*`
  (`Flow.initial`, `Flow.input`, `Flow.private`, `Flow.uncertain`, `Flow.context`, `Flow.state`, `Flow.exit`,
  `Flow.callback`, `Flow.guard`, `Flow.optional`, `Flow.entry`, `Flow.ignore`, `Flow.NotSent`, `Flow.Unknown`) and
  `Feed.*` (`Feed.live`, `Feed.ping`, `Feed.down`, `Feed.more`, `Feed.done`, `Feed.gone`, `Feed.callback`,
  `Feed.multiplex`, plus types), as well as `Story.*` and `Fake.*`. Eliminate value/type slug collisions and fail doc
  generation on unresolved `{@link}` tags.

---

## 5. Reusable micro-review runbook

Run this protocol on any single page or the full site (every authored guide, generated reference page, and interactive
illustration):

1. **Phase A — 4 parallel Hydrogen (`flash`) read-only micro-angles:** Launch simultaneously (`file:line` findings +
   `P0`/`P1`/`P2` severity; zero edits, zero gate runs; Lead verifies every finding directly):
   - **Angle 1 — Code Equivalence & Modeling:** checks `M1–M6` against `packages/flow-state-v3/src/`.
   - **Angle 2 — Illustration Cause-Effect & Motion:** checks `V1–V5` across `apps/docs/src/components/` +
     `_root.css`.
   - **Angle 3 — Layout, Typography & Chrome:** checks `L1–L5` across `vocs.config.ts`, `_root.css`, `_slots.tsx`,
     and MDX.
   - **Angle 4 — API Reference & Hygiene:** checks `R1–R4` across `scripts/reference.ts`, `reference/*.md`, and
     JSDoc.
2. **Phase B — 1 live Browser (`flash`) pixel sweep at `1280×800` (light + dark):** Serve docs locally
   (`nub run --filter @flow-state/docs dev`, `http://127.0.0.1:5173`) and inspect via headless Chrome / browser
   automation in **light paper** and **dark chalkboard** at `1280×800`, plus a `< 748px` mobile spot-check on card
   pages:
   - At `scroll = 0`: verify zero sidebar wrap, right TOC visible, zero fixed overlay collision with `Copy page for AI`
     or headings.
   - Scroll cards and reference sections: verify zero bottom code clipping, crisp `1px` dividers, `:hover` vs
     `:focus-visible` contrast, and zero `\{` / `\}` prose leaks.
   - Execute each card's 1 gesture + `Reset`, verifying 3-second cause-effect clarity and
     `prefers-reduced-motion: reduce`.
3. **Phase C — Lead verification and defect ledger:** Log every verified defect as
   `Severity (P0/P1/P2) · Check ID · Target (file:line or route + theme/viewport/state) · Defect · Minimal Fix`
   (attaching screenshot evidence for Phase B visual findings).
   - **Ship gate:** `0` `P0`, `0` `P1`, and zero `0`-scored checks across `M1–M6`, `V1–V5`, `L1–L5`, `R1–R4`,
     and Phase B.
