# Flow State

## Where things live
- `wiki/plans/flow/` — current plans; `wiki/specs/core/` — the core's Specs (revisable guides). The old design
  (`machine-design.md`) was absorbed into them and deleted; history is at commit `20986677` (see
  `wiki/plans/flow/references/README.md`);
  proposals, reviews and question lists are Markdown records in `references/proposals/`, named
  `YYYY-MM-DD-<slug>.md` and linked as `@proposal.<name>`, each with a one-line frontmatter `description` saying
  what it decides or asks (`wk edit @proposal.<name> --set description=…`); deferred items with no home record
  are in its `revisit.md`. `wk list defer` and `wk list question --open` find every deferral and open question.
- `reference/` — historical. Read-only. Archived plans, tasks and Beads were deleted (commit `20986677` has them).
- `packages/flow-state-v3/` — the current build; runtime first. Prototypes are in its `prototypes/` and never become production code.
  Inside it: `src/core/` (pure), `src/host/` (Effect; `src/host/testing/` is the test tooling), `fixtures/` (machines
  the tests and the bench share), `tests/` (Flow's own Story tests, one folder per app or Spec area, plus `tests/rules/`,
  `tests/generated/`, `tests/types/` and `tests/cli/`), `flow.config.ts` and `bench/`. Stress runs sit behind
  `FLOW_STRESS` (`nub run test:stress`); `nub run faults` runs the planted faults in parallel. Lint
  enforces what may import what (`tools/lint-bomb/FLOW-STATE.md`, "Scope").
- `packages/flow-state-rewrite/`, `packages/flow-state/` — frozen, never edit.
- `apps/docs/` — docs. Generated files are produced by commands; don't hand-edit them.
- `wiki/plans/flow/references/pages/` — one page per slice, written for the user.
- `codebases/effect-v4/`, `codebases/ui-sdk` — Effect and UI SDK references. Installed packages are what's authoritative.

## Workflow

`wiki/` is this project's local wiki: the record of what we're building, why, and how. Read it before you plan
or change code, and keep it current as you work.

- **Plans** (`wiki/plans/`): what we're building and why. Goals, outcomes, and decisions with their reasons.
- **Tasks** (`wiki/tasks/`): how we execute. Epics split into phases and Tasks, each with acceptance, gates and
  evidence. An Epic carries its own loop: how to run it, how often to review, when to stop.
- **Specs** (`wiki/specs/`): the code's skeleton. Requirements, Invariants and tests that code is built from and
  checked against.

How to use it:
- Start with `wk status`, `wk agenda` and `wk next`. `wk show @id` reads any record. Before a decision
  round run `wk agenda` and `wk list question --open`: the answer or a recommendation may already exist.
  Read commands print one line per record with a footer for what they leave out: narrow with `wk agenda @id`,
  `--open`, `--proposed`, `--decisions` or `--limit N`, and use `--full` or `--all` only when you need every row.
- Plans, Specs and Task descriptions are best-guess guidance on what to build, not contracts to fulfil, Specs
  least of all. What is true and correct is found by building: when the work shows a rule is wrong, unclear or
  missing, fix the record (decide, delete the losing text, log why) instead of bending the code to fit it.
  The user's own decisions still stand until the user changes them.
- Write down what you decide as you go: a decision goes in a note, a comment or beside the text it governs, as a
  tag `[decided: agent <role> <date>]` with `Why:` and `Reverse:` (skill:policy-records#tags); a result goes in
  a note or comment (`wk edit @id --now --text "comment=…"`). Never write "Decision (the user, …)" prose.
  A decision has one home record; elsewhere leave a pointer (`wk log add --decision @item`).
- Delete a merged or rejected proposal; never summarise it in place. The absorbing record names the commit
  that holds it (skill:policy-records#deleting-absorbed-records). Compaction is for histories only.
- A proposal's status changes in the same commit as the change that accepts, merges or rejects it:
  `wk edit @proposal.<name> --status merged --by user --into @spec.X` (or `accepted`, `rejected`), and each of
  its items is tagged as decided. A record left `proposed` after its content landed is a defect; `wk lint`
  reports it as `STATUS_DRIFT` or `STATUS_ITEMS_MISMATCH`, and the commit's author fixes it before committing.
- Work the whole Task at once (skill:execute-task): state inventory, a transition table where two or more
  rules write one state, one owner per state; never item by item (skill:to-task, skill:build-a-loop R48).
- Keep every note, comment, log and status entry short, with the bottom line first: the decision or result in
  the first sentence, then only what the reader can't find elsewhere, in the order goal, Why now, Read first,
  Risk, Approach. A note is 1 to 3 lines. Say each fact once and link to where it lives; no commit lists, gate
  logs or copied findings tables.
- Change a record's scope only with the user's approval. Mark everything not yet approved as proposed.
- Commit messages are `<area>: <summary>` with a `Refs:` trailer; run `wk check --commit <file>` first.
- Cite records rather than restating them: `@id`, `code:path#symbol`, `skill:name#heading`.
- Every prose section is valid Markdown plus those links; lines are at most 120 characters. Run
  `wk format --write`, then `wk check`, before you finish.

## Commands
Use the pinned `nub` toolchain. See `package.json` for scripts.
```sh
nub run check        # format, lint, types
nub run check:fix    # lint + format fixes
nub run test
nub run docs:build   # public API or docs changes
nub run docs:generate # regenerate apps/docs/generated after a doc-comment or catalog change
nub run test:docs-packed # the docs examples against the packed package (builds; out of `test`)
nub run verify       # full gate; don't claim full verification without it
nub run faults       # a dead core and the named faults; run when the test tooling or run rules change
nub run bench --only <id> --dev   # seconds, for iterating; longer tiers run capped in the background
                                  # (wiki/conventions/bench.md)
wk check             # see .agents/skills/wk/SKILL.md before editing Workflow records
```
- **Debugging Stories & traces with the CLI:** prefer `nub run flow check --app <id>`,
  `nub run flow story list --app <id>`, `nub run flow story run <story> --format json`, and
  `nub run flow trace <story> --step N --actor X --issues --format json` (or `traceView(run)` from
  `flow-state/testing` in tests/scripts) over hand-logging raw runtime dumps. `--format text` is step-grouped
  and compacted by default (`--all` shows routine noise, `--full` shows full memory).

## Code style (v3 production)
- Write in lint-bomb's style before linting: read `tools/lint-bomb/STYLE.md` with its code
  companion `tools/lint-bomb/examples/style.ts` and the composed examples (`booking.ts`,
  `tracking.ts`).
  `tools/lint-bomb/FLOW-STATE.md` says which rules apply here and why. The examples' Effect
  workflows, `Ref`, `Layer`, HTTP and SQL recipes are for the host and app edges, not the core.
- House rules: each fact lives in one place; decode once at the boundary with Schema and trust
  the result.
- Store facts, derive views: never store a value other fields already determine, such as a count
  beside its list. Cache only when measured, and update it in the same transition.
- Don't write any implicit state machines, find and refactor any implicit state machine you find.
- Use `.agents/skills/state-modeling` (`SKILL.md` and `references/flow-state.md`) whenever designing,
  writing, or reviewing Flow State apps and machines.
- `packages/flow-state-v3/` is self-contained: its code never imports or reads a file outside the
  package, and never names a temporary record (a dated proposal, review, log note or Task comment),
  in code or in comments. Data the code needs, such as feature rows or pair rules, is recreated in
  the package as typed code; a rule is cited by its Spec id in tests.
- Every review checks the code it reads for outside imports and reads, temporary strings (dated
  file names, log timestamps, Task, round or decision ids) and temporary concepts (names from a
  proposal, round or review that are not domain terms), in code and in comments.
- The core (everything outside `src/host/`) is plain TypeScript:
  - pure and synchronous: no Effect runtime (`Effect.gen`, `run*`, `try`), no promises or timers.
    A turn runs in about 0.2 ms, and Effect there costs 20-25x per call;
  - deterministic: no clock, randomness or host APIs. Ids come from the runtime's mint, so a story
    or search replays exactly;
  - returns work as data (`{ state, effects }`); the driver in `src/host/` runs it with Effect;
  - Effect's data types are fine where they cost little: `Option`, `Result`, `Data`, `Schema`.
    Hot loops avoid per-element allocation (`HashMap` and `Data` constructors cost 5-17x a plain
    structure);
  - expected failures are values; only defects are thrown.
- The host and edges (`src/host/`, adapters, the CLI) use Effect fully: services, layers, scoped
  resources, `Effect.fn`, `Schedule`, `Clock`.
- Write idiomatic Effect: before adding a service, scheduler, timer, retry, cleanup, queue, error type
  or codec, find the Effect feature that already does it and use that; build nothing parallel to
  Effect. Design abstractions top down, so downstream code inherits the convention instead of
  re-deciding it. Use function composition via effect helpers like pipe, flow.
  Add an Effect module only when it removes code.
- Doc comments only on exported API, in Effect's shape: a summary of one to three sentences, When to use (the
  situation and the alternative, never a file name), Details (how it behaves), Gotchas, then a titled
  `@example`. Each option and field of a public type gets its own doc comment. No other comments unless an
  outside constraint forces one.
- Before finishing: `nub run check:fix`, then `nub run check` with zero errors and zero warnings.
  Fix the code; suppress a rule only with a reason on the line, and never to make a check pass.

## Working with Arpit

Attended work follows skill:collaboration. The lines below add to it, override it, or repeat what matters most.

### Talking
- Answer the question asked first. Don't act on it until I say go.
- Be short. When I'm tired, give one example with comments on the lines I should look at.
- Handoffs and next steps: 5–10 lines, with exact file paths, in order.
- Work on one thing at a time. Tell me about background work only once it's finished.

### Showing designs
- Show code. Give small before/after examples that are complete: definition, machine, and fragment written in full, no `…`.
- Mark every keyword: say whether it's **new**, **renamed**, existing, or user-defined.
  `// NEW: armOn   // user-defined: Unsettled   // existing: on`
- List what's added as well as what's dropped.
- Start from where the data comes from. Show how the value gets from the real API (fetch, SDK, AbortController) into ours. Flow is not a network library.
- Make it general. Test it against many very different real-world cases, not one example.

### API judgement
- Order of priority: correctness first, then how easy the code is to read at a glance, then agent UX. Prefer standard upfront contracts to clever hybrids.
- Locality: a property sits next to the thing it describes.
- Don't leak internal wiring (ids, keys, timers) into user code.
- Follow Effect/Schema conventions. Check prior art first (Effect, TanStack DB, XState, research).
- Don't break static analysis, the single graph or runtime, Stories, or CLI inspection. Truth is a compilation target.
- Exercise abstract thinking and consider the broad implications of any API or feature change for the rest of the system. Tell agents to do the same.
- Question whether each addition is worth it. Cutting scope for correctness is fine.
- Design by convergence. Fixing findings one review at a time solves problems in increments and leaves case-by-case rules. So run the reviews first; once several rounds have surfaced the problems, gather every requirement and finding at once and redesign from scratch for one API that handles all of them, keeping the current draft as prior art. A holistic API is only possible after that iteration.

### Decisions and files
- Ask me in numbered rounds: options, before/after, your recommendation. I reply with `Q1 A`. Write down only what I
  confirm, as a `[decided: user <date>]` tag.
- Never present something as decided unless I accepted it. Mark everything else as proposed.
- Before you edit, delete, or merge into a plan, list the change and wait for my yes. This is stricter than
  skill:collaboration's default (an accepted proposal covers the merges it names) and wins over it.
- Put new ideas in a new proposal file in `references/proposals/`. Don't overwrite one. Superseded proposals stay as
  prior art.
- Defer an item where it arises, `[deferred: user <date>]` with `Reopen if:`; only items with no home record go in
  `revisit.md`.
- Commit only when I say. "Commit first" means commit before you change anything. Never push unless asked.
  Messages are `<area>: <summary>` with a `Refs:` trailer naming the records the commit touches.
- Run the linter and formatter when you're done changing code.

### Agents
- You decide. Reviewer findings are advice, and you have the most context.
- Pick models and effort upfront from the active harness's column (tell any lead that starts sidecars to use its column too):

  | Role | What it does | Claude Code | Antigravity | Codex |
  | --- | --- | --- | --- | --- |
  | **Building lead** | Designs, writes code, commits (never reviews own work) | Opus 5.5 (`medium`) | Gemini 4 Neon (Medium) (`pro`) | Sol (`medium`) |
  | **Reviewing lead** | Independent review of requirements, diffs, proposals | Opus 5.5 (`medium`) | Gemini 4 Neon (Medium) (`pro`) | Sol (`medium`) |
  | **Requirements / audit lead** | Whole-slice requirements, state inventories, audits | Opus 5.5 (`high`) | Gemini 4 Neon (High) (`pro`) | Sol (`high`) |
  | **Small fix re-review** | Fresh re-review of a small fix round | Opus 5.5 (`low`) | Gemini 4 Neon (Medium) (`pro`) | Sol (`low`) |
  | **Mid-tier** | Simple bounded coding (attended work, e.g. models) | Sonnet (`medium`) | Gemini 4 Hydrogen (`flash`) | Sol (`low`) |
  | **Review sidecar** | Read-only check of diffs/proposals (reports to lead) | Haiku (`high`) | Gemini 4 Hydrogen (`flash`) | Luna (`high`) |
  | **Sweep sidecar** | Read-only locators, surveys, runners, research fan-out | Haiku (`medium`) | Gemini 4 Hydrogen (`flash_lite`) | Luna (`medium`) |

  Harness mechanics: **Claude Code** and **Codex** (`fork_turns: none`) pass `effort` on every agent; **Antigravity** `invoke_subagent` uses the tier in parentheses (`pro` with `EnableSubagentTools: true` for leads, `flash` / `flash_lite` for sidecars; no per-call effort), while `/swarm` pins the exact model + effort name.
- Every review, research or survey task given to a lead launches with 4 sidecars at the same time, each
  attacking the same problem from a different named angle. Sidecars are read-only, run no gates or benchmarks, and
  return findings with file:line evidence, not verdicts. The owning lead starts its own sidecars, receives
  their findings, verifies them and folds them into its one report; sidecars never report to the coordinator.
- The owner exercises its own judgement on every sidecar result and never accepts one on the sidecar's word: it reads
  every line of a sidecar's code, re-runs the check itself, confirms a wrong runtime fails for the expected reason,
  verifies each finding before using it, and logs each result as accepted, changed or rejected, with why.
- In prototype work the builder is a lead (adopted 2026-11-08; runners get the oracle code, a reviewer
  sidecar checks every oracle, harness or runtime change): it plans the round's tasks up front and delegates bounded ones to up
  to 4 sidecars at once (coders on disjoint files with an acceptance check, runners for gates and traces,
  reviewers of one diff against one rule). The lead owns the design, reads every diff, and alone commits.
- Lenses (correctness, simplicity, agent UX, generality, consistency, semantics, type spike) are for judging proposals, not for shaping them.
- From-scratch agents get the problem and the gaps, not the old draft, so they don't inherit its assumptions.
- Watch usage limits. Check that running agents are actually making progress.
