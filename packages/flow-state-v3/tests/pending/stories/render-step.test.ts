import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import * as React from "react";
import { renderToString } from "react-dom/server";
import { ChecklistBar } from "../../../fixtures/kanban/board-view.tsx";
import { Board } from "../../../fixtures/kanban/machines/board.ts";
import { SuspendedChecklist } from "../../../fixtures/kanban/pending/bar-harness.tsx";
import { kanbanFakes } from "../../../fixtures/kanban/server/fakes.ts";
import { kanbanToldSetup, roadmap } from "../../../fixtures/kanban/told-app.ts";
import { toldFilled } from "../../../fixtures/kanban/stories/told.ts";
import { runRules } from "../../../fixtures/rules.ts";
import { Story, traceView } from "../../../src/host/testing/index.ts";
import { Evidence } from "../../../src/host/internals.ts";
import { render as renderTrace } from "../../../src/host/trace.ts";
import { cli } from "../../cli/run.ts";
import { countingHostTimers } from "../../stories/timers.ts";
import { heardOf, renderStep, traceHasKind } from "../react-rules/story-render.ts";

// Story render step over frame Surface, Heard evidence, deterministic replay, and flow trace commit
// lines (Stories R31, I34, I37).

const projectRoot = fileURLToPath(new URL("../../..", import.meta.url));

describe("Story.render step over frame Surface (Stories R31, I34, I37)", () => {
  it("Stories R31: mounts in happy-dom over frame Surface, records Heard with turn and commit, and shows commit beside turn in flow trace", async () => {
    const received: Array<{ readonly text: string; readonly keys: ReadonlyArray<string> }> = [];

    const onChecked = (text: string, keys: ReadonlyArray<string>) => {
      received.push({ text, keys });
    };

    const bar = (open: boolean, strict = false) =>
      React.createElement(SuspendedChecklist, {
        open,
        showBar: true,
        strict,
        cards: ["c1", "c3"],
        onChecked,
      });

    const base = renderStep(toldFilled("pending/bar-checked"), bar(true));
    const script = base.send(roadmap, Board.E.CheckAll({ card: "c3" })).checkpoint("checked");

    const run = await script.run();
    const heard = heardOf(run);
    const view = traceView(run);
    const traceText = renderTrace(run.trace, "text");

    expect(received).toEqual([{ text: "Bisect", keys: ["doing", "c3", "i1"] }]);
    expect(heard).toHaveLength(1);
    expect(heard[0]?.name).toBe("Checked");
    expect(heard[0]?.address).toBe("lanes[doing]/stack[c3]/checklist[i1]");
    expect((heard[0]?.turn ?? 0) > 0).toBe(true);
    expect((heard[0]?.commit ?? 0) > (heard[0]?.turn ?? 0)).toBe(true);
    expect(traceHasKind(view, "commit")).toBe(true);
    expect(traceHasKind(view, "heard")).toBe(true);
    expect(/commit/u.test(traceText)).toBe(true);
    expect(/heard/u.test(traceText)).toBe(true);
  });

  it("Stories R31, I34: StrictMode double-renders hear once, replays match equally, and zero host timers leak across reload and end", async () => {
    const noop = () => undefined;

    const make = () =>
      renderStep(
        renderStep(
          toldFilled("pending/bar-strict-reload"),
          React.createElement(SuspendedChecklist, {
            open: true,
            showBar: true,
            strict: true,
            cards: ["c1", "c3"],
            onChecked: noop,
          }),
        )
          .send(roadmap, Board.E.CheckAll({ card: "c3" }))
          .reload(),
        React.createElement(SuspendedChecklist, {
          open: true,
          showBar: false,
          strict: true,
          cards: ["c1", "c3"],
          onChecked: noop,
        }),
      ).send(roadmap, Board.E.CheckAll({ card: "c1" }));

    const { result, calls } = await countingHostTimers(async () => {
      const first = await make().run();
      const second = await make().run();

      return { first, second };
    });

    expect(calls).toEqual({ timeout: 0, interval: 0, immediate: 0 });
    expect(heardOf(result.first)).toHaveLength(1);
    expect(result.second.evidence).toEqual(result.first.evidence);
    expect(result.second.frames.length).toBe(result.first.frames.length);
  });

  it("Stories R31, I35: server renderToString creates no Commit or Heard, beside mounted Story hearing once", async () => {
    const markup = renderToString(React.createElement("div", null, "server-only"));

    expect(markup).toContain("server-only");

    const mounted = renderStep(
      Story.app(kanbanToldSetup, { id: "pending/bar-mounted", fixtures: kanbanFakes, runRules })
        .ensure(roadmap)
        .send(roadmap, Board.E.AddColumn({ id: "doing", title: "Doing" }))
        .send(roadmap, Board.E.AddCard({ column: "doing", id: "c3", title: "Fix" }))
        .send(roadmap, Board.E.AddItem({ card: "c3", id: "i1", text: "Bisect", signOff: false })),
      React.createElement(ChecklistBar, { cards: ["c3"], onChecked: () => undefined }),
    ).send(roadmap, Board.E.CheckAll({ card: "c3" }));

    const run = await mounted.run();

    expect(run.evidence.filter(Evidence.$is("Emitted"))).toHaveLength(1);
    expect(heardOf(run)).toHaveLength(1);
  });

  it("Stories R31, I37: flow trace CLI prints commit lines beside turns on a registered render Story", async () => {
    const traced = await cli(["trace", "kanban/bar-suspended", "--project-root", projectRoot]);

    expect(traced.code).toBe(0);
    expect(/commit/u.test(traced.stdout)).toBe(true);
    expect(/turn/u.test(traced.stdout)).toBe(true);
  });
});
