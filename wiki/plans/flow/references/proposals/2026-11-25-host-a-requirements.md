---
proposal host-a-requirements
status proposed 2026-11-25
description Host A's requirements as failing checks (T112, T156): state inventory, tables, faults and questions.
---
# Host A: requirements, state inventory and faults (proposed)

**Bottom line:** slice @task.V3.T135 has 274 red rows in the default suite, 27 under the stress flag and 24 type limit
pins. 202 default rows and the 27 stress rows are @task.V3.T112's; 72 are @task.V3.T156's. Most sit in
`tests/pending/host/` and `fixtures/*/pending/`, which run but are not type-checked until their build moves them out.
Seven are in `tests/surface/derivation.test.ts`; the limit pins are in `tests/types/host-world.test-d.ts`. Every red
fails because its word or rule is not built yet, as its title says. Three questions are for the user (section 7).

**Read first:** @proposal.host-foundations-consult, @proposal.host-a1-split (measurements and seams),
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
  "incarnations: new Map"` in `src/host/driver.ts` returns nothing.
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

## 5. Planted faults, for the builder

T112: `store-ignores-fence`, `load-claims-nothing`, `clear-keeps-epoch`, `forget-loads-first`, `closed-store-writes`,
`idb-relaxed-durability`, `idb-unfenced-write`, `death-skips-pagehide`, `frozen-death-hears-pagehide`,
`death-settles-clock`, `fate-out-of-order`, `abort-lands-pagehide`, `dead-open-answered`, `lost-acked-ignored`,
`second-loads`, `holder-death-keeps-lock`, `lost-lock-told`, `frozen-clock-moves`, `hide-twice-allowed`,
`wipe-keeps-connection`, `held-batch-holds-nothing`, `refuse-reason-dropped`, `late-answers-at-once`,
`duplicate-runs-once`, `idempotency-runs-twice`, `times-applies-once`, `http-refused-runs-handler`,
`http-closed-skips-handler`, `mutate-noop`, `alphabet-drops-freeze`.

T156: `publish-ignores-owed-mail`, `memo-written-before-compare`, `getSnapshot-reads-world`, `emits-per-step`,
`tx-writer-unmarked`, `later-cancels-backoff`, `capture-while-owed`, `hide-not-behind-flying`, `refused-drops-marks`,
`waiting-without-at`, `memo-kept-for-none`, `fenced-retried`, `close-keeps-tickets`, `final-twice`,
`listener-told-unchanged`, `project-second-cast`; and the existing `lift-drops-unheard`, `unheard-quarantine-dropped`,
`heard-quarantine-repeated`, `ensure-forgets-unheard`.

## 6. Reds a hostile default makes, wrong side named

Measured in a scratch copy with `pagehide` first at a reload and generated runs drawing `hide`, `show` and a store
`close` (@proposal.host-a1-split, section 1), stress included. None is the runtime's:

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
