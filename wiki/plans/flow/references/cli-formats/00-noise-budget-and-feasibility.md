# Feasibility of `flow trace` and `flow graph` output, from today's code

**Bottom line:** every trace row and every graph row except 4 is buildable now or with one small change; nothing
today's CLI does is lost. Trace: 35 of 35 inventory rows Now; of the 8 "shown nowhere" items 3 Now, 2 Small, 3 New
evidence. Graph (27 rows, split to 30 entries): 26 Now, 1 Small, 0 New, 3 Not possible. Paths are under
`packages/flow-state-v3/src/`; `c/` is `core/`, `h/` is `host/`. No `flow graph` command exists yet (main.ts:362
lists check, explain, story, trace); it is new CLI code over data `explain.ts:43` already reaches.

Three corrections to the earlier drafts: guard deny codes (`EmptyCart`), "updates lines, adding" and
"sends Checkout/Pay CardChosen" are not in the compiled graph (guards, updates and sends are closures; see G4b,
G5, G6b), and `--app shop` holds pay, shopper, cart, badge, checkout only (CartPulse, MiniCart are other apps).

## Noise budget (the trace standard for T31)

- Default view, with any filter: no evidence numbers (`#46`), no rule paths (`on.Grew[0]`), no `(Other)` or
  `(Turn)` tags, no attempt or call ids, no `key:"add#1"` in request payloads. All of these show under `--all` only.
- Time only when it moves: no `@0ms`; `@120ms` only on a step where the clock advanced.
- Readable names everywhere, `--all` and `--full` included: `Shop/Cart[owner=main]`, never `actor/Shop/Cart/{...}`.
- One summary: the verdict is part of the footer line, not a second block.
- No meta-notes in the output (no "(substring of the key)", no row counts); explain a filter in a `#` header.
- Keep the useful marks: `restored`, `fresh`, `dropped at response`, `!` unknown endings, `×` denials.
- `--all`: full detail, readable: short ids (`add#1`, `call#10`), ack and capture writes one line each, 92 columns.
- `--full`: memory as an aligned `key: value` list under the row, changed keys only (all keys on an incarnation).

## Trace flags and modes (h/cli/main.ts:296-346); each keeps working in `trace-flags.txt`

| Flag                   | Today                                                           | Kept?                         |
| ---------------------- | --------------------------------------------------------------- | ----------------------------- |
| `<story-id>`           | the Story to run                                                | yes                           |
| `--project-root <dir>` | folder with flow.config.ts, default `.`                         | yes, not shown                |
| `--format text\|json`  | json = `traceView` + checkpoints (+ `verdict` on failure)       | yes, json unchanged           |
| `--step <n>\|<a>..<b>` | step filter                                                     | yes                           |
| `--actor <text>`       | substring of the raw actor key (h/trace-filters.ts:6)           | yes; Small: match display too |
| `--issues`             | issue, denial, dropped, refused, failed rows                    | yes                           |
| `--all`                | plumbing: tasks, reports, flush writes, raw attempt ids, memory | yes                           |
| `--full`               | full memory on published rows                                   | yes                           |
| `--limit <n>`          | body lines, default 200, 0 = all                                | yes                           |
| `--help`               | effect/cli help                                                 | yes                           |
| exit codes             | 0 pass, 1 verdict failure (trace + verdict block), 2 refusal    | yes                           |

New: `--at <checkpoint>` (flag and renderer; the data is Now) and `--view story` (renderer only). Caveat:
`--actor 'Cart[owner=main]'` matches nothing today: the key is `Shop/Cart/{"owner":"main"}`, not the display name.

## Trace: the 35 inventory rows (T1 to T35, inventory order)

All 35 are **Now**: each is a field of `Evidence` (c/evidence.ts), of the `TraceView` (h/trace-view.ts) or a text
rule in h/trace-text.ts that exists and prints today.

| Rows                                                | Class | Data                                               |
| --------------------------------------------------- | ----- | -------------------------------------------------- |
| T1-T5 header, filters echo, step header, tab, `#n`  | Now   | summary :431; headerOf trace-text.ts:219           |
| T6-T12 turn, place, cause, emits, members, steps    | Now   | Evidence.Turn evidence.ts:141, Part :82            |
| T13-T19 minted, id, sent, request, ended, delivered | Now   | evidence.ts:154-176; Request trace-record.ts:57    |
| T20-T23 diff, full memory, published, incarnated    | Now   | Published evidence.ts:222; merge trace-text.ts:52  |
| T24-T27 ack write, flush, task, report events       | Now   | TraceRecord Write, Task, Report trace-record.ts:57 |
| T28-T33 denied, unhandled, paused, lane, issue, end | Now   | evidence.ts:181-231                                |
| T34 footer: turns, denials, issues                  | Now   | summaryOf trace-text.ts:253                        |
| T35 the four filter flags                           | Now   | TraceViewOptions trace-view.ts:55                  |
| extra: readable actor `Shop/Cart[owner=main]`       | Now   | split the key at the last `/` (c/world.ts:62)      |
| extra: `unknowns` in the footer                     | Now   | summary.unknowns trace-view.ts:82,442              |

## Trace: the 8 "shown nowhere" items

| #   | Item                                         | Class        | Data or change                                                              |
| --- | -------------------------------------------- | ------------ | --------------------------------------------------------------------------- |
| 1   | runtime cut at a checkpoint (`--at`)         | Now          | `ran.checkpoints[name]` is a `Cut` (run.ts:155); text gets `{}`             |
| 2   | unknown count; held writes                   | Now          | summary.unknowns; `Cut.records.batches[].status`                            |
| 3   | what a reload restored                       | Small        | Act.Started (c/actor-writes.ts:52) has `origin`; carry it                   |
| 4   | verdict detail                               | Small        | fail: explain.ts:146 prints it; pass: `ruleCoverage([ran])` coverage.ts:283 |
| 5   | the turn's sender machine                    | New evidence | `Mail.Event` (c/world.ts:412) has no sender; add it to 4 types              |
| 6   | persistence edge, images, loads              | Now          | `Cut.edge`, `Cut.records.loads`, `images` (run.ts:155-228)                  |
| 7   | request status at the time                   | New evidence | status is as at run end (trace-record.ts:50); world must stamp              |
| 8   | schedule arm, fire, disarm; context; capture | New evidence | only Paused, Resumed exist (evidence.ts:201-208)                            |

Item 3: `Cut.records.loads` (tab, step, status) and `Cut.tabs` are Now and print in `--at`; only restored versus fresh
per actor is Small (actor-writes.ts:52, evidence-of.ts:69 and :243, evidence.ts:219, trace-events). Item 5: the kind
of source (send, firing, ending) is Small (`Change.Turn.trigger`, c/apply.ts:272); the sender actor is New evidence
(Mail.Event, Trigger.Event trigger.ts:12, Act.Turned, Evidence.Turn). Item 8: `Cut.timers` shows what is armed now.

## Graph: the 27 inventory rows (G1 to G27; rows 4, 6 and 16 split)

Source is the compiled machine (`Compiled`, c/compiled.ts:535), reached like `explain.ts:43` (config apps, slots).

| Row                                              | Class        | Data, or why not                                                    |
| ------------------------------------------------ | ------------ | ------------------------------------------------------------------- |
| G1 id, persisted                                 | Now          | Compiled.id, persist :536                                           |
| G2 states, nesting, default child                | Now          | Node :149 (`parent`, `children`, `default`), `initial`              |
| G3 handlers: event, target, history              | Now          | Alternative compiled-slots.ts:185; Target :134                      |
| G4a guard kind and slot id                       | Now          | Guard :50: InState, Check (slot id), Idle, Retryable, Port          |
| G4b guard deny codes                             | Not possible | `Check` is a closure that returns `Denial` at run time              |
| G5 memory fields a handler updates               | Not possible | `update` is a `Slot` closure; only "has update" is known            |
| G6a raises, notifies, exit, emits                | Now          | Alternative.raises, notifies, exit, emits :185                      |
| G6b send targets                                 | Not possible | `Action.Send` ref and event are closures (:78); count only          |
| G7 operation commits per handler                 | Now          | Action Commit, Retry, Cancel, Lookup `operation`                    |
| G8 outcome routes                                | Now          | Operation.Write success, failure, notSent, unknown :293             |
| G9 context slots                                 | Now          | ContextSlot :580; app refs `app.machines[k].context`                |
| G10 `onContext` reactions                        | Now          | CompiledInternals.reactions :566 (InternalsId)                      |
| G11 traits, subroutines, `.each` max             | Now          | FragmentSlot :446 (`each.max`, `exits`, `callbacks`)                |
| G12 schedules by name                            | Now          | Node.schedules; ScheduleCodecs :136                                 |
| G13 lazy entries                                 | Now          | `lazyEntriesOf(app)` h/setup.ts:99 (static)                         |
| G14 check warnings in footer                     | Now          | `machineWarnings`, `appWarnings` c/warnings.ts:235,263              |
| G15 schedule pause reasons                       | Now          | ScheduleCodecs.reasons :136                                         |
| G16a internal versus public events               | Now          | EventEntry.public :205                                              |
| G16b event payload fields                        | Small        | EventEntry holds a Schema; keep field names (compiled-parts.ts:391) |
| G17 memory fields: input, constant, private      | Now          | CompiledInternals.fields; Field.source :186                         |
| G18 operation contract, verb, policy             | Now          | Operation.contract, verb, concurrency :293                          |
| G19 lane key, idempotency                        | Now          | Operation.keyFields, idempotency                                    |
| G20 placement `when`, placeholder                | Now          | Placement :121 (presence only: closures)                            |
| G21 `onProps`, props                             | Now          | CompiledInternals.propReactions; PropsEntry :489                    |
| G22 rules: invariants, turns, terminals          | Now          | Compiled.rules, CompiledRules :518                                  |
| G23 fragment wiring, actor refs                  | Now          | FragmentSlot :446; fixtures/shop/grown-app.ts:32-36                 |
| G24 handler place `on.Add[0]` per edge           | Now          | Alternative.at; same text as the trace's `(on.Add[0])`              |
| G25-G27 drops: schemas, derived paths, reconnect | Now          | data exists; not shown by design                                    |

## Small changes needed, one line each

1. h/cli/main.ts:340: pass `ran.checkpoints` and `ran.end` to the text view (today `{}`); add `--at`, `--view`.
2. `restored: boolean` on Act.Started, Evidence.Incarnated, the view event and its text (restored or fresh).
3. h/cli/main.ts: call `ruleCoverage([ran])` for "rules exercised n of m" in the verdict line.
4. h/trace-view.ts:397: also match `--actor` against the display name.
5. A `load` view event per `Cut.records.loads` entry, merged into its step (the reload boundary row).
6. `--at --format json`: a JSON mapper for `RuntimeCut` (Option, Map, Set values).
7. compiled-parts.ts:391: payload field names on EventEntry (only for G16b; the mockups do not use it).
