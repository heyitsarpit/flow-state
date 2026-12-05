---
proposal docs-illustrations
status accepted user 2026-12-05
description Behaviour spec for every docs card and diagram, Pele diagrams, Flow-only examples and the build rounds.
---
# Docs illustrations: behaviour spec (2026-12-05)

**Bottom line:** keep the current visual styling of every card and diagram; change how they **behave**. Each card
asks one question and has one button; one click plays the whole scenario at reading pace, with a tape, a narration
line and a live code strip. Static diagrams are drawn by Pele from
Mermaid, machine diagrams generated from the real Bank app. Three Sonnet rounds build it (section 6). The mockups in
`apps/docs/design/illustrations.html` show behaviour and layout only; their look is not the target.

## 1. Decisions

- **Cards and diagrams** [decided: user 2026-12-05]: this spec, built in the rounds of section 6, after Wave 1
  closes.
- **Look** [decided: user 2026-12-05]: keep the current card and docs styling (`CardShell`, state boxes, mono
  labels, buttons, grid). Only behaviour, layout inside the card and content change.
- **Commit** [decided: user 2026-12-05]: Wave 1 (1, 1b, 1c) lands as one commit once 1c passes review.
- **Layout** [decided: user 2026-12-05]: drop "At a glance"; the home page becomes hero card, five laws, three
  doors (Wave 3).
- **Order** [decided: user 2026-12-05]: cards and diagrams before Wave 2 (the zero-signature Reference).
- **Flow only** [decided: user 2026-12-05]: pages and cards show Flow handling complex behaviour simply; no
  Before/After against React except one pair on the home page (section 5). Why: the user wants the docs to show what
  Flow does, not argue against useEffect. Reverse: the user asks for comparisons again. This replaces the earlier
  Before/After decision of the same day.

## 2. Behaviour rules for every card

**One button** [decided: user 2026-12-05]: every card is driven by a single button. One click plays the whole
scenario; the reader sets nothing up and never times a second click. Why: the user wants interaction that costs one
click. Reverse: a card whose lesson needs the reader's own choice gets a second control only with the user's yes.

**Recorded runs** [decided: user 2026-12-05]: a card replays a Story run recorded at build time; it does not run the
runtime in the browser. Why: the virtual clock and the trace exist only in `flow-state/testing`, which the docs app
cannot load in the browser; a recording needs no package change and renders the same on server and client.
Reverse: a browser-safe test clock and trace tap land in the package (a proposal of its own).

- **B1 One question, one button.** The first line is the bug as a question. The button names the user's action or
  the scenario (`Deposit $5`, `Deposit, then leave`, `Reload page`), never a mechanism (`Hydrate`, `Press key`,
  `Flip switch`). Choices the old cards asked for (which answer, drop the reply, how fast) are played as parallel
  rows or in sequence within the one run.
- **B2 Readable pace.** A build script (`apps/docs/scripts/record-cards.ts`) runs each card's Story through
  `flow-state/testing` and writes `apps/docs/generated/cards/<card>.json`: per step its virtual time
  (`traceView(run).steps[].now`), marks and narration key. The card plays the steps on its own frame timer: each hop
  600–900 ms, nothing that matters under 400 ms, a run within 8 s, so a "5 seconds" schedule plays in about 2 s. The
  generated files join the stale check in `scripts/generate.ts`.
- **B3 One button, three labels.** Idle: the action (`Deposit $5`). Playing: `Restart` (a click restarts from the
  first frame; nothing else is clickable). Ended: `Replay`. No separate Reset control: the button covers it.
- **B4 Tape.** A time axis under the figure: one row per lane, approach or tab; each attempt on its own sub-row.
  Marks come from the recorded trace, glyph first and color second:

  | Mark | Trace record                                |
  | ---- | ------------------------------------------- |
  | `✓`  | `ended` success                             |
  | `✗`  | `ended` failure                             |
  | `⊘`  | `denied` (its reason), or `notSent`         |
  | `↺`  | `lane` `Superseded` (replaced while queued) |
  | `?`  | `ended` unknown                             |
  | `✂`  | `ended` unknown, reason `Cancelled`         |

  Hover or focus on a mark shows its record (event, virtual time).
- **B5 Narration replaces the caption.** One line, updated at each step, in the machine's words and past tense
  ("Second click: denied `InFlight`; still `OPEN`"). The idle line says what the button will show.
- **B6 Live code strip.** The strip shows the page's real code: up to 3 lines per column, `≤ 72` chars, from a small
  region in the proof file the page includes (add regions where a whole block is too long). A build script writes
  every region to `apps/docs/generated/regions.json` with the parser `remark-include.ts` already uses; cards import
  the JSON. The line that handled the current step lights. A comparison card shows two columns (Before, Flow)
  aligned with its two tape rows.
- **B7 Same click, both worlds.** A card that compares the React way with Flow plays both rows from one click, on one
  clock. The React row is a scripted tape using the same Fake timings; only the Flow row comes from a trace.
- **B8 One domain.** Card Stories run the Bank definitions from `apps/docs/examples/bank/` on its Fake server. Where
  the Bank lacks the concept (other lanes, a frozen account, a persisted variant, a live feed), a small card-only
  definition lives in `apps/docs/examples/cards/`, named for its real use, and reuses the Bank Fake where it can.
- **B9 Reduced motion.** No travelling dots or draining bars; steps appear in order with the same gaps.
- **B10 Keyboard.** The one button is a `<button>`; tape marks are focusable for their tooltip; `:focus-visible`
  differs from `:hover`.
- **B11 SSR parity.** The server frame equals the first client frame: idle state, idle narration, empty tape. Frames
  are a pure function of (recording, frame index); nothing reads the wall clock at render.
- **B12 Narrow screens (`< 748px`).** The figure stacks above the tape; tape rows go full width; the code strip
  stacks Before over Flow.
- **Kit.** A new `CardKit` sits beside `CardShell`; cards move to it one by one and `CardShell` is deleted when the
  last one moves (end of Round C). The mockup's answer picker (`.seg`), `↺` reset and "Fast-forward" buttons break
  B1 and B3; do not copy them.

## 3. Card by card

Each entry: question · button · what one click plays · end frame · code strip. "Bank" means the canonical `Deposit`
machine and its Fake server. The Fake starts at `$0`; every Bank card seeds `$100` and sends `Refresh` first so the
balance is real.

### `/` — Every ending lands (replaces the lanes card here)

- **Question:** "The bank can answer four ways. Where does each one land?" The intro line above the card names the
  endings, not overlapping writes.
- **Button:** `Deposit`.
- **Plays:** four rows, started 400 ms apart top to bottom, each its own actor on its own Fake: `Bank says OK` ($5)
  → `✓ → DONE`; `Over the limit` ($600) → `✗ Declined("limit") → REFUSED`; `Clicked twice` ($5) → the first `✓ → DONE`,
  a second Send at +400 ms on a sub-row `⊘ InFlight` (refused by `O.deposit.idle`, still `OPEN`); `Reply lost` ($5)
  → `? → CHECKING`, re-read at 3 s, `✓ → DONE`, balance `$105` once.
- **End frame:** four rows, state names right-aligned in one column. Narration: "Four answers, four named states,
  none unhandled."
- **Code:** the `outcomes` lines of `deposit-ops` and the `idle` guard; each lights when its row lands.

### Getting Started, Writes — Reply lost on the wire

- **Question:** "The deposit lands, but the reply never comes back. What does the deposit do?"
- **Button:** `Deposit $5`.
- **Plays:** one Flow row and the bank line (`$100`). The request reaches the bank; the bank line reads `$105`; the
  reply is lost (`?`); `unknown` sends `Unsure` and the row enters `CHECKING`; the balance re-read comes back
  settled; `✓ DONE`.
- **End frame:** bank `$105`, row `DONE`. Narration: "The reply was lost, so the deposit checked the balance instead
  of guessing, then settled in DONE."
- **Code:** `unknown: E.Unsure.from(whyUnsure)` · `Unsure: { target: S.CHECKING,` · the settled `BalanceLoaded` line.

### Writes — Four lanes (keep the behaviour; refine)

The user rates this card's behaviour as decent. Keep the four lane rows and the scripted three clicks.

- **Button:** `Click 3× fast` (unchanged).
- Each lane is a real use: `deposit` (Bank, `reject`), and card-only `saveSettings` (`latest`), `transfer`
  (`serialize`), `rename` (`cancel`), each with no idle guard so the lane itself decides. Requests take 1.5 s on the
  Fake (`late("1500 millis")`); clicks 400 ms apart.
- Each attempt has its own sub-row with its trace mark: reject `⊘ Rejected` (`notSent`); latest `↺ Superseded` for the
  dropped queued click; serialize `✓ ✓ ✓` in turn; cancel `✂ Cancelled` for the interrupted calls, which never reach
  the bank.
- Each lane row ends `1 charge · deposits`, `2 charges · settings`, `3 charges · transfers`, `1 charge · renames`.
- **Code:** one line per lane, `concurrency: "reject"` etc., lit while that lane decides.
- The card moves from the top of Writes to the lanes section (section 5).

### Schedules — Timers that belong to a state

- **Question:** "The reply was lost. How does the deposit find out what happened?"
- **Button:** `Deposit $5`.
- **Plays:** the reply is lost and the row enters `CHECKING`. The `recheck` schedule arms (3 s), fires, finds the
  balance not settled yet, and re-arms itself through `armOn: [Flow.entry, E.Recheck]`; it fires again, the balance
  is settled, the row enters `DONE` and `recheck` is disarmed on exit. `autoReset` arms (5 s) and fires; the row
  returns to `OPEN.EDITING`. One tape row per schedule, marks for arm, fire and disarm.
- **End frame:** two schedule rows, `recheck` (arm, fire, re-arm, fire, disarmed) and `autoReset` (arm, fire).
  Narration: "Each timer lived exactly as long as its state; recheck re-armed itself until the answer was known."
- **Code:** the `CHECKING` `schedules` block and the `DONE` `schedules` line.
- The Fake holds the settled balance back for the first re-read so the re-arm shows. The debounce demo stays
  dropped; `advance("5 seconds")` belongs to the page's Story.

### Guards — Why is the button disabled?

- **Question:** "The Deposit button is grey. Why?"
- **Button:** `Try four deposits`.
- **Plays:** four attempts in sequence, one row each, showing only the deciding guard: `$5` → `✓` sent; `$0` →
  `⊘ NonPositiveAmount`; a second `$5` while the first is in flight → `⊘ InFlight`; `$5` in `DONE` → `⊘ NotOpen`.
  The mini button beside each row shows that reason as its tooltip.
- **Code:** the `Send` guard lines and the per-state `notOpen`; the deciding line lights per row.

### States & Events — Only legal events light up

- **Question:** "Which events can the Deposit take right now?"
- **Button:** `Deposit $5`.
- **Plays:** four stops: `OPEN.EDITING` →(`Review`) `OPEN.REVIEW` →(`Send`, then `Done`) `DONE` →(`AutoReset`)
  `OPEN.EDITING`. At each stop the event chips under the state box light if handled and grey out if not; the chips
  carry the highlight. In `DONE` one `Review` is tried: `⊘ unhandled` on the tape (a `Send` there would be denied
  `NotOpen`, a different thing).
- **Code:** the `on:` block of the current state; it swaps as the state changes.

### Fragments — Authored vs compiled (diagram)

- **Button:** `Show compiled` / `Show as written` (one toggle; a view switch, not a scenario). Swaps the Pele SVG with
  a 200 ms cross-fade and swaps the legend line. Replaces `FragmentsDiagram` and `RecursiveFragmentsDiagram`. Built in
  Round A.

### Streams — Three views, one socket

- **Question:** "Three parts of the screen show the balance. How many sockets?"
- **Button:** `Open the account page`.
- **Plays:** a card-only feed with `Feed.multiplex`; three actors (header balance, account card, transfer form's
  "available") mount 600 ms apart. The first opens the socket; the subscriber count (counted by the card's own
  `connect`) climbs 1, 2, 3; it stays one socket.
- **End frame:** three view boxes pointing to one socket box. Linger and remount are a code note on the page.
- **Code:** the `multiplex` / `subscribe` lines; the one handling the step lights.

### Context — Freeze once, every child knows

- **Question:** "The account is frozen. How do the buttons find out?"
- **Button:** `Freeze account`.
- **Plays:** a card-only `Account` (`OPEN`, `FROZEN`) provides its state as context; children `Deposit` and
  `Transfer` guard on it. The parent moves to `FROZEN`; one context wave reaches both children in the same settle;
  both buttons grey with `AccountFrozen` under each.
- **Code:** the context provider line and the child guard reading it.

### Persistence — Reload keeps the draft, not the side effect

- **Question:** "The user reloads mid-deposit. What comes back?"
- **Button:** `Type, then reload`.
- **Plays:** a card-only persisted Deposit with a store. `$250` is typed; the Store box shows the saved draft after
  the coalesce interval; the tab reloads (blank 600 ms); the draft comes back (`✓ restored`); the earlier deposit is
  not re-sent (`⊘ not replayed`).
- **End frame:** plus a static Tab 2 panel: "Another tab owns this account", input disabled. Not animated: the
  package has no public second-tab signal yet.
- **Code:** the `persist` line and the store setup line.

### Server Rendering — No flash on first paint

- **Question:** "What does the user see in the first second?"
- **Button:** `Reload page`.
- **Plays:** two filmstrips, frames at 0, 300 and 900 ms, labelled by what is present: "without `<Hydrate>`" (`$0` →
  spinner → `$500`) and "with `<Hydrate>`" (`$500` in every frame). A flash mark sits on frames that differ.
- **Code:** `dehydrate(...)` | `<Hydrate payload={…}>`.

### Presentations — A Story you can replay

- **Question:** "Can a design review replay the lost-deposit bug?"
- **Button:** `Replay the lost deposit`.
- **Plays:** a new Story with four checkpoints, `sent`, `reply lost`, `checking`, `done` (the reply held and lost
  with the Fake's hold and lose), played as a presentation. The mini Deposit UI updates at each checkpoint; the
  checkpoints light in turn on a rail. Replaces the `OFF`/`ON` switch.
- **End frame:** all four checkpoints lit and the final mini UI.
- **Code:** `definePresentation(story, { … })`.

## 4. Static diagrams

**Renderer:** [Pele](https://pele.run/) (`pele` on npm, MIT). A remark plugin renders every ` ```mermaid ` fence to
inline SVG at build (`render(source).svg`, which needs no DOM); add `pele` to `apps/docs` devDependencies. The
plain-Markdown output keeps the Mermaid source. Theme with Pele's CSS variables mapped to the docs tokens
(`--pele-fg: var(--fs-ink)`,
`--pele-border: var(--fs-rule-strong)`, `--pele-surface: var(--fs-paper-deep)`, `--pele-accent: var(--fs-mark)`,
`--pele-font: var(--fs-mono)`), so light and dark switch without re-rendering. This also fixes the four Mermaid
blocks that fail in dev today.

**Generated machine diagrams:** an `apps/docs/flow.config.ts` for the Bank app; a build step writes
`flow graph --format mermaid` output (run as a subprocess; `inspect(app)` refuses machines with inline guards) to a
generated file the pages include, so diagrams cannot drift. The same config produces the CLI outputs the pages
print. Each generated diagram gets an alt line.

**Rules:** at most 8 nodes (a labelled group counts as one); in a state diagram, edge labels are the events that
cause the move (a guard hint in brackets is allowed); in a flowchart, an edge label is the call or relation; no
sentences inside a figure (a legend line goes under it); type `≥ 13px`; names match the code on the page; colours
from the card palette (accent for the current path, ok, warn and err for endings); an `accTitle` and an `accDescr`
line each. Generated diagrams are the CLI's real output and follow its own format.

| Where                                         | Today                                           | Becomes                                                                                       |
| --------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Fragments, `/`                                | `FragmentsDiagram`, `RecursiveFragmentsDiagram` | The toggle diagram above. Rename `VerifyCode`'s `SENDING` to `SENDING_CODE`; regenerate docs. |
| App & Runtime                                 | ASCII                                           | Flowchart LR: `construct` →(`ready()`) `ensureActor` → `unsettledWrites` → `dispose`.         |
| React                                         | ASCII                                           | Flowchart: `FlowProvider` → `useActorByRef` → `useView`; `useActor` → `useOnEmit`.            |
| Reads                                         | ASCII                                           | Flowchart: two views → one cached read (key, fresh, kept) → `BankApi.balance`.                |
| Domains                                       | ASCII                                           | Flowchart: list and drawer → normalized store → server confirm.                               |
| Privacy, Stories & Fakes, Inspection, Testing | Mermaid (broken in dev)                         | The same diagrams through Pele, trimmed to the rules.                                         |
| CLI                                           | Hand-written graph output                       | Real `flow graph` output as text, with its Pele rendering beside it.                          |

## 5. Flow only

1. **No rival code.** A page states the failure it solves in prose (the article's "The problem"), then shows Flow.
   Cards play Flow alone.
2. **One exception: the home page pitch.** The home page keeps one Before/After pair (TanStack Query against
   Flow), fair and idiomatic: same props, endpoint, UI states and buttons, with bullets that name only bugs the
   Before code really keeps.
3. **Remove** the Before/After tabs and "why it's better" bullets on Writes, Reads, Streams, React and Thinking in
   States; the Before proof files they include go too, except the home page's.

Writes order: send a write and its endings (lost-reply card) → row status → overlapping clicks (lanes card) →
retry, idempotency, cancel → Pitfalls → Recap.

## 6. Build rounds (Sonnet leads, one at a time; Opus review after each)

1. **Round A, diagrams:** Pele spike (Node render, theming, build time), the remark plugin, the Bank
   `flow.config.ts` and generated machine diagrams, every diagram in section 4 including the Fragments toggle,
   removal of the two diagram components, and the `regions.json` writer.
2. **Round B, card kit and four cards:** the recorder script, `CardKit` (playback, tape, narration, code strip,
   button labels, reduced motion, keyboard); then `/`, lost reply, lanes and Schedules.
3. **Round C, the other seven cards:** Guards, States & Events, Streams, Context, Persistence, Server Rendering,
   Presentations (Fragments is in round A).

Each round passes: `nub run check` (0/0), `nub exec vp test run apps/docs`, `nub run docs:build`,
`nub run test:docs-packed` (known failure only), `wk check`, plus a live check at `1280x800` and `375x812`, light
and dark, with every card's button, a mid-run `Restart`, `Replay` and reduced motion.

## 7. Review log (2026-12-05)

Three Sonnet reviewers (reader UX, Flow semantics, build feasibility) checked sections 2–6; all verified against the
code before use.

- **Accepted:** recorded runs (feasibility P0, user chose it); lost reply uses the page's own Before and drops the
  retry (UX P1); Schedules 3 s, one leave tick, `Reset` as the leave (UX P1, semantics P2); Streams stops at three
  views (UX P1); `InFlight`, `$600` decline, `$100` seed, `Superseded`, `Cancelled`, `NotOpen`, unhandled via
  `Review` (semantics P0–P2); `CardKit` beside `CardShell`, `regions.json`, Pele at build, subprocess graphs, stale
  check (feasibility P1–P2); staggered home rows, button renames, filmstrip labels, alt lines (UX P2).
- **Changed:** Guards keeps four rows, all real Bank denials, instead of three (`AccountFrozen` and `$900` do not
  exist); Context and Persistence use card-only definitions; Persistence Tab 2 is a static panel.
- **Rejected:** restoring the lanes card on `/` (the intro line is reworded instead); counting the Fragments toggle as
  a second card control (it is the one button).
- **Round A review** (four Haiku sidecars on commit `80096139d`): the truth, accessibility and code-quality findings
  were accepted and sent as one fix round. The rule that flowchart edges must be event names was changed (above)
  rather than the diagrams. Rejected: the scroll fade (the local/scroll gradients already hide it without overflow),
  the duplicate CLI text beside its rendering (wanted), guard hints in edge labels. Two package gaps found: the
  `flow graph` legend calls every plain arrow a commit, and the guarded `NotSent` clause is dropped from the graph.
- **Round B review** (four Haiku sidecars and a live check): the lost-reply React row ends `? no answer`, matching the
  page's Before; the Schedules Before is the common `onSuccess: () => setTimeout(…)` idiom, not a `useEffect` with
  cleanup, which would not misfire; lane results are counted in each lane's own terms, since a cancelled call may
  still reach a real server. The rest went to one fix round.
