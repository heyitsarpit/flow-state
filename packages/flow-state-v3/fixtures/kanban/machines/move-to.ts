import { Schema } from "effect";
import { Flow, subroutine } from "../../../src/index.ts";
import { boards } from "../operations/reads.ts";
import { BoardEntry } from "../services.ts";

/**
 * A card menu's "Move to" submenu: the workspace's boards, loaded while it is open; a load that
 * fails lists none. Picking a board leaves by `Picked`; Back leaves by `Back`. Left any other way, its load is let go.
 */
export const MoveTo = subroutine(
  {
    id: "Kanban/MoveTo",
    states: ["LOADING", "LISTED"],
    default: "LOADING",
    hostEvents: { Pick: { board: Schema.String }, Back: {} },
    internalEvents: { Loaded: { boards: Schema.Array(BoardEntry) }, Unloaded: {} },
    exits: { Picked: Flow.exit({ board: Schema.String }), Back: Flow.exit({}) },
    memory: {
      workspace: Flow.input(Schema.String),
      boards: Flow.initial(Schema.Array(BoardEntry), []),
    },
    operations: ({ E }) => ({
      boards: boards.outcomes({
        value: E.Loaded.from((v) => ({ boards: v })),
        failure: { NoResponse: E.Unloaded, Defect: E.Unloaded, Interrupted: E.Unloaded },
      }),
    }),
  },
  ({ S, O, exits }) => ({
    activities: [O.boards.subscribe(({ memory }) => ({ workspace: memory.workspace }))],
    on: {
      Loaded: { target: S.LISTED, updateMemory: ({ event }) => ({ boards: event.boards }) },
      Unloaded: { target: S.LISTED, updateMemory: () => ({ boards: [] }) },
      Pick: exits.Picked.from(({ event }) => ({ board: event.board })),
      Back: exits.Back,
    },
  }),
);
