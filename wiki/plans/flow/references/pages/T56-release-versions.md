---
page T56-release-versions
description A new release keeps, resets or carries each saved record by rule, reports each key once per boot, and never loses an ending across a reload.
---
# Release versions: what an app author notices (slice T56; 2026-11-23)

**Bottom line:** shipping a new release over users' saved data is now safe by rule. Each saved key gets one fate at
boot (kept, reset or carried) and one report naming it; nothing a newer release, a dropped machine or a changed key
left behind is overwritten or lost; and a write still out at a reload or a disposal is heard exactly once.

## What you notice

```ts
// existing: definition, machine, operations, persist   user-defined: NumberedTransfers, Send, transfer
// release 2 renumbers transfers: the key Schema changes from string to number
export const NumberedTransfers = definition({
  id: "Bank/Transfers",                 // same id as release 1
  persist: true,
  events: { Send: { transferId: Schema.Number, cents: Schema.Number } },
  // ...
});
// boot over release 1's records, with transfer "t1" still out with no answer:
// t1's lane is carried: bytes kept, not delivered, reported ObligationCarried at every boot
send(account, { _tag: "Send", transferId: 7, cents: 500 })   // sent: other keys are not blocked
```

- **One report per key per boot.** NEW codes: `RecordKept` (a newer release's record, or one whose machine this
  build no longer declares), `RecordNotPersisted` (a machine now `persist: false`), `RecordShapeChanged` (a record
  reset because its saved shape changed); `RecordUndecodable` stays for bytes that don't parse. Inspection and a
  dropped send show the same code the boot reported.
- **Kept means untouched.** A kept record's bytes never change: not by a later save, not after a plain dispose and
  a fresh ensure. Only `forget` releases it. A dropped machine's data survives a mistaken deploy.
- **A changed key is carried** (your Q1 B, @plan.Pending D42): no `OldVersion`, no `previous`.
- **`NotSent` when Flow knows** (your Q2): a charge that never left when the Runtime was disposed is heard
  `NotSent { Disposed }` after the reload, if the shutdown's save landed. If the store was held until the tab died,
  the next boot cannot know, so it hears `unknown { Restored }`.
- **Displaced writes survive a reload.** A write still on the wire after a newer one replaced it used to vanish with
  no ending; it is now saved and heard `unknown { Restored }` once.
- **`forget` reports each dropped hold** with its own `HoldForgotten`, not one per operation.
- **A context slot added by a later release** stays silent on reload: its reaction does not fire.
- **Saved-shape stamps** are a hash of each field's saved form (Schema's JSON Schema document), stable across module
  load order and a minified build.

## Calls made for you (each tagged on @task.V3.T56, reversible)

- Report codes go by fate, per key: only newer and orphan records are `RecordKept`; keys or names that don't parse
  stay `RecordUndecodable`.
- The machine is checked first for every key: undeclared means kept as orphan, `persist: false` means kept as not
  persisted, whatever else the key's structure says.
- A renamed operation over the same contract keeps its lane; nothing is re-keyed.
- The held-store never-sent case ends `unknown { Restored }` (the orchestrator, under your Q2 rule).
- Displaced writes use the Spec's existing `displaced` list; the saved format did not change.
- Narrowing other `unknown` endings to what Flow can prove is @task.V3.T147, later (your call).

## Review the diff

- The whole slice: `hunk diff 2e8264e3 dda149fa -- packages/flow-state-v3 wiki/specs`
- Requirements (reds, fixtures, their fix round): `hunk diff 2e8264e3 b8c5a989 -- packages/flow-state-v3 wiki/specs`
- Build: `hunk diff b8c5a989 033a5222 -- packages/flow-state-v3 wiki/specs`
- Fix round 1 (kept codes, dispose fault, parked `NotSent`): `hunk diff 033a5222 fe367732 -- packages/flow-state-v3`
- Fix round 2 (displaced writes, held-store case): `hunk diff fe367732 dda149fa -- packages/flow-state-v3`
