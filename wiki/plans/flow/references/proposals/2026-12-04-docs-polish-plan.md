---
proposal docs-polish-plan
status accepted user 2026-12-04
    proposed 2026-12-04
description Answers @proposal.docs-opus-handoff: tightens the micro rubric, places the five laws and six Patterns pages, and orders the fix waves.
---
# Docs polish plan (2026-12-04)

**Bottom line:** fix trust first, then remove the cause of drift, then add the new teaching. Most of the 9 `P0` and
26 `P1` groups in @proposal.docs-micro-audit share two root causes. Guide snippets are hand-copied instead of included
from checked proof files, and the canonical `Deposit` machine never closes its loop. Fixing those two once clears more
defects than patching each line. The five laws go into `Thinking in States` and the spine of `/`, not into a new
page. Six single-recipe `Patterns` pages are added. No new `wiki/conventions/` pages are written until a Pattern needs
one. The user accepted the plan and answered its four questions (all A) on 2026-12-04.

Answers @proposal.docs-opus-handoff, reading @page.docs-micro-rubric, @proposal.docs-micro-audit,
@proposal.docs-patterns-and-gaps-survey and @proposal.react-ui-patterns-map.

## 1. The micro rubric: approve, with five changes

**Approve** [decided: user 2026-12-04]: the zero-signature Reference (R1–R4), the runbook and the ship gate
stand. The following changes tighten it.

1. **M2, state vs. row (rewrite).** The audit's rule flags any `SENDING: {}` that mirrors `WriteRow.pending`. Its
   direction is right: @convention.where-a-value-lives R5 puts a server-backed status in its operation rows, and the
   state-modeling skill lists "a server status mirrored as an actor state" as an anti-pattern. But an empty
   `SENDING` whose `Send` is accepted only in `READY` does change which events are legal, so "empty" is not the test.
   The fixtures show both honest forms: `transfers` keeps `SENDING` because it owns `Abort`, `sign-in` keeps `SAVING`
   because it owns the endings; `shop`, `number-input` and `session` have no such state and read rows through a
   `rowStatus` helper. Replace the rule with this test:
   - **Keep a state** when it owns something: a handler only legal there (`Abort`), a timer or activity, a distinct
     UI mode, or the landing for an `unknown` ending (`Flow.uncertain`). Its endings are handled on the state, not on
     the root `on`.
   - **Use the row** when the only difference is a spinner or a disabled button. Read
     `O.<op>.get(snapshot.operations, key)` through a status mapping (pending, uncertain, waiting), not bare
     `.pending`.
   - **Fail** an example that routes `notSent` to `Busy: S.SENDING` just to stay put. A `"Rejected"` second click is
     absorbed (the `reject` lane already refused it); only other `notSent` reasons need handling.
2. **New M5, closed loops.** Every state an example introduces has a way out shown on the same page. `CHECKING: {}`
   with no reconciliation (a re-read, `O.<op>.retry`, or a user choice) fails.
3. **New M6, single source.** Every code block in a guide is included from a checked proof file with Vocs'
   `// [!include file.ts:region]`; hand-written blocks are allowed only for "before" code and CLI output. This is the
   rule that stops the cross-snippet drift in audit `P0` 4–7, rather than fixing it once. Example of the drift:
   `index.mdx` defines `Deposit` twice with different states and events, and later blocks mix the two.
4. **R3, how fields are derived.** "Verified against the TypeScript AST" needs a stated method, because some public
   types are conditional (`WriteRow`'s fields depend on the lane). `**Fields**` and `**Options**` are generated from
   the checker's properties; a conditional type renders one field list per variant (per lane for `WriteRow`); a doc
   comment may describe a field but never add or rename one, and the build fails on any name that is not a real
   property. Today the builders' option properties carry no doc comments (`transaction` 0 of 10, `resource` 0 of
   7), and their options are inline literals inside generics, with `resource`'s `persist` as a union. So the
   zero-signature pages need a doc-comment pass on every public option property first; without it they would list
   bare names.
5. **Keep instances out of the standing rubric.** The rubric names today's offending files and lines (for example
   `index.mdx`, `ssr-hydrate-card.tsx` 107 chars). Those belong in the audit ledger; the rubric keeps the checks.

## 2. The language framing: smallest structural change

### 2.1 Where the five laws live

**Thinking in States becomes the laws page** [decided: user 2026-12-04]. Its title stays. `/` names the five
laws once, near the top, as the spine of the tour, each linking to its section. No new sidebar page.

Each law follows one shape, so the "language" framing is concrete rather than a metaphor:

```text
Law            one sentence
Bug it stops   the React bug, in 3–5 lines of "before" code
Flow form      ≤ 12 lines, included from a proof file
What enforces  the compile error, `flow check` code or rule that catches a violation (`flow explain <Code>`)
Where next     the guide that teaches it in depth
```

The laws, worded as rules a reader can apply:

1. **Control flow is state; quantities are data.** A value is a state when it changes which events are legal, scopes
   a timer or stream, or picks where an ending lands; a write's progress is a row, not a state (M2).
2. **A turn is one step: event in, memory updated, then work out.** `updateMemory` runs before `actions`, so stage
   what an action needs first.
3. **Every ending is handled.** Success, refusal, `notSent` and `unknown` each have a home; an `unknown` lands in a
   state marked `Flow.uncertain` (enforced by `UnknownNotUncertain`).
4. **One owner per lifetime.** Shared actors live by `actorRef`, component actors by `useActor`; timers and streams
   die with their state, but writes outlive it and their late endings need a place to land.
5. **The app is checked before it runs.** `flow check` reads the one graph, and Stories replay any path without a
   server.

### 2.2 Patterns: six recipe pages

**A `Patterns` sidebar group with six pages** [decided: user 2026-12-04], placed after `Apps & React`. Each
page is one complete loop: definition, machine, React component and a Story, all included from one proof file. Each
stays in the Bank domain, which fits all six without strain:

| Page (≤ 19 chars)  | Bank scenario                         | Primitives it combines                                 |
| ------------------ | ------------------------------------- | ------------------------------------------------------ |
| `Forms & Drafts`   | transfer form with a draft and submit | controlled input, `handle`, `transaction`, dirty check |
| `Typeahead`        | payee search                          | `restartOn` debounce, keyed `resource`, `{ when }`     |
| `Optimistic Edits` | rename an account                     | `optimistic`, rollback on refusal, row status          |
| `Lists of Items`   | dispute one transaction in a list     | per-row `useActor` vs `.each` vs row status            |
| `Confirm & Notify` | close-account confirm, then a toast   | `emits`, `useOnEmit`, view commands                    |
| `Session Expiry`   | re-auth without losing a draft        | `schedules`, `subroutine` exits, kept memory           |

The patterns map's four multi-pattern pages (`Overlays & Lists` and others) are rejected: each mixes unrelated loops
and breaks one idea per page. Its other mapped patterns stay as sections in the existing guides, where it placed
them.

### 2.3 `wiki/conventions/`

**Fix status, write no new pages yet** [decided: user 2026-12-04]. Update the five stale `Status` sections
that still call shipped APIs unbuilt. Write a new convention only when a Patterns page needs a rule no convention
holds; the one likely now is `forms-and-drafts` (question Q3 below). The survey's nine new conventions are mostly
restatements of material already in `.agents/skills/state-modeling/` or the guides.

## 3. Execution waves

Each wave ends with `nub run check`, `nub run docs:build` and `nub run test:docs-packed` green, and a micro-review of
the pages it touched.

1. **Wave 0: trust fixes (small, no design).**
   - Wrong v3 APIs in guides: `ensureActor` arity, keyed `idle` / `cancel` written as bare keys in prose, the
     `GuardOutcome` check that
     re-enables the button on `Unhandled` (use `!GuardOutcome.$is("Allowed")`), dropped `Declined { code }`
     payloads.
   - `// Prose: TBD` and other draft leaks; misplaced `// [!code hl]` lines.
   - Unbuilt trap doors: mark `Story.machine` `context` / `setContext` and `advance({ next: { key } })` as not built
     in their doc comments.
   - Doc comments: `Flow.Unknown` count, the stale `inspect` gotcha, `Flow.BodyTokens`.
   - Chrome `P0`s: the bottom-right overlay (L3), the persistence card's hydration flash (V5), card code lines over
     72 chars (V2).
   - The five stale convention `Status` sections.
2. **Wave 1: one canonical Bank module with a closed loop.** Build `apps/docs/examples/bank/` with regions, apply M2
   and M5 to `Deposit` once (including how `CHECKING` resolves), and switch every guide block to includes (M6). This
   retires audit `P0` 7 and the `P1` M1–M3 groups in one pass instead of eight.
3. **Wave 2: zero-signature Reference.** First write doc comments on every public option property and record field
   (in `packages/flow-state-v3`, so the package's lint and style rules apply). Then rebuild
   `apps/docs/scripts/reference.ts` per the audit's spec and the R3 method above. Deleting `CONCISE_SIGNATURES`,
   `summarizeLargeSignature` and `renderSignatureSection` retires audit `P0` 8–9 and R1–R4.
4. **Wave 3: the laws and the Patterns.** Rewrite `Thinking in States` as the laws page, add the five-law spine to `/`,
   then write the six Patterns pages.
5. **Wave 4: cards and polish.** Log card defects (V1, V3, V4) and fix only one-line wins, as the handoff asks; then
   the `P2` list.

**Package gaps the surveys found go to their own proposals, not the docs waves:** a public second-tab signal, a
prop-default helper, a way to reach `unsettledWrites()` under `<FlowProvider setup>`, and the unbuilt `Story` paths.

## 4. Decisions

- **M2 rubric rule** [decided: user 2026-12-04]: the "does the state own something" test in section 1.
- **Patterns** [decided: user 2026-12-04]: six single-recipe pages in Bank, as in section 2.2.
- **Forms stance** [decided: user 2026-12-04]: a form library (React Hook Form, TanStack Form) owns field-level
  state; Flow owns submit, async checks, autosave and multi-step flow. Written as the `forms-and-drafts` convention.
- **Snippet source** [decided: user 2026-12-04]: every guide block is included from a proof file (M6).

## 5. Reference examples live in the source

**Hand-written examples replace signatures** [decided: user 2026-12-04]: each Reference entry teaches through
hand-written, titled examples instead of TypeScript signatures. `**Parameters**`, `**Options**` and `**Fields**` lists
are still generated from the types and their doc comments (section 1, R3), so they cannot drift.

**Examples are `@example` blocks in the doc comments, type-checked at build** [decided: agent lead 2026-12-04].
Why: the example lives beside the API it describes, shows in editor hover and in the source an agent reads, and the
type check removes drift; separate proof files would be checked too, but they sit apart from the API, are invisible in
hover, and need a naming link the package cannot reference. Reverse: if writing code inside comments proves too slow,
move examples into `apps/docs/examples/reference/` files included by region, keeping the same check.

- Each example sits in the exported symbol's doc comment as `@example <Title>`, in the Effect doc-comment shape the
  package already uses. It imports only from public routes (`flow-state`, `flow-state/react`, …), runs on its own,
  and stays within 20 lines.
- The check uses Vocs' built-in Twoslash, which the docs already ship but never turn on (no `twoslash` fence
  exists). `apps/docs/scripts/reference.ts` already parses `@example` blocks; it emits each one as a `ts twoslash`
  fence, and Vocs type-checks it at docs build and fails on an error (`throws` defaults to true). Readers also get
  type hovers on every identifier, which gives back what dropping signatures takes away. No custom checker is built.
- Spike first: Twoslash must resolve the `flow-state*` imports the docs `tsconfig.json` maps, and build time must
  stay acceptable across a few hundred examples (Vocs offers a check-only mode if rendering is slow).
- A rule checks that every primary export and `Flow.*` / `Feed.*` / `Story.*` / `Fake.*` member has at least one
  titled example (R2).
- Cost: code inside a comment gets no editor checking while it is written; the docs build is the check.
