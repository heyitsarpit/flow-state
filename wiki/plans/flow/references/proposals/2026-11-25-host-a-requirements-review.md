---
review host-a-requirements-review
status resolved 2026-11-25 [@task.V3.T135]
    open 2026-11-25
description Requirements review of Host A: ISSUES at 5c0680016 and f09e199a3; PASS at b905f1646 with three build notes.
---
# Requirements review of Host A (@task.V3.T135)

**Verdict: ISSUES at `5c0680016`.** Three findings block the build; the fix round also takes items 4 to 12 and the
user's new decisions (section 3). The 274 reds re-ran red (288 rows, 14 green guards); the lead's four decisions
stand; the 23 existing reds are test-side as claimed.

**Read first:** @proposal.host-a-requirements, @task.V3.T112, @task.V3.T156.

## 1. Blocking

1. **A Hidden tab's death has no row, and the Spec says the opposite of the decision.** Section 2 decides that a
   Hidden tab's death reruns the hide listeners (`pagehide` follows the visibility change, as
   `code:packages/flow-state-v3/src/host/platform/browser.ts` hears both, lines 16-27). @spec.Host's tab table
   (`Host.spec:725`) says "Hidden: Dying (no second hide)". `tabs.test.ts` checks only the life (`Gone`), and no
   `death.test.ts` row closes a Hidden tab. Wrong ending: a `Later` mark accepted while hidden (waiting for `at`) is
   never issued at the death, so it is lost under both fates. Origin: the requirements (missing row) and the Spec
   text. Missed because the tab table reads `run.tabs` only. Fix: a death row (hide, send, closeTab under `land`:
   the mark lands) and the Spec cell rewritten.
2. **Emit delivery has no red.** @task.V3.T156's first acceptance item says emits are delivered with the single
   call, each shown by a Story (red first); @spec.Host.R3 and I4 are in range. No file under `tests/pending/host/`
   or `fixtures/*/pending/` mentions an emit, and `tests/rules/emits.ts` (`emitsAfterPublication`) passes today.
   Wrong endings: an emit delivered before the publication's snapshot listeners, or not delivered when no snapshot
   changed; the planted fault `emits-per-step` has no target. Origin: the requirements mapping (B1).
3. **"A control call overwriting an earlier one" has no row.** @task.V3.T112's acceptance item 4 names it; its
   source (`wiki/tasks/V3/P5.task:534`) asks to "decide queue or refuse, test-first". A4 maps it to the endpoint-name
   clash (`servers.test.ts:181`), which is a different routed item (`wiki/tasks/V3/P3.task:484`). Origin: the
   requirements mapping. Fix: decide queue or refuse, with a row.

## 2. Fix round (not blocking)

4. Weak rows a wrong build passes (verified): `mirror.test.ts:19-31` (empty `edge` sets and `published` pass I9
   and I7: assert non-empty); `tab-stories.test.ts:76-81` (no count of fifty); `mutate-pairs.stress.test.ts:30-39`
   (no `applied > 0`, as `mutate.test.ts:93` has); `mutate.test.ts:87-90` (each kind's own change is never checked,
   so any edit passes all 27); `owners.test.ts:42` (admits the root's `"root"` Report); `locks.test.ts:40` (any
   tab's ending matches).
5. B3's check is vacuous: `rg "incarnations: new Map"` already returns nothing (`src/host/driver.ts:142` declares
   `const incarnations = new Map`). Use the four quarantine faults and a row, or a grep that fails today.
6. `reload` on a Frozen tab is `TabFrozen` (`tabs.test.ts:83`) while `closeTab` on one is a death; "a reload is a
   death and a boot" (section 2) says it should be a death with no `pagehide`, then a boot. Decide and record why.
7. Spec drift. The decisions live only in the proposal: `Host.spec:204` (`TabLife` has no Frozen), `:752-755`
   ("the Story has no `freeze` word"), `:725` (above), the head-refused row (no absorbing `closed` or `fenced`), and
   T9 (cites session's double hide). The Store port's epoch, fence, `fenced`, absorbing `closed`, atomic `clear`,
   strict durability and last opener owns have no Spec id anywhere (`rg fenced wiki/specs` finds none); the rows
   cite Plan outcomes (Persistence O1, O7; Testing O3, O6). Put them in a Spec and cite its ids.
8. Temporary names in package code: 24 `T112 builds … / T156 …` lines in `tests/types/host-world.test-d.ts`;
   "the requirements chose" or "decided with the requirements" in `alphabet.test.ts:8`, `mutate.test.ts:14`,
   `tabs.test.ts:9`, `edge-table.test.ts:7` and `tests/surface/derivation.test.ts:160` (not pending).
9. Section 5's faults name no target row. Some have none: `capture-while-owed` (I1; @spec.Host T8 names "a
   fan-out Story with a hide") and `emits-per-step` (finding 2).
10. Siblings with no runtime row: `refuse()` and `close()` on a port fake (typed at `host-world.test-d.ts:147-157`,
    run only through `Fake.http`); `drop({ times })` has no type pin; `refuseLoad` and `refuseHeld` have no row;
    `refuse({ reason: "fenced" })` has no word row (`storage-words.test.ts:86`).
11. `alphabet.test.ts:31-47`: 31 rows compare a constant table to itself; one row does it. The draw rows read
    `wordsOf`, the code under test; read the generated Story's steps instead.
12. A refused head with a later flying batch that lands (the edge's head-refused row, "others flying: Out") can
    leave a store that is no committed prefix (@proposal.host-foundations-consult section 1). The lead decides,
    with two traces: a row, or a reason why the decode tolerates it. Owner: @task.V3.T156.

## 3. Rows the user's decisions need (fix round)

- Every tab word is `xxxTab(tab, …)`: rows and fixtures renamed; type pins showing that a call with no tab, or with
  an undeclared one, is an error; `rg heldWrites packages/flow-state-v3` returns nothing.
- `inTab(name, build)`: tab-table rows for Shown and Hidden (it runs), Unopened (`TabNotOpen`), Gone (`TabClosed`)
  and Frozen (`TabFrozen`); `inTab` nested in `openTab`; a type pin with `name: T`; one fixture Story that uses it.
- `Fake.locks.lose(tab)`: rows for a tab that does not hold the lock (a `Second`) and for a Gone tab; a type pin
  requiring the tab. `absent()` is unchanged.
- `Fake.http`: a type pin where a route key that is not an endpoint is an error.

## 4. Checked and kept

- The lead's decisions are accepted. Freeze only while Hidden: the browser freezes only hidden pages. No heard
  freeze: the hide already ran (consult Q8). `AlreadyHidden`: matches `Host.spec:722`. A held batch makes a later
  load wait: IndexedDB orders a later transaction behind an earlier readwrite one on the same scope (consult
  section 4). A `closed` or `fenced` head closes the edge (consult Q6), with rows at `edge-table.test.ts:360-380`.
- The forged id (section 6): the sample's Attempt `att-…6d61696e3a38-1` (`fixtures/transfers/stories/samples.ts:154`)
  is hex for `main:8`, the fake mint's seed for open 8. The test side is wrong; the fix gives samples ids outside
  the mint. The other reds are consistent with the cited rules (not re-run: no suite re-run in this review).
- No imports from outside the package; no feature that re-creates Effect.

## 5. Sidecar log

- Blind A: accepted the publication gaps (finding 2) and the control overwrite (3). Rejected "edge and tab cells
  untitled": the titles are template literals (`tabs.test.ts:107`, `edge-table.test.ts:423`), one row per cell.
  Out of range: tooling I13 to I17, I21 to I26.
- Blind B: changed into finding 1 (Hidden death) and accepted 12 (prefix). Rejected: store close versus the edge's
  close row (IndexedDB lets a running transaction finish, so "released, it lands" is right); an un-held batch at a
  crash (the fake lands it at once); a duplicated store answer (`duplicate` is a server word).
- Flip A: accepted 8 and 10. Rejected the shop single hold: `Host.spec:731` holds every batch invoked in the Dying
  window, so one hold is enough (T7). Tab naming moved to section 3. The failure kinds were checked and are
  legitimate.
- Flip B: accepted 4 and 11. Noted only: substring fault matching (`tabs.test.ts:117`).
- Cohesion: accepted 5, 8 and 10. Noted only: hand-written `"abort" | "land"` and reason unions; derive them from
  the exported words in the build.

## 6. Re-review of the fix round (`f09e199a3`)

**Verdict: ISSUES, one blocker left.** @spec.Host.R3 says a turn's emit is delivered "even when no snapshot
changed" (a user decision), and no row checks it. The new I4 row (`publication.test.ts`, the pager) changes the
page, so a build that delivers emits only with a changed snapshot passes every red and loses the emit. Origin: the
requirements (blocker 2 half fixed). Fix: one row where a turn emits and leaves its snapshot equal, so the listener is
called once and no snapshot listener runs.

The reds re-ran: 264 of 285 red, as claimed. The 21 green rows are guards: the six draw rows and the dishonest-draw
row (today's generator already draws those words), three control-queue rows (today's behaviour, kept), and the
earlier ones. The rest fail on the missing word, except four storage rows, which fail on the missing `reason`, and
the capture row below.

- Blocker 1 resolved: Host R17 and the `pagehide` row (`Host.spec`, the edge and tab tables). The two traces hold
  against `browser.ts:16-27`. The death rows "a plan made while the tab is hidden" and "waiting in Backoff, its one
  hidden retry spent" are the checks.
- Blocker 3 resolved: control calls queue, pinned by three rows that pass today.
- `capture-while-owed` is the runtime's fault. `RuntimeDefaults.drainYield` is 100 (`src/core/defaults.ts:39`), so the
  sign-in and 99 avatars are served in one step. `driver.ts#sliceEnd` then yields with mail owed (`:323`), and the
  edge captures in that gap. @spec.Host.R1 says a slice that ends with mail owed captures nothing. Owner:
  @task.V3.T156.
- Host R16 (re-carried marks) and I27 to I29 are consistent with the consult and the edge's rows. Item 12 is resolved
  by I28, with rows in `edge-table.test.ts` and `storage-words.test.ts`.
- Items 4 to 11 are resolved: non-empty guards, counts and `applied`, per-kind changes, the `root` exclusion,
  per-tab endings, the B3 grep, `reloadTab` on Frozen as a death, Spec ids, faults with targets, rows for the port
  fakes' `refuse` and `close`, `refuseLoad` and `refuseHeld`, the `drop` pin, and the alphabet rows. One remnant,
  not blocking: "The user's snippet" at `tests/types/host-world.test-d.ts:79`.
- Coverage of the user's words: rows and pins for `inTab` (every life, nested, one fixture Story) and
  `Fake.locks.lose(tab)` (Second, Gone). Naming is pending.
- No sidecars ran in this round: each fix was small enough to check directly against its cited lines.

## 7. Re-review of the second fix round (`b905f1646`)

**Verdict: PASS.** The last blocker is closed and the user's final tab design is covered. Three notes go to the
build (@task.V3.T112), and none blocks.

- Host R3: the row in `publication.test.ts` sends the pager's `Announce` and expects `{ snapshot: 0, emits: [2] }`
  and the same snapshot object. Today it fails on the missing `subscribe`. A build that delivers emits only with a
  snapshot change gives `emits: []`, so it fails. `Announce` is a natural pager event: a view that re-mounted, or a
  screen reader, asks for the page again. It changes no other test: `tests/search`, `tests/generated` and
  `emits-props.test-d.ts` pass (283 rows).
- The remnant at `tests/types/host-world.test-d.ts` is gone.
- Tab design: the default tab and `Tab("second")`, each page word's optional Tab, `openTab` and `inTab` scopes,
  and the order and duplicate-name faults each have rows (`tabs.test.ts`: one table row per word and life, the
  default tab, a step after close, `DuplicateTab`, `inTab` on that tab only) and type pins (a name or a number is
  no Tab; `Fake.locks.lose(tab?)`). The naming reads well against Playwright's page values.
- The reds re-ran: 264 of 285 red, each failing on its missing word or field.

Notes for the build:

1. The scope pin `story.openTab(second, (t: typeof story) => t.openTab(...))` annotates `t` as the root chain.
   Once built, the error comes from the parameter's type and not from `openTab`, so drop the annotation when the pin
   flips. Add pins that a scope has no `hide`, `world` or `advance`, and that it does have `checkpoint`.
2. Scopes use `checkpoint` (`fixtures/shop/pending/tabs.ts:50`, `storage-words.test.ts:143`), but Host R17 says a
   scope runs "actor words". Name the scope's word set in R17.
3. `Tab("main")`: the default tab's name in `run.tabs` is `main`, so a declared `Tab("main")` should be
   `DuplicateTab`. Add a row.
