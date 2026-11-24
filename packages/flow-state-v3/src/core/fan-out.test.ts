import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { compiledOf } from "../compiled-of.ts";
import { definition } from "../definition.ts";
import { Flow } from "../flow.ts";
import { trait } from "../fragment.ts";
import { machine } from "../machine.ts";
import { fanOutNeverHandled } from "./fan-out.ts";

const Lamp = trait(
  {
    id: "FanOut/Lamp",
    hostEvents: { On: {}, Off: {} },
    memory: { name: Flow.input(Schema.String), lit: Flow.initial(Schema.Boolean, false) },
  },
  () => ({ on: { On: { updateMemory: () => ({ lit: true }) } } }),
);

const Room = definition({
  id: "FanOut/Room",
  states: ["OPEN"],
  events: { AllOn: {}, AllOff: {} },
  memory: { bulbs: Flow.initial(Schema.Array(Schema.Struct({ name: Schema.String })), []) },
  traits: { lamps: Lamp.each({ of: "bulbs", by: "name", max: 8 }) },
});

describe("FanOutNeverHandled (Machines O3; Changes R15)", () => {
  it("Machines O3: a raise of an event the copies' fragment never handles is one warning, a handled one none", () => {
    const RoomMachine = machine(Room, ({ S, E }) => ({
      default: S.OPEN,
      traits: { lamps: { input: ({ item }) => ({ name: item.name }) } },
      on: { AllOn: { raise: [E.lamps.On] }, AllOff: { raise: [E.lamps.Off] } },
    }));

    expect(fanOutNeverHandled(compiledOf(RoomMachine))).toEqual([
      { machine: "FanOut/Room", at: "on.AllOff[0]", slot: "lamps", event: "Off" },
    ]);
  });
});
