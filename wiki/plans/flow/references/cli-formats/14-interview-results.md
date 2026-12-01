# Interview results: the CLI outputs read by Haiku with only their text

**Bottom line:** across 10 output kinds and 84 questions, readers given only the printed text answered 79 percent
before and 95 percent after the redesign, with the default trace 34 lines instead of 63 and no evidence numbers, ids
or record keys. Mockups 00 to 13 now hold the proposed final outputs; the 9 questions at the end are for the user,
answered like `Q1 A`. Nothing here is built; no code, Plan or Task changed (@task.V3.T31, decided 2026-11-30).

## 1. Output review: what running every command showed

Run from `packages/flow-state-v3` on 16 fixture apps and 601 Stories (`flow story run` on all 601: 0 failed, so a
failing Story, a broken rule, an unfinished run, a script fault and a refused step come from a scratch project built
from the Host R13 CLI test, kept in the scratchpad, never in the repo). Commands run: `check` (all, `--all`, `--app`,
an errors project), `story list` (all, `--app`), `story run`, `story describe`, `trace` with `--step`, `--actor`,
`--issues`, `--all`, `--full`, `--limit`, `--at`, `--view`, `--format json`, `explain` (machine, state and event,
code, ambiguous), `graph` text and Mermaid for a machine and an app, `--help` and the usage errors.

| Output               | Verdict       | Noise                 | Missing           | Leaks wiring            |
| -------------------- | ------------- | --------------------- | ----------------- | ----------------------- |
| `check`              | good          | repeated line         | none              | `· export X`            |
| `story list`         | good          | 601 flat lines        | none              | none                    |
| `story describe`     | redesign      | `2 Layers`            | none              | Spec ids `I20`, `R24`   |
| `story run`          | redesign      | verdict twice         | unknown endings   | `#78`, raw keys         |
| `trace` default      | redesign      | 63 lines, 37 plumbing | restored or fresh | `#35`, `add#1`, `hmac:` |
| `trace --issues`     | bug           | none                  | broken-rule row   | as above                |
| `trace --at`         | redesign      | trace, then cut       | lane, timer names | `held by`, `edge`       |
| `trace --view story` | missing       | none                  | the flag          | none                    |
| `explain`            | good, cut one | `raises a copy skips` | none              | `on.Y[0]` paths         |
| `graph` text         | good          | `internal`, `[0]`     | none              | `raises form.Typed`     |
| `graph` Mermaid      | two fixes     | none                  | none              | polarity, send edge     |
| errors, help         | redesign      | `Arguments  cli`      | `NotLoaded` cause | none                    |

Findings that are bugs, not style (each is a Small change in `00-noise-budget-and-feasibility.md`, items 8 to 15):

- Over-redaction: every id, key and payload prints as `hmac:` plus 40 digits (`lineId`, `cartId`, `intentId`,
  `thread`, `room`), in text and in JSON, so a reader cannot tell which line was added. `story describe` prints the
  same values plain. This is the Inspection Q15 finding; I did not check why the fixtures mark those fields sensitive.
- `NoDigestKey` prints to stderr on 601 of 601 Story runs; it belongs in `check`, once.
- `trace --issues` on a failed Story prints "no issue recorded" and a verdict block: the broken rule has no row.
- JSON `summary.issues` is 0 where the text says "2 issues"; `story run` says "0 issues" where `trace` says "1 issue".
- `ConfigLoadFailed NotLoaded` hides the cause ("did not load"); the import error is one line away.
- `--actor 'Cart[owner=main]'` matches nothing (the key is `Shop/Cart/{"owner":"main"}`).
- Mermaid: `only when CartNotEmpty is denied` has the polarity backwards; the app chart draws a send edge the text
  view correctly refuses to draw.

## 2. Rubric and method

A reader is a Haiku agent at effort medium with one tool call: Read of the one file that holds one output's text. It
gets no source, docs, JSON or other file. It answers in 1 to 3 lines, quotes the lines it used, rates its confidence 1
to 5, says exactly "cannot tell" when the text lacks the answer, and lists lines it could not interpret, lines it
never needed and what it would remove. I score each answer against the run's JSON (`--format json`) and the fixture
source.

| Score | Meaning                                                                          |
| ----- | -------------------------------------------------------------------------------- |
| 1     | right and supported by the lines it quotes                                       |
| 0.75  | right, with a hedge or an inference the text almost states                       |
| 0.5   | partly right, or "cannot tell" where the truth needs one more fact from the text |
| 0     | wrong, or "cannot tell" where the text should answer                             |

Question kinds, asked of every output where they apply: which actor failed; what caused step N; user bug or Flow bug;
what to look at next (the whole command); what this machine does; what the state is at a point; how long; what is
owed. A removal or redesign is re-interviewed with the same set and must keep its score; a line goes only if no answer
used it. Limits: one scorer (me), Haiku only, one run per cell; a score moves by about one question between runs, so
treat 5 points as noise.

## 3. Question sets and what each output scored

Answers in brackets are the truth from the run. Sets K1 to K11 are kept here so a later output change is re-asked.

**K1 default trace, `shop/pulse-reload-mid-add` (16).** Q1 which actors [Shopper main, Cart owner=main, CartPulse
pulse-main]; Q2 how the first `Carts.addLine` went wrong [response dropped, ending unknown NoResponse]; Q3 what the
cart did [retried once, line added]; Q4 what made CartPulse go PULSING [the cart changed its lines]; Q5 who came back
saved and who fresh [Cart and Shopper restored, CartPulse fresh]; Q6 passed, bug or expected [passed, expected: the
Story dropped it]; Q7 the command for the cart's full memory at the Add step [`--step 5 --actor ... --full`]; Q8 tabs
[2, last steps on main:2]; S1 call count and endings; S2 events the cart handled [Add, AddUnsure, Added]; S3 who had a
turn [Cart, CartPulse]; S4 states at the final checkpoint [SIGNED_IN, OPEN, QUIET]; S5 which line was added [l1, v1];
S6 could the retry add twice [no, same attempt]; S7 story time [1000ms, in step 8]; S8 surprise or scripted [scripted,
step 4].

**K2 failing trace, `cli/fail-rule` (13).** Q1 pass or fail [fail]; Q2 which rule, which step [AlwaysOpen, step 1]; Q3
actor, event, change [BadItem bad, Break, OPEN -> CLOSED]; Q4 user bug or Flow bug [user's rule]; Q5 next command
[`trace --step 1 --full`, memory]; Q6 the likely fix [Break must not close it, or the rule is wrong: not decidable
from the text]; S1 at start or after an event [after Break]; S2 what the rule demands and what happened [stay OPEN,
went CLOSED]; S3 step to open [1]; S4 machine and id apart [VerdictCli/BadItem, bad]; S5 how to filter to the actor
[`--actor`]; S6 where the rule lives [app.ts:6]; S7 anything else unusual [no].

**K3 time and an unknown ending, `shop/lost-confirm` (8).** Q1 why UNSURE [confirm timed out, ending unknown]; Q2 how
long it waited and what the user saw [60s; "Still confirming with your bank..."]; Q3 state at the reload [kept UNSURE,
restored]; Q4 how it reached PAID [timer check, intent, orderFor, placeOrder]; Q5 the unknown ending and whether it
settled [step 6, settled at step 10]; Q6 rules, denials, Flow bug [none]; Q7 tabs [2, main:2]; Q8 the whole command
for memory at step 6 [`flow trace shop/lost-confirm --step 6 --actor ... --full`].

**K4 check with six errors (7).** Q1 count and pass [6, no]; Q2 Pump: file, line, fix [app.ts:55, two errors]; Q3
Lamp's two problems [app.ts:14 and :16]; Q4 the time problem and its limit [DelayOutOfRange, 24.8 days]; Q5 the two at
one location [KeysMissing, RestartOnMissing]; Q6 which to fix first [no order: independent]; Q7 the Fan problem [speed
has no default].

**K5 story run, pass and a script fault (10).** A1 passed; A2 checkpoint count and first [5, paid @5000ms]; A3 final
state [LEFT]; A4 when in CARD and whether expected [@7000ms, scripted decline]; A5 denials or issues [none]; B1 what
went wrong and where [send after disposeRuntime, step 2]; B2 user bug or Story script [script]; B3 what happened just
before [the item finished, the runtime was disposed]; B4 next command; B5 expected exit status [error].

**K6 graph of one machine (8).** Q1 where PAY can go; Q2 what stops Begin; Q3 what it reads and what wakes it; Q4 the
terminal state; Q5 how DONE is reached and what blocks it; Q6 what happens when CHALLENGE ends; Q7 the operation and
its failure mapping; Q8 the warnings.

**K8 explain (4).** Q1 the rules and where they apply; Q2 the event BeginRequiresNonEmptyCart checks; Q3 the terminal
state; Q4 the events raised by other machines' data and what feeds each. Q5 (before only) what `raises a copy skips`
says and whether it would be missed.

**K9 the cut `--at settled` (7).** Q1 states; Q2 owed work and timers; Q3 the server calls and endings; Q4 who is
saved; Q5 who starts over after the reload [CartPulse]; Q6 passed and unusual; Q7 story time of the whole run
[1000ms].

**K10 graph of the app (8).** Q1 machines and which persist; Q2 who reads Shop/Cart; Q3 the shared operation and its
two machines; Q4 who hears the cart's lines change and as which event; Q5 checkout's fragments and where; Q6 the
warnings; Q7 why no arrow for PayWith; Q8 the timers.

**K11 errors (5).** Q1 unknown Story and what next; Q2 the bad `--step` and its right form; Q3 why the config failed
and the cause; Q4 the valid `--at` values; Q5 typing mistake or project problem for each of four.

Stress loop (questions written after the first round to find which lines readers use): K1 S1 to S10 and K2 S1 to S7
above; ablations of one line class each (below); a second wave of K2 after the failure line named "your rule" and the
`more:` line gained the whole command.

## 4. Scores before and after

| Kind                    | Questions | Before      | After v1   | Final      | Final file text in |
| ----------------------- | --------- | ----------- | ---------- | ---------- | ------------------ |
| K1 default trace        | 16        | 10.25 (64%) | 15.5 (97%) | 15 (94%)   | 07                 |
| K2 failing trace        | 13        | 9 (69%)     | 10.5 (81%) | 11 (85%)   | 08                 |
| K3 time, unknown ending | 7         | 5.5 (79%)   | 6 (86%)    | 6.75 (96%) | 04                 |
| K4 check, six errors    | 6         | 6 (100%)    | 6 (100%)   | 6 (100%)   | 01                 |
| K5 story run            | 10        | 8.75 (88%)  | 9.25 (93%) | 9.25 (93%) | 03                 |
| K6 graph of a machine   | 8         | 7.5 (94%)   | 8 (100%)   | 8 (100%)   | 11                 |
| K8 explain              | 4         | 3.5 (88%)   | 4 (100%)   | 4 (100%)   | 05                 |
| K9 the cut              | 7         | 6 (86%)     | 6 (86%)    | 7 (100%)   | 10                 |
| K10 graph of the app    | 8         | 7.25 (91%)  | 7.5 (94%)  | 7.75 (97%) | 12                 |
| K11 errors              | 5         | 2.75 (55%)  | 4.75 (95%) | 4.75 (95%) | 06                 |
| All                     | 84        | 66.5 (79%)  | 77.5 (92%) | 79.5 (95%) |                    |

Every edited output was re-interviewed with its own set and kept or raised its score. Not interviewed as text: `--view
story` (09, the same words as 07, as prose), Mermaid (13, a picture), `story list` (02, unchanged) and `story
describe` (in 02, unchanged but for two cut lines). Residual misses: K2 Q6 and S2 (a rule is a closure; its condition
cannot be printed), K1 S5 (the line id is a digest until Q4 below is decided), K1 S6 (a reader wants proof the server
deduplicates; the text can only say the attempt is the same), K5 B5 (exit status is the shell's, not printed).

Line counts of the mockup files, before and after (comments included; `01` before held 5 views, now 4):

| File                        | Before | After | File             | Before | After |
| --------------------------- | ------ | ----- | ---------------- | ------ | ----- |
| 00 noise budget             | 123    | 147   | 08 trace flags   | 92     | 97    |
| 01 check                    | 191    | 80    | 09 trace story   | 31     | 26    |
| 02 story list               | 69     | 69    | 10 trace at      | 42     | 45    |
| 03 story run                | 86     | 82    | 11 graph machine | 70     | 65    |
| 04 trace (now lost-confirm) | 195    | 59    | 12 graph app     | 43     | 41    |
| 05 explain                  | 38     | 45    | 13 graph mermaid | 100    | 105   |
| 06 help and errors          | 89     | 83    | 07 trace default | 60     | 46    |

Real output lengths: default trace of `shop/pulse-reload-mid-add` 63 lines before, 34 after (without the file's
comments); `lost-confirm` 83 before, 47 after; the cut 95 (trace plus cut) before, 14 after; check on the errors
project 34 before, 28 after.

## 5. Kept wiring lines (the standing rule: cut Flow's wiring unless a reader needs it)

Internal wiring means runtime ids, record keys, lanes and incarnations, queue or boot internals, Flow-built keys and
internal event names, and anything the user never wrote. Default: cut. Each line below stays because an interview
question failed without it and nothing in the user's own words could replace it.

| Line kept                             | Question that justified it    | Without it                   |
| ------------------------------------- | ----------------------------- | ---------------------------- |
| `tells Shop/CartPulse[pulse-main]`    | K1 Q4 why CartPulse grew      | cause inferred, confidence 3 |
| `[main:1]` on multi-tab rows          | K1 ablation: tab of step 3, 5 | "cannot tell" twice          |
| `retries add (same attempt)`          | K1 S6 retry add twice         | "cannot tell"                |
| `fresh`, `restored` on a reload       | K1 Q5 who came back saved     | 0.25 of 1                    |
| `timer slow fired (@8000ms)`          | K3 Q2 what the user saw, when | name and time used           |
| `timed out after 60s`                 | K3 Q2 how long it waited      | inferred from two steps      |
| `settled at step 10, by checking ...` | K3 Q5 was it resolved         | "the text doesn't say"       |
| the whole command in `more:`          | K2 S5, K3 Q8 filter, command  | "cannot tell"                |
| `(app.ts:6)` on a broken rule         | K2 S6 where the rule lives    | 0, no file or line           |
| `shared by pay and checkout`          | K10 Q3 which two machines     | only `2 machines`            |

Considered and cut: `minted add#1 key {cartId}`, `ack ... landed`, `sent`, `delivered ... as`, `capture landed`, `lane
Released`, the `(Other)` and `(Begin)` tags, `(on.Add[0])`, `#35` numbers (K1 readers listed each as "could not
interpret" and none was needed for any answer), `held by (uses)`, `batches`, `edge`, `images`, `loads` and `lazy
entries` in the cut (no K9 answer used them), the `internal` column and `[0]` indexes in the graph, `raises a copy
skips` in `explain`, the `InvalidUsage  Arguments  cli` triple.

## 6. What was cut, what was redesigned, and why

- Trace default: wiring rows out (above); `ensure` and `incarnated` merge into one row; operation endings are one row
  in the user's words (`add: Carts.addLine got no response (dropped), ending unknown -> AddUnsure`); a turn row
  carries its field changes after `·`; checkpoints print states; the footer names the unknown ending and says what is
  more.
- Trace of a failed Story: the broken rule marks its step, counts under `--issues`, and says whose fault it is.
- `story run`: one footer; readable actors; unknown endings counted like the trace.
- `--at`: the cut alone, in the user's words, with who is saved and what is owed by name.
- Graph: one phrase for a guarded handler; no indexes, no rule paths, no Flow-built event names.
- `explain`: one block out by default (Q8 below). Errors: the code triple out, the cause and the fix in.
- `check`: the repeated second line out.

Kept as accepted, unchanged: the `01`/`02` shapes, mockups `07` to `10` as ideas (default trace, every flag, `--view
story`, `--at` with `UnknownCheckpoint`), JSON and `traceView`, Mermaid, every trace flag (`--limit` only gains a
better footer).

## 7. User rulings (2026-12-01)

- **Kept wiring lines** [decided: user 2026-12-01] Keep all 10 justified lines in section 5; every other piece of wiring
  stays cut to `--all` (Q1 A).
- **Single-tab rows** [decided: user 2026-12-01] A single-tab Story prints no `[main:1]` on its rows; the header still
  says `1 tab` (Q2 A).
- **Unknown ending counts** [decided: user 2026-12-01] Count unknown endings (not raw `!` rows) consistently across
  `story run`, `trace` and JSON (`summary.unknowns`) (Q3 A).
- **Sensitive values and CLI redaction** [decided: user 2026-12-01] CLI terminal text prints Schema-`sensitive` values
  as `#xxxx` (4 hex of the digest) and prints non-sensitive request inputs and fake truths plain; exported `trace.export`
  artifacts keep blanket request/fake redaction (@spec.Inspection R10, Q15) (Q4 A).
- **NoDigestKey placement** [decided: user 2026-12-01] `NoDigestKey` prints once in `flow check`, and not on `story run`,
  `trace` or `graph` stderr (@spec.Inspection R10, Q4) (Q5 A).
- **Broken rule row and source** [decided: user 2026-12-01] `trace --issues` lists a broken rule (`× rule X broke here`),
  and the failure names the rule's source (`app.ts:6`, via `locate.ts` for exported machines; omitted when inline) plus
  the rule's 1–2 source lines (Q6 A + comprehension improvement #1).
- **Multi-app story list** [decided: user 2026-12-01] `flow story list` with no `--app` keeps the flat grouped list and
  adds the count footer (`✓ 601 stories · 16 apps`) (Q7 A).
- **Explain default** [decided: user 2026-12-01] `flow explain <Machine>` drops the `raises a copy skips` block by
  default (state-and-event form keeps per-handler detail), and View 4 (`AmbiguousMachine`) uses `06`'s plain error format
  (Q8 A + comprehension improvement #5).
- **Mermaid app send edges** [decided: user 2026-12-01] The Mermaid app chart draws no send edge (matches `12-graph-app.txt`;
  Legend explains targets are chosen at run time) (Q9 A).
- **Additional comprehension improvements** [decided: user 2026-12-01] Self-transitions in `trace` print `in <STATE>`
  instead of `<STATE> -> <STATE>`; denials print `×  Actor  Event  denied: Code`; timer rows name their actor and time
  (`Checkout/Pay[checkout-1]  timer slow fired (@8000ms)`); `flow explain` context block names watched machine and
  fields (`CartChanged <- context count (Shop/Cart lines)`); `flow graph --app` shows lifecycle states when terminals
  are declared (`BROWSING … DONE`) or top-level states <= 3 (`GUEST, SIGNED_IN`, `OPEN`); `more:` brackets optional
  flags; `settled at step N` (without inferring read endpoints).

Not asked, because only code can settle them: JSON `summary.issues` was 0 where the text said 2; I left JSON unchanged
as decided, and the text change in Q3 removes the mismatch for people.

## 8. Hydrogen feature-matrix interviews (2026-12-01)

Four Gemini 4 Hydrogen (`flash`) agents were interviewed with ONLY live CLI output across 18 commands and 9 fixture
apps covering the full CLI feature matrix (`chat`, `home`, `auth`, `kanban`, `workspace`, `bank`, `number-input`,
`shop`, `wizard`): streams, keyed/paused schedules, entity domains, lazy adoption, hydration, multi-tab locks,
quarantined lanes, guard denials, `.each` traits, `story list --coverage`, `story describe`, and Mermaid.

Key productivity gaps found across non-shop apps and folded into `00` and `08` (pure host/CLI formatting, zero core
rewrites):

- **Keyed `.each` / collection diffs** (flagged by 3 of 4 agents): `{key:"t1", …} -> {key:"t1", …}` hid what changed;
  diff keyed arrays by `item.key` (`probes[t1].celsius 0 -> 19`).
- **Actor state on denials** (`shop/order-denied-late`): `×  Checkout/Pay[checkout-1] in PAYING · Placed denied: LateMayNotLeave`.
- **Hydration merge visibility** (`session/client-rename-then-hydrate`): print `hydrated <Actor> -> <STATE>` with
  kept/merged fields instead of bare `incarnated -> OPEN`.
- **Keyed/paused schedules** (`home/pause-reasons`): `Home/Room[room=lounge]  timer poll[t1] paused by Saving (56s left)`.
- **Plain causes for `NotAdopted`, `SecondTabNoPersistence`, `RecordKept`**: replace raw triples/opaque codes with
  actionable phrasing (`dropped (NotAdopted; ensure first)`, `read-only: another tab owns persistence`, `lane quarantined:
  newer format on disk`).
- **Lazy & stream visibility in `graph` / Mermaid + grouped `--coverage`**: tag `(lazy)` entries in `graph --app` and
  Mermaid, print `stream` operations with entry names, and group `story list --coverage` by machine with counts.

Considered and deferred (invasive core changes): stream push/connect trace frames, active pause-reason delta sets,
entity-store cache diffs (@task.V3.T171), and full nested wizard state trees inside `graph --app` (`graph <Machine>`
already prints them).
