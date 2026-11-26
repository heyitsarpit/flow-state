---
proposal endings-by-copy
status proposed 2026-11-26
description One design for which fragment copy hears an owed ending (subject, life, release visible at the End), its requirements for @task.V3.T165; both questions answered.
---
# Which copy hears an owed ending (proposed)

**Bottom line:** an ending is routed by its work's owner, written once when it is owed: a write's by its
**subject** (the copy's address, saved), a copy's read's by that copy's **life** (never saved, closed at its End),
and an ending of a **released** Attempt by nobody (recorded at the release, which leaves `Released` evidence in the
turn that releases it). Nothing here is the user's decision; the two questions are answered (section 6).

**Why now:** Host B's close review (@review.host-b-requirements-review, section 7) found endings reaching the
wrong copy in three places. Building the requirements found two more: a copy's read reaches the copy that takes its
key next, and a release on leave owes the interrupted Attempt's later ending. All five are one class: where an
ending goes is decided again at each step from an address, and nothing records that a copy ended or that its work
was released.

**Read first:** @spec.Changes (R3, R5, R17, R18, I9, `algorithm` Holders), @spec.WriteLanes (R16, I15),
@spec.Reads (R6), @spec.WriteAhead (I21), @task.V3.T165.

## 1. The five members

| #   | Where                                                                                                                    | Today                                                                                                                                                                | Rule                |
| --- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 1   | code:packages/flow-state-v3/src/core/lanes.ts#decline                                                                    | a copy's declined commit is owed at the root                                                                                                                         | Changes R3          |
| 2   | code:packages/flow-state-v3/src/core/lane-moves.ts#vacate (`Release`)                                                    | a released Attempt's parked row stays owed and a new copy at the address hears it                                                                                    | WriteLanes R16, I15 |
| 3   | code:packages/flow-state-v3/src/core/lane-releases.ts#release                                                            | release on leave is a plain cancel: it records no release, lets no Kept row go, and the interrupted Attempt's later ending is owed to the subject (draft and kanban) | WriteLanes R16, I13 |
| 4   | code:packages/flow-state-v3/src/core/apply.ts#members (`End`)                                                            | a copy's End drops its read slots, not its read rows; a frozen copy's Interrupted row reaches the next copy at its key                                               | Changes R5, R17, I9 |
| 5   | code:packages/flow-state-v3/src/core/admit-work.ts#routeAt, code:packages/flow-state-v3/src/core/lane-moves.ts#currentOf | fixed in Host B; the scope is computed in three places (`scopeOf`, `currentOf`, `routeAt`) and stored twice (`route` and `scope`)                                    | Changes R3          |

Member 2 is draft-sections stress seed 25; it needs no reload (`removedAfterLoss`). Member 3 also breaks a put
released before it was sent: the displaced head is saved owed and heard after the reload (`reattachedUnacknowledged`).
Because member 3 leaves no `Released` evidence, the WriteLanes I15 run rule
(code:packages/flow-state-v3/tests/rules/rules.ts#endingDeliveredOnce) cannot see it, so no sweep caught it: kanban's
box opened again after a discard shows the released comment's doubt with no breach (`commentStaleReopened`).

## 2. State inventory

| State                   | Values                                                                                  | Owner (one writer)                                            | Read by                                                | Saved                      |
| ----------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------ | -------------------------- |
| audience scope of a row | the root or a copy's subject                                                            | the ledger, at `owe` and `restore`, from the work's `OwnedBy` | `serveEnding`, `thawed`, the End step                  | as the row's `subject`     |
| holder kind             | life-held (a copy's or the root's read) or subject-held (a write's, a decline included) | the code that owes it (`Audience`, @spec.WriteLanes)          | the ledger at End, `serveEnding`                       | life-held: never           |
| lateness                | the owning state's activation                                                           | `Route.From({ owner: State })` only                           | `serveEnding`                                          | no                         |
| released Attempt        | released or not                                                                         | the lanes: the `Release` move and release on leave            | the ledger closes its rows; later endings are recorded | the lane record without it |
| delivery                | Queued, Retrying, Waiting, Kept, Held                                                   | the ledger                                                    | mailbox, capture                                       | Waiting, Kept, Held        |

`Route.From({ owner: Scope })` holds the same fact as the audience scope and goes: one fact, one place. `adopt`
(code:packages/flow-state-v3/src/core/ledger.ts#adopt) then rewrites only lateness, which is what it means.

The subject is derived today in more places than the row: code:packages/flow-state-v3/src/core/world.ts#subjectOf
(an owner's, as an `AddressKey`), code:packages/flow-state-v3/src/core/record-work.ts#subjectOfOwner (the same, as
saved text), code:packages/flow-state-v3/src/core/admit-work.ts#subjectAt (saved text read back), the subject inside
each `LaneId` (code:packages/flow-state-v3/src/core/world.ts#laneId) and a read slot's `Holder.subject`
(code:packages/flow-state-v3/src/core/entry-view.ts#Holder); `subjectOf` in `record-work-body.ts` is a different
thing (a saved subject's group). One derivation, `world.ts#subjectOf`, and one codec pair (`addressKey` to save,
`addressOf` to restore) serve them all; the others become its callers. A planted fault on each of save, restore and
delivery checks that one identity serves all three (section 5).

## 3. Transitions of a copy's rows

| Step                                      | Subject-held row (a write's)                            | Life-held row (a read's)                                                    |
| ----------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------- |
| owed while the copy is Live               | queued, heard by it                                     | queued, heard by it                                                         |
| Freeze                                    | waits (Held)                                            | waits (Held); a waiting lookup is owed `Interrupted`                        |
| Thaw, or Start at the subject             | queued                                                  | Thaw: queued; Start: none are left                                          |
| End, the work released by `whenAbandoned` | the Attempt's rows recorded; its later endings recorded | —                                                                           |
| End, the work not released                | waits for the next Start at the subject (R17)           | closed as evidence                                                          |
| reload                                    | restored under its saved subject, Waiting or Held       | the root's `Interrupted`: restored (Reads R6); a copy's: not saved, so gone |
| forget                                    | closed, as evidence or let go                           | closed as evidence                                                          |

**A copy across a reload, removal and re-add at the same key** [decided: agent requirements 2026-11-26]: a copy is
its subject from its `Start` to its `End`. A reload is no `End`: the restored copy is the same copy and hears its
saved rows. A removal is an `End`: its life-held rows close, its released Attempts are recorded, its unreleased
writes wait for the subject. A re-added copy at the same key is the subject's next instance: it hears only unreleased
write endings. The instance id (an `ActivationId`) is not the routing identity of a saved row: Changes R18 says it
is never saved. Why: the blind sidecar reached the same split from the Spec alone, and it is the reading that loses
no ending (an unreleased write still lands, kanban's comment) and invents none (no copy hears work it did not start
or work its app released). Reverse: route saved rows by a minted copy identity saved with the instance, with a
format step.

**A released lane's parked ending** [decided: agent requirements 2026-11-26]: the release closes every open row of
the released Attempt as `Recorded` (`evidence`; a `Kept` row `letGo`), in the step of the release, and every later
ending of it is recorded, never owed. The release and the closes are saved in one batch; a crash before it lands
undoes both (WriteAhead I21). Why: WriteLanes I15 ("a releasing lane delivers nothing") and R16 ("later endings
apply to the lane and store without being delivered") decide it; Changes R17's "reaches the next instance of its
subject" is read as for work not released. Reverse: deliver released rows to the subject's next instance, and drop
the release clause of I15.

**A copy's Interrupted read** [decided: agent requirements 2026-11-26]: @spec.Reads R6 owes the root's to the
identity; @spec.Changes Holders makes a copy's read life-held. A copy's waits through a freeze, is not saved (a
reload ends every life, Changes Holders), and closes as evidence at its copy's `End`. The first text of this item said
a reload restores it; that text was the wrong side, as the code saves only identity rows
(code:packages/flow-state-v3/src/core/record-work.ts#encodeWork, `toIdentity`), and `probeListedAgainReloaded` pins it.
Why: a later copy never asked (R5), and a saved life-held row would need the instance id Changes R18 never saves.
Reverse: owe a copy's `Interrupted` to its subject.

**A release on leave is visible when it happens** [decided: agent requirements 2026-11-26]: a release on leave records
`Released` for each Attempt it releases, in the turn that ends the copy, an Attempt on the wire included: it leaves
the lane at once, its call is interrupted, and its answer is recorded as evidence (as a displaced head not owed is);
a Kept row of the released operation is let go, as a cancel on an Idle lane lets it go (WriteLanes I13). The I15 run
rule then judges every fixture unchanged. Why: WriteLanes' algorithm marks the lane `Releasing` and reports
`Released` for an on-wire head only when it answers, so no evidence shows the release point and the rule cannot judge
a delivery before the answer; one existing word at the End loses no ending (the app released the work) and invents
none. Reverse: keep `Cancelling` until the answer, add a lane fact for the `Releasing` mode, and have the rule read
it.

**A declined commit whose copy is gone** [decided: agent requirements 2026-11-26]: it waits for the next copy of its
subject, like any write's ending (Changes R17); it is not dropped. Why: dropping loses an ending the app can show
(kanban's next box says why the comment was never sent); waiting invents none, since the next copy of the subject is
the one Changes R17 names. Reverse: close it as evidence at the copy's `End`. Acceptance 2's "dropped by the rule if
the copy is gone" goes (@task.V3.T165, for the orchestrator).

## 4. Seed 25, traced

The Story is `removedAfterReload` (code:packages/flow-state-v3/fixtures/draft/stories/fragments.ts#removedAfterReload),
the seed's path in 11 steps. Evidence numbers are its trace's; attempts shortened.

| Step                  | Today                                                                                 | After                                        |
| --------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------- |
| 4 AttachImage         | 46 minted att-1, put held on the wire                                                 | same                                         |
| 5 Close               | the section freezes; att-1 stays on the wire                                          | same                                         |
| 6 reload              | 72 ended att-1 `unknown Restored`; 73 parked (the section is frozen)                  | same                                         |
| 7 RemoveSection       | 87 lane Released att-1; the parked row stays owed                                     | lane Released att-1; recorded att-1 evidence |
| 8, 9 AddSection, Open | the list holds s1 again; no picture copy yet                                          | same                                         |
| 11 AttachImage        | 122 unparked att-1; 124 delivered att-1 as `Unsure` to the new copy; 131 minted att-2 | minted att-2; nothing of att-1 is heard      |

Today breaks WriteLanes I15 at 124 ("delivered … after its lane released it (evidence 87)") and shows the new
section "not sure it uploaded".

## 5. Requirements (red rows in @task.V3.T165's comments)

Each is red today for the reason given; the fixes and their faults are the builder's.

1. Seed 25: `removedAfterReload` and `removedAfterLoss`: the re-added section hears nothing of the released put; no
   I15 breach; the new put is on the wire.
2. `reattached`: an image detached on the wire and attached again never hears the released put's `unknown Cancelled`
   (R16), and the detach leaves `Released` for that put in its turn (R16, T11).
3. Kanban `commentStaleReopened`: the discard leaves `Released` for the comment on the wire, and the box opened
   again shows nothing of it, with no I15 breach.
4. `reattachedUnacknowledged`: after the reload only the second put is heard (R16, WriteAhead I21).
5. `keptThenRemoved`: a section's kept answer (its link garbled, so reading it throws twice) is let go by the
   removal, and its issue with it (R16, I13).
6. `imageNotPersisted`: a copy's declined put (`NoPersistence`) is heard by that copy (Changes R3).
7. Kanban `commentBrokenSaveClose`: a comment that cannot be encoded, saved as its box closes, is heard by the next
   box (Changes R3, R17).
8. `probeListedAgain` (home): a probe listed again counts none of its predecessor's misses (Changes R5, R17).
9. A reload at every step of `sectionsAgainStories` breaks no run rule.
10. Planned faults, one per fix, each with its edits in `src/` and one target whose titles cite its rule:
    `released-rows-kept` (release), `released-ending-heard` (release on leave), `decline-heard-at-root` (delivery),
    `copy-read-heard-again` (End), `restored-row-at-root` (restore); `displaced-subject-dropped` (save) is caught
    alone by `reattachedUnacknowledged`'s I21 row (rows in code:packages/flow-state-v3/tests/faults-plan.test.ts).

Guards, green today: `lostWhileClosed` (a thawed section hears its lost answer), `sectionsClosed` (a section frozen
across a reload hears its restored put), `probeListedAgainReloaded` (a copy's interrupted read is not saved), kanban
`commentSaveClose` (an unreleased write reaches the reopened box, R17), chat composer's read-back rows (save, restore
and delivery by one subject). Fixtures: draft's image upload shows a notice and its link (`uploadNotice`), and the
images service answers with a link it can garble; kanban's box maps `notSent` and shows a notice (`commentNotice`);
both type `why` as the six never-sent reasons, which the contract's `NotSentWhy` must fit. Types: none; the routing
identity is internal and no public word changes.

## 6. Questions

**Q1. What a re-added copy hears.** [answered: agent orchestrator 2026-11-26; A, on @task.V3.T165] @task.V3.T165's acceptance says "a re-added copy receives none of its
predecessor's endings". Changes R3 and R17 say an unreleased write's ending reaches the subject's next instance, and
kanban's card relies on it ("a comment … kept going whatever becomes of the card").

- A (recommended): narrow the acceptance to "none of its predecessor's read endings and none of a released Attempt's";
  unreleased writes reach it (R17).
  Before: `- … a re-added copy receives none of its predecessor's endings (red first).`
  After: `- … a re-added copy receives none of its predecessor's read endings and none of a released Attempt's; an
  unreleased write's ending reaches it (Changes R17; red first).`
- B: no ending crosses a removal: every row of an ended copy closes at its `End`, and Changes R3 and R17 change. The
  kanban comment's answer and the composer's restored uploads would be recorded, not heard.

**Q2. Reset values in the subject.** [answered: agent orchestrator 2026-11-26; A, on @task.V3.T165] Changes' model says a subject is "an address with each reset value"
(`SubjectKey`); the code compares addresses only, so after a `Reset` a copy with a new reset value hears an unreleased
write of the old one. No fixture has an unreleased write in a copy with `resetOn` (draft's picture and chat's uploads
release theirs), and the saved subject text would gain the reset values (a format step).

- A (recommended): defer, `Reopen if:` a fixture or app places an unreleased write in a copy with `resetOn`. No
  fixture expresses it cheaply (every copy with `resetOn` releases its writes), so it stays a comment on the Task.
- B: build `SubjectKey` in this Task, with a saved-format step and a row for it.
