import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";

/**
 * The actions menu on an inbox row: which row it is open for, and the messages archived from it.
 */
export const RowMenu = definition({
  id: "Workspace/RowMenu",
  states: ["CLOSED", "OPEN"],
  events: {
    Open: { itemId: Schema.String },
    Archive: {},
    Close: { itemId: Schema.String, reason: Schema.String },
  },
  memory: {
    openFor: Flow.initial(Schema.String, ""),
    archived: Flow.initial(Schema.Array(Schema.String), []),
  },
});

/**
 * One row's menu is open at a time; archiving closes it; a late close from another row is refused
 * with `OtherRow`.
 */
export const RowMenuMachine = machine(RowMenu, ({ S }) => ({
  default: S.CLOSED,
  states: {
    CLOSED: {
      on: { Open: { target: S.OPEN, updateMemory: ({ event }) => ({ openFor: event.itemId }) } },
    },
    OPEN: {
      on: {
        Open: { updateMemory: ({ event }) => ({ openFor: event.itemId }) },
        Archive: {
          target: S.CLOSED,
          updateMemory: ({ memory }) => ({ archived: [...memory.archived, memory.openFor] }),
        },
        Close: {
          target: S.CLOSED,
          guard: [({ event, memory }) => event.itemId === memory.openFor || deny("OtherRow")],
        },
      },
    },
  },
}));
