import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";

/**
 * Who else has the board open, as the board last heard.
 */
export const Presence = trait(
  {
    id: "Kanban/Presence",
    hostEvents: { Seen: { member: Schema.String } },
    memory: { seen: Flow.initial(Schema.Array(Schema.String), []) },
  },
  () => ({
    on: {
      Seen: {
        updateMemory: ({ event, memory }) => ({
          seen: [...memory.seen.filter((m) => m !== event.member), event.member],
        }),
      },
    },
  }),
);
