---
proposal react-story-tier
status accepted user 2026-11-29 [@task.V3.T177]
    proposed 2026-11-29
description Asks whether a Story may render React views in happy-dom so React rules get Stories of the wrong ending.
---
# A React render step in Stories (proposed)

**Bottom line:** the React rules @task.V3.T30 adds (props from a render, emits after a commit, the selector-failure
cache, `useNow`) cannot be Stories today: a Story drives machines, never a component. They are red as happy-dom tests
in `packages/flow-state-v3/tests/pending/react/`, over the tier `tests/react/dom.ts` already uses. The question is
whether a Story step should mount a view in that tier, so these rules join Story verdicts, traces and the CLI. Nothing
here is adopted.

## The gap, traced

A wrong ending of React O3: an emit heard from a render React discarded.

```ts
// Today (happy-dom test, tests/pending/react/emits.test.ts): the rule lives in expect() calls.
// existing: renderInDom, Suspense   user-defined: ChecklistBar, Gate, heard, bar
const bar = <ChecklistBar cards={["c1"]} onChecked={(text) => heard.push(text)} />
const view = await renderInDom(provided(runtime, <Suspense>{bar}<Gate /></Suspense>))
board.send(Board.E.CheckAll({ card: "c1" }))   // the bar's render is suspended
expect(heard).toEqual([])                        // no verdict, no trace, no `flow story run`
```

```ts
// Proposed: a Story step renders the view and records what its handlers heard as evidence.
// NEW: Story step `render(element)`, evidence `Heard`   existing: Story.app, send, checkpoint
// user-defined: kanbanSetup, fixtures, bar
Story.app(kanbanSetup, { id: "kanban/bar-suspended", fixtures, runRules })
  .render(<Suspense>{bar}<Gate /></Suspense>)              // mounted in happy-dom
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .checkpoint("suspended")                                    // a rule: no Heard before the bar commits
```

A run rule such as "a handler runs only after a commit at or after its turn" then judges every Story that renders,
and `flow trace` shows the commit beside the turn.

## Question

1. **Should Stories get a happy-dom render step?** [decided: user 2026-11-29]
   Why: B, scheduled after T108: a Story render step with Heard evidence over T108's StoryFrame, in its own Task (the user: seems simple enough); one render path in the Story tooling. Reverse: React rules stay happy-dom tests.
   - A: yes, in @task.V3.T30's build: `render` plus `Heard` evidence, React rules as run rules.
   - B: not in @task.V3.T30. Keep its React rules as happy-dom tests named "Story of the wrong ending", and give
     the render step to @task.V3.T108 (`StoryFrame`, which already renders components from a run).
   - C: no render step; React rules stay tests.

   Why B: @task.V3.T108 owns rendering components inside the Story tooling; a second render path in T30 would be
   parallel tooling (Keep it stupid simple). Real Chrome and Safari stay the browser tier either way.
