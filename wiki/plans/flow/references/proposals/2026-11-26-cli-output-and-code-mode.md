---
proposal cli-output-and-code-mode
status accepted user 2026-11-26
    proposed 2026-11-26
description Prettifies flow check, story and trace with flat code-mode --format json and step-grouped text, separate from graph/explain; Q1-Q5 accepted.
---
# CLI Output Prettification & Code-Mode Design (proposed)

**Bottom line:** Upgrade the existing `flow` commands (`check`, `story list`, `story run`, `trace`) into a fast,
high-signal debugging helper for both **code-mode JS scripts** (`--format json` + a `traceView(run)` JS helper) and
**direct reading** (`--format text`, step-grouped and compacted). Keep `flow graph` and `flow explain` separate and
deferred in @task.V3.T154, and keep `flow debug` deferred in @task.V3.T157. Place this prettification task at the front
of P5 (unblocked by @task.V3.T49) so agents use it throughout P5 while building Streams, Entity Store, Lazy Features
and Hydration.

**Why now:** Today `flow trace` dumps >50% low-level `Task` plumbing and full 350-char `Published.memory` JSON objects
per turn, drops `Issue.slot` and `Turn.steps`/`skipped`, leaks `Flow.private` fields, and `flow story run` swallows the
real error into an empty `RunFailed`. Meanwhile @task.V3.T29 and @task.V3.T31 sit at the very end of P5, after the
hardest features are already built.

**Read first:** @plan.CommandLine (O1-O4), @plan.Inspection (O4-O6), @plan.Diagnostics,
code:packages/flow-state-v3/src/core/evidence.ts, code:packages/flow-state-v3/src/host/trace.ts,
code:packages/flow-state-v3/src/host/cli/main.ts, code:packages/flow-state-v3/src/host/cli/check.ts.

---

## 1. Capture & Redaction Audit

### 1.1 Already captured today, currently dropped by the CLI

Every item below already exists in memory during a run, but `trace.ts` or `main.ts` drops it:

- **`Evidence.Issue.slot`** (code:packages/flow-state-v3/src/core/evidence.ts#Issue) — names the exact callback slot
  that threw or returned an invalid value; dropped by `trace.ts:167-171`.
- **`Evidence.Turn.steps` and `Turn.skipped`** (code:packages/flow-state-v3/src/core/evidence.ts#Turn) — fragment
  instance `Start`/`End(cause)`/`Freeze`/`Thaw` and skipped `.each` fan-out copies; dropped by `trace.ts:139-140`.
- **`Part.address`, `Part.cause`, `Part.emits`** (code:packages/flow-state-v3/src/core/evidence.ts#Part) — which
  instance ran and why; dropped by `trace.ts:80`.
- **`Evidence.Published.why` and `Published.instances`** (code:packages/flow-state-v3/src/core/evidence.ts#Published) —
  whether a publication came from `Begin`, `Turn` or `Other`; dropped by `trace.ts:175-176`.
- **`Batch.reason`, `Batch.removes`, `Batch.answered`** (code:packages/flow-state-v3/src/host/testing/fake-store.ts) —
  why a storage write was refused and what keys it removed; dropped when building `TraceRecord.Write` in `run.ts:1641`.
- **`Step.create` input/props and `Step.ensure` wiring** (`trace.ts:109-110`).
- **The actual failure in `flow story run`** (`main.ts:52-54`): `runOnce` maps every `StoryFailed`, `StoryTurnLimit`
  and `FlowError` into a bare `RunFailed` with `details: {}`, throwing away the failing step, problem text and
  diagnostics.

### 1.2 Captured today, simplified/compacted by default (anti-firehose rules)

We keep capturing these in `Trace` (so `--all` and run rules still see everything), but simplify them in default output:

- **`TraceRecord.Task` (`work#2 wake started/Done`, `work#3 store#1 started/Done`):** >50% of every trace. **Hidden by
  default** unless `failed === true` (cleanup failed). Shown with `--all`.
- **`TraceRecord.Report`:** Fires on every Owner close, usually `causes: 0`. **Hidden by default** unless `causes > 0`.
- **`TraceRecord.Write`:** Routine `flush landed` writes are **hidden by default** (shown with `--all`). Always show
  `acknowledge` (compacted to `ack pay#1 landed`), and always show any `refused` or `aborted` write with its `reason`.
- **`Evidence.Published.memory`:** Never dump the full memory JSON on every turn by default. Compute a **shallow field
  diff** against that actor's previous published memory (`diff: { field: { from, to } }`). In `--format text`, cap
  rendered values so large arrays/strings never blow up a line (strings > 80 chars truncate with `…`; arrays > 3 items
  print `[N items]` or first 2 + `…+N`; `--format json` keeps full untruncated values). Full memory stays behind
  `--all` (and `--full` in `--format json`).
- **Long `AttemptId` hex strings (`att-000000000000000000006d61696e3a31-1`):** Map to deterministic run-local aliases
  (`pay#1`, `pay#2`, scoped per operation name) in text and JSON (`attempt: "pay#1"`, with `attemptId` only under
  `--all` or JSON metadata).
- **Tab prefix (`main:1`):** In text mode, print the tab once in the header when a run has a single tab/open; print
  `[tab]` inline only when a run has multiple tabs/opens or when the tab changes.
- **Clean apps in `flow check`:** Collapse `0 errors, 0 warnings` apps into one summary line
  (`16 apps checked: 0 errors, 7 warnings`), printing per-app lines only for apps with findings (or `--all`). Fix
  pluralization (`1 warning`, not `1 warnings`).

### 1.3 Cheap additions to capture now

- **`now: number` on `TraceEvent`:** `run.ts:316,784` already tracks `clock.now()`; attach it to every `TraceEvent` so
  every line and JSON record carries virtual clock milliseconds without summing `advance` steps.
- **`step: number` on `TraceEvent`:** `run.ts:781,1094` already tracks `stepAt`; attach it so async completions, timers
  and writes correlate directly to their owning Story step (`events.filter(e => e.step === 5)`).
- **`reason` and `removes` on `TraceRecord.Write`:** Copy from `Batch` in `run.ts:1641-1646`.
- **Partial `trace` + `step` on rejected runs:** Carry `step`, `now` and the partial `trace` on `StoryFailed` /
  `StoryTurnLimit` / `FlowError` rejections so `flow story run` can show the exact failure and the last ~10 events
  leading up to it.

### 1.4 Future P5 capture (extensibility contract)

Upcoming P5 slices will add new runtime facts; the flat event schema and JSON envelope are designed as open, additive
`kind` rows so no P5 feature forces a breaking CLI redesign:

- **Rules & Verdict (@task.V3.T106, @task.V3.T114):** No `RuleBroken` runtime evidence (Story-only judging). `story
  run` and `trace` gain an optional `verdict: { passed, broken, neverBroke, unfinished, inconclusive }` block and
  `UnusedWireRule` diagnostics; exit `1` on broken/unfinished verdict, `2` on script fault or rejected run.
- **Streams (@task.V3.T25):** New flat event kinds (`session`, `delivery`, `missed`, `catchUp`, `streamDown`) sharing
  `{ seq, step, now, tab, kind, actor, op, key }`.
- **Entity Domains (@task.V3.T24, @task.V3.T125, @task.V3.T126):** New flat event kinds (`repair`, `skip`, `prediction`,
  `tombstone`, `contest`, `audit`) sharing `{ seq, step, now, tab, kind, domain, entity, key }`.
- **Lazy Features (@task.V3.T48) & Hydration (@task.V3.T115):** New flat event kinds (`adopted`, `adoptionFailed`,
  `dehydrate`, `hydrate`) plus checkpoint `hydration` summary.
- **Schedule lifecycle (@task.V3.T49) & `Denied` detail (@task.V3.T29):** Schedule `arm`/`fire`/`restart`/`disarm`
  alongside existing `paused`/`resumed`; `Denied` gains `at` and `guard`; `Turn` gains schedule `cause`.

### 1.5 What we must NOT capture or leak in CLI output

Enforced by one shared sanitizer at the CLI / `traceView` boundary (@plan.Inspection.O5, @plan.Diagnostics.O3):

- **`Flow.private` memory fields:** Currently leaked because `Evidence.Published` uses `shownIn` without stripping
  private fields (`core/evidence-of.ts:204`, `trace.ts:176`). CLI output MUST strip `Flow.private` fields (replacing
  with `"[private]"` or omitting, using each machine's `Compiled` field metadata) before printing or diffing.
- **`sensitive: true` and `Schema.Redacted` values:** Never printed raw; redacted consistently with `printValue`
  (`Redactable.symbolRedactable`) and HMAC-digested once @task.V3.T49 adds the runtime HMAC key.
- **Raw `Cause`, stack traces, fiber ids, internal closure paths:** Never emitted to stdout or stderr.
- **Internal runtime keys and ids:** Do not expose `Published.incarnation`, `Published.instances[].id`, raw `\u0000`
  alarm map keys, or `LOCAL_PREFIX` (`~1`) in default text output; keep internal storage keys (`actor/...`, `owed/...`)
  behind `--all`.
- **Terminal control / bidi injection:** Escape C0/C1/DEL/line-separator/bidi characters via `render.ts`'s `UNSAFE`
  escaper on all interpolated text strings (not just `Diagnostic`s).

---

## 2. Code-Mode First `--format json` & `traceView(run)`

Code-mode harnesses (Claude Code, Codex, Antigravity) write short JS scripts to `.filter()`, `.map()` and `.reduce()`
results. Every command (`check`, `story list`, `story run`, `trace`) accepts `--format text|json` (default `text`):

### 2.1 Shared JSON envelope (@plan.CommandLine.O3)

One newline-terminated JSON document on stdout (or on **stderr** with `status: "failed"` and exit `2` on invocation or
Story failure, so code-mode scripts can always `JSON.parse()` stderr when `--format json` is passed), with zero logs or
ANSI:

```json
{
  "version": 1,
  "command": "trace",
  "status": "completed",
  "data": {
    "summary": { "story": "shop/usual", "tabs": ["main:1"], "steps": 28, "turns": 19, "denials": 1, "issues": 0, "unknowns": 0 },
    "steps": [{ "step": 5, "seq": 24, "now": 3000, "tab": "main:1", "label": "send Checkout/Pay/checkout-1 PayRequested", "turnCount": 1, "issueCount": 0 }],
    "checkpoints": [{ "name": "paid", "seq": 78, "step": 10, "now": 5000, "actors": { "Checkout/Pay/checkout-1": { "state": "PAID", "memory": { ... } } } }],
    "events": [ ... ]
  },
  "diagnostics": []
}
```

Including `summary`, `steps` and `checkpoints` (with full sanitized actor state at each checkpoint) beside `events`
lets code-mode scripts inspect totals or read full checkpoint memory in one expression even when `events` emits `diff`
only (Q4 A).

### 2.2 Flat, plain-JS trace records (no Effect `Option` or nested `TaggedEnum` wrappers)

Every event in `data.events` is a flat object with consistent top-level keys (`seq`, `step`, `now`, `tab`, `kind`) and
plain JS values (`null` instead of `Option.none()`, arrays instead of `Set`, plain objects instead of `Map`):

```json
{
  "seq": 25,
  "step": 5,
  "now": 3000,
  "tab": "main:1",
  "kind": "turn",
  "actor": "Checkout/Pay/checkout-1",
  "event": "PayRequested",
  "from": "CARD",
  "to": "PAYING",
  "parts": [{ "at": "on.PayRequested[1]", "node": "root", "to": "PAYING", "address": "", "emits": [] }],
  "members": [{ "kind": "commit", "op": "pay", "key": { "intentId": "pi1" } }],
  "steps": [],
  "skipped": []
}
```
```json
{
  "seq": 27,
  "step": 5,
  "now": 3000,
  "tab": "main:1",
  "kind": "published",
  "actor": "Checkout/Pay/checkout-1",
  "state": "PAYING",
  "why": "Turn",
  "diff": { "paymentMethodId": { "from": null, "to": "visa" } }
}
```

### 2.3 Code-mode ergonomics: CLI `--format json` + in-process `traceView(run)`

```js
// Via CLI (works from any shell or code-mode sandbox):
const { data } = JSON.parse(execFileSync("flow", ["trace", "shop/usual", "--format", "json"], "utf8"))

// 1. Every turn where `notice` changed, or anything was denied/errored:
data.events.filter((e) => e.kind === "denied" || e.kind === "issue" || (e.kind === "published" && "notice" in e.diff))

// 2. Full lifecycle of one attempt:
data.events.filter((e) => e.attempt === "pay#1").map((e) => [e.seq, e.step, e.now, e.kind, e.reason ?? e.event])
```

Exposing the exact same projection as `traceView(run, options?)` from `flow-state/testing` lets code-mode scripts inside
the workspace skip the ~5s CLI discovery startup entirely (`traceView(await usual.run()).events.filter(...)`).

### 2.4 JSON shapes for the other commands

- **`flow check --format json`:** `data: { summary: { apps, errors, warnings }, apps: [{ id, errors, warnings, findings: [{ severity, code, reason, path, file, line, export, summary, help }] }] }`.
- **`flow story list --format json`:** `data: { stories: [{ id, app }] }`.
- **`flow story run <id> --format json`:** `data: { story, status, steps, turns, denials, issues, checkpoints: [{ name, seq, now, actors: [{ actor, state }], unsettled }], failure: null | { step, now, code, summary, recentEvents } }`.

---

## 3. Default `--format text` Output Specs

### 3.1 `flow trace <story-id>`

Flags: `--format text|json`, `--step <n | from..to>`, `--actor <substring>`, `--issues`, `--all`, `--limit <n>`
(default `200` lines in text mode, printing `... N more lines; pass --step, --actor, --issues, or --limit 0`;
`--format json` is always complete), `--project-root`.

**Before (`shop/usual`, 34 lines):** 18 lines of `task work#...`, full 350-char `published` JSON blobs, 38-char hex
attempt ids, flat ungrouped list.

**After (default `--format text`, ~11 lines for the same 34 events):**
```text
story shop/usual  (1 tab: main:1)

step 0  @0ms  ensure Checkout/Pay/checkout-1
  #6   incarnated Checkout/Pay/checkout-1 -> IDLE

step 2  @1000ms  send Checkout/Pay/checkout-1 Start {cartId:"c1", intentId:"pi1"}
  #15  turn Checkout/Pay/checkout-1 Start  IDLE -> CARD  (states.IDLE.on.Start[0])
  #16  diff cartId="" -> "c1", intentId="" -> "pi1", address={name:"Ada Lovelace", ...}

step 4  @3000ms  world Shop.confirm hold at request
step 5  @3000ms  send Checkout/Pay/checkout-1 PayRequested {paymentMethodId:"visa"}
  #25  turn Checkout/Pay/checkout-1 PayRequested  CARD -> PAYING  (on.PayRequested[1])  [commit pay {intentId:"pi1"}]
  #26  minted pay#1  key {intentId:"pi1"}
  #27  diff paymentMethodId=null -> "visa"
  #32  ack pay#1 landed
  #34  sent pay#1
```

**Failure, denial, wire and emit lines in default text mode:**
```text
step 6  @3000ms  send Checkout/Pay/checkout-1 PayRequested {paymentMethodId:"visa"}
  #36  denied PayRequested at Checkout/Pay/checkout-1  [InFlight]
  #38  request Shop.confirm {intentId:"pi1", ...}  dropped at response
  #40  ended pay#1  unknown NoResponse  -> Checkout/Pay/checkout-1
  #42  issue GuardDefect at states.UNSURE.on.CheckTick[0]
  #44  emitted Focus  {target:"trigger"}  at Ui/Menu/main
```

### 3.2 `flow story run <story-id>`

**Pass:**
```text
story shop/usual  ok  (28 steps, 19 turns, 1 denial, 0 issues)
  checkpoint paid      #78   @5000ms   Checkout/Pay/checkout-1=PAID
  checkpoint declined  #121  @7000ms   Checkout/Pay/checkout-1=CARD
  checkpoint retried   #189  @8500ms   Checkout/Pay/checkout-1=PAID
  checkpoint left      #256  @8500ms   Checkout/Pay/checkout-1=LEFT
  checkpoint end       #272  @12500ms  Checkout/Pay/checkout-1=LEFT
```

**Failure (replaces today's empty `RunFailed`):**
```text
story shop/broken  FAILED at step 6 (@5000ms)
  StoryTurnLimit (Failure): turn limit reached (Turns)
  recent:
    #45  turn Checkout/Pay/checkout-1 CheckTick  UNSURE -> UNSURE
    #46  issue GuardDefect at states.UNSURE.on.CheckTick[0]
  next: flow trace shop/broken --step 5..6
```

### 3.3 `flow check` and `flow story list`

- **`flow check [--app <id>] [--all] [--format text|json]`:**
  ```text
  16 apps checked: 0 errors, 7 warnings (12 clean apps hidden; pass --all to list)
  app chat  0 errors, 2 warnings
    warning CancelOnOwnedLane  Chat/Upload.whenAbandoned.0  fixtures/chat/machines/upload.ts:52 (Upload)
      cancels upload, saved work of this actor's own lane, when abandoned
    ...
  ```
- **`flow story list [--app <id>] [--format text|json]`:** Filters by exact `entry.app.id` (e.g. `"bank"`, not folder
  name `"transfers"`). Note: filtering skips other apps' Story globs/imports, though `flow.config.ts` itself still
  imports `fixtures/index.ts` until lazy config discovery is added later.

---

## 4. Compatibility, Blast Radius & Task Placement

Verified by the Test & Compatibility Auditor:

- `tests/transfers/trace.test.ts:154-158` pins `render(run.trace, "text")` byte-for-byte against
  `lost-then-reload.trace.txt`. Keeping `render(trace, "raw")` (or keeping `render(trace, "text")` for the raw debug
  format and using `render(trace, "pretty")` / `render(trace, "json")` in `flow trace`) keeps `lost-then-reload`
  and `tests/rules/played.ts` intact, or we update the 1 golden file cleanly (see Q1).
- `tests/cli/cli.test.ts:42, 46-75` and `tests/tooling-faults.ts:224` (`trace-own-path`) are the only other tests
  coupled to exact `flow trace` / `flow story run` text lines — small, localized update.
- **Task placement:** Create **one new P5 task** (@task.V3.T169) placed at the **front of P5** (before
  @task.V3.T137, since it needs nothing from `T49`). Update @task.V3.T29 and @task.V3.T31 to build on this shared JSON
  envelope, sanitizer and step-grouped renderer instead of duplicating them. @task.V3.T154 (`flow graph` and `flow
  explain`) stays deferred.

---

## 5. Decisions for the User

**Q1. `render(trace, "text")` vs. new default `flow trace` format** [decided: user 2026-11-26] A, all questions accepted. Why: one clean step-grouped text default everywhere, with `"raw"` and `"json"` available. Reverse: keep `render(trace, "text")` flat and add `"pretty"` for `flow trace` only.

- A. (recommended) Make step-grouped, compacted output the new default for `flow trace` AND `render(trace, "text")`,
  add `render(trace, "raw")` for the flat line-per-event format (and `render(trace, "json")`), and update the one
  golden snapshot (`tests/transfers/trace.test.ts`). One clean text default everywhere.
- B. Keep `render(trace, "text")` as the old flat dump and add `render(trace, "pretty")` for `flow trace` only. Zero
  snapshot churn, but two competing text formats in the codebase.

**Q2. `Flow.private` fields in CLI trace output** [decided: user 2026-11-26] A, all questions accepted. Why: closes the current `Flow.private` leak in `trace.ts:176` immediately. Reverse: defer redaction to @task.V3.T49.

- A. (recommended) Strip `Flow.private` memory fields from CLI `trace` text and JSON (and `traceView` by default, with
  `{ includePrivate: true }` for internal tests), closing the current leak in `trace.ts:176`.
- B. Keep raw `Published.memory` in `flow trace` for now and defer redaction to @task.V3.T49.

**Q3. Include `traceView(run)` JS helper in `flow-state/testing` in this task?** [decided: user 2026-11-26] A, all questions accepted. Why: gives code-mode scripts fast in-process access to the same flat JS view without CLI startup overhead. Reverse: CLI `--format json` only until @task.V3.T29.

- A. (recommended) Yes — export `traceView(run)` returning the exact same flat JS structure as `flow trace --format
  json`, so code-mode scripts in the repo run in milliseconds without CLI startup overhead.
- B. CLI `--format json` only for now; add the JS helper later in @task.V3.T29.

**Q4. Default `Published.memory` in `--format json`** [decided: user 2026-11-26] A, all questions accepted. Why: keeps JSON compact for code mode and context windows, with full checkpoint memory in `data.checkpoints` and `--full` for per-event memory. Reverse: emit full `memory` beside `diff` on every `published` event.

- A. (recommended) Emit `diff` by default in `--format json` (compact for code mode and context windows) and include
  full `memory` only when `--all` or `--full` is passed.
- B. Emit both `diff` and full `memory` on every `published` event in `--format json` (larger JSON, never needs a
  second call to read unchanged fields).

**Q5. Task ordering in P5** [decided: user 2026-11-26] A, all questions accepted. Why: every P5 feature slice benefits from clean traces and code-mode JSON immediately, while keeping `graph`/`explain` deferred. Reverse: move @task.V3.T169 after @task.V3.T137.

- A. (recommended) Create @task.V3.T169 at the **very front of P5** (before @task.V3.T137, or right after it) so
  every P5 feature slice benefits from it immediately; keep @task.V3.T154 (`graph`/`explain`) deferred; slim
  @task.V3.T29 and @task.V3.T31 to build on @task.V3.T169.
- B. Run @task.V3.T169 after @task.V3.T137 (`T114`/`T106`) so `T169` can print `Verdict` and `.rules()` breaks
  from day one without a second touch.

---

## 6. Sidecar Verification Log (2026-11-26)

Four Hydrogen (`flash`) read-only research sidecars ran in parallel:
1. **Capture Auditor**: Verified all 29 `Evidence` and 6 `TraceRecord` variants, dropped fields (`Issue.slot`,
   `Turn.steps`/`skipped`, `Part.address`/`cause`/`emits`, `Batch.reason`), missing `TraceEvent.now`/`step`, and
   `Flow.private` leak via `shownIn` — **accepted** (cross-checked directly against `evidence.ts`, `trace.ts`, `run.ts`).
2. **CLI & Diagnostics Auditor**: Verified `main.ts`, `check.ts`, `discover.ts`, `locate.ts`, `render.ts`, `CommandLine`
   O3 envelope, `Inspection` O5 redaction, and `main.ts:53` swallowing `story.run` errors — **accepted** (cross-checked
   against `main.ts`, `check.ts`, `CommandLine.plan`).
3. **P5 Future-Capture Researcher**: Verified P5 additions (`Rules` verdict/coverage with no `RuleBroken` evidence,
   Streams, Entity Domains, Lazy, Hydrate, `T114` `Verdict<R>`/`StoryScriptFault`, and `T29`/`T31` overlap) —
   **accepted** (cross-checked against `P5.task` and `Rules.plan`).
4. **CLI Test & Compatibility Auditor**: Verified exact blast radius (`lost-then-reload.trace.txt`, `cli.test.ts`,
   `tooling-faults.ts` `trace-own-path`) and `flow.config.ts` eager fixture import + `app.id` vs `m.name` (`bank` vs
   `transfers`) — **accepted**.
