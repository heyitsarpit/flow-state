---
proposal host-a-requirements
status merged user 2026-11-26 [@task.V3.T112, @task.V3.T156]
    proposed 2026-11-25
description Host A's requirements as failing checks (T112, T156): state inventory, tables, faults and questions.
---
# Host A: requirements, state inventory and faults (proposed)

**Bottom line:** slice @task.V3.T135 has 283 red rows in the default suite (200 of @task.V3.T112, 83 of
@task.V3.T156), 27 under the stress flag (T112's mutation pairs) and 29 type limit pins. Most sit in
`tests/pending/host/` and `fixtures/*/pending/`, which run but are not type-checked until their build moves them out;
seven are in `tests/surface/derivation.test.ts`; the pins are in `tests/types/host-world.test-d.ts`. Every red fails
because its word or rule is not built yet, as its title says, except `mirror.test.ts`'s fan-out capture, a runtime bug
today (a capture taken with mail owed: 99 avatars, then 51). The fix round of @review.host-a-requirements-review is in
sections 2, 5 and 8; the user answered section 7.

**Read first:** @proposal.host-foundations-consult, proposal host-a1-split (deleted; text at accf8012d) (measurements and seams),
@spec.Host (Tabs, the edge table, the publication table), @convention.fixtures.

## 1. State inventory, one owner each

- tab life `Shown, Hidden, Frozen, Gone` and open: today `run.ts` `hide`, `show`, `reopen`; after, one tab table in
  the run (S9).
- per-open clock and hidden listeners: today `run.ts` `boot`; after, the tab table.
- lock `Free, Held(open)`, locks absent: today none; after, the fake `Locks` (S11).
- a Runtime's `Owner` or `Second`: today none: no lock is read at boot; after, Runtime boot, from the platform's lock.
- records per scope: today `makeStore`, `Fake.storage.layer`; after, one memory store (S10), one records table.
- epoch per scope: today none; after, the memory store; the IndexedDB adapter.
- connection per open `Open, Closed`: today none: the fakes never close; after, the memory store.
- batch `Held, Landed, Refused(reason), Aborted`: today `makeStore` `word`, `abortHeld`; after, the memory store's
  batch table.
- loads per open: today `makeStore` `load`; after, the memory store (a held batch holds it).
- armed storage words: today `makeStore` `word`; after, the memory store.
- server truth, log, held calls, wire words: today `makeWorld`; after, `makeWorld`; words gain `times`.
- per-endpoint call count (S14): today none: `calls` filters the log; after, `makeWorld`, written at `log.push`.
- idempotency answers per key: today none; after, `makeWorld`.
- a stored text's mutation: today `tests/restore/corrupt.ts` only; after, `Fake.storage.mutate(kind)`.
- the host-event alphabet: today none; after, one module, `src/host/testing/alphabet.ts`.
- edge phase with its pending: today `edge.ts`: `marked`, `tickets`, `out`; after, `edge.ts#transition` (S7).
- publication, memo, life, listeners (S1, S2, S4, S5): today none: `getSnapshot` reads the world; after,
  `host/publication.ts#publish`, `final`.
- unpublished turns (S3): today `driver.ts` `owe`; after, the driver's `drain`.
- Owners per scope: today root `work` only; `incarnations` map never set; after, the driver, one Owner per
  incarnation.

Tables where several rules write one state, each a check: the tab table (`tests/pending/host/tabs.test.ts`, 39 cells
and 4 clock rows); the lock rows (`locks.test.ts`); the records writers (land, fate `land`, `put`, `clear`, `wipe`,
`lostAcked`, `mutate`: `storage-words.test.ts`, `death.test.ts`, `epoch-cases.ts`, `mutate.test.ts`); the edge
(`edge-table.test.ts`, 50 cells and I20 over all); the publication (`publication.test.ts`).

## 2. Decisions the requirements rest on

Each is `[decided: agent requirements 2026-11-25]` unless named otherwise, with Why and Reverse. A blind Haiku on Q1 to
Q5 below reached the same answers on its own reading of @spec.Host and the consult.

- Tab names are declared on `Story.app({ tabs })`, "main" always there, page words and `openTab` typed by them
  (`[decided: user 2026-11-25]`, the comment of 2026-11-25T07:14 on @task.V3.T112).
- **A frozen page.** `freeze` needs a Hidden tab (a browser freezes only a hidden or cached page); a frozen tab hears no
  page word, runs no step and its clock stands still; `resume` leaves it Hidden and its due timers fire then; its death
  runs no hide listener whatever `hide` says. Why: a frozen page runs no task. Reverse: let `freeze` act on a Shown
  tab.
- **No heard freeze.** `freeze` and `resume` take no `heard` option and the host listens to neither. Why: the hide row
  already ran on the way to a freeze, and Safari is silent anyway. Reverse: `freeze(t, { heard })` and a host hook.
- **`hide` on a Hidden tab is the script fault `AlreadyHidden`** (@spec.Host's tab table), and a Hidden tab's death runs
  the listeners again, as `pagehide` follows the visibility change in a browser (`browser.ts` hears both). Why: the
  Spec's own T9 cites `session/hide`'s double hide, which no page can send. Reverse: a second hide is a no-op.
- **An absorbing refusal closes the edge.** A head refused `closed` or `fenced` goes `Closed`, every flying and waiting
  ticket answered false; later persisted commits end NotSent NoPersistence. Why: the consult's fenced Runtime "never
  retries the store", and `closed` refuses every later call. Reverse: retry them as any refusal.
- **A held batch holds the store.** With no lock, a second tab's load waits behind the first tab's held batch. Why:
  IndexedDB serialises overlapping readwrite transactions (consult section 4). Reverse: the load runs past it.
- **reload takes the death's options** (`inflight`, `hide`, `lostAcked`), as a reload is a death and a boot.
- **Dishonest words wait.** The alphabet marks `wipe` and `lostAcked` dishonest; generated runs draw them once
  @task.V3.T146's image rules judge them. "Heard" in the alphabet means the Runtime gets the word as an Input.
- **The edge's `transition(phase, occasion, { hidden, now, interval })`** returns `{ phase, issue, answered }`:
  `answered` carries the tickets a row answers, so the close and refusal rows are checkable without a store.
- **Each cut gains `tabs`, `edge` and `published`, and `records.loads`**, so the harness checks both sides of each
  mirrored fact (Epic, earlier surfacing).
- **The mint** in @spec.Types I4 is read as `core/tx.ts#branded`.

- **A hidden tab's death runs the pagehide row** (Host R17, the tab table and the edge's `pagehide` row): the Spec's
  "Hidden: Dying (no second hide)" loses an ending. Case: plan the rent, two refusals, hide (one hidden retry spent,
  Backoff), close under `land`. Trace A (no second hide): the plan waits in Backoff, the death issues nothing, the
  reopened rent has no plan under both fates. Trace B (pagehide row): the death issues the waiting mark, it lands,
  the reopened rent holds 9500. B loses no ending; the Spec cell is rewritten.
- **A frozen tab's reload is a death with no pagehide, then a boot** (Host R17): a cached page brought back reloads
  (`pageshow` with `persisted`), as its close is a death that hears nothing. Was `TabFrozen`.
- **Control calls queue** (Testing O3): each control applies in order to the truth the one before left. Trace A
  (queue): `limit(0)`, `limit(1000)`, send: success. Trace B (refuse the second): the Story's setup of two settings
  is a script fault no real operator meets. Today's code already queues; three rows pin it.
- **A batch issued behind flying ones re-carries their marks** (Host R16, I28): case B1 (acct-1) flying, hide issues
  B2 (acct-2) behind it, B1 refused, B2 lands. Trace A (marks apart): the store holds acct-2's record and not
  acct-1's, an image of no cut. Trace B (re-carried): B2 holds both, the image of B2's cut. B keeps the prefix.

## 3. Requirements, mapped to the acceptance

@task.V3.T112:

- **A1, real resources and the store contract.** The store: closes with its services, refuses after close, holds a
  later open's load, answers each reason, wipes, loses acknowledged batches (`storage-words.test.ts`, `death.test.ts`);
  the epoch's cases on `Fake.storage` and on the adapter under IndexedDB's rules (`store-epoch.test.ts`,
  `indexeddb-epoch.test.ts`, joining `storeContract`, so the browser runner checks real IndexedDB). The page: tabs,
  freeze, resume, death (`tabs.test.ts`, `death.test.ts`). The lock (`locks.test.ts`). The servers (`servers.test.ts`).
  The clock: per-life advance rows (`tabs.test.ts`). The forget as one `clear` (`forget-clear.test.ts`).
- **A2, each hostility shown by a Story with a planted fault:** section 5's faults, by name.
- **A3, every Story a hostile default turns red, wrong side named:** section 6.
- **A4, the Fake world items from @task.V3.T29:** `Fake.http` with `refuse` (Fake.Refused) and `close` (Fake.Closed),
  `duplicate`, `times`, a control named like an endpoint refused at run time, idempotency keys (`servers.test.ts`).
- **A5, gates:** `nub run check`, the suite, stress and generated runs, with the alphabet drawn by default
  (`alphabet.test.ts`).
- **A6, Types:** `tests/types/host-world.test-d.ts`: `Story.app({ tabs })` with every page word and `openTab` typed by
  the declared names; `closeTab`'s options; `Fake.storage.close`, `wipe`, `refuse({ reason })`, `mutate(kind)` over
  the alphabet's union; `Fake.locks.lose`, `absent`; `Store.clear`; `fenced`; `late`, `never`, `duplicate`, `refuse`,
  `close`, `{ times }`; `idempotencyKey` as a request field; `Fake.http`. `tests/types/diagnostics.test-d.ts:71` pins
  the four store reasons today: the build widens it with `fenced`.
- **A7, Correctness:** fixtures in section 4; Spec range R5, R7, I11, I12 (death, fates, lock, `Second`), R6 and I9 at
  the cut (`mirror.test.ts`), Records T2 (`mutate.test.ts`, `mutate-pairs.stress.test.ts`).

@task.V3.T156:

- **B1, publish once:** `publication.test.ts` (I2, I3, R1 fan-out, R2, R4, I5, I24); emits after publication stay
  judged by the run rule `emitsAfterPublication`.
- **B2, the edge's one table:** `edge-table.test.ts`, one row per reachable cell with the refused, hidden and close rows
  T112's answers feed; Stories: `transfers/zombie-tab`, `transfers/last-opener-owns`, `locks.test.ts`'s fence rows.
- **B3, one Owner per scope:** `owners.test.ts`; the four quarantine faults caught by `nub run faults --only`; `rg
  "const incarnations = new Map" packages/flow-state-v3/src/host/driver.ts` returns nothing (one hit today).
- **B4, `project`, the crossings:** `tests/surface/derivation.test.ts`, one row per cast outside @spec.Types I4 and one
  that `project` holds the snapshot's cast; `rg asOutside packages/flow-state-v3/src` returns nothing.
- **B5, B6, gates and Types:** `subscribe` pinned in `host-world.test-d.ts`.
- **B7, Correctness:** both sides at every cut (`mirror.test.ts`: I9, I7, the Silent alarm of Changes I12).

Range left with a reason: Host I6's version has no public reader, so I3's rows cover it until @task.V3.T111's binding
reads it; Records T2's kill-and-hear sequences are @task.V3.T146's enumerator; generated runs stay single-tab (Host
Q7), so tabs reach no mix or pair sweep.

## 4. Fixtures

New Stories, under `fixtures/<app>/pending/` until their words land, then registered in each manifest's `stories`:
`shop/back-twice-close-{abort,land}` (death, fates), `transfers/zombie-tab` (Pending D50), `transfers/last-opener-owns`
(Q7), `transfers/tab-churn` (S8 under L4), `transfers/deep-held-queue` (L2), `session/second-tab` (`Second`). Fixtures
reused: transfers (bank, standing orders at the interval), shop (checkout), session (avatars, workspace).

## 5. Planted faults and their targets

Each fault, then the row that catches it (file under `tests/pending/host/` unless named).

T112: `store-ignores-fence`, `idb-unfenced-write`: `epoch-cases.ts` "a later build's load fences";
`load-claims-nothing`: same, and `locks.test.ts` "with no locks, the last opener owns"; `clear-keeps-epoch`: "once a
build cleared"; `forget-loads-first`: `forget-clear.test.ts` "calls the store's clear once"; `closed-store-writes`:
"a build whose scope closed refuses write"; `idb-relaxed-durability`: `indexeddb-epoch.test.ts` "a write's
transaction is readwrite"; `death-skips-pagehide`: `death.test.ts` "closeTab issues the waiting plan";
`hidden-death-skips-pagehide`: "a plan waiting in Backoff on a hidden page"; `frozen-death-hears-pagehide`: "a
frozen page's death hears no pagehide"; `death-settles-clock`: `tab-stories.test.ts` back-twice-close under land,
and `tabs.test.ts` "a closed tab's clock"; `fate-out-of-order`: "every held batch lands in issue order",
deep-held-queue; `abort-lands-pagehide`: "under inflight abort the pagehide batch is aborted"; `dead-open-answered`:
`servers.test.ts` "a late answer whose caller's tab died"; `lost-acked-ignored`: "lostAcked: 1 undoes";
`second-loads`: "boots Second and makes no store call"; `holder-death-keeps-lock`: "the holder's death frees the
lock"; `lost-lock-told`: zombie-tab "refused fenced"; `frozen-clock-moves`: "a frozen tab's clock stands still";
`hide-twice-allowed`: the tab table's hideTab on Hidden; `intab-on-frozen-runs`: the tab table's inTab on Frozen;
`wipe-keeps-connection`: "a wipe closes the open's connection"; `held-batch-holds-nothing`: "a second tab's load
waits"; `refuse-reason-dropped`: "refuse({ reason: quota })"; `late-answers-at-once`: "late(d) answers d after";
`duplicate-runs-once`: "duplicate() delivers the next request twice"; `idempotency-runs-twice`: "a repeated key runs
the handler once"; `times-applies-once`: "hold({ times: 2 })"; `port-refuse-runs-handler`,
`http-refused-runs-handler`: the two refuse() rows; `port-close-skips-handler`, `http-closed-skips-handler`: the two
close() rows; `mutate-noop`: `mutate.test.ts`'s per-kind rows; `alphabet-drops-freeze`: `alphabet.test.ts` "draw
freeze".

T156: `publish-ignores-owed-mail`: `publication.test.ts` "a sign-in heard by 150 avatars";
`memo-written-before-compare`: "a listener of the changed actor is told once"; `getSnapshot-reads-world`: "two reads
with no publication"; `emits-per-step`: "when the pager's PageChanged listener runs"; `tx-writer-unmarked`:
`mirror.test.ts` "the published snapshot of each actor"; `capture-while-owed`: `mirror.test.ts` "captured in one
batch after the whole fan-out"; `later-cancels-backoff`: `edge-table.test.ts` "accept Later, Backoff";
`hide-not-behind-flying`: "accept Later, Out, hidden"; `marks-not-recarried`: "a batch issued behind carries the
flying batches' marks", `storage-words.test.ts` "the store still holds the first batch's keys";
`refused-drops-marks`: `mirror.test.ts` I9 rows; `waiting-without-at`: the I20 row; `memo-kept-for-none`: "disposed
with nothing left"; `fenced-retried`: "head refused fenced", and `storage-words.test.ts` "refuse({ reason: fenced
})"; `close-keeps-tickets`: "close, Out"; `pagehide-skips-backoff`: "pagehide, Backoff, hiddenRetried";
`final-twice`: "dispose tells every listener exactly once"; `listener-told-unchanged`: "a turn that leaves the
snapshot equal"; `project-second-cast`: `derivation.test.ts` "project holds the snapshot's one cast"; the four
quarantine faults: `src/host/cleanups.test.ts`, with `owners.test.ts`'s two rows red until an incarnation Owner
exists.

## 6. Reds a hostile default makes, wrong side named

Measured in a scratch copy with `pagehide` first at a reload and generated runs drawing `hide`, `show` and a store
`close` (proposal host-a1-split (deleted; text at accf8012d), section 1), stress included. None is the runtime's:

- `tests/session/values.test.ts` (a refused step, then a reload): the test relied on a crash; it writes
  `reload({ hide: false })`.
- `tests/stories/fork.test.ts` (`transfers/refused-resend-capture`): the tooling: a fork must replay the death's flush.
- `tests/generated/mix.test.ts` (2), `pairs-3.test.ts`, `pairs-3.stress.test.ts`, and `saved.stress.test.ts` (16, every
  fixture's saved stress Story): the tests pin which draw lands where; they re-derive, and the saved Stories reprint.
- `generated.stress.test.ts`, bank-records seed 6, WriteLanes I16 (an ending delivered twice): replayed with the new
  words removed and with today's reload, it still breaks; with the one forged `put` removed it passes. The forged lane
  record names the Attempt id open 8 will mint (`main:8`), which no real store can hold, since a real boot's session
  seed is 128 fresh bits. Wrong side: the samples; they forge ids outside the Story's mint.
- `session/hide` (`fixtures/session/stories/visibility.ts`): its double hide becomes `AlreadyHidden`; the Story drops
  the second hide.

## 7. Questions for the user

**Q1. `Fake.http`'s shape?** A: one Layer of Effect's `HttpClient` over one server, a route per endpoint:

```ts
// existing: BankHttp (the app's adapter), Bank   NEW: Fake.http
const BankOverHttp = BankHttp("https://bank.example").pipe(
  Layer.provide(
    Fake.http(Bank, {                                  // NEW
      transfer: {
        method: "POST",
        path: "/transfers",
        request: ({ body, headers }) => ({ ...body, key: headers["idempotency-key"] ?? "" }),
        failure: 402,                                   // the status a failure answers with
      },
    }),
  ),
)
```

A success is a 200 of the success Schema's JSON, a failure the route's status with the failure's JSON, `drop` and
`lose` a transport error, `refuse()` a refused connection before the handler, `close()` a cut response after it, an
unrouted request the script fault `NoRoute`. B: a route table over every server at once. *Recommend A:* one server per
Layer, like the port fakes.

**Q2. Story words for the servers?** A: endpoint words `late(d)`, `never()`, `duplicate()`, `refuse()`, `close()`,
and `{ times: n }` on `hold`, `drop`; `Fake.call({ ..., idempotencyKey: "key" })` names the request field the server
answers once per value. B: `times` as a word of its own. *Recommend A.*

**Q3. Addressing a tab after it opened?** The Story words reach another tab only inside `openTab(name, build)`, and
`checkpoint(name, tab)` reads any tab. A: add `tab(name, build)` for later steps on an open tab. B: no new word; a
Story opens a tab once and acts on it there. *Recommend B for now:* no Story here needs more.

## 8. Close gates and the second fix round

- `rg heldWrites packages/flow-state-v3` returns nothing: the fate word is `inflight`, in fixtures, tests, the
  generator's words, trace printing and CLI rendering. The page words keep their names (`hide`, `show`, `reload`),
  so their call sites stay.
- `rg "not built yet" packages/flow-state-v3/tests/types` returns nothing: every limit pin flipped.
- Tabs are values (`[decided: user 2026-11-25]`, the final tab design on @task.V3.T112): `Tab("second")`, the root chain
  the default tab; `hide`, `show`, `reload`, `freeze`, `resume`, `closeTab`, `Fake.locks.lose` take an optional Tab;
  `openTab` and `inTab` take one and run its actor words; order and a duplicate name are script faults (rows in
  `tabs.test.ts`); a name, a number, or a scope opening another tab are type errors (`host-world.test-d.ts`).
- Host R3's emit with no snapshot change: the search pager gains `Announce`, which tells the view the page it shows
  again and moves nothing (`fixtures/search/machines/pager.ts`); the row in `publication.test.ts` is a target of
  `emits-per-step` beside the pager's I4 row.
- Section 7 answered by the user (2026-11-25, on @task.V3.T112): Q1 A, Q2 A, Q3 A (`inTab`, used by
  `shop/second-tab-looks-again`).

## 9. Three and four tabs, and the build's notes

The user's Stories of three and four tabs (2026-11-25, on @task.V3.T112), under @plan.Persistence.O7 as written: a
Second stays Second after the owner closes, and only its own reload or a new open owns (takeover is
@proposal.tab-takeover). Rows in `tests/pending/host/many-tabs.test.ts`; Stories `transfers/three-tabs-owner-closes`,
`transfers/chain-of-fences`, `transfers/four-tabs-mixed`, `transfers/death-among-three`, `shop/three-tabs-checkout`,
`session/three-openers-no-locks`. A Second's ready reports `SecondTabNoPersistence` once and the code joins the
catalog (red today: the code does not exist). Generated runs draw up to four tabs (Host Q7, the user). The build's
notes: the scope pins drop the annotation and pin no page, world or clock word in a scope, and `checkpoint` in one;
Host R17 names a scope's words; a declared `Tab("main")` is `DuplicateTab`.
