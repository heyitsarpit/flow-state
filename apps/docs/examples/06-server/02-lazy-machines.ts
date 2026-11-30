// Lazy machines

// Prose: TBD

import assert from "node:assert/strict";
import { Schema } from "effect";
import { actorRef, app, definition, machine, runtimeSetup } from "flow-state";
import { Story } from "flow-state/testing";

// Prose: TBD

// Example: a machine kept in a module of its own
export const Panel = definition({
  id: "Docs/Panel",
  states: ["CLOSED", "OPEN"],
  events: { Open: { card: Schema.String }, Close: {} },
  memory: {},
});

export const PanelMachine = machine(Panel, ({ S }) => ({
  default: S.CLOSED,
  states: {
    CLOSED: { on: { Open: S.OPEN } },
    OPEN: { on: { Close: S.CLOSED } },
  },
}));

export const panel = actorRef(PanelMachine, "panel");

// Prose: TBD

// Example: list it as an id and a loader, so its code loads when it is first used
export const Board = definition({
  id: "Docs/Board",
  states: ["SHOWN"],
  events: {},
  memory: {},
});

export const BoardMachine = machine(Board, ({ S }) => ({
  default: S.SHOWN,
  states: { SHOWN: {} },
}));

export const boardApp = app({
  id: "board",
  machines: {
    board: BoardMachine,
    panel: {
      id: "Docs/Panel",
      load: () => import("./02-lazy-machines.ts").then((module) => module.PanelMachine),
    },
  },
});

export const boardSetup = runtimeSetup({ app: boardApp });

// Prose: TBD

// Example: a Story that opens the panel when it is first needed
export const opensPanel = Story.app(boardSetup, {
  id: "board/opens-panel",
  fixtures: [],
  runRules: [],
})
  .ensure(panel)
  .send(panel, Panel.E.Open({ card: "c2" }))
  .checkpoint("open")
  .send(panel, Panel.E.Close())
  .checkpoint("closed");

// Example: check the panel followed its events
const opened = await opensPanel.run();

assert.equal(opened.checkpoints.open.read(panel)?.state, "OPEN");

assert.equal(opened.checkpoints.closed.read(panel)?.state, "CLOSED");
