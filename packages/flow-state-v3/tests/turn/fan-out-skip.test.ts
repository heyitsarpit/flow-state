import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Story, turnsOf } from "../../src/host/testing/index.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup, trait } from "../../src/index.ts";
import { played } from "../rules/played.ts";

// Changes W10: a raise into `.each` copies whose fragment has no handler for it on its path skips
// each copy, and the turn names each skipped copy (`Turn.skipped`); the turn is accepted. A trait
// has one level, so its copies all skip, which `flow check` warns of as `FanOutNeverHandled`: no
// fixture app ships one, so the Story is written here.

const Tile = trait(
  {
    id: "Skip/Tile",
    hostEvents: { Shine: {}, Dim: {} },
    memory: { lit: Flow.initial(Schema.Boolean, false) },
  },
  () => ({ on: { Shine: { updateMemory: () => ({ lit: true }) } } }),
);

const Wall = definition({
  id: "Skip/Wall",
  states: ["ON"],
  events: { Add: { id: Schema.String }, Shine: {}, Dim: {} },
  memory: { panels: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []) },
  traits: { tiles: Tile.each({ of: "panels", by: "id", max: 4 }) },
});

const WallMachine = machine(Wall, ({ S, E }) => ({
  default: S.ON,
  on: {
    Add: {
      updateMemory: ({ event, memory }) => ({ panels: [...memory.panels, { id: event.id }] }),
    },
    Shine: { raise: [E.tiles.Shine] },
    Dim: { raise: [E.tiles.Dim] },
  },
}));

const wall = actorRef(WallMachine, "w");

const setup = runtimeSetup({ app: app({ id: "skip", machines: { wall: WallMachine } }) });

const skipped = Story.app(setup, { id: "skip/tiles", fixtures: [], runRules: [] })
  .ensure(wall)
  .send(wall, Wall.E.Add({ id: "a" }))
  .send(wall, Wall.E.Add({ id: "b" }))
  .send(wall, Wall.E.Dim())
  .send(wall, Wall.E.Shine())
  .checkpoint("done");

describe("a raise its copies have no handler for (Changes W10)", () => {
  it("Changes W10: each copy with no handler on its path is skipped and named on the turn, in list order; the turn is accepted", async () => {
    const run = await played(skipped);
    const [dim] = turnsOf(run, Wall.E.Dim);
    const [shine] = turnsOf(run, Wall.E.Shine);

    expect(dim?.skipped).toEqual(["tiles[a]", "tiles[b]"]);
    expect(dim?.parts.map((p) => p.address)).toEqual([""]);
    expect(shine?.skipped).toEqual([]);
    expect(run.checkpoints.done.read(wall)?.memory.tiles.map((t) => [t.key, t.lit])).toEqual([
      ["a", true],
      ["b", true],
    ]);
    expect(run.checkpoints.done.read(wall)?.issues).toEqual([]);
  });
});
