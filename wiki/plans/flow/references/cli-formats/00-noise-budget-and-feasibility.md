# Noise budget and feasibility of the CLI outputs, from today's code (revised after the interview round, see 14)

**Bottom line:** every trace row and every graph row except 4 is buildable now or with one small change; nothing
today's CLI does is lost. Trace: 35 of 35 inventory rows Now; of the 8 "shown nowhere" items 3 Now, 2 Small, 3 New
evidence. Graph (27 rows, split to 30 entries): 26 Now, 1 Small, 0 New, 3 Not possible. Paths are under
`packages/flow-state-v3/src/`; `c/` is `core/`, `h/` is `host/`. Update 2026-11-30: `flow graph`, `flow story describe`
and `trace --at` now exist in code (the file:line pointers below are from the first draft); `trace --view` does not.

Three corrections to the earlier drafts: guard deny codes (`EmptyCart`), "updates lines, adding" and
"sends Checkout/Pay CardChosen" are not in the compiled graph (guards, updates and sends are closures; see G4b,
G5, G6b), and `--app shop` holds pay, shopper, cart, badge, checkout only (CartPulse, MiniCart are other apps).

## Noise budget (the standard for every output, settled by the interview round in 14)

The default view of every command shows only the user's own words: their actors (`Shop/Cart[owner=main]`), events,
operations, states, timers, rules and files. Anything Flow built is under `--all`, never lost.

- Cut by default, shown under `--all` only: evidence numbers (`#46`), rule paths (`on.Add[0]`, `states.X.on.Y[0]`),
  `(Other)`/`(Begin)` tags, attempt, call and lane ids (`add#1`, `call#10`), minted rows, ack/capture/flush/task
  rows, sent/delivered rows, `key:` payloads, queue and boot internals, Flow-built event names (`form.Typed`).
- Kept by default because a reader needed it, with the question that justified it (table in 14): `tells <actor>`,
  the tab on every row of a multi-tab Story (omitted on 1-tab Stories), `retries add (same attempt)`, `fresh`/`restored`,
  named timers with their actor and time, checkpoint states, the named unknown ending, the `more:` line with bracketed
  optional flags, and the 1-2 source lines of a broken rule.
- Self-transitions in trace print `in <STATE>` instead of `<STATE> -> <STATE>` so real state changes stand out;
  denials print `×  <Actor> in <STATE> · <Event> denied: <Code>`.
- Keyed `.each` / collection diffs print field-level deltas per item key (`probes[t1].celsius 0 -> 19`) instead of
  collapsing to `{key:"t1", …} -> {key:"t1", …}`.
- Feature-matrix rows (all pure host formatting over existing evidence/model): keyed/paused schedules print
  `<Actor>  timer <name>[<key>] paused by <Reason> (<left>)`; hydration prints `hydrated <Actor> -> <STATE>` with
  changed fields; `NotAdopted`, `SecondTabNoPersistence` and `RecordKept` print plain causes; `flow graph --app` and
  Mermaid mark `lazy` entries and list `stream` operations with entry names; `story list --coverage` groups by machine.
- Time only when it moves: no `@0ms`; `@120ms` on a step where the clock advanced.
- Readable names everywhere, `--all` and `--full` included: `Shop/Cart[owner=main]`, never `Shop/Cart/{"owner":"main"}`
  or `actor/Shop/Cart/{...}`. In CLI terminal text, only Schema-`sensitive` fields print as `#c9b8` (4 hex of the digest),
  never `hmac:` plus 40 digits; non-sensitive request inputs and fake truths print plain (exported `trace.export`
  artifacts keep blanket request/fake redaction).
- One summary: the verdict is part of the footer line; failures list under it, each with a `next:` command.
- One word for one thing: an unknown ending is counted the same by `story run`, `trace` and JSON (`summary.unknowns`).
- Say who is wrong: `1 broken rule in your program`; `an error in the Story's script, not in the machines`.
- No meta-notes in the body; a filter is explained in the header (`· only issues`).
- Keep the useful marks: `restored`, `fresh`, `dropped`, `!` unknown endings, `×` denials and broken rules.
- `--all`: full detail, readable: short ids, 92 columns. `--full`: memory as an aligned list, changed keys only.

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
| `--full`               | changed memory keys only, aligned (`old -> new`)                | yes                           |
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

## Small changes added by the interview round (each is code for the build step, none is built here)

8. CLI terminal text digests only Schema-`sensitive` fields as `#xxxx` (4 hex of the digest), keeping non-sensitive
   request inputs and fake truths plain (exported `trace.export` artifacts keep blanket request/fake redaction per
   @spec.Inspection R10, I8). `NoDigestKey` warns once in `flow check` as a `WARNING` in `checks.ts`, not on `story run`
   or `trace` stderr.
9. A broken rule prints at its step as `× rule X broke here` and counts under `--issues`; `trace --issues` of a failed
   Story prints "no issue recorded" today.
10. The rule's source file, line (`app.ts:6`) and 1-2 source lines on the failure: extends `locate.ts` (`Location` with
    snippet lines, `namedId` for machines, `invariants`/`turns` path lookup; omitted for cross-file shared `rules(Def)`
    or inline `runRules`).
11. `tells <actor>` row from the existing downstream `Published` evidence; `retries add (same attempt)` from
    `[retry add]`; self-transitions print `in <STATE>` instead of `<STATE> -> <STATE>`; denials print
    `×  <Actor>  <Event>  denied: <Code>`; timer lines name their actor and time
    (`Checkout/Pay[checkout-1]  timer slow fired (@8000ms)` from `Evidence.Schedule`).
12. `timed out after 60s`: the call's start time is on the request evidence; the end is the ending's time.
13. Footer says `settled at step N` for a resolved unknown ending (from the cancelling turn's step).
14. `ConfigLoadFailed NotLoaded` passes the dynamic `import()` error into `details.other` (`discover.ts`, `messages.ts`);
    `AmbiguousMachine` in `explain` uses the same plain error format as `06`.
15. `story run` and `trace` count unknown endings the same way (`summary.unknowns`, omitting `0 issues` when unknown
    endings > 0).
16. `--at` prints the cut alone; named timers from `Cut.actors[].schedules`, held lanes + reason from `Cut.lanes` +
    `Cut.owed` + `Minted.step`, and `saved on the device` from `Cut.records.stored` + `compiled.persist`.
17. `flow graph --app` prints lifecycle states on `machines` rows when terminals are declared (`BROWSING … DONE`) or
    top-level states <= 3 (`GUEST, SIGNED_IN`, `OPEN`), and omits when > 3 states with no declared terminal.
18. `flow explain <Machine>` context block prints watched machine and fields (`CartChanged <- context count (Shop/Cart lines)`).
19. Feature-matrix host formatting (Hydrogen interview round 2, see `14` §8): field-level deltas on keyed `.each` arrays
    (`probes[t1].celsius 0 -> 19`); current state on denial rows (`in PAYING · Placed denied: LateMayNotLeave`);
    keyed/paused schedule lines (`timer poll[t1] paused by Saving (56s left)`); `hydrated <Actor> -> <STATE>` with
    merged diff; plain wording for `NotAdopted`, `SecondTabNoPersistence`, `RecordKept`; `lazy` tag in `graph --app` &
    Mermaid; `stream` operations in `graph --app` with entry names; machine-grouped `story list --coverage`.

