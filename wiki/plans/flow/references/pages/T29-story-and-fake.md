---
page T29-story-and-fake
description The rest of Story and Fake (T29): frames, together, advance forms, Fake errors, reset, settlement checkpoints, quietWithin, trace artifacts, trace --at, story describe; Promise adapters settle inside a step.
---
# The rest of Story and Fake: what an app author notices (slice T29; 2026-11-29)

**Bottom line:** Stories can now script time and concurrency precisely (frames per publication, `together`, four
`advance` forms in one due order, checkpoints at a settlement), fakes fail the way real servers do (`Fake.Refused`,
`Fake.Closed`, named errors), Promise-based adapters such as a `fetch` SDK settle inside their step, and traces export,
import and query through the CLI. The full suite ran green: 28,403 passed, 0 failed.

## What you notice

- **Time and concurrency:** frames on every publication (light: under 0.1 GB on the heaviest suite), `together`,
  `advance(d)`, `advance({ to })`, `advance({ next })`, `advance(d, { suspended })` with due-time then input order.
- **Fakes:** `Refused`, `Closed`, `StoryFakeError`, `DuplicateFixture`, stream words raising `NoConnection` and
  `UnplacedStream`; `reset(subject)`; `checkpoint(name, { at: { settled } })` reading state as it stood.
- **Promise adapters:** a step drains microtasks within the settle cap; a Promise still pending after the last step is
  reported as `PromisePending`, never dropped; forks drain the same way.
- **CLI:** `trace <artifact>` through the live renderer, `trace --at`, `story describe`, `--coverage`,
  `--trace-output` and `--overwrite`; options `quietWithin` (60 s), `repairSlots`, the 1,000-candidate shrink bound.

## Calls made

- Orchestrator: one slice; `serverView` to T116, `domainPropertyOptions` and `audit` to T171; Plan values kept for
  `quietWithin` and `DuplicateFixture`; the noise-budget red moved to T31; a displaced-cancel answer to T37.
- Builders: light frames sharing one log; artifacts revived and printed through the live renderer.

## Waiting on the user

- `setContext` needs a public Runtime seam; R5 drain cost (about 3-5 ms a run) and the 64-quiet-hop rule;
  `DuplicateFixture` for two different Layers is unreachable (Effect learns a Layer's services only by building it).

## Review the diff

- The whole slice: `hunk diff b72a52ee3 88a6540e7 -- packages/flow-state-v3 wiki/specs`
