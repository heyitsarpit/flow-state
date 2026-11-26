---
page T165-endings-by-copy
description An ending reaches the fragment copy that started its work, a released lane delivers nothing, and a removed copy's write waits for the next copy of its subject.
---
# Endings reach their copy: what an app author notices (slice T165; 2026-11-26)

**Bottom line:** a re-added section, a reopened comment box or a new attachment no longer hears what the copy before
it was owed. A released save is heard by nobody, so a box you close and reopen no longer says "not sure it posted"
for a comment the old box made. A write that was not released still reaches the next copy of the same item.

## What you notice

```ts
// existing: fragment copies, cancel, onDispose, notSent   user-defined: Section, CommentBox, upload
// Before: remove section s1 while its picture's save is on the wire, then add s1 again:
//   the new s1 hears the old save's Unsure ending.
// After: the old save is released with s1; the new s1 hears nothing of it.
// A copy's unsent or declined write whose copy is gone waits for the next copy of its subject (Changes R17).
```

- **Writes** are routed by their saved subject; **reads** by the copy's life, closed as evidence when it ends.
- **A release on leave** records `Released` at once for every Attempt it releases, including one on the wire and
  heads a commit had displaced; their later answers are evidence only. A new commit on the same key may go out
  before the released call stops, as `Replace` already allows.
- The draft image upload now handles `notSent` and shows a notice, and gained "stop" and "put again".

## Calls made for you (tagged on @task.V3.T165, reversible)

- A re-added copy hears no predecessor read endings and no released Attempt's; an unreleased write's ending still
  reaches it (kanban's comment answer).
- Reset values join a copy's subject only when a fixture needs it.
- WriteLanes R16, its algorithm line, T11 and Q7 were revised; the "Releasing" mode is gone.

## Still open

@task.V3.T167: a saved subject that fails to parse silently becomes the root, plus small duplications and Spec text
that still names a releasing lane.

## Review the diff

- The whole slice: `hunk diff e9450b95c^ 9f19f40ba -- packages/flow-state-v3 wiki/specs`
- Requirements and their fix round: `hunk diff e9450b95c^ 6f457d3b4 -- packages/flow-state-v3`
- Build: `hunk diff 6f457d3b4 9f19f40ba -- packages/flow-state-v3 wiki/specs`
