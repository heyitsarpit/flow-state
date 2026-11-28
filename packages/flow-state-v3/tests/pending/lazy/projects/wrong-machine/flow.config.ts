import { defineConfig } from "../../../../../src/host/testing/index.ts";
import { app } from "../../../../../src/index.ts";
import { loose } from "../../../../../src/test/loose.ts";
import { BoardMachine } from "../../../../../fixtures/kanban/machines/board.ts";
import { OrgMachine } from "../../../../../fixtures/session/machines/org.ts";

// The card panel's entry imports the board module by mistake: its loader resolves to the board.
const mismatched = app(
  loose({
    id: "kanban-mismatched",
    machines: {
      boards: BoardMachine,
      details: {
        id: "Kanban/CardDetail",
        load: () =>
          import("../../../../../fixtures/kanban/machines/board.ts").then((m) => m.BoardMachine),
      },
    },
  }),
);

// Billing's entry selects the wrong export of its module's neighbour: the org machine.
const misbilled = app(
  loose({
    id: "workspace-mismatched",
    machines: {
      org: OrgMachine,
      billing: {
        id: "Workspace/Billing",
        load: () =>
          import("../../../../../fixtures/session/machines/org.ts").then((m) => m.OrgMachine),
      },
    },
  }),
);

const config = defineConfig({
  apps: [
    { app: mismatched, stories: [] },
    { app: misbilled, stories: [] },
  ],
});

export default config;
