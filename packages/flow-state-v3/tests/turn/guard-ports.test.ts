import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Story } from "../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  runtimeSetup,
  trait,
} from "../../src/index.ts";
import { played } from "../rules/played.ts";

// A fragment's guard ports (Machines O1, O4): a required port its host fills answers the guard
// on the host's own view; an optional one the host leaves unfilled allows.

const Note = trait(
  {
    id: "Ports/Note",
    hostEvents: { Write: { text: Schema.String } },
    memory: { text: Flow.initial(Schema.String, "") },
    guards: {
      fits: Flow.guard({ length: Schema.Number }),
      quiet: Flow.optional(Flow.guard({})),
    },
  },
  ({ guards }) => ({
    on: {
      Write: {
        guard: [guards.fits.from(({ event }) => ({ length: event.text.length })), guards.quiet],
        updateMemory: ({ event }) => ({ text: event.text }),
      },
    },
  }),
);

const Pad = definition({
  id: "Ports/Pad",
  states: ["OPEN"],
  events: { Write: { text: Schema.String } },
  memory: { most: Flow.initial(Schema.Number, 5) },
  traits: { note: Note },
});

const PadMachine = machine(Pad, ({ S, E }) => ({
  default: S.OPEN,
  traits: {
    note: {
      guards: {
        fits: ({ payload, memory }) => payload.length <= memory.most || deny("TooLong"),
      },
    },
  },
  on: { Write: { raise: [E.note.Write.from(({ event }) => ({ text: event.text }))] } },
}));

const pad = actorRef(PadMachine, "pad");

const setup = runtimeSetup({ app: app({ id: "ports", machines: { pad: PadMachine } }) });

describe("guard ports (Machines O1, O4)", () => {
  it("Machines O1, O4: the host's filling answers on its own memory; the optional port it leaves unfilled allows", async () => {
    const run = await played(
      Story.app(setup, { id: "ports/pad", fixtures: [], runRules: [] })
        .ensure(pad)
        .send(pad, Pad.E.Write({ text: "short" }))
        .checkpoint("fits")
        .send(pad, Pad.E.Write({ text: "far too long" }))
        .checkpoint("refused"),
    );

    expect(run.checkpoints.fits.read(pad)?.memory.note).toEqual({ text: "short" });
    expect(run.checkpoints.refused.read(pad)?.memory.note).toEqual({ text: "short" });
  });
});
