---
proposal docs-micro-audit
status superseded user 2026-12-05 [@proposal.docs-polish-plan]
    proposed 2026-12-04
description Micro-level audit ledger (P0/P1/P2) across docs guides, visuals, layout, and zero-signature API reference.
---
# Docs micro-level audit & zero-signature reference spec

**Bottom line:** consolidated micro-review across all 25 guides (`apps/docs/src/pages/**/*.mdx`), 15 generated
reference pages (`apps/docs/generated/reference/*.md`), 9 interactive cards + 3 diagrams (`apps/docs/src/components/`),
and Vocs/CSS chrome (`_root.css`, `vocs.config.ts`, `scripts/reference.ts`), audited by 4 parallel Hydrogen (`flash`)
sidecars and verified against `packages/flow-state-v3/src/`. Found **9 `P0` blockers** and **26 `P1` defect groups**,
plus the exact **zero-signature API Reference spec** implementing `@page.docs-micro-rubric#4`
(`[decided: user 2026-12-04]`).

---

## 1. Prioritized defect ledger (`P0` / `P1` / `P2`)

### `P0` blockers (broken v3 APIs, fabricated reference types, clipped/occluded UI, SSR mismatch)

1. **`P0 · L3` — Bottom-right fixed chrome collides with reading column & captions (`_root.css`):**
   - **Target:** `code:apps/docs/src/pages/_root.css#L459-L483`, `#L1993-L2005`, `#L2069-L2072`,
     `code:apps/docs/src/components/theme-lab.tsx`
   - **Defect:** `[data-v-ask-ai-container]` sits `right: 1.25rem; bottom: 1rem` with `button { width: 15rem }` =
     `276.25px` from right at `17px` root, overhanging the `240px` right outline (`_root.css:92`) by **`36.25px`** into
     `[data-v-content]` at `1200–1352px` (`1280×800`). At `< 1200px` and `< 748px`, `Ask AI` and `.fs-lab` float over
     prose, `.fs-card-caption`, `.fs-figure figcaption`, and `Copy code` buttons; mobile `.fs-lab` (`right: 0.65rem`)
     misaligns from `Ask AI` (`right: 1.25rem`).
   - **Fix:** Constrain `Ask AI` width inside `calc(var(--vocs-spacing-outline) - 2.5rem)` (`~200px`) on `>= 1200px`,
     give `.fs-lab` a `1px solid var(--fs-rule)` frame aligned with it, and collapse/dock both cleanly at `< 1200px`.

2. **`P0 · V5` — SSR vs. initial hydrated DOM mismatch & 3-state flash (`PersistenceTabsCard`):**
   - **Target:** `code:apps/docs/src/components/persistence-tabs-card.tsx#L72-L80`, `#L108-L109`, `#L237-L260`
   - **Defect:** Pre-hydration renders `TAB 1 · OWNER` (`Cart [tea] · Search "matcha"`), `STORE` (`saved [tea]`),
     `TAB 2` (`Cart [] · Search ""`). Initial hydrated render (`tab1Runtime === undefined`) flashes `TAB 1`
     (`booting...`), `STORE` (`saved []`), `TAB 2` (`SecondTabNoPersistence`), then switches to
     `Cart [] · no persistence`.
   - **Fix:** Hold SSR geometry/labels until both runtimes settle (`PersistenceStaticStage` overlay or matched initial
     props) with zero 3-pass layout jump.

3. **`P0 · V2` — Severely clipped `fs-card-code` lines (`>= 88` chars) behind 3px hidden scrollbar:**
   - **Target:** `code:apps/docs/src/components/ssr-hydrate-card.tsx#L38` (`107` chars), `#L43` (`95` chars);
     `code:apps/docs/src/components/schedules-bar-card.tsx#L26` (`90` chars);
     `code:apps/docs/src/components/streams-hub-card.tsx#L24` (`89` chars);
     `code:apps/docs/src/components/context-theme-card.tsx#L71` (`88` chars);
     `code:apps/docs/src/pages/_root.css#L278-L296`, `#L1378-L1395`
   - **Defect:** `.fs-card-code-line` sets `min-width: max-content; white-space: pre` inside `3px` invisible scrollbars,
     silently clipping right-hand tokens (`{ within: "1 second" }`, `</FlowProvider>`, `send: E.Settle`) on desktop.
   - **Fix:** Keep every `CardCodeLine` `<= 72` chars (concise focal lines matching the live gesture).

4. **`P0 · M3` — Wrong `ensureActor` arity & invalid `actorRef` on input-bearing machine:**
   - **Target:** `code:apps/docs/src/pages/machines/states-and-events.mdx#L141`, `#L150`
   - **Defect:** Line `150` calls `runtime.ensureActor(playerActor, { input: { trackId: "track-1" } })`.
     `code:packages/flow-state-v3/src/host/runtime.ts#L175` takes **1 argument** `(ref) => Actor<D>`. Input belongs on
     `actorRef(PlayerMachine, { trackId: "track-1" })` (`L141` instead passes `"main"` while `Player` declares
     `trackId: Flow.input(Schema.String)`).
   - **Fix:** Move `{ trackId: "track-1" }` to `actorRef(PlayerMachine, { trackId: "track-1" })` and call
     `runtime.ensureActor(playerActor)`.

5. **`P0 · M3` — Wrong `O.<op>.idle` / `O.<op>.cancel` shapes & missing `Outcome.unknown`:**
   - **Target:** `code:apps/docs/src/pages/network/writes.mdx#L207-L210`, `#L216`, `#L218`, `#L238`
   - **Defect:** Lines `216, 238` write `O.deposit.idle(key)` and `O.deposit.cancel(key)`, and line `218` says
     `pass { attempt }`; `code:packages/flow-state-v3/src/handle-types.ts#L49-L57`, `#L96-L99` require key-selector
     functions `idle((...) => key)` and `cancel((...) => key, { attempt: (...) => Attempt | null })`. Line `209` also
     drops `Outcome.unknown` even though `BankApi.deposit` (`#L115-L117`) fails with `Declined | NoResponse`.
   - **Fix:** Update all three handle examples/prose to selector functions and restore `Outcome.failure` /
     `Outcome.unknown` on line `209`.

6. **`P0 · M3` — Dropped `TaggedError` payload fields (`Declined { code }` -> `Refused: {}`):**
   - **Target:** `code:apps/docs/src/pages/thinking-in-states.mdx#L139`, `#L144`;
     `code:apps/docs/src/pages/machines/guards.mdx#L85`, `#L90`;
     `code:apps/docs/src/pages/network/writes.mdx#L81`, `#L86`
   - **Defect:** `Declined` carries `{ code: Schema.String }`, yet these three definitions strip it to `Refused: {}` and
     `failure: { Declined: E.Refused }` (contradicting full examples in the same guides).
   - **Fix:** Preserve `Refused: { code: Schema.String }` and `E.Refused.from((e) => ({ code: e.code }))`.

7. **`P0 · M3` — Broken cross-snippet definitions referencing missing states, events, or methods:**
   - **Target:** `code:apps/docs/src/pages/index.mdx#L118-L140`, `#L188-L199`, `#L284-L285`, `#L343`;
     `code:apps/docs/src/pages/network/reads.mdx#L118-L133`, `#L191-L192`;
     `code:apps/docs/src/pages/network/writes.mdx#L167-L184`;
     `code:apps/docs/src/pages/network/domains.mdx#L109-L121`, `#L147-L149`;
     `code:apps/docs/src/pages/apps/app-and-runtime.mdx#L32-L37`, `#L137-L138`;
     `code:apps/docs/src/pages/testing/stories-and-fakes.mdx#L41`, `#L232`, `#L282-L288`;
     `code:apps/docs/src/pages/production/ssr.mdx#L104`
   - **Defect:** Inline blocks mutate shapes silently mid-page: `index.mdx` uses nonexistent
     `S.SENDING`/`E.Send`/`E.AutoReset` on the `OPEN/DONE` definition (`L80`) and omits `balance`/`feed` on `BankFake`;
     `reads.mdx` omits `OFFLINE` state and `Deposited`/`SignOut` events; `writes.mdx:174-183` omits
     `SENDING`/`DONE`/`REFUSED`/`CHECKING` from `states`; `domains.mdx:147` binds `BankTransfers.outcomes({ cancel })`
     when `cancel` is on `TransferOps`; `app-and-runtime.mdx` sends `Send` to a `{ Freeze }` machine;
     `stories-and-fakes.mdx` passes `new Error("lost")`, nonexistent `autoReset` schedule, and undeclared `balanceFeed`;
     `ssr.mdx:104` sends nonexistent `SetBalance` to `events: {}`.
   - **Fix:** Align every section's inline `definition` / `machine` / `Fake` against one consistent checked module.

8. **`P0 · R1/R3` — Corrupted TS output from `summarizeLargeSignature` (`testing-stories` / `testing-property`):**
   - **Target:** `code:apps/docs/scripts/reference.ts#L2619-L2633`;
     `code:apps/docs/generated/reference/testing-stories.md#L534-L549` (`MachineStory`), `#L671-L682` (`Cut`),
     `#L1278-L1289` (`StreamWord`), `#L1392-L1403` (`WorldWord`);
     `code:apps/docs/generated/reference/testing-property.md#L1042-L1053` (`Horizon`)
   - **Defect:** Multi-line headers get duplicated inside their own bodies (`MachineStory` repeats `Names extends
     string...` twice), and nested objects/unions are sliced mid-brace leaving unclosed `{` / `(`.
   - **Fix:** Eliminated permanently by deleting `renderSignatureSection` & `summarizeLargeSignature` (Zero-Signature).

9. **`P0 · R3` — Fabricated / wrong-arity curated signatures in `scripts/reference.ts`:**
   - **Target:** `code:apps/docs/scripts/reference.ts#L2365-L2371` (`WriteRow` -> `core-dom.md:285-291`), `#L2357-L2364`
     (`FeedFailure` -> `core-dom.md:154-160`), `#L2528-L2535` (`verdictOf` -> `testing-property.md:950-957`)
   - **Defect:** Curated `CONCISE_SIGNATURES` emits fake `WriteRow._tag: "Idle" | ...` (source
     `code:packages/flow-state-v3/src/core/rows.ts#L166-L197` uses `pending`, `retryCount`, `uncertain`, `waiting`,
     `outstanding`), fake `FeedFailure` tags (`Unproven | Lost | Reset | Disconnected` vs. `Closed | Silent | Flapping |
     Defect | Interrupted`), and wrong 2-arg `verdictOf(run, options)` (source
     `code:packages/flow-state-v3/src/host/testing/verdict.ts#L699-L712` takes 3 args `(run, runRules, sw)`).
   - **Fix:** Delete `CONCISE_SIGNATURES` (`reference.ts:2036-2599`) and derive fields/options from the live TS AST.

---

### `P1` defects (non-equivalent Before/After, status anti-patterns, 3s visual & TOC/Vocs defects)

#### Code Equivalence & Modeling (`M1–M4`)
- **`P1 · M1` (6 non-equivalent `:::code-group` comparisons):**
  - `index.mdx:13-45` (`DepositForm` hooks vs. bare `definition`), `thinking-in-states.mdx:108-152` (full React `<form>`
    vs. bare `definition`), `network/writes.mdx:48-94` (React `DepositButton` vs. bare `definition`),
    `network/streams.mdx:46-82` (mounted React `QuoteBadge({ symbol })` vs. bare `OFFLINE` `TickerMachine`),
    `network/reads.mdx:47-81` (drops `{ account }` prop & `"..."` loading fallback, copies read into `memory`),
    `apps/react.mdx:189-221` (mutates signature `{ cooled }` -> `{ deadlineMs }`, adds countdown & `Ready` emit).
    Contrast `apps/react.mdx:57-101` (`PresetButton`), which achieves full React-to-React parity.
- **`P1 · M2` (8 empty `SENDING: {}` state anti-patterns duplicating `WriteRow.pending`):**
  - `getting-started.mdx:166-207, 434-478, 529-541`, `index.mdx:31-42, 251-268, 295-311`,
    `thinking-in-states.mdx:135-150, 250-282`, `effect-basics.mdx:215-258`, `machines/guards.mdx:25-35, 79, 99-116`,
    `network/writes.mdx:77-91, 167-184, 298-343`, `apps/app-and-runtime.mdx:242-274`,
    `testing/stories-and-fakes.mdx:108-135, 425-459`. All place outcomes/events on root `on`, leave `SENDING: {}` empty
    (zero local guards/timers/activities), and use `state === "SENDING"` to disable buttons instead of reading
    `O.<op>.get(snapshot.operations, key)?.pending` (`WriteRow`) or giving `SENDING` real constraints.
    (`stories-and-fakes.mdx:121-131` also pairs `Send`-only-in-`OPEN` with unreachable `Busy: S.SENDING`.)
- **`P1 · M3` (5 prose-vs-code mismatches):**
  - `thinking-in-states.mdx:154` cites `"OPEN"` below `["EDITING", "SENDING", ...]` (`L137`);
    `machines/schedules.mdx:39` cites `Reset` on `events: {}` (`L28`) and `RetryMachine` (`L67-L81`) lacks `on`
    handlers; `network/reads.mdx:213-218` puts `Loading...` in `onNone` while `O.balance.get` returns
    `Some(ReadRow.Pending)` rendering `$0`; `apps/context.mdx:33-37, 158` omits `LIGHT: {}` and `Choose`;
    `testing/testing.mdx:61-69` passes `Rule` objects to `ruleCoverage` (which tracks `.rules(...)` machine rules).
- **`P1 · M4` (8 bad `// [!code hl]` lines + 9 pages leaking `// Prose: TBD`):**
  - Highlights land on braces/parens/blank lines: `index.mdx:40` (`},`), `machines/rules.mdx:121` (`},`),
    `machines/fragments.mdx:64` (`},`), `network/reads.mdx:180` (empty comment), `network/domains.mdx:118` (`)`),
    `network/domains.mdx:164` (`}));`), `testing/testing.mdx:124` (`)`), `production/ssr.mdx:64` (`);`).
  - All 9 Testing & Production guides (`stories-and-fakes.mdx`, `testing.mdx`, `presentations.mdx`, `cli.mdx`,
    `inspection.mdx`, `persistence.mdx`, `ssr.mdx`, `privacy.mdx`, `errors.mdx`) leak `// Prose: TBD` inside
    `<details>`, plus `// FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE` (`stories-and-fakes.mdx:367`) and `// Codes: errors.md`
    (`errors.mdx:184`).

#### Illustrations & Motion (`V1–V5`)
- **`P1 · V1` (`SchedulesBarCard`):** `300ms` window (`schedule-machines.ts:4`) drains too quickly to click twice and
  watch `restartOn` reset; tracks abstract `key ×N` counter instead of `"5"` -> `"50"` -> `"500"` proving 1 `Settle`
  (`schedules-bar-card.tsx:51-52`).
- **`P1 · V1/V4` (`WritesLanesCard`):** `"latest"` queue replacement and `"cancel"` in-flight abort both assign
  `status: "err"` (`concurrency-machine.ts:182, 205`), showing identical `✗` badges; `"sending"` pills lack non-color
  active indicators; `95ms`/`460ms` timings resolve too fast (`writes-lanes-card.tsx:57-67, 104, 110`).
- **`P1 · V1/V2` (`LostReplyCard`):** Wire dot travels `left: 6%` -> `94%` (`CLIENT -> BANK`, `_root.css:1963-1970`)
  while caption says Bank already sent a reply (`lost-reply-card.tsx:122`), and passes straight behind centered
  `✂ Cut reply`.
- **`P1 · V1/V2` (`StreamsHubCard`):** `TEA` starts at `$4.10` and emits `$4.10` once (`multiplex-machine.ts:34-48`),
  showing no live updates; `PipesSvg` (`120×156`, `streams-hub-card.tsx:45`) height mismatches stacked widget cards.
- **`P1 · V1` (`RecursiveFragmentsDiagram`):** Still uses placeholder `"Host Machine"`, `"Trait A"`, `"Nested Trait B"`
  (`recursive-fragments-diagram.tsx:29-156`) instead of Bank terms.
- **`P1 · V1` (`PresentationDemo`):** Runs a bare `OFF`/`ON` switch (`presentation-demo.tsx:8-77`) for `handle`, with
  zero `definePresentation`, `StoryPlayer`, `StoryFrame`, or stepped scenes.
- **`P1 · V2` (`fs-card-code` overruns + layout crowding):** `76–84` char lines in `streams-hub-card.tsx:19` (`84`),
  `writes-lanes-card.tsx:29` (`81`), `lost-reply-card.tsx:19` (`81`), `context-theme-card.tsx:66` (`80`),
  `player-history-card.tsx:24` (`78`), `guards-wall-card.tsx:45` (`76`), `schedules-bar-card.tsx:31` (`76`). Plus
  unbroken `SecondTabNoPersistence` (`persistence-tabs-card.tsx:258`), tight `PLAYING` + `H` inside `.fs-player-inner`,
  and `.fs-lane-rail` (`top: 50%`, `_root.css:1815-1821`) cutting horizontally across wrapped mobile attempt pills
  `< 748px`.
- **`P1 · V3` (`:hover` vs `:focus-visible`):** `button.fs-sbox[data-active="true"]:hover` (`_root.css:1457-1461`) uses
  the exact `2px solid var(--fs-mark)` focus outline (`#L1467-L1470`).
- **`P1 · V5` (`prefers-reduced-motion`):** CSS omits transition resets on `.fs-machine-node`, `.fs-machine-edge`, and
  `Copy code` (`_root.css:853, 1160-1188` vs `#L1261-L1274, #L1972-L1989`); `writes-lanes-card.tsx:104, 110`
  *accelerates* timers to `45ms`/`220ms` under reduced motion instead of settling cleanly.

#### UX, Typography & Vocs Craft (`L2`, `L5`)
- **`P1 · L2` (`overflow-wrap: anywhere` TOC breaks):** `_root.css:124-126` breaks long API symbols
  (`TraceViewCheckpointActor`, `MultiplexConnectContext`) and unspaced Pitfall tokens (`buffer.snapshot().records`,
  `HydrateOutsideProvider`) mid-word.
- **`P1 · L5` (Mixed `## Pitfalls` `:::warning` syntax):** 8 guides (Start Here + Machines) use `:::warning[Title]`; 16
  guides (Network, Apps, Testing, Production) use `### Heading` + bare `:::warning`, dumping 48 long headings into the
  right TOC.
- **`P1 · L5` (Missing `:::terminal`):** `testing/cli.mdx:5-7, 67-73, 112-117, 152-156` and `production/errors.mdx:5-7`
  use raw ```` ```sh ```` instead of `:::terminal`.

#### API Reference (`R1–R4`)
- **`P1 · R1`:** All `354 / 354` exports print `**Signature**`; massive expansion walls (`PropertyTestFailed` 389
  lines, `Model` 313, `FlowError` 267, `TraceViewEvent` 263, `Evidence` 250, `Trait` 230, `Subroutine` 214, `Step`
  178, `Fake` 166, `evidenceOf` 152, `Flow` 148, `Story` 147, `ReadRow` 123, `RuntimeCut` 121); `subroutine`
  (`core-machines.md:771`) hits `708` chars on a single line (`779` across lines `770-771`); all `10 / 10`
  example-bearing exports print `**Signature**` before `**Example**`.
- **`P1 · R2`:** `344 / 354` exports have no `@example` (`9 / 14` symbol pages have zero examples); all `10 / 10`
  existing examples render untitled `**Example**`; `handle`'s `@example` attaches under `#### handle.presenting`
  (`react.md:542-546`) because parent examples render *after* members (`scripts/reference.ts:2824-2862`).
- **`P1 · R3`:** Curated/JSDoc drift in `PropertyTestFailed` (`generate.ts:1350-1358` wraps `result`, no `shrunk`),
  `transaction.idempotency` (`"attempt" | keyof F` vs `ReadonlyArray<keyof F & string>`, `contract-types.ts:549`),
  `Entity` (`delta`, `get`, `patch`, `primaryKey`, `Order`, `entity-types.ts:232-280`), `inspect:Model` (`findings` vs
  `warnings`, missing `fragments`), `RuntimeCut`, `Evidence`, `core-dom:handle`, `react:useActor`, `react:handle.*`, and
  `Flow.Unknown` JSDoc (`"eight"` vs 9 variants, `flow.ts:373-386, 471`).
- **`P1 · R4`:** `resolveInlineLinks` (`reference.ts:2792`) silently drops broken `{@link}` targets; `Flow.*`,
  `Feed.*`, `Story.*`, `Fake.*`, and `Entity.*` value/method members lack `####` headings (`Feed.multiplex` ->
  `#feed`, `Entity.order` -> `#entity-1`, `Story.render` -> `#story`); `Slugger` emits `-1` collisions (`#definition-1`,
  `#entity-1`, `#runtimesetup-1`, `#traceview-1`), and cross-route duplicates (`Resource`, `render`, `handle`) resolve
  arbitrarily.

---

### `P2` polish items

- **`P2 · M2` (`network/reads.mdx:125, 151`):** Copies fetched balance into `memory.balanceCents` instead of reading
  `ReadRow` via `O.balance.get`.
- **`P2 · V3/V4` (`_root.css` & `diagram-kit.tsx`):** `.fs-arrow-chip:active` (`_root.css:1899-1903`) misses
  `translateY(1px)`; `.fs-lab button` (`#L2007-L2018`) lacks `:hover`;
  `.fs-sbox[data-active="true"][data-tone="err"] .fs-sbox-meta` (`opacity: 0.95`) softens contrast; `.fs-sbox-history`
  (`diagram-kit.tsx:123-125`) lacks `aria-label` (reads `"PLAYING H"`).
- **`P2 · L1` (`scripts/reference.ts` & `_root.css`):** Nested `Core` items `"Operations & Feeds"` (18) and
  `"Entities & Domains"` (18) sit near `240px` wrapping; active dot `top: 50%` (`_root.css:575`) misaligns if a link
  wraps.
- **`P2 · L4` (`_root.css` & `scripts/reference.ts`):** Counter suppression
  `:has(a.heading-anchor[href^="/reference"])` (`_root.css:709-712`) should target `[data-fs-ref-meta]`; `td:first-child
  { white-space: nowrap }` (`#L910-L913`) squeezes long questions (`thinking-in-states.mdx:8-12`, `errors.mdx:127`);
  `<details>` shares `--fs-paper-deep` with `pre.shiki` while stripping padding (`#L1280-L1335`); `/reference/*` `h4`
  (`1.5rem` top) crowds eyebrows (`1.35rem`), `handle.callback` has unstyled `"Gotcha:"` (`react.md:417`), and
  `reference/index.md:47-53` mixes a 4-col table with 3-col tables above.
- **`P2 · L5` (Guide & Markdown hygiene):** `apps/app-and-runtime.mdx:110-124` adds `1.`–`4.` inside `::::steps`;
  `testing.mdx:100` / `presentations.mdx:71` use bare `:::tip`; last 9 guides leak `08-testing/...` filenames in
  `<summary>` and bulleted Next/Ref footers; `site.ts#mdxSafe` escapes `{`/`}`/`<` but
  `vocs.config.ts#cleanMarkdownPage` never unescapes them for `.md` output.
- **`P2 · R2/R3` (`scripts/reference.ts` & reference `.md`):** 6 snippets buried in `**Details**`/`**When to use**`;
  `core-dom` links to `Presentations` instead of `Reads`/`Writes`/`Streams`; `core-operations` omits `Reads`/`Streams`;
  `testing-traces` omits `CLI`/`Inspection`.

---

## 2. Zero-signature API Reference spec (`[decided: user 2026-12-04]`)

Implements `@page.docs-micro-rubric#4` (`R1–R4`) in `react.dev/reference/react` style: **zero TypeScript type/overload
signatures anywhere in `/reference/*`**.

### Entry anatomy & generator rules

1. **Standard section order (no `**Signature**`, no `Full TypeScript signature`):**
   - `### exportName` (or `#### Namespace.member`) + kind pills (`` `function` ``, `` `const` ``, `` `type` ``,
     `` `namespace` ``, `` `class` ``)
   - 1–2 sentence summary
   - `**When to use**`
   - Structured contract sections (only those applicable):
     - `**Parameters**` (`name` (`required` | `optional`, default): description)
     - `**Options**` / `**Fields**` (for config inputs, record shapes, or snapshot rows)
     - `**Returns**` (explicit matrix when overloaded, e.g., `useActorByRef`)
     - `**Variants**` (for tagged unions like `ReadRow`, `FeedFailure`, `Flow.Unknown`)
   - `**Example — <Title>**` (required on every primary export and `Flow.*`/`Feed.*`/`Story.*`/`Fake.*` member; inline
     comments explain fields/options; rendered *before* child `####` members)
   - `**Gotchas**` (compile checks, boot errors, hook rules)
   - `**See**` (clean links to siblings, members, guides)
2. **Vocs & CSS updates:**
   - Extend `EYEBROW_RE` in `code:apps/docs/vocs.config.ts#L224` for `Parameters`, `Options`, `Fields`, `Returns`,
     `Members`, `Variants` (already styled by `[data-fs-eyebrow]` in `code:apps/docs/src/pages/_root.css#L762-L786`).
   - Bump reference `h4` top margin in `_root.css:726` to `2.25rem` (with subtle top rule) so member entries breathe.
3. **Generator automation (`code:apps/docs/scripts/reference.ts`):**
   - Delete `CONCISE_SIGNATURES` (`#L2036-L2599`), `summarizeLargeSignature` (`#L2619-L2633`), and
     `renderSignatureSection` (`#L2635-L2687`).
   - Extract `export const` object properties on `Flow`, `Feed`, `Outcome`, `Story`, `Fake`, and `Entity` methods via
     `checker.getPropertiesOfType(...)` as individual `####` headings (`#flowinitial`, `#flowuncertain`,
     `#feedmultiplex`, `#entityorder`) with right-rail TOC anchors.
   - Resolve value/type name collisions (`### Definition (type)` -> `#definition-type`) and throw during docs build on
     unresolved `{@link}` or undocumented live TS properties in `**Fields**`/`**Options**`.

---

### Concrete Before / After mockups (5 required exports)

#### 1. `definition` (`core-machines`)

**Before (`apps/docs/generated/reference/core-machines.md:11-74`):**
```markdown
### definition

`function`

Declares a machine's structure: its states, events, memory and operations.
...
**Signature**
declare function definition<Id extends string>(config: { ... }): Definition<Id>
<details><summary>Full TypeScript signature</summary>...</details>
```
*(No example, no field docs.)*

**After (Zero-Signature):**
```markdown
### definition

`function`

Declares a machine's structure: its states, events, memory, context, operations, schedules, traits, emits, and props.

**When to use**

In a `*.definition.ts` file to define a machine's static contract before wiring handlers in `machine(def, body)`.
Inert at call time: it starts no actor, network call, timer, or storage write.

**Fields**

- `id` (`required`, string): Unique machine identifier used for persistence keys, diagnostics, and trace labels.
- `states` (`required`, non-empty array): Ordered leaf names (`"OPEN"`), single-key compounds (`{ ON: ["PLAYING",
  "PAUSED"] }`), `Flow.state(...)` placements, or subroutines.
- `events` (`required`, record): Public UI events callers send via `actor.send(...)`, mapping event names to field
  Schema maps (wrap sensitive fields with `Flow.private`).
- `persist` (`optional`, default `false`): Set `true` to save state, memory, and unsettled operations to `Store`.
- `internalEvents` (`optional`): Events dispatched only inside the machine by operations, schedules, or reactions;
  mark uncertain write targets with `Flow.uncertain`.
- `memory` (`optional`): State fields built from `Flow.input(schema)`, `Flow.initial(schema, value)`, `Flow.private`,
  or a bare `Schema` for optional keys starting absent.
- `context` (`optional`): Read-only slots subscribed from another actor via `Flow.context(...)`.
- `operations` (`optional`): `(tokens) => map` receiving internal event tokens `E` and binding `resource`,
  `transaction`, `stream`, or `Domain` contracts.
- `schedules` (`optional`): Named timer declarations (`{}` for plain, or `{ key, pausedBy, restartOn }`).
- `traits` (`optional`): Reusable `Trait` placements attached at machine root.
- `emits` (`optional`): Outbound one-shot view notifications heard via `useOnEmit`.
- `props` (`optional`): Reactive prop Schemas with defaults for local `useActor` machines.

**Returns**

A [`Definition`](#definition-type) carrying tokens (`S`, `E`, `O`, `M`, `state`) and Effect `Schema` codecs.

**Example — Deposit definition with initial memory and uncertain write**

```ts
import { Schema } from "effect";
import { definition, Flow, Outcome, transaction } from "flow-state";

const depositTx = transaction({
  id: "Bank/deposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject",
  services: [],
  commit: ({ cents }) => Outcome.success({ balance: cents }),
});

export const Deposit = definition({
  id: "Bank/Deposit", // unique id across the app
  persist: true, // persist state + unsettled writes in Store
  states: ["EDITING", "CHECKING"], // ordered leaf state names
  events: { Send: { cents: Schema.Number } },
  internalEvents: {
    Deposited: { balance: Schema.Number },
    Unsure: Flow.uncertain({ reason: Flow.Unknown }), // required for unknown endings
  },
  memory: {
    account: Flow.input(Schema.String), // supplied once on actorRef / createActor
    lastCents: Flow.initial(Schema.Number, 0), // constant starting value
    note: Schema.String, // optional key: starts absent
  },
  operations: ({ E }) => ({
    deposit: depositTx.outcomes({
      success: E.Deposited.from(({ balance }) => ({ balance })),
      failure: {},
      unknown: E.Unsure.from((reason) => ({ reason })),
    }),
  }),
});
```

**Gotchas**

- Invalid declarations throw one [`FlowError`](/reference/core-errors#flowerror) listing every violation in order.
- Each memory key starts from one source (`Flow.input`, `Flow.initial`, or optional bare `Schema`).

**See**

- [`machine`](#machine) · [`Flow.initial`](#flowinitial) · [`Flow.uncertain`](#flowuncertain)
- [States & Events](/machines/states-and-events)
```

---

#### 2. `machine` (`core-machines`)

**Before (`apps/docs/generated/reference/core-machines.md:77-127`):**
```markdown
### machine

`function`

Compiles a definition and its handlers into a Machine.
...
**Signature**
declare function machine<D extends AnyDefinition>(...): Machine<D, never, true>
<details><summary>Full TypeScript signature</summary>...</details>
```
*(No example, no parameter/body field docs.)*

**After (Zero-Signature):**
```markdown
### machine

`function`

Compiles a [`definition`](#definition) and its state handlers into a runnable `Machine`.

**When to use**

In a `*.machine.ts` file after declaring your [`definition`](#definition). The `body` callback runs once at construction
to wire state transitions, guards, actions, schedules, activities, and reactions.

**Parameters**

- `definition` (`required`): A `Definition` created by [`definition`](#definition).
- `body` (`required`): `(tokens) => config` called once with `{ S, E, O, C, P, emits }` returning the state tree.

**Options**

Body config fields returned from `body({ S, E, O, C, P, emits })`:

- `default` (`required`): Initial child state token (`S.OFF`, `S.EDITING`).
- `states` (`optional`, required when nested children or placements exist): Per-state `{ on, schedules, activities,
  default, states, traits }` plus subroutine `{ input, callbacks, guards, exits, on }`.
- `on` (`optional`): Root event handlers evaluated after active leaf and ancestor states.
- `onContext` (`optional`): `C.<slot>.change({ when?, event })` reactions across all states.
- `onProps` (`optional`): `P.<prop>.change({ when?, event })` reactions for local `useActor` props.
- `traits` (`optional`, required if root traits declare inputs or callbacks): Fillings for root traits.

**Returns**

A `Machine` accepted by [`app`](/reference/core-runtime#app), [`actorRef`](/reference/core-runtime#actorref), and
[`useActor`](/reference/react#useactor). Exposes `.rules(build)` once for invariants and turn checks.

**Example — Compound states, history target, and context reaction**

```ts
import { deny, machine } from "flow-state";
import { Player } from "./player.definition";

export const PlayerMachine = machine(Player, ({ S, E, C }) => ({
  default: S.OFF, // initial root state
  onContext: [
    C.signedIn.change({ when: (signedIn) => !signedIn, event: E.ForceStop }),
  ],
  on: { ForceStop: S.OFF }, // root fallback handler
  states: {
    OFF: { on: { Power: S.ON.history } }, // restores PLAYING or PAUSED
    ON: {
      default: S.ON.PLAYING, // required for every compound state
      on: { Power: S.OFF },
      states: {
        PLAYING: {
          on: {
            Pause: {
              guard: [({ memory }) => memory.canPause || deny("Locked")],
              target: S.ON.PAUSED,
            },
          },
        },
        PAUSED: { on: { Resume: S.ON.PLAYING } },
      },
    },
  },
}));
```

**Gotchas**

- Invalid bodies do not throw immediately; the machine stays `Refused` and surfaces all violations together when
  constructing a `Runtime` or `Story`.
- Unknown or misspelled config keys inside any state block are rejected statically at compile time.

**See**

- [`definition`](#definition) · [`rules`](#rules) · [`deny`](#deny)
- [States & Events](/machines/states-and-events)
```

---

#### 3. `Flow.initial` (`core-machines`)

**Before (`apps/docs/generated/reference/core-machines.md:130-163`):**
*(Buried as one bullet inside `Flow`'s `**When to use**` and a line inside `declare namespace Flow`; no heading or
anchor `#flowinitial`, no example.)*

**After (Zero-Signature, individual anchorable `####` entry):**
```markdown
#### Flow.initial

`function`

Declares a memory field in [`definition`](#definition) initialized to a typed constant value.

**When to use**

For writable memory fields with a known constant start (`0`, `""`, `[]`, `{}`). Use [`Flow.input`](#flowinput) when
the creator passes the start value, or a bare Effect `Schema` when the field starts absent.

**Parameters**

- `schema` (`required`): A service-free Effect `Schema` encoding and validating the field.
- `value` (`required`): Constant initial value matching `schema`.

**Returns**

A constant-start memory marker accepted inside `definition({ memory })` and fragment `memory`.

**Example — Public and private initial memory fields**

```ts
import { Schema } from "effect";
import { definition, Flow } from "flow-state";

export const Cart = definition({
  id: "Shop/Cart",
  states: ["OPEN", "CHECKED_OUT"],
  events: { AddItem: { sku: Schema.String } },
  memory: {
    items: Flow.initial(Schema.Array(Schema.String), []), // public in snapshots
    couponTries: Flow.private(Flow.initial(Schema.Number, 0)), // hidden outside actor
  },
});
```

**Gotchas**

- Pass a constant, never a callback or `Date.now()` (`ImpureDefault`); derive dependent values when reading snapshots.
- Compose as `Flow.private(Flow.initial(schema, value))`, never `Flow.initial` wrapping `Flow.private`.

**See**

- [`Flow.input`](#flowinput) · [`Flow.private`](#flowprivate) · [`definition`](#definition)
```

---

#### 4. `Flow.uncertain` (`core-machines`)

**Before (`apps/docs/generated/reference/core-machines.md:142, 166`):**
*(Buried as a bullet inside `Flow` and one line in `declare namespace Flow`; no heading/anchor, no payload guidance.)*

**After (Zero-Signature, individual anchorable `####` entry):**
```markdown
#### Flow.uncertain

`function`

Marks an internal event in [`definition`](#definition) as valid for a write's `unknown:` outcome.

**When to use**

In `internalEvents` whenever a `transaction` routes `unknown:` into a reconciliation state (instead of `Flow.ignore`)
because a dropped reply, defect, timeout, or reload left server truth unconfirmed.

**Parameters**

- `fields` (`required`): Map of Effect `Schema` fields defining the event payload (e.g. `{ attempt: tx.Attempt,
  reason: Flow.Unknown }` or `{}`).

**Returns**

An uncertain internal-event marker for `definition({ internalEvents })` and fragment `internalEvents`.

**Example — Capturing attempt ID and unknown reason on lost reply**

```ts
import { Schema } from "effect";
import { definition, Flow, Outcome, transaction } from "flow-state";

const depositTx = transaction({
  id: "Bank/deposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject",
  services: [],
  commit: ({ cents }) => Outcome.success({ cents }),
});

export const Deposit = definition({
  id: "Bank/Deposit",
  states: ["EDITING", "CHECKING"],
  events: { Send: {} },
  internalEvents: {
    Done: { cents: Schema.Number },
    Unsure: Flow.uncertain({
      attempt: depositTx.Attempt, // keep Attempt to inspect or cancel later
      reason: Flow.Unknown, // carries one of the 9 Flow.Unknown causes
    }),
  },
  operations: ({ E }) => ({
    deposit: depositTx.outcomes({
      success: E.Done,
      failure: {},
      unknown: E.Unsure.from((reason, { attempt }) => ({ attempt, reason })),
    }),
  }),
});
```

**Gotchas**

- Allowed only in `internalEvents`, never in public `events`.
- Binding `unknown:` to a plain internal event fails type-checking and raises `UnknownNotUncertain`.

**See**

- [`Flow.Unknown`](#flowunknown) · [`Flow.ignore`](#flowignore)
- [`transaction`](/reference/core-operations#transaction) · [Writes](/network/writes)
```

---

#### 5. `useActorByRef` (`react`)

**Before (`apps/docs/generated/reference/react.md:121-148`):**
```markdown
### useActorByRef
`function`
...
**Signature**
declare function useActorByRef(ref: null, options?: EmptyOptions): null
declare function useActorByRef<D extends AnyDefinition>(ref: ActorRef<D>, options: EmptyOptions): Actor<D>
declare function useActorByRef<D extends AnyDefinition>(
  ref: ActorRef<D> | null,
  options?: EmptyOptions,
): Actor<D> | null
```
*(No example, leaks internal `EmptyOptions` type.)*

**After (Zero-Signature):**
```markdown
### useActorByRef

`function`

Attaches to or creates a shared actor inside the nearest [`FlowProvider`](#flowprovider).

**When to use**

- **Ensure and hold (`useActorByRef(ref, {})`):** Pass `{}` so this component holds a live use for its mounted
  lifetime, creating or restoring the actor if not yet live.
- **Observe passively (`useActorByRef(ref)`):** Omit options to attach only while another caller keeps the actor alive,
  returning `null` otherwise.
- **Skip conditionally (`useActorByRef(null)`):** Pass `null` to skip lookup cleanly while preserving React hook order.

**Parameters**

- `ref` (`required`): An [`ActorRef`](/reference/core-runtime#actorref) from `actorRef(Machine, key)`, or `null`.
- `options` (`optional`): Pass `{}` to ensure and retain the actor; omit to observe passively without creating it.

**Returns**

- When `ref` is `null`: returns `null`.
- When `ref` is an `ActorRef` and `{}` is passed: returns a non-null [`Actor`](/reference/core-runtime#actor).
- When `ref` is an `ActorRef` and `options` is omitted: returns `Actor` while live (or hydrated), else `null`.

**Example — Ensuring a shared account actor**

```tsx
import { actorRef } from "flow-state";
import { useActorByRef, useView } from "flow-state/react";
import { Account, AccountMachine } from "./account";

export function AccountCard({ accountId }: { accountId: string }) {
  const ref = actorRef(AccountMachine, { accountId });
  const account = useActorByRef(ref, {}); // non-null Actor; held while mounted
  const balance = useView(account, (snap) => snap.memory.balance);

  return (
    <button onClick={() => account.send(Account.E.Refresh())}>
      Balance: {balance}
    </button>
  );
}
```

**Example — Observing an optional actor safely**

```tsx
import { type Actor, actorRef } from "flow-state";
import { useActorByRef, useView } from "flow-state/react";
import { Deposit, DepositMachine } from "./deposit";

function DepositStatus({ actor }: { actor: Actor<typeof Deposit> }) {
  return <span>{useView(actor, (snap) => snap.state)}</span>;
}

export function DepositPill({ id }: { id: string | null }) {
  const actor = useActorByRef(id === null ? null : actorRef(DepositMachine, { id }));
  if (actor === null) return null; // pass non-null actor to child so useView stays unconditional
  return <DepositStatus actor={actor} />;
}
```

**Gotchas**

- Must run inside [`FlowProvider`](#flowprovider) (`MissingProvider` outside); machine must belong to its `app`
  (`ForeignActorRef`).
- Never call `useView` conditionally after `if (actor === null) return null;` in the same component.

**See**

- [`useActor`](#useactor) · [`useView`](#useview) · [`FlowProvider`](#flowprovider)
- [React](/apps/react)
```

---

## 3. Sidecar verification log & candid Hydrogen opinions

### Verification summary (Lead cross-check against real files)
- **Sidecar 1 (`M1–M4`):** All `file:line` citations verified directly against `packages/flow-state-v3/src/`
  (`runtime.ts:175`, `rows.ts:166-197`, `handle-types.ts:49-57,96-99`) and `.mdx` guides; **accepted** (and caught
  `domains.mdx:164` highlight plus confirmed 8 highlights and 9 `// Prose: TBD` leaks).
- **Sidecar 2 (`V1–V5`):** All card, SVG, reduced-motion, and SSR mismatch findings verified directly in
  `persistence-tabs-card.tsx`, `ssr-hydrate-card.tsx`, `schedules-bar-card.tsx`, `streams-hub-card.tsx`,
  `writes-lanes-card.tsx`, `concurrency-machine.ts`, `lost-reply-card.tsx`, `presentation-demo.tsx`, and `_root.css`;
  **accepted**.
- **Sidecar 3 (`L1–L5`):** All chrome, TOC wrapping, mixed Pitfalls (`8` vs `16`), missing `:::terminal`, table
  squeeze, and `<details>` findings verified in `_root.css` and `.mdx` pages; **accepted**.
- **Sidecar 4 (`R1–R4`):** Verified `testing-stories.md:534-549` corruption, `WriteRow`/`FeedFailure`/`verdictOf`
  drift (`verdict.ts:699-712`), and `idempotency` drift (`contract-types.ts:549`). **Adjusted 1 count:**
  `core-machines.md:771` is `708` chars (`779` across lines `770-771`), not `786`; **confirmed** `Flow.*` / `Feed.*`
  lack `####` headings because `Flow` / `Feed` are `export const` object literals in `flow.ts:411` and `streams.ts:47`.

### Candid Hydrogen opinions

1. **Modeling & Code Parity (`Sidecar 1`):**
   - Guides currently teach the exact `SENDING: {}` cargo-cult that `WriteRow` exists to replace: declaring empty
     `SENDING` states while dumping `Done`/`Refused`/`Busy`/`Unsure`/`Reset` on root `on` and disabling buttons via
     `state === "SENDING"`. Either give `SENDING` real invariants/handlers (blocking `Reset`/`Edit`, owning timeout or
     cancel) or read `O.deposit.get(snapshot.operations, key)?.pending`.
   - Half of the `:::code-group` comparisons feel stacked because `Before` shows a full React component while `After`
     stops at `definition` (`index.mdx`, `thinking-in-states.mdx`, `writes.mdx`) or `machine` (`streams.mdx`). Full
     React-to-React parity (`PresetButton` in `apps/react.mdx`) is far more persuasive.
   - Leftover `// Prose: TBD` comments and mid-page `Deposit` mutations erode trust in "truth is a compilation target."
2. **Illustrations & 3s Cause-Effect (`Sidecar 2`):**
   - **Strongest cards:** `GuardsWallCard`, `PlayerHistoryCard`, `SsrHydrateCard`, `FragmentsDiagram`, and
     `PersistenceTabsCard` (once SSR/boot flash is fixed) genuinely click in ~3 seconds.
   - **Weakest cards:** `PresentationDemo` is a bare `OFF`/`ON` button faking presentations; `SchedulesBarCard` drains
     in a 300ms blur with generic `key ×N`; `StreamsHubCard` emits a static initial `$4.10`; `WritesLanesCard` blurs
     in 650ms and marks `latest` eviction and `cancel` abort with `✗`; `LostReplyCard` animates the dot toward `BANK`
     while claiming a returning reply; `RecursiveFragmentsDiagram` uses `Trait A` placeholder labels.
3. **Aesthetics, Typography & Vocs UX (`Sidecar 3`):**
   - **Crispest:** The editorial `Source Serif 4` + `Geist` + `Geist Mono` pairing, `1px` rules, and uppercase mono
     reference eyebrows give a calm, monograph feel.
   - **Biggest visual upgrades:** (a) pull `Ask AI` + `.fs-lab` cleanly inside the `240px` right gutter and
     dock/collapse on `< 1200px` so zero text or captions are ever covered; (b) unify all 24 `## Pitfalls` onto
     `:::warning[Title]` and switch `overflow-wrap: anywhere` to `break-word`; (c) separate `<details>` code background
     and padding and relax `td:first-child { white-space: nowrap }` for multi-word table cells; (d) give `/reference/*`
     `####` members more breathing room.
4. **Zero-Signature API Reference (`Sidecar 4`):**
   - Dropping `**Signature**` walls and `CONCISE_SIGNATURES` removes unreadable 300-line expansions and prevents fake
     curated drift (`WriteRow`, `FeedFailure`, `verdictOf`).
   - **Three ambiguity traps to guard with mandatory prose sections:** (1) overloaded return narrowing (`useActorByRef`,
     `Entity.get`, `inspect`), requiring explicit `**Returns**` matrices; (2) conditional options (`useActor` `input`
     when `Flow.input` exists, `stream` `position` + `catchUp`), requiring explicit conditions in
     `**Options**`/`**Parameters**`; (3) exhaustive union tags/fields (`ReadRow`, `WriteRow`, `Flow.Unknown`), requiring
     compiler-verified `**Variants**` / `**Fields**` lists in `scripts/reference.ts`.
