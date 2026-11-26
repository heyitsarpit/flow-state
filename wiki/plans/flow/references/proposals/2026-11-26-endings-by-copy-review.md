---
review endings-by-copy-review
status resolved 2026-11-26
    open 2026-11-26
description Requirements review of @task.V3.T165: ISSUES at 0d09bec3c (a release on leave invisible to the I15 run rule); PASS at 6f457d3b4.
---
# Requirements review of endings by copy (@task.V3.T165)

**Verdict: ISSUES, revision 1.** The 11 rows red here and the 12 sweep reds fail for their stated reasons, and the
guards are green; one blocker: the I15 run rule cannot see a release on leave, so member 3 of
@proposal.endings-by-copy is judged by two bespoke rows only, and an existing kanban Story shows it live.

**Read first:** @proposal.endings-by-copy, @task.V3.T165, code:packages/flow-state-v3/tests/rules/rules.ts.

## 1. Re-runs (the lead)

- `sections.test.ts`, `probes.test.ts`, `faults-plan.test.ts`, `kanban/comment.test.ts`, `chat/composer.test.ts`:
  11 red, 60 green. Each red fails at its first assertion for its stated reason (notice `"not sure it uploaded"`,
  the released first put heard, 13 I15 breaches in the sweep, notice `""` for `imageNotPersisted`, misses
  `[["t1", 1]]`, four faults unplanted); `lostWhileClosed`, the I21 row, kanban `commentSaveClose` and the
  composer rows are green.
- `rules/sweep`, `sweep-5`, `sweep-6`, `seeds`: 12 red; every failure names only `draft/removed-after-reload` and
  `draft/removed-after-loss` (44 mentions, no other id).

## 2. Blocker

**B1. A release on leave is invisible to the I15 run rule** (in range, red on current code, a made-up ending).
Root cause: tooling and Flow together. The rule's released set is built only from `Lane` `Released` evidence
(code:packages/flow-state-v3/tests/rules/rules.ts lines 61 to 67), which only the `Release` move writes; release on
leave (code:packages/flow-state-v3/src/core/lane-releases.ts#release) is a plain cancel and records no release.
Probe: kanban `commentStale` followed by `.send(firstCard, CardDetail.E.Comment())` delivers the released on-wire
comment's `unknown Cancelled` to the reopened box as `Unsure`, and `breachesOf` is `[]`. Why the tests missed it:
`reattached` and `reattachedUnacknowledged` assert the draft endings by hand; no sweep can judge a release it cannot
see, and the class has now recurred in two fixtures (draft and kanban).
Fix in the requirements: a release on leave leaves release evidence for the Attempt it releases (or the rule reads
it otherwise), and the I15 rule judges it, so the generic sweeps cover every fixture; add the kanban Story above
(`commentStaleReopened`, the reopened box hears nothing of the released comment) as a red row.

## 3. Advisories (no block)

1. Acceptance 2's "dropped by the rule if the copy is gone" disagrees with the design's §3 (a decline is
   subject-held and waits for the next Start, Changes R17), and no fixture reaches it: a decline is owed in the
   copy's own turn, and the one fixture copy that commits and ends in one turn (kanban's box) persists nothing, so it
   never declines (probe under `Fake.storage.refuseLoad()`). Reword to the R17 rule, or leave it a comment here.
2. Acceptance 3 (one identity for save, restore and delivery): the design's §2 names `scopeOf`, `currentOf` and
   `routeAt` but not the other subject derivations, `record-work.ts#subjectOfOwner`, `world.ts#subjectOf`, the local
   `subjectOf` in `record-work-body.ts`, `admit-work.ts#subjectAt`, nor the subject inside `LaneId` and
   `Holder.subject`. The planned faults hit save (`displaced-subject-dropped`) and delivery; none hits restore.
3. The design's §3 says a frozen copy's `Interrupted` read is restored at a reload, but life-held rows are not saved
   (`record-work.ts`, `parts.rows.filter(toIdentity)`). A reload variant of `probeListedAgain` (reload after
   `Disconnected`, or after `RemoveSensor`) is green today; keep it as a guard so a fix that restores the row by
   address is caught.
4. A `Kept` row at a release: the design lets it go, `release` never calls `letGoKept`; no row, reachability not
   shown.
5. The sweep reds are acceptable where they are: `sweep.test.ts` and `seeds.test.ts` are one row per Story, and the
   shard rows of `sweep-5` and `sweep-6` name only the two Stories, so the builder checks each run that no other id
   appears. Moving the Stories out of the manifest would hide them from the sweeps the fixtures feed.
6. `COPY_ENDINGS` checks the registry only; behaviour is proved by `nub run faults --only <name>`, which the close
   review runs. Stress seed 25 itself is run at the close, beside its two replays.
7. House patterns for the builder: `NotSent: { why: Schema.String }` in
   code:packages/flow-state-v3/fixtures/draft/machines/image-upload.ts#ImageUpload widens the typed `NotSentWhy`;
   the notice text has two homes (the machine and the test literals).

## 4. Sidecar log

| Sidecar  | Finding                                                          | Result                                                          |
| -------- | ---------------------------------------------------------------- | --------------------------------------------------------------- |
| blind A  | unreleased write reaching a re-added copy: no row                | rejected: kanban `commentSaveClose` (the box is a copy) pins it |
| blind A  | `imageNotPersisted` does not decline in the handler              | rejected: the commit is declined; the copy maps `notSent`       |
| blind A  | copy-gone branch: no row                                         | changed: advisory 1 (unreachable in fixtures, wording)          |
| blind A  | storage-failed copy ending: no row                               | rejected: one `decline` serves all declines (`lanes.ts`)        |
| blind A  | one identity: restore has no fault; four derivations             | accepted: advisory 2                                            |
| blind A  | seed 25 not run as a seed                                        | changed: advisory 6                                             |
| blind B  | copy reads carry the actor's life; End closes slots only         | accepted as member 4's root cause, already in the design        |
| blind B  | same-turn restart releases queued work at the address            | changed: same root cause as B1; queued ones recorded (probe)    |
| blind B  | Kept row survives a release                                      | accepted: advisory 4                                            |
| blind B  | frozen read across a reload, then removal                        | changed: green today (probe); advisory 3                        |
| blind B  | decline with the copy gone                                       | changed: advisory 1                                             |
| blind B  | reset values in the subject                                      | rejected: ruled (Q2 A)                                          |
| flip A   | every red for its reason; guards green                           | accepted, re-run by the lead                                    |
| flip B   | drop all rows at End: caught by kanban and composer              | accepted                                                        |
| flip B   | suppress evidence, keep memory: missed on the unacknowledged row | rejected: three other rows assert the notice                    |
| flip B   | fix only the `Release` move: `reattached` stays red              | accepted; led to B1 (the sweep cannot see it)                   |
| flip B   | faults rows check the registry only                              | accepted: advisory 6                                            |
| cohesion | `route` and `scope` stored twice, `adopt` rewrites one           | accepted, already the design's §2                               |
| cohesion | subject derived and stored in more places than §2 lists          | accepted: advisory 2                                            |
| cohesion | release on leave records no release                              | accepted: B1                                                    |
| cohesion | `NotSent` why widened; notice text in two homes                  | accepted: advisory 7                                            |
| cohesion | string `_tag` tests in helpers                                   | rejected: the file's own style                                  |
| cohesion | outside imports, temporary names                                 | none found                                                      |

Probes are kept outside the package; each is the Story named above with the step shown.

## 5. Re-review at 6f457d3b4 and c5b30a59b: PASS

**PASS, revision 2.** B1 and every advisory are resolved: 17 red rows here (12 more in the sweeps), each red at its
stated assertion, the guards green; `faults --only` on the 13 faults aimed at the changed targets catches 13 of 13,
`displaced-subject-dropped` included. The five new faults are not planted yet; their rows are red for that.

- B1: `reattached` and kanban `commentStaleReopened` red as no `Released` precedes their checkpoints; the reopened box
  shows `not sure it posted`. The R17 row `commentBrokenSaveClose` is red as the next box shows nothing.
- `keptThenRemoved` red as the issue stays; `probeListedAgainReloaded` green; `why` typed as the six reasons in both
  machines; each notice lives in its machine's `uploadNotice` or `commentNotice`.
- The departure loses and invents no ending. Traces of `reattached`, WriteLanes' algorithm then the departure: (a)
  detach, head Cancelling, the new put queued behind it, the old call's exit recorded, then the new put sent; (b)
  detach, `Released` at once, the old head displaced and not owed, the new put sent, the old call's exit settling the
  displaced head as evidence. Both record the old put and deliver only the new one; the store hears both answers.
- Advisory for the build (no block): in (b) a new commit on the key can be sent before the released call exits, as
  `Replace` already allows; for a call that does not stop at once this is two calls on one key. State it beside the
  departure, and revise WriteLanes R16, its algorithm line ("OnWire goes Cancelling") and T11 in the build.
