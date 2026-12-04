---
proposal docs-opus-handoff
status superseded agent docs-lead 2026-12-04 [@proposal.docs-polish-plan]
    proposed 2026-12-04
description Opus handoff brief: language-style framing, zero-signature reference, and links to the 3 audits and rubric.
---
# Docs polish handoff for Opus (2026-12-04)

**Goal:** Review the four files below and produce a tight, actionable polish plan before we edit `apps/docs/` again.

## Files to read

1. **Micro-review rubric:** `wiki/plans/flow/references/pages/docs-micro-rubric.md` (standing quality gate; includes
   the zero-signature Reference decision `[decided: user 2026-12-04]`).
2. **Patterns, conventions & missing-APIs survey:**
   `wiki/plans/flow/references/proposals/2026-12-04-docs-patterns-and-gaps-survey.md` (mines `fixtures/`, all 13
   `wiki/conventions/` files, `src/` modifiers, and Hydrogen opinions).
3. **Common React UI patterns map:**
   `wiki/plans/flow/references/proposals/2026-12-04-react-ui-patterns-map.md` (22 everyday React UI patterns mapped
   to idiomatic Flow State, runtime traps, and 4 proposed Cookbook recipes).
4. **Micro-level audit & zero-signature Reference spec:**
   `wiki/plans/flow/references/proposals/2026-12-04-docs-micro-audit.md` (prioritized `P0`/`P1`/`P2` defect ledger
   across all 40 live pages + zero-signature Reference mockups).

## Core framing shift (the user, 2026-12-04)

Flow State is **not** a normal JS library of standalone functions — it is closer to an **embedded programming
language, compiler, and toolchain** inside TypeScript (like Rust's ownership, exhaustiveness, traits, and `cargo` /
`rustc --explain`). We are **not** writing a huge book, because Flow State is compact; what changes is *how* we teach:

1. **Teach complete working loops, not isolated APIs:** Flow's primitives are built to work hand-in-hand. Guides must
   show cohesive vertical slices (e.g., `Deposit` + `WriteRow.pending` vs. states + `CHECKING` reconciliation +
   `<DepositForm />`), so Before/After `:::code-group` comparisons are apples-to-apples and never leave `CHECKING: {}`
   as a dead end.
2. **Lead with the ~5 language laws, not an API tour:** Draw directly from `wiki/conventions/` (`where-a-value-lives`,
   `interaction-state`, `controlled-values`, `what-an-ending-knows`, `view-commands`): (a) State vs. Data (`WriteRow`
   status vs. machine states), (b) Events in → `updateMemory` → Actions/Activities out, (c) Honest Endings
   (exhaustiveness on `unknown`/`notSent`), (d) Ownership & Lifetimes (`actorRef` vs. local `useActor`, state-bound
   timers/streams), and (e) Static Verification (`flow check` + inert Stories).
3. **Add a tight *Patterns* section (Flow by Example):** Use 4–6 short runnable recipes (forms & drafts, typeahead,
   optimistic mutations, confirm modals/emits, per-row `useActor` lists, session expiry) to show how primitives combine
   on real React UIs without bloating individual guides.
4. **Zero TypeScript signatures anywhere in API Reference:** Because Flow's builders are large declarative specs, drop
   all raw/concise TS signatures and stick to **annotated working examples + inline field comments / field-by-field
   sections** (`react.dev/reference/react` style), with individual anchorable entries for `Flow.*` and `Feed.*`
   modifiers.
5. **Diagrams:** Current interactive cards need better self-explanatory clarity (e.g., `SchedulesBarCard` 300ms bar
   doesn't explain `restartOn`); log defects for now and defer major visual redesigns unless a 1-line fix makes a card
   click immediately.

## What we want from Opus

1. **Approve or tighten** `docs-micro-rubric.md` (especially the zero-signature Reference format and `WriteRow` vs.
   machine-state rule).
2. **Decide the minimal structural adjustments** needed to reflect the language-style framing (e.g., where the 5 laws
   live, which 4–6 *Patterns* recipes to add, which `wiki/conventions/` pages to update/create).
3. **Prioritize the execution wave** from `2026-12-04-docs-micro-audit.md` (`P0` correctness/UX fixes, zero-signature
   `reference.ts` rebuild, Before/After equivalence + `WriteRow` fixes, and Patterns recipes).
