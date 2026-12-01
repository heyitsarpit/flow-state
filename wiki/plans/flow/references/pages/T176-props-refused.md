---
page T176-props-refused
description Rename InvalidProps to PropsRefused (T176): SchemaValidation reason union, catalog, message table, tests, type pins, and generated error docs updated.
---
# PropsRefused rename: what an app author gets (slice T176; 2026-12-01)

**Bottom line:** The props schema-validation refusal reason is now `PropsRefused` (matching `InputRefused` and
`InputUnencodable`) everywhere in code, error diagnostics, type pins, and generated docs.

## What changed

- **Catalog and runtime:** `CATALOG.SchemaValidation` (`packages/flow-state-v3/src/catalog.ts`),
  `INPUTS.PropsRefused` (`packages/flow-state-v3/src/messages.ts`), `actor-handle.ts`, and `react-local.ts` emit
  `PropsRefused` instead of `InvalidProps`.
- **Types and docs:** Two-sided PT7 pins in `packages/flow-state-v3/tests/types/diagnostics.test-d.ts` pin
  `PropsRefused` and reject `InvalidProps`; `apps/docs/generated/errors.md`, `wiki/conventions/fixture-catalog.md`,
  and `T30-react-bindings.md` updated. `rg InvalidProps packages/flow-state-v3 apps/docs wiki/plans/flow/references/pages`
  returns 0 matches.

## Review the diff

- The whole slice: `hunk diff 1a6a8b949 6b0e34858 -- packages/flow-state-v3 apps/docs wiki`
