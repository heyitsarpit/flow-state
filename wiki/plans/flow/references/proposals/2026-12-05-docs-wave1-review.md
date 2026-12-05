---
proposal docs-wave1-review
status accepted user 2026-12-05
    proposed agent reviewer 2026-12-05
description Wave 1 fails review: the Bank module is not canonical yet, and 30 verified P1s remain; sets the fix round's rules.
---
# Docs Wave 1 review (2026-12-05)

**Bottom line:** Wave 1 does not pass. Its gates are green, but its goal is not met: `apps/docs/examples/` holds 29
Deposit-like definitions, and no page includes the canonical machine in `examples/bank/parts/deposit.ts`. The fix
round below (Wave 1b) runs before Wave 2. Reviewed against @page.docs-micro-rubric section 1 and the live site at
`1280x800`, light and dark. Findings were verified by the reviewer; `file:line` is at commit `122d94f57`.

## 1. Rules for the fix round

**Canonical vocabulary** [decided: agent reviewer 2026-12-05]. Why: one teaching domain only helps if every page
speaks it; a page may still need a smaller machine than the full Deposit. Reverse: if a guide cannot teach its idea
in the canonical names, it uses a non-Bank domain and says so in one line.

1. `examples/bank/` is the only home of the Bank domain's definitions (`Deposit`, `deposit`, `accountBalance`,
   `balanceFeed`, `BankApi`, errors, Fakes, Stories). Guides import them; they never redefine them.
2. A guide may show a smaller teaching machine when the full `Deposit` would bury its idea. It then:
   - uses only the canonical names (states `OPEN`, `DONE`, `REFUSED`, `CHECKING`; events `Send`, `Dismiss`, `Retry`,
     `Reset`, …) and adds only names its concept needs;
   - is the only Deposit shape on that page (`index.mdx` shows three today);
   - closes every loop on the page (M5) and handles every ending (M2): no `NotSent: {}`, `Unsure: {}`,
     `Cancelled: {}`, `Failed: {}` catch-alls.
3. Every name an included region uses is defined in that region, in another region on the same page, or linked.
4. No test plumbing in a region a reader sees: `act`, `assert`, `querySelector`, `throw new Error("Expected …")`,
   tautological checks. Keep proof code in the proof file, outside regions.
5. Each memory field shown is written and read on the page. Each rule or invariant can fail.
6. The numbered trees (`examples/01-start/` … `examples/10-errors/`) are no longer included by guides; a page's
   collapsed full example is its own proof file. Their `// Prose: TBD` stubs are deleted.

## 2. Findings

**Canonical module** (`examples/bank/`)

- `deposit.ts`: `Theme` context (`mode`, `isDark`) inside `Deposit` mixes the Context lesson into every page.
  Move it to the Context guide's own consumer.
- `deposit.ts:201`: `NoBalanceWithoutSending` holds by construction; replace it with a rule that can fail.
- `deposit.ts:91`: the guard-only `NotSent` branch reads as dead code; name the guard (`alreadySending`).
- `views.tsx:66`: `DepositButton` renders a bare `<p>` in `CHECKING` and nothing for `REFUSED`; no exit (M5).
  `DepositPanel` duplicates its selectors and shows two buttons that send the same `Send`.
- `views.tsx:135`: the proof finds the preset by DOM order (`"$5"` also matches `Deposit $5`).
- `stories.ts:68,77,84`: three Stories have no region; `views.tsx` `row-status`, `deposit-panel`, `bank-view` and
  `fragments.ts` `retry-cooldown`, `api.ts` `balance-feed` are included by no page.
- `index.mdx:28,119` includes `deposit-button` twice.

**Start and Machines**

- `start-here.tsx:114,163`: `NotSent: {}` swallows every reason; `:136,154,188` `REFUSED` / `CHECKING` have no exit.
- `start-here.tsx:83`: `IntroDeposit` uses `Review` / `Confirm`, a fourth vocabulary; `lastCents` is never used.
- `getting-started.tsx:174`: `REFUSED` has no Dismiss in the UI; the `CHECKING` button sends `Dismiss`; `Retry`
  unreachable.
- `thinking-in-states.tsx:146`: the After form traps the user in `REFUSED` and `CHECKING`.
- `thinking-in-states.tsx:128`, `start-here.tsx:125`: `// [!code hl]` on closing tokens.
- `guards.tsx:114`: `VERIFYING` never forwards `Sent` / `Submit` / `Cancel` to `VerifyCode`; `:65` `frozen` never
  set, so `AccountFrozen` is unreachable. `guards.mdx:98` prose says `> 50_000`, code says `<= 50_000`.
- `schedules.tsx:102`: `CheckStatus: S.CHECKING` re-reads nothing; `Settled` is never sent. `:15,27` prose promises
  a user event that does not exist. `:136` the poll fires into a no-op.
- `states-and-events.ts:27,29`: `plays`, `streamKey` unused. `effect-basics.ts:19` `Balance` unused; `:129` `DONE`
  has no exit.

**Network**

- `writes.mdx:37,59`, `streams.mdx:34,48`, `reads.mdx:35,55`: After is a bare definition or machine against a
  React Before (M1); `reads` drops the `account` prop and the loading state.
- `writes.mdx:103`: prose cites `rowStatus` with no code shown; `:117,137` cite `memory.lastAttempt` that does not
  exist.
- `reads.tsx:100`: a `"reject"` write with no `notSent`; `:98` `NoResponse.why` dropped. `streams.ts:93` same for
  `MarketDown.why`.
- `streams.ts:132`: `fills` is never subscribed, so the `missed` recovery the page promises never runs.
- `domains.ts:194`: `Unsure: {}` and `Cancelled: {}` / `Failed: {}` on the root; `cancel` has no `notSent` and no
  idle guard.

**Apps and Production**

- `context.ts:27`: turning dark mode on submits a deposit. Rewrite the example around a reaction that makes sense.
- `context.ts:11,37,68`, `privacy.ts:41`: `LOCKED` / `ENTERED` are dead ends.
- `react.tsx:62,119`: `COOLING` waits on `Cooled`, which nothing sends; `deadlineMs={0}`; Before and After differ.
- `react.tsx:44`: "mount one runtime" never mounts `<FlowProvider>`. `:189` test plumbing in a shown region;
  `:130` theme wiring on the React page.
- `ssr.tsx:86`: top-level `await` inside the shown region.
- `persistence.ts:53`: `scope: "user-42"` and `captureMs: 0` in the production setup; `:68` sign-out disposes a
  fresh test runtime; `:155` hand-rolled store contract instead of `storeContract(...)`.
- `privacy.ts:25`: CVV stored as plain `String`; `privacy.ts:52`, `cli.ts:9`: committed `digestKey` literals
  (read `process.env.FLOW_DIGEST_KEY`).
- `errors.ts:8`: `@ts-expect-error` on a hard-coded body; `:41` result discarded and "+ cause" never printed.
- `app-and-runtime.ts:58`: `Unsure` drops `why`; `app-and-runtime.mdx:60` misdescribes `freeGrace`.

**Testing**

- `index.mdx:180` and `cli.mdx:135` show different outputs for the same Story (`1 issue` on a pass; a `Bank/Theme`
  line). Regenerate both from one real run.
- `cli.mdx:168` JSON shows `"steps": []` beside `4 steps`; `cli.mdx:45` names `heldDeposit`, which does not exist.
- `presentations.tsx:40`: `StartsOff` can never fail; the page uses a `Switch`, not Bank.
- `stories-and-fakes.mdx:130`: catch-up pages on a `"latest"` stream, which the contract rejects.
- `testing.mdx:58`: `bankRules` is defined nowhere.

**Chrome and look** (live check)

- The `grid page · figures · off` design toggle (`src/components/theme-lab.tsx`, mounted in `_slots.tsx`) ships to
  readers and sits over the TOC column. Keep it in dev only; the shipped default stays `page`.
- Dark mode: the page grid shows through prose at full strength; dim it under text.
- The hero card's code line names `notSent: E.Busy`; the Bank module calls it `E.NotSent`.
- `apps/docs/scripts/remark-include.test.ts` now imports `afterEach` from `vitest` beside `vite-plus/test`; clean up
  without a second runner import.
- `ProofFailed` is declared in three guide files; declare it once.

## 3. Re-review of Wave 1b (Wave 1c)

**Bottom line:** Wave 1b cleared about 60 findings; about 25 remain, from four causes. Fix the causes, not the lines.

**Structural decisions** [decided: agent reviewer 2026-12-05]. Why: the open items repeat one pattern per page, and
per-page includes would bloat every guide. Reverse: if the Bank page reads as a wall, fall back to per-page includes.

1. **One Bank example page** (`/bank`, under Start Here) shows the whole `examples/bank/` module by region, with an
   anchor per region. Every code block that uses a Bank name is titled with its file (` ```ts [bank/deposit.ts] `) and
   links there. This satisfies rule 3 for Bank names; guide-local names still need a region on the page.
2. **Before/After** follows the user's rule: Before is a fair, idiomatic React component (TanStack Query for network
   work, `useEffect` for timers, sockets and props), After is the same component in Flow (same props, endpoint, UI
   states, buttons), then two or three bullets naming the bug the Before keeps and the After line that removes it.
3. **Writes order:** endings first (send a write, its four endings, the lost reply), then row status, then lanes,
   then retry, idempotency and cancel (@proposal.docs-illustrations section 5).
4. **Not-open Send:** delete the root `Send: deny("NotOpen")`; a denial falls through to outer levels
   (code:packages/flow-state-v3/src/core/walk-route.ts#choose), so it adds `NotOpen` to every OPEN denial. Deny
   per state (`VERIFYING`, `DONE`, `REFUSED`, `CHECKING`) instead.

**Open items**

- `bank/parts/deposit.ts:38,54,60`: `Unsure` and `Offline` drop `NoResponse.why`.
- `bank/parts/deposit.ts:202` `ResetReturnsToOpen`, `guides/rules.ts:32` `FailuresNeverNegative`,
  `SucceedClearsFailures`: cannot fail; replace with laws an edit could break.
- `bank/parts/fragments.ts:10,23` `Debounce.value`, `guides/schedules.tsx:25,59` `balanceCents` / `stale`: unused.
- `thinking-in-states.mdx:27` "six modes" (five top-level states).
- `index.mdx:15` Before is hooks only. `writes.mdx:37` Before is `fetch` without the lost-reply UI. `reads.mdx:62`
  Before is `useEffect` + `fetch`, not `useQuery`; the Reads prose doesn't name the stale-response race.
- `guides/reads.tsx:51,127`: `account` never reaches the subscription (`Switch` never sent); `:23,42` drops
  `Declined.code`.
- `guides/writes.ts:19-96`: `Guide/trackedDeposit` duplicates the Bank `deposit` and is unused; `DepositNotice` is a
  second Deposit shape on Writes, and its names are in no shown region.
- `guides/streams.tsx:249` (`streams.mdx:134`): prose describes `acquireRelease`, `emit.to`, `emit.fail`; code calls
  `emit.live` only. The intro says the Before leaks sockets; it closes them (its real gaps: no backoff, one socket per
  view).
- `guides/domains.tsx:189` `// [!code hl]` on an empty comment; `:209-218` cancel endings on the root `on`.
- `guides/presentations.tsx:14` `// [!code hl]` on a closing paren.
- `guides/persistence.ts:80` sign-out still disposes a fresh test runtime; `:165` `describe` / `it` come from an
  unshown runner; `:50,77,87` and `guides/privacy.ts:67-80` names outside any shown region; `privacy.mdx:43` prose
  says Pay reads every field (only `cvvDraft`).
- `guides/context.ts:51` Print is refused unless dark and flips the app theme; `:21` `mode` unused;
  `context.mdx:24,42` Theme shown twice. `reads.mdx:62,124` balance badge included twice.
- `bank/parts/views.tsx:40` stray `// → "$5" → …` comment; `bank/parts/api.ts:40,50` lint directives inside the
  shown `live` region; `guides/errors.ts:41` `formatForLog` shown, never called; `guides/parts/verify-panel.ts:3`
  dead-end lazy target.
- `inspection.mdx:18,40` says `inspect(app)` "skips" inline guards; it rejects with `TypeFactsUnavailable`.
- `cli.mdx:13` the `--issues` view lists an unknown-ending step the JSON counts as 0 issues; `:144` vs `:197` actor
  key spelled two ways without a note.
- Dark mode: linked inline code in prose (`Schema`, `Effect`, `Context.Service` on `/network/writes`) is nearly
  invisible; check the new dimming backgrounds in `_root.css`.
- Package gap for its own proposal, not this round: `inspect(app)` rejects machines with inline guards.

**Rejected in Wave 1c** [decided: agent builder 2026-12-05]. Why: each is already true or intended. Reverse: reopen if a
reviewer shows the shown text still has it.

- `bank/parts/api.ts:40,50` lint directives: the include plugin already hides `FLOW_STATE_ALLOW_*` comment lines.
- `persistence.ts:165` `describe` / `it`: kept as a shown import comment; the runner shim stays outside regions.
- `context.ts` Print flips the theme: renamed `UseLight`; changing the parent's theme is the example's point.
