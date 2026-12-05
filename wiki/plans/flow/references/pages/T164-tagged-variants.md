---
page T164-tagged-variants
description Tagged variants (T164): 855 hand-written _tag comparisons moved to constructors and matchers by a Haiku swarm; both lint rules on.
---
# Tagged variants: what an app author notices (slice T164; 2026-11-29)

**Bottom line:** nothing changes in behaviour. Flow's own code, fixtures, bench and tests now build and match tagged
variants only through their unions' constructors and matchers (`Data.taggedEnum`, `.cases.X.make`, `.match`,
`.isAnyOf`), and `no-hand-tagged-literal` and `no-tag-literal-comparison` run in `nub run check`, so the drift cannot
come back.

## Calls made

- The user's run shape: an Opus lead with eight Haiku coders on disjoint files, no requirements or close review.
- `Checked`, `Scheduled` and the saved timer's arming became tagged unions; `Predicate.isTagged` stays only where no
  union is importable (fixtures on public entries, plain Schema unions, Schema AST nodes).
- Five line disables remain, each a type test whose comparison is the assertion.

## Review the diff

- The whole slice: `hunk diff 1fa24c6ba f8a990da2 -- packages/flow-state-v3 tools vite.config.ts`
