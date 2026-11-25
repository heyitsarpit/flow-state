---
proposal host-foundations-consult
status accepted user 2026-11-25
    proposed 2026-11-25
description Answers five host and persistence foundation questions before Host A, Host B and P5; asks 10, decides none.
---
# Host and persistence foundations: a consult (proposed)

**Bottom line:** the host has one correctness criterion it can be built and tested against, and it is not stated
anywhere today: **the saved scope is always the image of one committed prefix of one owner's history**. Write, restore,
reload and forget are four moves on that prefix, and the forget's refusal reasons are its premises. Three things have
to change for it to hold on real browsers: the sweep's stop needs a summary that is the whole state, not the
inspection cut; two tabs need a fence inside the store, since Safari drops a cached page's lock; and every hostile
behaviour needs to be a recorded Story word, so the fakes and the sweep become one alphabet with three drivers.
The React lifetime model in @plan.React is already the correct one, under four conditions listed in section 3.

Everything here is **proposed**. Nothing in `packages/` or in any Plan, Spec or Task changed.

**Why now:** the forget at dispose took four review rounds because the code had test cases and no criterion. Host A
(@task.V3.T112, @task.V3.T111), Host B (@task.V3.T146, @task.V3.T97) and P5 (@phase.V3.P5) all build on the same
ground.

**Read first:** code:packages/flow-state-v3/src/host/close.ts#forgetOutcome,
code:packages/flow-state-v3/src/host/platform/indexeddb.ts, code:packages/flow-state-v3/prototypes/safari/RESULTS.md
(the measurements cited below as "measured"), @plan.Persistence (O3, O5, O6, O7), @spec.Host (R5, R7, the Tabs
algorithm), @spec.Records (R1 to R3, I1, I4, I5).

**Risk:** browser facts marked "spec" below are from the standards as I know them and were not re-fetched or
re-measured in this consult; @task.V3.T111's browser tier is where each is confirmed. No Haiku sidecars ran: this
is a design consult written from the code and the records, not a review.

## 1. The persistence guarantee

**Answer.** One invariant, **committed prefix**: at every instant the scope's stored records are exactly the encoding
of one quiescent world that the scope's owner really committed, and the owner never has a remote call out that the
store did not name first. What IndexedDB cannot give is that the prefix never moves backwards: a store that answered
"landed" can still lose the batch, so "an acknowledged Attempt is never forgotten" is impossible client-side.

**Terms.** An *epoch* is one open of the scope that loaded it (one booted Runtime). An epoch's *cuts* are its quiescent
worlds `C0, C1, ...` in order, `C0` being what its boot admitted; `enc(C)` is the saved projection (@spec.Records I1's
`encodeStore`). The scope's *history* is its epochs' cuts joined end to end. `D(t)` is the store's records at time
`t`. `acked(t)` is the last cut whose batch the store answered landed. The store is *honest* if a batch it answered
landed stays landed.

**The invariant.** For every reachable execution and every `t` there is a cut `k(t)` of the history such that:

1. **Image.** `D(t) = enc(C_k(t))`, byte for byte; `Kept` and `Dormant` keys ride along untouched (@spec.Records I4).
   The empty store is the image of "never saved". No `D` mixes two cuts or two epochs.
2. **Write ahead.** Every remote call invoked for an Attempt belongs to a cut at or before `acked(t)`. Nothing is on
   the wire that the store did not answer for (@plan.Persistence.O6).
3. **Restore.** A boot's world is `admit(D)`: the next epoch's `C0` is `C_k` plus only the derivations of
   @spec.Records R16 (a queued commit `NotSent { Restored }`, an acknowledged one `unknown { Restored }`), replaying
   nothing and inventing nothing. Admitting again changes nothing (I5).
4. **Forget.** A forget is the move to the empty image, in one atomic batch. It is answered done only if `D` is
   empty **and** the epoch can issue no later batch. Refused, `D` is still an image under clause 1.
5. **Progress, while the store is honest.** `k(t)` never decreases and `k(t) >= acked(t)`.

Clauses 1 to 4 are unconditional. Clause 5 is the only one that depends on the store.

**Why this shape.** It is durability stated the way a write-ahead log states it: the disk is a prefix of the log, and
effects follow the log. Write, restore, reload and forget stop being four features with four sets of cases:

- write: extend the prefix by one atomic batch, or leave it (a refusal, a hung answer, a page death under either
  fate word of @spec.Host R5);
- reload: start an epoch from the prefix as found;
- restore: clause 3;
- forget: reset the prefix to empty, last.

**What is impossible on IndexedDB, exactly.**

- *Acknowledged, then lost.* With `relaxed` durability (spec: Chrome's default since 121) `complete` fires before the
  flush, so a crash or power loss can drop the last acknowledged transactions. Eviction (spec: WHATWG Storage clears
  an origin's whole bucket; WebKit's seven-day cap on script-writable storage) and the user clearing site data
  delete everything after any number of acknowledgements. So clause 5 can fail, and with it the consequence of
  clause 2: **an Attempt can be on the wire, or applied on the server, with no record of it on the disk.** No
  client-only protocol closes this; the remedy is the server's idempotency key or a version precondition, which
  @plan.Persistence.O6 already names for local actors.
- *A forget that stays forgotten.* A delete can be lost the same way, and a tombstone is one more write that can be
  lost. A crash before the delete commits leaves everything, and nobody was told otherwise, since dispose never
  resolved. "Made unrestorable" (@plan.Persistence.O5) is true only once the store's answer is believed.
- *Never answered.* Safari answers neither way for a batch committed in a closing tab (measured, 0 of 6 landed), and
  a frozen page's open transaction can hang the next owner's reads (measured, 12 of 12). A wait on storage has no
  sound bound; `StorageSilent` as evidence that decides nothing is the right reading.

What does **not** become impossible: losses are whole transactions, and a journal loses a suffix, so even a dishonest
store leaves `D` an image of an earlier cut or empty. Clauses 1 and 3 survive every fault in the list. That is the
part worth proving, and it is what a torn or interleaved write would break.

**Forget at dispose, read against the invariant.** code:packages/flow-state-v3/src/host/close.ts#forgetOutcome is
clause 4's premises, one refusal per missing premise: `unbooted` and `unloaded` (this epoch never held the scope, so
it cannot claim to empty it), `overdue` (work may still issue a batch after the delete, which would leave a partial
image and break clause 1), `unsaved` (an unanswered batch sits before the delete), `late` and `stopped` (the store
is gone). With the criterion stated, a review asks one question of any change there: can a batch of this epoch
land after the delete?

**How the sweep checks it mechanically** [proposed].

- The harness already holds what it needs: the fake store keeps every batch with its writes and status, and the
  core is pure, so `enc(C)` can be recorded at every quiescent cut of the run.
- *Image rule*, after every step: the store's records equal one recorded `enc(C_k)`; under honest words `k` did not
  decrease and is at least the last landed batch's cut. This one rule replaces per-case checks of torn or stale
  saves, and @task.V3.T146's "a kept record's bytes never change" is its `Kept` clause.
- *Write-ahead rule*: each call in the fake servers' log carries an Attempt that a landed batch named at a step
  no later than the call's arrival. (Check whether an existing run rule already says this before adding one.)
- *Restore rule*, as a refinement check: the state after a reload under any fault must be a state the sweep also
  reaches by a clean kill at cut `k` over a store that never faults. The sweep's visited set makes this a lookup.
- *Forget rule*: after a forget answered done, the scope is empty at that step and still empty after the closing;
  after a refusal the image rule holds.
- *Dishonest words* (below, section 5): under `lostAcked` and `wipe`, clauses 1 and 3 are checked unchanged, and the
  endings lost are exactly those of Attempts first named in the lost cuts, which the oracle derives. So the
  stated limit is checked as tightly as the guarantee.

**Consequences** [all proposed].

- @task.V3.T146: the image, write-ahead, restore and forget rules join the run rules; the two planted faults stay.
- @task.V3.T112: the fake store gains `lostAcked` at a death and `wipe`; `storeContract` gains nothing for them,
  since a port cannot arrange them (its doc already says so for torn batches).
- @task.V3.T111: measure `durability: "strict"` in Chrome and Safari; the adapter passes no durability today
  (code:packages/flow-state-v3/src/host/platform/indexeddb.ts#transact), so acknowledgements ride the browser default.
- `forgetRun` loads the scope to list its keys and then deletes them in a second transaction. It is safe only by
  the premises above; a range delete in one transaction would need no load (Q10).
- Unencodable identities: @plan.Persistence.O5 lets one identity skip a batch while others go. If the code does
  that, clause 1 holds per identity group, not per scope; the image rule will say which on its first run. Record
  the answer in @spec.Records rather than choosing it here.

## 2. Is the sweep complete?

**Answer.** Not as specified. The raw state space is infinite, the inspection cut is too coarse to prune on, and the
run rules read the path, not the state. The stop is sound exactly when the summary is a *congruence*: equal
summaries imply equal summaries after every step and equal verdicts from every rule. Under such a summary and a
finite fixture, an empty frontier is a proof for the alphabet; otherwise the sweep is a bounded search and should
say so.

**Finite?** No, without a quotient. Minted ids, the clock, retry counts, revisions, the boot number and batch
indexes only grow. Three reductions make it finite for a finite fixture:

- ids renamed by first appearance (they are only compared for equality);
- times kept as differences from now, with `advance` limited to "to the next due time" and the named bounds;
- counters that no rule and no branch reads dropped, each drop justified.

What stays unbounded is the fixture's own: a memory counter, a lane's queue of commits, a list of parked endings.
A fixture that does not bound them never saturates, and the Task's "reports the depth it reached" is the honest
result for it.

**The soundness condition.** Let `h` be the summary. Pruning on `h` is sound iff for all states `s`, `s'` with
`h(s) = h(s')`: the same steps are enabled, `h(step(s, a)) = h(step(s', a))` for every step `a`, and every rule gives
the same verdict on `s` and `s'`. Then by induction every reachable class is visited by the time the frontier
empties, and a violation at depth `n` lies in a class first reached no deeper than the saturation depth. Without the
condition there is no bound at all: two states merge, only the first is extended, and the second's violation is
never run.

**Why the inspection cut fails it.** By its own doc it leaves out the batch in flight
(code:packages/flow-state-v3/src/host/inspect.ts#inspect). It also leaves out the store's records and each key's
fate, the edge's phase and marks, the fake world (armed words, held calls, server truth), tab lives and the lock.
The bug that started @task.V3.T146 (a dispose clearing a kept record's mark, then a capture overwriting newer bytes)
lives in exactly that hidden part. And rules such as "told once" are facts about the path: two paths to one state
can differ in what was already told.

**The class of bug missed (why), and what catches each.**

- *State outside the summary* (merged on first visit): the summary is the whole state, below.
- *Path rules* (the verdict depends on history): each path rule's monitor state joins the summary.
- *"Eventually"* (the closing runs only at leaves): run the closing once per new class, not per leaf.
- *More keys than the bound* (small scope): two keys per operation, stated as a hypothesis, not a proof.
- *Inside one step* (steps settle): `hold` words split a step; a kill matters only between batches.
- *The fake is wrong* (a model, not a browser): @task.V3.T111's conformance of each word.

**What I would build** [proposed].

- **Sound by default.** The core's World is plain data and the fake world already has `save()`
  (code:packages/flow-state-v3/src/host/testing/fake-store.ts#makeStore). Take the summary as the canonical form of
  everything: World, edge phase, fake world, rule monitors. The identity is trivially a congruence; coarsen only
  with a reason.
- **Two witnesses per class.** When a second path reaches a known summary, extend both by one step once and compare
  summaries and verdicts. A mismatch names the missing field. This makes the congruence a tested fact for a few
  percent more runs, and is the planted-fault target for the summary itself.
- **Report honestly.** "Saturated at depth d over alphabet A with k keys" only when the frontier emptied under an
  audited summary; otherwise "bounded to depth d".
- **Not needed for soundness:** partial-order reduction and key symmetry only cut cost. With an exact summary,
  commuting steps already meet at one class; add key symmetry (sort lanes by content) when a fixture needs three
  keys, and sleep sets only if the bench says the frontier is the cost.

**Consequences** [proposed]. @task.V3.T146's acceptance says "runtime cut" five times; it should say "summary" and
carry the condition (Q3). @task.V3.T97's `sweep.ts` clean-ups (the booleans, 2h) should land on the same module
after, not before, so the state is modelled once.

## 3. Actor lifetime under React

**Answer.** Yes, there is a model with no double boot, no leak and no mistaken forget, and @plan.React O2 and O3
already describe it: render produces a pure, inert handle; a committed effect is a use; the end is the core's grace
alarm. Creation is already outside render, and the keyed registry with counts is the core's own incarnation map, so
no React-side registry is needed. The grace does not conflict with determinism, because it is an alarm in the
World driven by the time each Input carries (code:packages/flow-state-v3/src/core/incarnations.ts, `graces`).

**The argument.** React gives exactly one guarantee to build on: an effect that committed gets its cleanup. A render
gets nothing, so anything a render makes must be garbage when dropped. Therefore:

- *No leak* reduces to: uses equal live committed effects, and a free actor ends by its alarm.
- *No double boot* reduces to: attaching the same handle twice is one actor. Strict Mode's effect, cleanup, effect
  is `attach, detach, attach` with no Tick between, so the alarm is set and cleared and nothing ends.
- *No mistaken forget* reduces to: the binding can emit only `Ensure`, `Create`, `Props` and `Release`. It never
  emits `DisposeActor`, `Forget` or a forgetting dispose; those are the app's explicit calls. A persisted actor
  that ends keeps its record.

**The four conditions it rests on** [proposed as requirements of @task.V3.T111].

1. **Render is inert, the Runtime included.** `construct()` does no I/O, but
   code:packages/flow-state-v3/src/host/close.ts#makeClose starts the close fiber at construction. A Runtime built in
   a discarded Provider render must be collectable with that fiber parked. Test it (construct many, drop them, count
   Owners and timers); if it is not, start the close fiber at `ready` or at the first dispose.
2. **Attach is idempotent per handle.** The handle lives in React state; the local actor's id is minted at the first
   attach, never in render, so the mint stays deterministic.
3. **The binding's alphabet is closed** as above, checked by a lint or a type, not by review.
4. **Alarms fire only on a Tick**, in a later task. Then correctness does not depend on the grace's length: zero is
   as correct as the default. The grace is a cost and comfort knob (state kept across a quick remount), and the
   sweep should run lifecycle sequences at grace zero and at the default to hold that.

**Replay.** Strict Mode is the Story `attach, detach, attach`; an `<Activity>` hide is `detach, advance, attach`; a
discarded render is no step at all, and the browser test of that is "a discarded render adds nothing to the
trace". The one timer still outside a core is the Provider's own: "dispose the old Runtime once unused for the
grace" (@plan.React.O1). Make that an alarm of the Runtime being released as well, so a Story can script a scope
switch and back (Q5).

**What would be wrong.** Booting in render; disposing in cleanup; a module-level registry filled in render (an entry
for a render that never commits needs a sweeper, which is a timer outside every core); `FinalizationRegistry` for
cleanup (not deterministic, not replayable).

**Stated limits to keep.** A local actor hidden past its grace is fresh on reveal. Two mounted components with an
equal local identity share lane adoption "oldest first"; that rule deserves a Story of its wrong ending in T111.

## 4. Multi-tab consistency

**Answer.** Tabs observe **sequential ownership**: one epoch writes at a time, each epoch starts from what the last
left, and tabs see nothing of each other through Flow. That holds today only while the Web Lock is believed, and the
lock is a lease with no expiry notice, not a fence: Safari drops a cached page's lock and the page that returns
still thinks it holds it (measured). A fencing token is needed, and only IndexedDB can provide one, on both browsers.
"Client coherence, not a sync engine" stays sound, and gets sharper: coherence is inside one Runtime.

**What breaks without a fence.** A stale owner that wakes writes its marked keys over the new owner's. `D` becomes a
mix of two epochs, which breaks clause 1 of section 1, the one clause that survives every other fault. The cost is
not cosmetic: an overwritten work record can drop a hold or an acknowledgement (@spec.Records R1, R3). The host rule
"`pageshow` with `persisted` reloads" (@plan.Persistence.O7) covers the cached-page route and was measured to work.
It does not cover a page frozen without `pagehide`, a lock stolen, a browser with no `navigator.locks`, or any
suspension I have not measured. A rule per route is the pattern that cost four rounds; a fence covers all routes.

**The fence** [proposed].

- An epoch record in the same object store. `load` runs one readwrite transaction that bumps the epoch and reads the
  scope, so claiming and reading are atomic. Every batch's transaction reads the epoch first and aborts if it is
  not its own; the answer is a refusal with its own reason.
- It relies only on IndexedDB serialising overlapping readwrite transactions across connections (spec; issue order
  across two connections was measured on Safari, 1,000 of 1,000). Cost: one `get` per batch.
- A forget bumps the epoch in the delete's transaction, so a late batch of the forgetting epoch is refused by the
  store instead of by a premise.
- A fenced Runtime drops to the no-persistence mode a `Second` tab has: its persisted commits end
  `NotSent { NoPersistence }`, and it never retries the store. An Attempt it acknowledged before it was fenced is the
  new owner's `unknown { Restored }`; both tabs may hear an ending for it, which is honest for two Runtimes.

**Can the others do it?** Web Locks: no. Nothing checks a token where the write lands, and the holder's belief can
be stale. Keep the lock for what it is good at: deciding at boot, with no store call, who is `Second`.
BroadcastChannel: no. A message is not atomic with a write, has no order against the store and reaches no frozen
page. It can carry hints ("I took over", "sign-out happened") that make a tab refetch or stand down sooner; nothing
may depend on one arriving.

**Is the entity stance still sound?** Yes. Entities promise that every screen of one Runtime shows the same record;
they never promised that across tabs, and the fence adds only that the *saved* scope is one owner's prefix. A second
tab's entities are cold and its own. If P5's "multi-tab and sessions" wants more, the conservative form fits the
stance: a peer hint is an environment input that triggers a refetch, never replicated state.

**Consequences** [proposed].

- @plan.Persistence.O7 and @spec.Host R7 and I12 gain the fence; I12 becomes "at most one open's batches land",
  true of the store, not of the lock.
- Where locks are absent, the fence makes the last opener the owner and the older tab stand down, instead of two
  unchecked writers (Q7).
- `storeContract` gains one case a port can arrange: a second build of the same scope loads, then the first build's
  write is refused.
- The Story world needs the routes that make a zombie: a freeze, a resume, and a lock lost silently (Q8).

## 5. The environment as input

**Answer.** Yes: every environmental event should be a word in the Story, and most already are ("faults are steps",
@plan.Testing.O6; `Boot`, `Stored`, `Refused`, `Settled`, `Tick` are core Inputs). Finishing it does make the hostile
fakes and the sweep one mechanism: **one alphabet and one deterministic model of the environment, with three
drivers** (a hand-written Story scripts words, `propertyTest` samples them, the sweep enumerates them).

**The principle.** The Runtime's behaviour is a function of its definitions and its Input sequence with times. The
host is a translator from platform callbacks to Inputs. The fake is a state machine, `(Env, word) -> (Env, answers)`,
with no randomness of its own. A failure replays exactly iff every choice the environment made is a word in the
text.

**What "hostile by default" should mean** [proposed, Q9]. Not a fake that misbehaves on its own schedule: that hides
a choice and breaks replay. Two things instead: the fake has the real resource's absorbing states (a closed store
stays closed, a dead tab is never answered), and the full alphabet is in every generated run and sweep by default.
A hand-written Story that passes because nothing hostile happened is caught the way the reload sweep already
catches it: the enumerator starts from every Story prefix and gives each one word. The reload sweep, the pair
sweep and the deeper sweep are then one enumerator at depths 1, 2 and n.

**Heard and silent.** Some events the page hears (a callback becomes an Input). Some it cannot (a kill, a freeze on
Safari, an eviction); they show later as a heard anomaly: a load with less in it, a jump in time, an answer that
never comes. Both kinds are Story words; only heard ones are core Inputs.

**The minimal set, IndexedDB.** Each word, what the Story has today, and its source. "Measured" is the Safari
prototype; "spec" is to be confirmed in T111.

- `land`: the batch is answered landed. Today: the default. Source: IndexedDB 3.0, transaction `complete`; measured.
- `refuse(reason)`: nothing landed (quota, aborted, closed, failed). Today: `refuse`, with one reason. Source: the
  transaction's `abort` and its error; measured.
- `hold`, `release`: a late answer; never released is a hung store. Today: yes. Source: measured (a frozen page
  holds the store).
- `close`: every later call of this open refuses `closed`. Today: no. Source: `versionchange` (measured); the
  connection's `close` event (spec).
- `refuseLoad`: the open or the read fails. Today: yes. Source: the open request's `error` (spec).
- death with `abort` or `land`: in-flight batches take one fate, unheard. Today: yes. Source: measured, Safari 0 of
  6 and Chrome 6 of 6.
- death with `lostAcked(n)`: the last n landed batches are gone. Today: no. Source: `relaxed` durability (spec).
- `wipe`: the scope is empty, and an open connection also closes. Today: no. Source: WHATWG Storage eviction;
  WebKit's seven-day cap.

A false "complete" after failed requests (measured on Safari's cache) is the adapter's to absorb, and it does by
counting successes; it is an adapter test, not a word.

**The minimal set, page and lock.**

- `hide`, `show`: heard (`visibilitychange`). Today: yes. Source: HTML Standard, page visibility.
- `pagehide(persisted)`: heard. Today: inside `reload`. Source: HTML Standard; measured.
- `freeze`: heard on Chromium only, silent on Safari. Today: no. Source: WICG Page Lifecycle.
- `resume`, `pageshow(persisted)`: heard. Today: the browser tier only. Source: HTML Standard; measured.
- death with no `pagehide` (a discard, a crash): silent. Today: `closeTab(hide: false)`. Source: WICG Page
  Lifecycle, discarded.
- `advance`, and a wall clock moved backwards: heard as time. Today: `advance` only. Source: the Runtime Clock.
- lock refused at boot: heard. Today: the fake `Locks`. Source: W3C Web Locks, `ifAvailable`.
- lock lost silently: silent. Today: not simulated. Source: measured on Safari's cache.
- no locks: known at boot. Today: no. Source: the feature is absent.

Fake servers already have their words (`hold`, `release`, `drop`, `duplicate`, offline); "after the caller is gone"
is a `release` after a death.

**Consequences** [proposed].

- @task.V3.T112 owns the alphabet and the environment model as one typed module; @task.V3.T146 owns the enumerator
  over it; @task.V3.T97's "a lost answer is built in three places" is the same fix.
- @task.V3.T111 becomes the model's conformance tier: for each word, one browser test that the real platform does
  it, and a trace recorded at the Input boundary in the browser that replays as a Story in Node with equal output.
- @spec.Host's Tabs algorithm says "the Story has no `freeze` word". Section 4's zombie needs one (Q8).
- P5's multi-tab Task (@task.V3.T27) starts from the fence and these words, not from the lock.

## 6. Questions for the user

**Q1. Adopt the committed-prefix invariant (section 1) as the persistence criterion?** A: yes, as one invariant in
@spec.Records with the image, write-ahead, restore and forget run rules owned by T146. B: keep per-case rules.
*Recommend A:* one statement every later review can ask of a change.

**Q2. Which durability do batches ask for?** A: `strict` for every batch, kept only if T111's measurement allows.
B: `strict` only for a batch that acknowledges an Attempt or forgets, which adds a hint to the `Store` port.
C: the browser's default, with the loss stated. *Recommend A, falling back to B on the numbers:* an acknowledgement
that a power loss can drop defeats write-ahead.

**Q3. What does the sweep prune on?** A: a summary of the whole state (World, edge, fake world, rule monitors),
coarsened only with a two-witness check, and "saturated" claimed only under it. B: the inspection cut, as T146 reads
today, reported as a bounded search. *Recommend A.*

**Q4. State the key bound as a hypothesis?** A: two keys per operation, written in T146 as an assumed small scope.
B: grow keys until the bench cap. *Recommend A:* cheap, and honest about what is not proved.

**Q5. React lifetime: adopt the four conditions of section 3 in T111, with the Provider's grace as a core alarm and
the sweep run at grace zero and default?** A: yes. B: keep the Provider's grace a host timer. *Recommend A.*

**Q6. Add the store fence (section 4)?** A: yes; `load` claims an epoch, each batch checks it, the adapter and
`storeContract` carry it, @plan.Persistence.O7 and @spec.Host R7 say it. B: keep the lock plus the `pageshow`
reload. *Recommend A:* the lock was measured to be droppable.

**Q7. Where `navigator.locks` is absent?** A: the fence decides, so the last opener owns and the older tab stands
down. B: today's Plan text, no ownership check. *Recommend A.*

**Q8. Give Stories `freeze`, `resume` and a silently lost lock?** A: yes, reversing "the Story has no `freeze` word"
in @spec.Host. B: browser tier only. *Recommend A:* the zombie writer is unreachable in Stories otherwise.

**Q9. T112's "by default"?** A: hostility is the default alphabet of generated runs and sweeps plus absorbing
states, every word explicit in the Story; T112 and T146 share one alphabet module. B: fakes misbehave unprompted.
*Recommend A:* B cannot replay.

**Q10. Give the `Store` port an atomic clear?** A: yes; the forget is one transaction (fence bump and range delete)
with no load first. B: keep load-then-write under today's premises. *Recommend A if Q6 is A*, otherwise B.
