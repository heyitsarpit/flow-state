---
proposal core-incremental-algorithms
status accepted user 2026-11-24
    proposed 2026-11-24
description Proposes six designs that make the v3 core's per-turn work follow what a change touched, beyond T117's four.
---
# Core incremental algorithms: per-turn work in proportion to what changed

**Bottom line:** the turn already carries the change set the rest of the pipeline needs, and nobody reads it. The walk
returns each written memory, move, step and scope's work (code:packages/flow-state-v3/src/core/walk-types.ts#Turn),
then placements, instance schedules, alarms, the shown memory and the record encode each rescan every instance of the
actor. Six designs, ranked by expected gain times confidence:

1. **A. One scope delta per change, read by every row of `apply`.** Owner: the walk (the Turn) and `apply` (other
   changes). Cuts land-0's `placeAll` 11%, `shownIn` 5.2% and `instancesTurned` about 3%; `shownIn` 3 to 5% of the cart,
   board and checkout. Confidence high.
2. **B. `reconcile` visits only the scopes whose facts changed.** Owner: the walk (`Walking`). Cuts most of `reconcile`:
   board 44%, checkout 27%, cart 23%, land-0 9%. Confidence medium-high.
3. **C. Record and selection text spliced from part texts written once.** Owner: each part's writer. Cuts the cart's
   encode 23% and `selectedOf` 12.5%, land-0's encode 15%, the board's 16%. Confidence medium.
4. **D. World indexes for the scans that remain; inner sets copied once a step.** Owner: `tx` put and drop. Cuts the
   1,300 owed rows and 4,200 cancels tails and the alarm scans per firing. Confidence high in the code, gain unmeasured.
5. **E. Definition facts derived once per compiled machine.** Owner: the compiler. Sort comparators and per-tag route
   rebuilds. Confidence high, gain small.
6. **F. Story tooling: O(1) saves, a forked pair sweep, instance rules by delta.** Owner: the test run. Checkout 21% and
   board 15% judging (T117 F5), saves per position. Confidence medium.

None needs a public API change. B revises the outcome of Changes Q8 ("no incremental reconcile is designed");
A raises one Schedules question (Q4). Two suspected defects surfaced on the way (Q6). The four T117 items (F1 to F4)
stay with the hill-climb lead; A and C deepen F2 and F4 where they touch a wider pattern.

**Why now:** @task.V3.T117's measurements (comment 2026-11-24T14:03) show the slow rows are runtime work done per turn
over the whole actor. The user asked for that work gone by algorithm design: change sets returned by each state's one
owner in the same transition (decision 2026-11-24T14:17), with per-step drift checks as the proof.

**Read first:** @task.V3.T117 (M1 to M12, F1 to F10, review B1 to B4, H1's result), @spec.Changes R12, R13, I1 and Q8,
@spec.Schedules R7, R13, R17 and Q1, @spec.Host R10 and I18. Prior notes this builds on: @task.V3.T56's comment
2026-11-23T00:16 ("the whole work text rewritten per capture and the ledger's per-row copies") and @task.V3.T54's
"records written from what each step touched".

**Evidence:** every finding below was read in code at d83ad011 plus the hill-climb's 77e324e2. Shares are from the
requirements lead's alone-profiles at 264a183a (T117 M1, M6, M7, M9, M10), re-read inclusive by function: land-0 shard
(36 s profiled), thousand-line cart, checkout fragment sweep, kanban board sweep, bench proofs. No timing was run.

## State inventory

Each design adds state; this is all of it, with its one owner and the transition that updates it.

- `Turn.touched`: derived once, immutable. Owner: the walk, in `accepted`. Read by `apply`'s rows (A). Drift:
  `scopeDrift`.
- `Scopes` of a change: derived once per change. Owner: `apply`, before its rows. Read by placements, schedules,
  alarms, the shown memory and persist marks. Drift: `scopeDrift`.
- `Walking.dirty`: a per-turn working set. Owner: the walk, at each memory write, chosen move, exit and applied step.
  Read by `settle` (B). Drift: `reconcileDrift`.
- `Walking.children`: a per-turn index. Owner: the walk, built once from the input and kept by `applied`. Read by
  `reconcile` and `raiseInto` (B). Drift: `reconcileDrift`.
- A list's index by list object and `by`: per immutable list. Owner: the list's admission. Read by `itemIn` (B,
  T117 F3). Drift: `copyIndexDrift`.
- Record part texts: stored beside the record. Owner: the capture that writes the record (C). Read by the next
  capture. Drift: `workDrift` (H1), `positionDrift`.
- `displacedOfActor`, `entriesOfAttempt`, `entriesOfContract`, owed rows by id, alarms by deadline: World indexes.
  Owner: `tx` put and drop, in the same call (D). Read by the scans they replace. Drift: `indexDrift`, `alarmDrift`.

## A. One scope delta per change, read by every row of `apply`

**The duplicated work.** One turn of one copy, or one timer firing in one room, re-derives every scope of the actor in
five places, each O(instances) or worse:

- `placeAll` (code:packages/flow-state-v3/src/core/placements.ts, from `decide`; now `placeScopes`): every root and live-instance
  placing runs `when`, `select`, admit and key text; `setPlacement` copies the life's placement map per placing, even
  for an unchanged key (`entry-placements.ts:74`, `165-187`, `withOne`). O(P²) a turn in placings.
- code:packages/flow-state-v3/src/core/schedules.ts#instancesTurned (line 497): a `new Map` of all instances; `heardBy`
  runs `turn.work.filter` and `turn.steps.some` per instance; a final `[...next].some`. O(I x (W + S)).
- code:packages/flow-state-v3/src/core/schedules.ts#syncAlarms (line 253): `dueRunsOf` of before and after on every
  change, `Unturned` and `Shown` (the same incarnation both sides) included. O(due runs of the root and every instance).
- code:packages/flow-state-v3/src/core/shown.ts#shownOf (line 61): the whole shown tree rebuilt per written incarnation
  (`rowsOf` per list, a slice per copy), then `sameValue` per field against the prior. O(instances), plus deep compares.
- code:packages/flow-state-v3/src/core/walk-record.ts#memoriesOf (line 141) visits every live key; `walking`
  (`walk-state.ts:74`) and `applySteps` (`instance-steps.ts:119`) copy the instance map. O(I) a turn, twice.

The walk already knows which scopes the turn touched: `memories` (written or started), `moves`, `steps` and `work`
(code:packages/flow-state-v3/src/core/walk-record.ts#accepted). Other changes touch a known part: `Inputs` the root
only (an instance reads no context or props, code:packages/flow-state-v3/src/core/schedule-plan.ts#instanceScoped),
`Lanes` the root's schedules, `Settled` one firing's scope, `Begin` everything, `End` everything.

**The change set.** The walk returns `touched` with the Turn; `apply` derives one `Scopes` per change, once, before
its rows, and hands it to each row.

Before (code:packages/flow-state-v3/src/core/apply.ts#makeApply and placements):

```ts
// existing: apply, write, decide, members, scheduled, published, PLACES, placeAll, activeOf
const apply = (before: Option.Option<Incarnation>, given: Change): Change => {
  const change = guard(given);
  if (change !== given) return apply(before, change);

  const written = write(before, change);
  decide(change, written); // placeAll: every placing of the root and of every live instance
  const current = members(change, written, before);
  holders(change, actorOf(before, current));
  const { after, overdue } = scheduled(change, before, current); // instancesTurned visits every instance;
  //                                                             // syncAlarms re-derives every due run
  published(change, before, after); // shownIn rebuilds the whole shown tree
  mailed(change, before, after, overdue);

  return change;
};
```

After:

```ts
// NEW: Scopes, scopesOf, Turn.touched, placeScopes   // existing: Change, Turn, Incarnation, AddressKey, ROOT
type Scopes = Data.TaggedEnum<{
  All: {}; // Begin and End: every scope is new or gone
  Some: { readonly root: boolean; readonly instances: ReadonlySet<AddressKey> };
}>;

// The one derivation of what a change touched. The walk built `touched` in `accepted`, from the same maps it
// returns: memories, moves, steps (each `at`) and work scopes. A firing adds its instance.
const scopesOf = (change: Change, before: Option.Option<Incarnation>): Scopes =>
  Change.$match(change, {
    Begin: () => Scopes.All(),
    End: () => Scopes.All(),
    Turn: ({ turn, trigger }) =>
      Scopes.Some({
        root:
          Option.isSome(turn.move) ||
          turn.work.some((w) => w.scope === ROOT && (w.started.length > 0 || w.disarmed.length > 0)) ||
          Option.exists(routeOf(trigger).firing, (f) => Option.isNone(f.scope)) ||
          !Option.exists(before, (b) => b.memory === turn.memory),
        instances: withFiring(turn.touched, routeOf(trigger).firing, before),
      }),
    Inputs: () => Scopes.Some({ root: true, instances: NONE }),
    Lanes: () => Scopes.Some({ root: true, instances: NONE }),
    Settled: ({ firing }) => scopeOfFiring(firing, before),
    Refused: () => NOTHING, // issues only: no placing, timer or shown slice reads them
    Unturned: () => NOTHING,
    Use: () => Scopes.All(), // `awake` moved: every scope's alarms are set or cleared
    Shown: () => NOTHING,
  });

const apply = (before: Option.Option<Incarnation>, given: Change): Change => {
  const change = guard(given);
  if (change !== given) return apply(before, change);

  const scopes = scopesOf(change, before); // NEW: once per change
  const written = write(before, change);
  decide(change, written, scopes); // places only the touched scopes
  const current = members(change, written, before);
  holders(change, actorOf(before, current));
  const { after, overdue } = scheduled(change, before, current, scopes);
  published(change, before, after, scopes);
  mailed(change, before, after, overdue);

  return change;
};

// placements.ts: one scope's placings, or none when it ended or froze.
const placeScopes = (incarnation: Incarnation, scopes: Scopes) =>
  Scopes.$match(scopes, {
    All: () => placeAll(incarnation), // existing
    Some: ({ root, instances }) => {
      if (root) placeIn(incarnation, rootScope(incarnation)); // NEW: activeOf's root half
      for (const key of instances)
        Option.match(liveInstance(incarnation, key), {
          onNone: () => unplaceUnder(incarnation, key), // NEW: its holders leave
          onSome: (instance) => placeIn(incarnation, instanceScope(incarnation, instance)),
        });
    },
  });
```

`entry-placements.ts#place` with the same entry and the same owner writes nothing (today it calls `setPlacement`,
which copies the life's map). Each other row reads `scopes` the same way:

- `instancesTurned` iterates `scopes.instances`; an untouched instance is the same object without being visited.
  O(I x (W + S)) becomes O(touched + W + S).
- `syncAlarms` re-syncs the root when its `schedules` differ, each instance in `scopes.instances` (steps name every
  freeze and thaw, so a status change is always touched), and every scope on `Scopes.All` (a use change moves
  `awake`). This is the hill-climb's per-scope identity diff (T117 F4, as it drafts it) with its union of instance keys
  replaced by the delta: O(I) a change becomes O(touched). Review B2's inputs (status, presence, incarnation id,
  `awake`) are each a `Scopes` member or a root condition above.
- `shownOf` rebuilds only the spine: each touched scope's slice and its hosts up to the root, reusing every other
  slice of the prior shown memory (`shownAfter`, NEW). An `.each` list with one changed copy still makes one new array
  of references, but no slice rebuild and no deep compare per copy.
- Persistence marks carry the touched scopes, so the capture re-encodes only those instances' parts (see C).
- `memoriesOf` iterates `walked.after` and `walked.firsts`, not every live key.

**Complexity after:** O(touched scopes x their placings and timers) a change, plus O(depth) for the shown spine.

**Stories whose time it cuts:** `home/stress-many-rooms` (M1: land-0 `placeAll` 11%, `shownIn` 5.2%, the
`instancesTurned` share of `scheduled` 21% after `passIn` and `syncAlarms`), 64 rooms (M8), the large cart (M6:
`shownIn` 5%), checkout and board sweeps (M7, M10: 3 to 4%).

**Proof.**

- Drift: `scopeDrift`, beside `indexDrift` and `alarmDrift`: after each step in the test run, for each live
  incarnation, a full `activeOf` equals the World's placements (holder names, keys, owners), the full `shownMemory`
  equals the published shown memory by `sameValue`, and a full `instancesTurned` over every instance returns the same
  instances. The full functions stay as the oracles.
- Planted faults: `scope-delta-skips-touched` (a written instance left out of `touched`), caught by `scopeDrift` in
  every Story with copies; `placement-kept-after-freeze` (a frozen instance's holders not unplaced), caught by the
  board Story's freeze step.
- Wrong-ending Story: in `home/stress-many-rooms`, a room's sensor added in one turn places that sensor's read in the
  same turn, and a frozen room's reads leave the same turn it freezes.

**Spec:** none changed for the derivation. @spec.Changes R13's lifecycle table already says which change touches
which scope; Schedules R13's row "a committed turn: `Turn`, for every live scope" disagrees with today's code, which
passes only touched instances (Q4).

## B. `reconcile` visits only the scopes whose facts changed

**The duplicated work.** Each turn settles at least three times (W0 after the source, each round, the stable round:
code:packages/flow-state-v3/src/core/walk.ts#runTurn and `rounds`). Each `settle` calls
code:packages/flow-state-v3/src/core/instances.ts#reconcile over every scope and every row:

- `byScope` built per settle by copying the sibling array per instance (`instances.ts:417`): O(copies²) per host.
- each row: `addressKey` three times with `encodeURIComponent` (board: `addressKey` 9.2%, `escaped` 4.2%),
  `readsOf(Fill)`, the user's `reset.read` and its Schema encode plus canonical text (`resetOf`), `scope.chain.find`.
- each kept copy: `facts.chainOf` → `viewOf` → `itemIn`'s `list.find` (`walk-state.ts:113`): O(copies x list).
- `new Set(scope.compiled.slots.map(...))` per scope (`instances.ts:586`).

Board: `reconcile` 44% of the sweep, `itemIn` 22.6% of it; checkout 27%; cart 22.6%; land-0 9.1%. T117 F3 removes the
`itemIn` scan; the visit of every row of every list three times a turn stays.

**Why skipping is sound.** @spec.Changes I1: after every `apply`, `reconcile` of every live incarnation returns no
step. The stored instances are at reconcile's fixpoint between turns, and the Facts table already says `resetOn`, an
`.each` list and an input filler are read "every `reconcile` of a turn whose host memory changed". A scope whose
memory, chain and exits did not change since the last settle returns no step, and neither does its subtree unless a
descendant's facts changed.

**The change set.** The walk owns `dirty`: the scopes whose facts changed since the last settle. Its writers are the
walk's existing transitions:

| Transition (existing)                                        | Adds to `dirty`               |
| ------------------------------------------------------------ | ----------------------------- |
| a patch writes `after` (`walk.ts`, the write of a part)      | the written scope             |
| a changer with a target is chosen (`changers.set`)           | that scope                    |
| an exit is taken (`w.exits.push`)                            | the exit's host               |
| `applied` Start, End, Freeze, Thaw (`walk-state.ts#applied`) | the step's scope and its host |

`children` (host key → copies, in list order) is built once per turn from `input.instances` and kept by `applied`;
it replaces `byScope` and serves `raiseInto`'s target search too (today `[...w.live.values()].filter` per raise,
`walk.ts:303`).

Before (code:packages/flow-state-v3/src/core/walk-state.ts#settle):

```ts
// existing: settle, reconcile, factsOf, applied, refuse, walkingOn
export const settle = (w: Walking, moved: boolean, stable: boolean, starts: boolean) => {
  if (!walkingOn(w)) return false;

  const reconciled = reconcile(w.input.compiled, w.live, factsOf(w, moved)); // every scope, every row

  if (Result.isFailure(reconciled)) {
    refuse(w, "Defect", reconciled.failure);
    return false;
  }

  for (const repair of reconciled.success.repairs) w.repaired.set(repair.address, repair);

  return reconciled.success.steps
    .map((step) => applied(w, step, stable, starts))
    .some((endedOne) => endedOne);
};
```

After:

```ts
// NEW: Walking.dirty, Walking.children, reconcileScopes   // existing: settle, factsOf, applied, refuse, walkingOn
export const settle = (w: Walking, moved: boolean, stable: boolean, starts: boolean) => {
  if (!walkingOn(w)) return false;

  const dirty = w.dirty; // NEW: the scopes written, moved or exited since the last settle
  w.dirty = new Set();

  // The full reconcile's order, hosts before children, slots and rows in declaration and list order; a clean scope
  // on the way to a dirty one is passed through without its rows.
  const reconciled = reconcileScopes(w.input.compiled, w.live, w.children, factsOf(w, moved), dirty);

  if (Result.isFailure(reconciled)) {
    refuse(w, "Defect", reconciled.failure);
    return false;
  }

  for (const repair of reconciled.success.repairs) w.repaired.set(repair.address, repair);

  let ended = false;
  for (const step of reconciled.success.steps) ended = applied(w, step, stable, starts) || ended; // marks dirty

  return ended;
};
```

**B2, rows of a dirty list.** Inside a dirty host, a row whose slot declares no `resetOn`, whose key and item object
are the ones the last settle saw, and whose chain link is unchanged returns Keep without a call. That needs the
previous list beside the new one (the walk holds both: `input` memory and `after`), and Q1's answer: admitted values
are immutable, so an unchanged item is the same object.

**Complexity after:** O(dirty scopes x their rows) a settle, O(changed rows) with B2; the list index (T117 F3) makes a
kept copy's item O(1).

**Stories whose time it cuts:** M6 cart (2.4 s target), M7 checkout and board sweeps, M10 board and clear-many-lines
(1.9 and 1.1 ms a turn today, 0.2 ms the target), M1 land-0 (9%).

**Proof.**

- Drift: `reconcileDrift`: in the test run each `settle` also runs the full `reconcile` on the same facts and asserts
  the same steps in the same order and the same repairs; `children` equals a rebuild from `w.live`.
- Planted faults: `dirty-misses-exit` (an exit's host not marked), caught by an exit Story in the checkout fixture;
  `dirty-misses-applied-end` (an applied End leaves its host clean), caught by `reconcileDrift` in the board sweep.
- Wrong-ending Story: a card moved from one column's list to another's in one turn ends its old copy and starts the
  new one in that turn (two hosts dirty in one settle); a copy that takes its own exit is not restarted by the next
  settle.

**Spec:** @spec.Changes Q8's outcome ("no incremental reconcile is designed") is reversed: reconcile visits the
scopes whose facts changed, its soundness from I1, its proof `reconcileDrift` (Q3). I11's bound is unchanged.

## C. Record and selection text spliced from part texts written once

**The pattern.** A text is re-derived from the whole value when one part changed. The hill-climb's H1 (77e324e2)
fixed one instance: each displaced Attempt's entry written once, kept by its immutable object (-79% on 4,200
cancels). The same shape repeats:

- Actor record (code:packages/flow-state-v3/src/core/record.ts#encodePosition): every instance's fields and schedules,
  `slotsOf` and `graphOf` rebuilt per actor turn; `liveText` keys on the incarnation, new at every write
  (`apply.ts#install`). Cart 22.8%, board 15.8%, land-0 14.7%, checkout 14%.
- Memory field text (code:packages/flow-state-v3/src/core/boundary.ts#walkerOf, `text`): kept per field value, so a
  1,000-line list with one line changed encodes all 1,000 again. Cart `memoryText` 12.6%.
- Context selection (code:packages/flow-state-v3/src/core/slots.ts#selectedOf): Schema encode, canonical write, a parse
  of the text just written, decode: four walks of the value on each wave whose reads changed. Cart 12.5% (under
  `inputsOf` 16.5%).
- Work record lanes and rows (code:packages/flow-state-v3/src/core/record-work.ts#encodeWork): each lane's queued
  inputs Schema-encoded, `encodedBy(LaneCodec)` checked and discarded, then walked again by `textOf`; `endingJson`
  writes and re-parses; `laneEntry`'s `rows.find` per lane head. 1,300 owed rows 62% (T117 F1).
- Placement key (`entries.ts#keyOf`, from `place`): the select's fresh object encoded per placing per turn. Land-0
  4.7%.

**The change set.** Each part's text is written by the transition that makes the part, and a record's text is the
splice of its parts' texts (`Canonical` is already spliced in place by `writeCanonical`, `codec.ts:187`):

- Actor record: the capture keeps the last written record's part texts beside the record (root memory fields,
  each instance's part, `slots`, `graph`, schedules); the persistence mark carries A's `Scopes` accumulated since the
  last write, and the capture re-encodes only those parts. This is T117 F2 with the review's B3 key (the live
  instance, not `record.instanceSchedules`) replaced by the owner's delta.
- Selections: one canonicalizing walk returns the JSON and its text together (the `-0` to `0` rewrite done in the
  walk), so `parseCanonical(text)` and the second `writeCanonical` go; decode once.
- Memory lists: a list's text is the splice of its elements' texts, an element's written when the element is
  admitted. Needs Q1.
- Work record: T117 F1 as the hill-climb runs it; `laneEntry` reads its head's rows from a per-Attempt index (D)
  instead of `rows.find`, which also gives review B1's complete key (the lane plus its head's rows).

**Complexity after:** O(changed parts) of encode a capture, plus O(parts) of splicing.

**Proof.** `positionDrift` beside H1's `workDrift`: at each drift point the spliced text equals a fresh
`encodePosition`; fault `instance-text-stale` (T117 F2). Selections: `selectionDrift` compares the one-pass result with
today's four-walk result on every wave in the cart and palette Stories; fault `selection-keeps-negative-zero`.

**Spec:** none; the bytes are identical (Records' canonical text rules hold by the drift check).

## D. World indexes for the scans that remain; inner sets copied once a step

Each is a scan or a copy in proportion to the World where the step changed one item. The World already keeps indexes
this way (`lanesOfActor`, `laneOfWait`, `consumersOf`, `callHome`, `holders`), maintained by `tx` put and drop in the
same call and checked by `indexDrift` (code:packages/flow-state-v3/src/core/world-indexes.ts#indexDrift).

- An identity's displaced Attempts: `workPartsOf` (`work-drift.ts`, called from `persist.ts`) filters every displaced
  Attempt per dirty identity. NEW index `displacedOfActor`.
- Entries holding an Attempt's layer: `entry-writes.ts#attemptEnded` (line 82) scans all entries per Attempt end. NEW
  index `entriesOfAttempt`.
- Entries of a contract: `entries.ts#named` (line 395) scans all entries per invalidate or clear. NEW index
  `entriesOfContract`.
- Owed rows: `ledger.ts` `find`, `replace` and `setRows` (lines 201 to 214, 302, 454) scan and copy the actor's rows per
  row write, O(n²) a run. NEW: rows by id, ordered, beside the actor's list.
- Rows waiting in the mailbox: `persist.ts#markMailbox` (line 395) scans every owed row of every actor on each step with
  mail, and marks identities that did not change, so their work records encode again. NEW rule: mark at the transition
  that puts a row in the mailbox.
- Member sets of `lanesOfActor` and `consumersOf`: `tx.ts#addTo` and `removeFrom` (lines 213, 218) copy the actor's set
  per lane put or drop, O(n²) over 4,096 lanes. NEW rule: each inner set copied once a step, on its first write, as
  `draft` does for maps.
- Due alarms and the next wake: `tx.ts#takeDue` (line 344) and `alarms.ts#earliest` (line 79) scan every alarm of every
  actor per wake and per step whose alarms moved. NEW index: alarms by deadline (a heap with removal by key).

**Proof.** `indexDrift` gains each new index; `alarmDrift` gains the deadline order. Faults: `attempt-index-stale`
(an entry's layer added without its index entry), caught by the transfers Stories; `mailbox-mark-missed`, caught by
the durability Story's reload. Rows: M4, M5 tails after F1; M1 and M8 per firing (alarm scans).

## E. Definition facts derived once per compiled machine

Facts that depend only on the definition are rebuilt per call on hot paths. Each becomes a field the compiler builds
(the pattern `stampOf` and `namesOf` follow, `stamp.ts`, `record-names.ts`):

- `schedule-plan.ts#declaredIn` (55): a fresh concat per call, from `passIn` per scope pass, `scheduleNamed` per firing,
  and `byDue`'s `placeOf` per sort comparison (213 to 233), which also runs `instanceWithId`'s linear find (104).
- `turn-arms.ts` `levelsOf`, `disarmedBy` (68), `armingsOf` (30): the leaf's route rebuilt per tag per turn.
- `record-names.ts#operationAt` (160), `operationNamed` (184): `[...operations.values()].find` per dispatch.
- `instances.ts` declared slot names (586), `chainAtStart` (396), `scopeAt`'s `slots.find`.
- Schema parsers built per call: `record-shape.ts` `strictly` and `encodedBy` (401 to 428), `admit-work.ts`
  `Schema.is(Decline)` (106), `incarnations.ts` (215).

**Proof.** Each derived field equals its old computation in a compile-time test over every fixture machine. No fault:
a definition-only table cannot drift after compile.

## F. Story tooling

Host @spec.Host I18 asks tooling work per step O(what changed); three places are not:

- `run.ts#save` (760) copies `evidence`, `steps`, `noted` and the rest at every position, before `visit` decides
  whether that position is swept (`story.ts:353`). Evidence is append-only: a save keeps its length, a fork appends
  after it. O(history) a position becomes O(1).
- The pair sweep (`host/testing/sweep.ts` `tryCell`, `runSource`) replays from boot for every cell (8 phases x 7
  faults, plus nudges). One save per seed and phase, forked per fault, as the reload sweep does.
- Changes I1 and I2's instance rules (`tests/rules/instances.ts` `breaches`, checkout 16.5%, board 12.6%): T117 F5.
  With A, consecutive publications of an actor share every untouched instance object, so the judge compares only the
  instances whose object differs (B's `children` gives the hosts).

**Proof.** Each sweep's variant count and verdicts are unchanged (T117 F7 and F8's count checks); the instance faults
`child-outlives-host` and `started-host-starts-no-child` stay caught.

## Considered and left out

- Ending a reload fork once its World equals the run's at the same position: after a reload, ids and objects differ,
  so equality needs a structural compare per step, and a wrong "equal" would hide a reload defect. Correctness first.
- A schedule input gate on read identity (@spec.Schedules Q1): left out there for a measured reason (the hub writes
  memory every turn); `home/room` writes `polls` on every firing too (`fixtures/home/machines/room.ts:238`), so its
  `keys` (5% of land-0) still run. Declared reads for `keys`, as context slots have, would be the only exact gate; not
  proposed.
- `walk.ts` `{ ...current, ...written }` per patch: proportional to a scope's field count, not to the World.
- `followUps`' chain spread (`serve.ts:340`) and `close`'s `awaited.filter(includes)` (`persist.ts`): bounded by the
  drain yield and a step's tickets.

## Order of work

After the hill-climb's F1 to F4: A first (one derivation, five consumers, and C's persist marks need it), then B with
F3's index, then D, E and F as independent Tasks; C's list-element texts after Q1. Each lands with its drift rule
before its fast path, so the rule is red against a planted fault first.

## Questions

1. **Identity of admitted values as a change signal.** C's list texts, B2's row skip and A's shown spine reuse an
   unchanged part because it is the same object. Admitted values are frozen only in dev and test (review B3).
   A: admitted values are immutable by contract, as context `sameReads` and Schedules I18 already assume; the drift
   rules catch a mutation in tests. B: only owner-returned sets count; lists re-encode whole and B2 is dropped.
   Recommend A.
2. **Drift-check cadence** (review B4 asked every step). A: every step in `tests/rules/`, `nub run faults` and the
   default suite, at cuts only in the stress sweeps (each check costs the full computation it replaces).
   B: every step everywhere. C: cuts only. Recommend A.
3. **Changes Q8 reversed** (Spec change). A: reconcile visits dirty scopes (B), sound by I1, proved by
   `reconcileDrift`. B: keep the full reconcile; land only T117 F3's index. Recommend A: B leaves 3 settles x every
   row a turn, the largest remaining share in M7 and M10.
4. **Which scopes hear a `Turn`** (Spec change). Schedules R13 says every live scope; the code passes the root on every
   turn and an instance only when touched. A: one rule for both, the scope the turn touched (memory, move, work,
   firing), matching A's `Scopes`. B: every live scope hears every turn, and the code changes to match (slower).
   Recommend A: an untouched scope's memory, state and timers are the same objects, and its other inputs (context,
   props, lanes) reach it through their own occasions.
5. **Persist marks carry the touched scopes** (C, actor record). A: the mark accumulates `Scopes` until the capture.
   B: the capture compares part objects by identity (the hill-climb's F2 as drafted). Recommend A: it is the owner's
   change set the user asked for, and it needs no lookup per instance.
6. **Two suspected defects found on the way** (not cost). (a) `schedules.ts#rechecked` passes only the root on a
   `Lanes` occasion, so an instance schedule whose `keys` or reasons read lanes never hears a lane move.
   (b) `read-rows.ts#readRowsOf` sets `rows.set(operation, new Map([[text, ...]]))` per held entry, so two copies'
   placements of one operation show only the last. A: route both to their owner Tasks with a Story each.
   B: record them as intended. Recommend A.

## Appendix: sidecar findings, verified

Eight Haiku sidecars (effort medium, read-only): (a) walk, apply, serve; (b) persistence and encoding; (c) schedules
and alarms; (d) reads, entries, copies; (e) host turn path; (f) Story tooling; (g) definition work; (h) codecs.
Each finding was read in code before use.

Accepted:

- (a) settle runs at least 3 times a turn over every scope; `byScope` copies per push (B): `walk.ts` `runTurn` and
  `rounds`, `instances.ts:417`.
- (a, d) `itemIn` per kept copy per settle, through `chainOf` (B, T117 F3): `walk-state.ts:113`, `instances.ts:522`;
  board profile.
- (a) `resetOf`, `addressKey` and `chain.find` per row (B): `instances.ts:480-495`; board `addressKey` 9.2%.
- (a) `raiseInto` filters every live instance per raise; `inListOrder` rebuilds rows (B, `children`): `walk.ts:258-303`.
- (a) `moveOf` recomputed per settle and in `movesOf` (minor): `walk-state.ts#factsOf`, `walk-record.ts:128`.
- (a) `memoriesOf` over every live key (A): `walk-record.ts:141`.
- (a, c) `instancesTurned` over every instance (A): `schedules.ts:497-520`.
- (a, d) `placeAll` every placing per change; `setPlacement` copies the map (A): `placements.ts:126`,
  `entry-placements.ts:74`, `186`; land-0 11%.
- (a) `applySteps` and `walking` copy the instance map (A, minor): `instance-steps.ts:119`, `walk-state.ts:74`.
- (a, d, e) `shownOf` rebuild and deep compare (A): `shown.ts:61-96`; land-0 5.2%.
- (a, b, e) `markMailbox` scans every owed row (D), deepened: it also re-marks unchanged identities.
- (a, c) `takeDue` and `earliest` scan every alarm (D): `tx.ts:344-366`, `alarms.ts:79`.
- (b) `encodeWork` whole record, lanes re-encoded, `endingJson` round trip, `rows.find` per head (C, T117 F1):
  `record-work.ts`; H1 fixed the displaced part.
- (b) carried parts are not `Canonical` (C): `record-work.ts#lanesOf`, `rowsOf`.
- (b) `liveText` keyed on an incarnation new at every write (C, T117 F2): `apply.ts#install`.
- (b) `slotsOf` and `graphOf` per encode; `graphOf` before the cache check (C): `record.ts:55-125`, `persist.ts:192`.
- (b) displaced scanned per identity (D): `work-drift.ts#workPartsOf`.
- (b, d) `attemptEnded` scans every entry (D): `entry-writes.ts:82-88`.
- (b) entry text computed eagerly, twice per step for an entry changed twice (minor): `entry-store.ts` `changed`.
- (c) `syncAlarms` on every change, both sides (A, T117 F4): `apply.ts:406`.
- (c) `wake` derives `dueRunsOf` twice (minor): `schedules.ts:299-307`, `schedule-plan.ts:272`; per returned use.
- (c, g) the `byDue` comparator rebuilds `declaredIn` and scans instances (E): `schedule-plan.ts:213-233`.
- (c) lane rows gathered once per scope pass (minor): `schedules.ts:326`; once per change would do.
- (c) instance schedules never hear `Lanes`: a defect question, Q6a; `schedules.ts:530` passes the root only.
- (d) entries `named` scans every entry (D): `entries.ts:395`.
- (d) holder and slot maps copied per change (minor): `entries.ts:90`, `entry-slots.ts:62`.
- (d, e) `readRowsOf` keeps one key per operation: a defect question, Q6b; `read-rows.ts:52-58`, snapshot only.
- (e) emit delivery copies the listener index (minor): `emits.ts` `deliver`, per publishing slice.
- (f) a fork's save copies the history at every position (F): `run.ts:760`, `story.ts:353`.
- (f) the pair sweep replays from boot per cell (F): `sweep.ts` `tryCell`, `runSource`.
- (f) per-variant judging (F, T117 F5): checkout 16.5%, board 12.6%.
- (g) per-call Schema parsers; `operationAt`, `declaredIn`, `levelsOf`, `chainAtStart` (E): read at the cited lines.
- (h) `selectedOf` encodes, writes, parses and decodes (C): `slots.ts:59-80`; cart 12.5%.
- (h) a reset value encoded, then walked again as canonical text (B): `instances.ts:266-280`; skipped with its row
  in B2.

Changed:

- (a, d) Published evidence lists every instance; `shownState` scans: O(I) references a publication, minor; judged in F.
- (a, e) the context wave sorts per call and `inputsOf` visits every slot: `sameReads` already skips unchanged slots;
  the cost is `selectedOf`'s round trip (C).
- (a, f) `draft` copies under `retain`: only the step after a checkpoint; tooling, at cuts only.
- (b) scalar memory never cached; key strings rebuilt: scalars are cheap; key text per write, not per row.
- (c) `keys` encoded and sorted every pass: a level check @spec.Schedules R7 requires; no owner change set exists for a
  user `keys` (left out above).
- (h) `workDrift` encodes twice without its caches: tooling at cuts, by H1's design.

Rejected:

- (a) `folded` twice per visit: not verified, left out.
- (a) a memory spread per patch: proportional to a scope's field count, not the World.
- (a) `changedRepairs`' `sameValue`: runs per repair only.
- (a) `sendsOf` twice; `followUps`' chain spread: a turn's sends; bounded by the drain yield.
- (a) `begunInstances` copies: boot only.
- (b) `keptOf` parses kept keys: empty in the usual case.
- (c) `restartOn`, reasons and a refused arming read on every occasion: @spec.Schedules R7 and R6 require them.
- (e) the inbox's `shift`: the queue is shallow.
- (f) drift checks at every cut, as a cost: checkpoints only, and Host I18 exempts drift checks.
- (h) `decodeCanonical` and `parseKey` round trips: boot and read paths, not per turn.
