---
proposal docs-polish-handoff
status superseded user 2026-12-05 [@proposal.docs-polish-plan]
    proposed agent coordinator 2026-12-04
description Session checkpoint handoff after Pre-wave, Wave 0, and Wave 1 implementation (paused at 2% weekly quota).
---
# Docs polish handoff (2026-12-04)

**Bottom line:** Pre-wave (`f85f6c36e`) and Wave 0 (`e4040705f`) are complete, reviewed, and committed on
`flow-rewrite`. Wave 1's implementation is checkpoint-committed right behind this note: canonical `Bank/Deposit`
(Option A), `remark-include.ts`, and all 25 guides migrated to `// [!include]` are on disk, `vp test run apps/docs`
passes (`84/84`), and `nub run docs:build` passes cleanly. Resume at Wave 1 close-out (3 tiny `effect-tsgo` warnings +
independent review), then run Waves 2–4 from @proposal.docs-polish-plan.

## 1. Completed & committed

- **`f85f6c36e` (Pre-wave):** folded all 5 rubric changes into @page.docs-micro-rubric (M2 rewrite, M5 closed loops,
  M6 `// [!include]`, R3 checker-derived fields, dropped file/line instances), updated @page.docs-site-plan (5 laws,
  6 `Patterns` pages, Twoslash zero-signature Reference), and marked @proposal.docs-opus-handoff `superseded`.
- **`e4040705f` (Wave 0):** fixed guide API bugs, draft leaks, misplaced `// [!code hl]`, package doc comments
  (`Flow.Unknown`, `BodyTokens`, `inspect.ts`, unbuilt `Story` trap doors), chrome P0s (L3 `_root.css` gutter/overflow,
  V5 `PersistenceTabsCard` hydration flash, V2 card code lines `<= 72` chars), and stale `wiki/conventions/` `Status`
  sections. Verified by independent `docs-review-lead` + live browser check at `1280x800` and `1024x768`.
- **Wave 1 checkpoint (this commit):**
  - Added `apps/docs/scripts/remark-include.ts` (+ unit tests) wired into `apps/docs/vocs.config.ts` so
    `// [!include ...]` expands in both HTML and `.md` / `/llms-full.txt`.
  - Upgraded `apps/docs/examples/bank/` to approved Option A (`SENDING` dropped, `rowStatus` + `O.deposit.idle`,
    `NotSent` absorbing `"Rejected"`, closed `CHECKING` loop with 3s `recheck` + `CheckBalance` + idempotent `Retry`
    forwarding `attempt.id` + `Dismiss`/`Reset`), plus `parts/views.tsx`, `parts/stories.ts`, and `prove/bank.test.ts`.
  - Added checked proof files under `apps/docs/examples/guides/` and migrated all 25 guides under
    `apps/docs/src/pages/` to `// [!include ...]`.

## 2. Exact resume steps (in order)

1. **Finish Wave 1 (small):**
   - Fix `effect-tsgo` `globalErrorInEffectCatch` / `globalErrorInEffectFailure` warnings in
     `apps/docs/examples/guides/{inspection.ts,privacy.ts,testing.tsx}` (use a tagged error instead of `new Error(...)`
     inside `Effect.tryPromise`).
   - Run `nub run check`, `nub run docs:build`, `nub exec vp test run apps/docs`, and confirm
     `! rg -n '\[!include' apps/docs/dist/client/llms-full.txt`.
   - Run independent `docs-review-lead` (`pro` + 4 `flash` sidecars) on Wave 1, fix any blockers, and commit Wave 1
     clean-up.
2. **Wave 2 — Zero-signature Reference + Vocs Twoslash:**
   - Spike `ts twoslash` in `apps/docs` first to verify `flow-state*` alias resolution and build time (per
     @proposal.docs-polish-plan Section 5).
   - Add doc comments on public option properties & record fields + titled `@example <Title>` blocks (public routes,
     `<= 20` lines) on every primary export and `Flow.*`/`Feed.*`/`Story.*`/`Fake.*` member in
     `packages/flow-state-v3/src/`.
   - Rebuild `apps/docs/scripts/reference.ts` to drop `CONCISE_SIGNATURES`, `summarizeLargeSignature`, and
     `renderSignatureSection`; emit checker-derived `**Parameters**`/`**Options**`/`**Fields**` (per-variant for
     `WriteRow`) + `ts twoslash` fences + individual namespace member anchors.
   - Review via `docs-review-lead`, verify all gates, commit.
3. **Wave 3 — Five Laws + 6 `Patterns` pages + `forms-and-drafts`:**
   - Write `wiki/conventions/forms-and-drafts.md` (form library owns field state; Flow owns submit, async checks,
     autosave, multi-step flow).
   - Rewrite `apps/docs/src/pages/thinking-in-states.mdx` as the 5-laws page (5-line shape per law, Flow forms included
     from proof files) and add the 5-law spine to `apps/docs/src/pages/index.mdx`.
   - Add the `Patterns` sidebar group after `Apps & React` with 6 single-recipe Bank pages (`Forms & Drafts`,
     `Typeahead`, `Optimistic Edits`, `Lists of Items`, `Confirm & Notify`, `Session Expiry`), each backed by one proof
     file under `apps/docs/examples/patterns/`.
   - Review via `docs-review-lead`, verify all gates, commit.
4. **Wave 4 — Cards, P2 polish & final audit:**
   - Apply one-line card clarity wins (e.g., `SchedulesBarCard`), clear P2 items from @proposal.docs-micro-audit,
     update proposal statuses (`wk check`), run final Browser visual audit (`1280x800` light + dark) + 2 blind Hydrogen
     interviews, verify all gates, commit.

## 3. Known baseline notes

- `nub run test:docs-packed` has a pre-existing failure on `examples/08-testing/03-rules-generated-runs-and-traces.ts`
  (`StoryFailed` exported type-only in `packages/flow-state-v3`). Track separately or check during Wave 2.
- User confirmed: keep going through Waves 1–4 without pausing between waves; delegate writing/reviewing to
  `docs-lead` (`pro`) + `docs-review-lead` (`pro`) with 4 parallel Hydrogen (`flash`) sidecars.
