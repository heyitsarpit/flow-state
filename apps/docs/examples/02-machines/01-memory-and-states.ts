// Memory and states

// Prose: TBD

import assert from "node:assert/strict";
import { Effect, Option, Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { Story } from "flow-state/testing";

// Prose: TBD

// Example: initial, input and private memory
export const Device = definition({
  id: "Docs/Device",
  states: ["READY"],
  events: {},
  memory: {
    userId: Flow.input(Schema.String),
    label: Flow.initial(Schema.String, "laptop"),
    token: Flow.private(Flow.initial(Schema.String, "")),
  },
});

export const DeviceMachine = machine(Device, ({ S }) => ({
  default: S.READY,
  states: { READY: {} },
}));

// Prose: TBD

// Example: nested states
export const Player = definition({
  id: "Docs/Player",
  states: ["OFF", { ON: ["PLAYING", "PAUSED"] }],
  events: { Play: {}, Pause: {}, Resume: {}, Stop: {} },
  memory: { plays: Flow.initial(Schema.Number, 0) },
});

// Prose: TBD

// Example: transitions and history
export const PlayerMachine = machine(Player, ({ S }) => ({
  default: S.OFF,
  on: { Stop: S.OFF },
  states: {
    OFF: { on: { Play: S.ON, Resume: S.ON.history } },
    ON: {
      default: S.ON.PLAYING,
      states: {
        PLAYING: { on: { Pause: S.ON.PAUSED } },
        PAUSED: { on: { Resume: S.ON.PLAYING } },
      },
    },
  },
}));

// Prose: TBD

// Example: read the snapshot
export const player = actorRef(PlayerMachine, "player");

export const playerSetup = runtimeSetup({
  app: app({ id: "player", machines: { player: PlayerMachine } }),
});

export const where = Effect.gen(function* () {
  const runtime = playerSetup.construct();

  yield* runtime.ready();
  const snapshot = Option.getOrThrow(runtime.ensureActor(player).getSnapshot());
  yield* runtime.dispose();

  assert.equal(snapshot.state, "OFF");
  assert.equal(snapshot.memory.plays, 0);

  return `${snapshot.state} ${snapshot.memory.plays}`;
});

// Prose: TBD

// Example: a Story of the player
export const plays = Story.app(playerSetup, { id: "player/plays", fixtures: [], runRules: [] })
  .ensure(player)
  .send(player, Player.E.Play({}))
  .checkpoint("playing")
  .send(player, Player.E.Pause({}))
  .send(player, Player.E.Stop({}))
  .send(player, Player.E.Resume({}))
  .checkpoint("resumed");

// Example: check the states it went through
const run = await plays.run();

assert.equal(run.checkpoints.playing.read(player)?.state, "ON.PLAYING");

assert.equal(run.checkpoints.resumed.read(player)?.state, "ON.PAUSED");
