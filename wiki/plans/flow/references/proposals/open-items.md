---
revisit open-items
description Items from the v4 keyword walkthrough that need their own look; some are since resolved.
---
# To revisit

Items the user flagged during the v4 keyword walkthrough. Not decided; each needs its own look.

## 1. A handler that exists only so a schedule can arm [answered: agent cleanup 2026-11-23; Resolved 2026-10-29 in the text below: a schedule trigger is a handler]

From v4's `Countdown` (section 3.1):

```ts
schedules: { done: { schedule: p.length, send: E.Done, armOn: [E.Start] } },
on: {
  Start: { target: "self" },
  Done: { target: "self", notify: [callbacks.onDone] },
},
```

The user's reaction: it "looks so awkward".

What makes it awkward:

- `Start: { target: "self" }` does nothing. It exists because `armOn` arms on an **accepted**
  event, and an event is only accepted when some transition handles it.
- The cause (Start) and its effect (the timer starts) are written in two places. The handler that
  reads as the place Start is dealt with says nothing about the timer.
- The same pattern appears in every trait whose only job is a timer (`Countdown`, the toast's
  former `Shown`).

Questions to answer when revisiting:

- Should `armOn` count an event that has no handler, so the no-op line disappears? What does that
  do to `Unhandled`, `check()` and rule 8?
- Or does this argue for arming from the transition after all (`Start: { target: "self", arm: … }`),
  despite the locality and naming costs found in [spikes/schedule-triggers/RESULTS.md](../../../archive/flow-design-2026-11/machine-fragments/spikes/schedule-triggers/RESULTS.md)?
- Or is a timer-only trait better expressed some other way, so authors rarely write this?

**Resolved (2026-10-29).** A schedule trigger is a handler: an event listed in an active schedule's `armOn` or
`disarmOn` is handled there, with no move, when the node has no written handler (machine-design.md 2.5 step 2, P7).
`Countdown` drops its no-op. `Flow.entry` alone did not cover it, because `Lockout`'s nested timer must not start
on entry.

## 2. The name `raise` (flagged 2026-10-29)

`raise` comes from SCXML, where it means "an event inside this machine, handled in this turn" and
says nothing about direction. Next to `notify` (clearly up, child to host), it reads as if it also
goes up, yet every `raise` in v4 goes **down**: host to its trait, fragment to its nested trait,
`abandoned` to a root trait.

The user wants a word that means downward. Considered and not liked: `tell`, `send`, `feed`,
`forward`, `pass`, `cue`, `drive`, `dispatch`, `emit`, `signal`, `trigger`, `passDown`, `sendDown`,
`cascade`, `delegate`, `trickle`, `handDown`. Keep `raise` until a better word is found.

**`raise` stays for now** [deferred: agent 2026-10-29]. Not blocking. Reopen if: a better word turns up.


## 3. `.history` versus interrupts [answered: agent orchestrator 2026-11-21; closed 2026-10-30, .history stays and restores control only; confirmed in proposal fragment-lifetimes (deleted; text at accf8012d) item 3]

**The need.** An interruption should come back to where the user was: "Discard changes?" → No →
the same wizard page; re-authenticate → the same page; a help overlay → back.

**Why v4 has `.history`.** Targets are static so `flow check` can draw the graph, and "the page I
was on" is not static. `S.WIZARD.history` is the classic statechart token (Harel 1987) that the
runtime resolves to WIZARD's last active child.

**What is wrong with it (the user: "poorly designed", "not general enough"):**

1. It restores the place, not the data. Returning re-enters the page, so its traits are fresh unless
   `.resumable()`. The signup drafts had to move to the root to survive.
2. It is attached to the target compound (`WIZARD.history`), while the meaning belongs to the
   interruption ("this dialog returns to where it was opened").
3. It is shallow, and brings deep history, history defaults and clearing as further questions.

**Options:**

- **A. Interrupts: pause instead of leave (preferred so far).** A compound declares what may
  interrupt it; entering an interrupt pauses the compound's active subtree instead of exiting it,
  and `S.WIZARD.resume` continues exactly where it paused, data and schedules included.

  ```ts
  // definition
  { WIZARD: Flow.state(["ACCOUNT", "PROFILE", "INVITE", "REVIEW"], {
      interrupts: { CANCELLING: Confirm },
  }) },

  // machine
  WIZARD: {
    on: { Cancel: S.WIZARD.CANCELLING },
    interrupts: {
      CANCELLING: { exits: { Confirmed: S.CANCELLED, Declined: S.WIZARD.resume } },
    },
  },
  ```

  Static (resume targets are WIZARD's leaves), one active leaf holds (the paused page is frozen),
  and it removes the main reason pages need `.resumable()`. Open: server results and timers owned
  by the paused page (held until resume, or handled while paused?); nested interrupts; entering an
  interrupt from outside its compound; how `whenAbandoned` treats a paused page that is then left.
- **B. History that restores data.** Returning through `.history` also resumes the traits it
  restores. Smaller change; keeps the meaning on the target and keeps the shallow/deep questions.
- **C. The dialog as a trait.** An `open` flag on a `Confirm` trait placed on WIZARD; page guards
  refuse while open. Works in v4 today, but "inside the dialog" becomes a guard convention instead
  of structure.
- **D. Remember the page in memory.** `Declined: [{ guard: [lastWas(PROFILE)], target: … }, …]`.
  No new concept; verbose per page, and the same data problem as history.

**Closed (2026-10-30): `.history` stays as it is.** It restores control only, as designed; data survives by placing
traits at the node whose lifetime matches it (the signup drafts at the root) or with `.resumable()`. Cases with a call
in flight across the interruption use the documented recipe: handle the late ending at the ancestor it routes to.
Interrupts and a computed `default` were considered and not taken; deep history stays deferred. The rename to
`lastChild` (one token for the target and the read) was suggested and not taken.

## 4. Server calls, the in-machine half [open]

Still open (second reader, 2026-11-23): renaming the outcome `unknown` to `uncertain`, and `abandoned` running twice.

**Merged into [machine-design.md](../explorations/machine-fragments/machine-design.md) on 2026-10-30** (section 2.7), from
[merged/server-calls/proposal.md](../explorations/machine-fragments/merged/server-calls/proposal.md), which superseded `in-machine-calls-proposal.md`
(removed). The notes below are the record of what was flagged.
`unknown` was kept as the name. What it leaves open is in its section 8.

Partly answered (2026-11-21): where `timeout` and `retry` live is settled by proposal machine-calls (deleted; text at accf8012d) (none in Flow, the
contract's Effect owns one send); the outcome-key rename and the `abandoned` double run stay open.

The network discussion is split: decisions outside the machine (operations, adapters, errors, the
cache and domains) are discussed first; these in-machine ones wait here.

- **Outcome keys at the call.** Proposed: `success`, `failure` (definite only, with a built-in
  `NotSent` tag), and a "maybe" outcome carrying `{ attempt, reason }`. `interrupt` and `defect` stop
  being keys. Open: rename the "maybe" outcome from `unknown` to `uncertain`, because "unknown"
  reads as "unknown reason", which is a different thing (a definite failure can have an unknown
  reason).
- **`Flow.uncertain`** stays as the marker on events the "maybe" outcome may target.
- **Where `timeout` and `retry` live.** v4 puts them on the commit call in the machine. They
  describe the server (how slow it is, which errors are transient), so they may belong on the
  operation, with per-call overrides. Also: `retrying` as a progress report, and a retry delay
  taken from the error (`Retry-After`).
- **Fencing, `abandoned` and late turns.** `abandoned` runs twice (pending, then settled); late
  turns may not pre-empt live work. Review whether both runs are needed and how they read.
- **The saga recipe, `O.x.retry(attempt)`, `O.x.cancel`, `.pending`, the mapper's
  `{ input, attempt }`.**

## 5. Bulk starts ("like all selected") (deferred by the operations merge, 2026-10-30)

One write per item is the only form; a bulk contract over the set is the pattern today (operations merge B14; audit-multiplicity F13).

## 6. Throttled independent writes (deferred by the operations merge, 2026-10-30)

Under unkeyed `serialize`, one unknown holds every later write; `allow` neither throttles nor holds. Today: a memory queue in the machine (design 2.7.13's limits; operations merge B56).

## 7. Per-key fan-out of write members (deferred by the operations merge, 2026-10-30)

`commit`, `retry` and `cancel` have no per-key form over a dynamic set in one turn: archive selected threads, flush held notes on reconnect, retry all unsure, cancel all uploads (design 2.7.13's limits; operations merge B72).

## 8. Per-item stops and "drop the queue" on `serialize` (deferred by the operations merge, 2026-10-30)

No member stops one queued commit or drops the queue; key-less members stand only in the head's own ending (OD19, Q35). A keyed design is the pattern today.

## 9. Offline as a reason to wait before invocation (deferred by the operations merge, 2026-10-30)

Treat offline as one more wait in `InFlight` (waiting to be invoked), which is never-sent and so safe, as TanStack Query pauses mutations (operations record 10.3). No syntax.

## 10. Resuming never-sent work across a reload (deferred by the operations merge, 2026-10-30)

TanStack Query's model; today queued commits end `NotSent { Restored }`. Adopting it would amend C2 and Operations O3 (operations record 10.3).

## 11. Branded keys (deferred by the operations merge, 2026-10-30)

Any record carrying the key's fields type-checks against `get`; branded keys would close it (operations record 3.4). Not proposed.

## 12. An age bound on adopted holds (deferred by the operations merge, 2026-10-30)

A hold adopted after the server's idempotency window re-sends what is a new write there; a bound would be public API (design 2.7.13's limits).

## 13. A `fromRpc` adapter [deferred: agent 2026-10-30] (by the operations merge)

An opt-in `resource.fromRpc` / `transaction.fromRpc` taking an existing `Rpc` for its schemas, when a real app needs it (OD13). Reopen if: a real app needs it.

## 14. A catch-all for per-tag `unknown` [deferred: agent 2026-10-30] (by the operations merge)

If listing Flow's unknown reasons in every per-tag record proves too verbose, a catch-all entry would be public API (operations merge X22). Reopen if: listing Flow's unknown reasons in every per-tag record proves too verbose.

## 15. Wiring the author writes that the system should handle [answered: agent cleanup 2026-11-23; Absorbed by the streams merge S15, as the text below says] (flagged by the owner)

Flow controls the whole stack (contracts, operations, machine, store, persistence, Stories), so integration work an
author repeats in every app should be in the "it just works" category instead of user code. Audit every feature for
wiring the author must write by hand that the system could do internally, and decide which to absorb. The streams
example that raised it: each fact-feed handler stores the message and moves the resume position, and the position
rule is written twice (the contract's `position` and the machine's `cursor: event.message.cursor`); a helper such as
`Feed.track` was considered and deferred because it fits only "a list plus a cursor" in memory. *Absorbed by the streams merge (S15): the bookmark moves the position, and `reconnect`, `idleTime` and `catchUp` are contract data.*

The audit should, for each case: show the wiring as it is written today; say whether it is the same in every app
(absorb) or a real app decision (keep); and propose the internal behaviour, with no new public word where possible.
Candidates already seen: resume position and dedupe on fact feeds; catch-up paging; reconnect backoff kept across a
reload (the chat `reopenInMs` field); retry-budget handlers (`retryable` then `retry`, else `cancel`) repeated on every
write; releasing a held write in every toast-only `unknown` handler; mirroring lane state into memory for views;
key selectors in user events; seeding a feed's first position from a history read. From the new-shapes experiment (experiments/new-shapes.md): #10 policy as one value (retry, budget, cooldown, lockout declared once instead of the `retryable`/`retry`/`cancel` trio in every handler) and #14 feeds as tables (resume position, dedupe, ordering and status derived from one declared source). Also: a ready-made payload schema for `missed` events (for example `Feed.Missed`, `{ why, restartAt? }`), since every app declares the same shape. Scope: machine-design.md as merged,
streams (proposal-v2.md) and operations-in-fragments. The fragments half is answered in [the fragments record](../explorations/machine-fragments/merged/fragment-operations/proposal.md) 2.8 (design 2.9.5): kept, the retry budget and the keep-busy line; absorbed, release on leave and `resetOn`.

## 16. Outbound live state on a session (cursors) (deferred by streams S5, 2026-10-30)

A first-class outbound slot (`O.doc.publish(s, value)` from views) with its own rules for turns, Stories and
`check()`. Today a write is the documented workaround (streams proposal-v2 4.8).

## 17. One shared session per Runtime (deferred by streams S5, 2026-10-30)

For `listen` entries and connection-limited sources (SSE's six per origin); M6-D6's open part. A stated limit today.

## 18. A manual `reconnect` member on a stream (parked, 2026-10-30)

Re-open a placement's session from its `input` without leaving the state (merged/streams/proposal.md 11.1).
The merged design (2.11) does not preclude it; design section 6 lists it. `O.x.refetch` already covers "read now".

## 19. `fromRpc` streams and download resume with `Range` (deferred by streams S5, 2026-10-30)

An Rpc-backed stream adapter (with OD13's `fromRpc`), and resuming a download by byte range.

## 20. A from-scratch experiment: what we would build knowing everything now (owner, 2026-10-31; after merge 3)

Run after the Stories proposal (merge 3) is done, so every requirement is in. Give fresh Opus designers the full set
of requirements, known failure cases and constraints gathered across all proposals (machine-design.md, the merged
records, the briefs, every review and model finding), but not the design itself, and ask them to sketch a library
from scratch. Not a full proposal; two outputs:

1. **New shapes.** Ideas that do not appear in the current design at all and may be worth borrowing.
2. **The main point: overbuilt, underbuilt or built wrong.** Places where one unifying feature would have fixed
   several problems at once, compared with what we ended up with (several rules, modes or words each covering one
   case). For each: the problems it would unify, what it would replace in machine-design.md, and what it would cost
   to adopt now.

Judge the findings against the current design afterwards; nothing is adopted without the owner.

Leads already found by the new-shapes experiment (experiments/new-shapes.md), to test first: #3 tri-state
knowledge (one type for a write's `unknown`, a stream's `missed`, and stale or restored data); #9 keyed lanes for
streams too (removing `DuplicateSession` and release-before-restart); #5 and #6 time as deadlines with reactive
transitions (removing arm-only handlers, item 1); #1 an intent ledger and #16 `Remote<A>` (Runtime-owned lanes
widened to timers, sessions and reads). Skipped, with reasons in the experiment's routing: #2, #4, #8 (a different
core model), #12 (durable workflows, out of scope), #17 (a sync engine), #7 (closures everywhere), #22 (tooling).
For the Stories proposal (merge 3) when it starts: #19 simulation testing from contracts, #20 record and replay real
sessions as Stories, #21 fake worlds with one world controller.

## 21. The subject path as phase 2's admission rule for node traits and subroutines (deferred by operations-in-fragments, 2026-10-31)

Mapped writes in node traits and subroutines are phase 2 (F4, F7). The candidate rule: an entry's input becomes a subject part, so a re-entry about the same thing adopts the lane (design rule 51; [the record](../explorations/machine-fragments/merged/fragment-operations/proposal.md) section 9).

## 22. One fragment's placements sharing an operation when their paths differ (deferred by operations-in-fragments, 2026-10-31)

Two placements of one writing fragment are a `SharedContract` error today (rule 51); folding one into the other's `.each` membership is the workaround (record RV1 M8).

## 23. Release on user cancel (deferred by operations-in-fragments, 2026-10-31)

So `unknown { Cancelled }` after a user's stop needs no second `cancel` (record 2.8's wiring table). A tombstone clean-up needs the hold (design 2.7.7), so it would be opt-in.

## 24. Releasing without interrupting [deferred: agent 2026-10-31] (by operations-in-fragments)

Let the request finish and release only the hold, if a real case needs it beside rule 60's release on leave (record RV2). Reopen if: a real case needs it beside rule 60's release on leave.

## 25. An age bound on parked endings of a path that never returns (deferred by operations-in-fragments, 2026-10-31)

Parked endings in a live actor accumulate for subject paths that never come back, bounded only by distinct keys (record risk 7; compare item 12).

## 26. Per-copy fan-out of write members (deferred by operations-in-fragments, 2026-10-31)

The same limit as item 7, for `.each` copies that own writes (design 2.7.13's limit, unchanged).

## 27. Delivering `Interrupted` on restore to every lookup a persisted incarnation was waiting on (deferred by operations-in-fragments, 2026-10-31)

A fragment has no restore event, so a fragment waiting on a live lookup keeps a recurring schedule (rule 52). Delivering `Interrupted` on restore would reopen OD9 Q26 for fragments (record review 3).

## 28. A `Fake.fetch` route-table helper (deferred by Stories, 2026-10-31)

**Closed (amended Stories, 2026-11-01):** W16 adds the route table (design 2.10.4).

`Fake.fetch(server, route)` takes a function from a web `Request` to an endpoint and input (design 2.10.4). A helper
that maps method and path to an endpoint would remove that function for most REST fakes. Not needed for correctness.

## 29. A typed `match` on `via.subject` [deferred: agent 2026-10-31] (by Stories)

Requests are matched by address (rule 65); a fragment's subject path is on every record but not a `match` field. Add
it if a Story needs to target one subject's requests without naming the copy. Reopen if: a Story needs to target one subject's requests without naming the copy.

## 30. The record-and-replay recorder (deferred by Stories, 2026-10-31)

STR71: a scripted fake whose truth is recorded answers, captured at the transport bindings. It needs raw in-process
capture (Inspection O5 digests cannot replay) and rots loudly when a payload stops decoding (design 2.10.16, section 6).

## 31. An exhaustive small-scope search over the policy suite's machines (deferred by Stories, 2026-10-31)

`propertyTest` gives a local minimum, not every reachable combination (design 2.10.16). A bounded exhaustive search on
the real Runtime, over the suite's small machines only, would cover the cells the executable models cover today.

## 32. `together` with an `{ advance }` that also runs turns [deferred: agent 2026-10-31] (by Stories)

Inside `together({ advance })` no turn runs, so a timer chain does not re-arm there (design 2.10.2). Add a form that
runs turns only if a case needs a chain inside a race. Reopen if: a case needs a chain inside a race.

## 33. SSE transport and offline coverage [deferred: agent 2026-10-31] (by the coverage trim)

The owner trimmed the reference code to the dispatch desk plus the Checkout app, dropping the Notebook app
([COVERAGE.md](../COVERAGE.md), section 5.5). Four streams situations had their home there and now have none: the SSE
recipe with `Last-Event-ID` replay as the proof (M6 4.7), a `Feed.down` caused by the browser going offline, a fact feed's
cursor resuming across reload in a second app, and `Fake.fetch` with a streamed SSE body (design 2.10.4). Merge 6 has landed (2026-11-01; the SSE recipe is design 2.11.12.8, the cursor is now the bookmark). Add them, in a
desk module or a small app, when a case needs them. Reopen if: a case needs them.
