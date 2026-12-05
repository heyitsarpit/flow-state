// States & events guide
import assert from "node:assert/strict";
// [!region full]
import { Effect, Option, Schema } from "effect";
import { actorRef, app, definition, machine, Flow, runtimeSetup } from "flow-state";

// [!region player-basic]
export const BasicPlayer = definition({
  id: "Media/BasicPlayer",
  states: ["OFF", "ON"], // [!code hl]
  events: { Play: {}, Stop: {} },
});

export const BasicPlayerMachine = machine(BasicPlayer, ({ S }) => ({
  default: S.OFF,
  states: { OFF: { on: { Play: S.ON } }, ON: { on: { Stop: S.OFF } } }, // [!code hl]
}));
// [!endregion player-basic]

// [!region player-memory]
export const MemoryPlayer = definition({
  id: "Media/MemoryPlayer",
  states: ["OFF", "ON"],
  events: { Play: {}, Rename: { label: Schema.String }, Stop: {} },
  memory: {
    trackId: Flow.input(Schema.String), // [!code hl]
    plays: Flow.initial(Schema.Number, 0),
    note: Flow.initial(Schema.Option(Schema.String), Option.none()),
    streamKey: Flow.private(Flow.initial(Schema.String, "")), // [!code hl]
  },
});

export const MemoryPlayerMachine = machine(MemoryPlayer, ({ S }) => ({
  default: S.OFF,
  states: {
    OFF: {
      on: {
        Play: {
          target: S.ON,
          updateMemory: ({ memory }) => ({
            plays: memory.plays + 1,
            streamKey: `${memory.trackId}-${memory.plays + 1}`,
          }),
        },
      },
    },
    ON: {
      on: {
        Rename: {
          updateMemory: ({ event, memory }) => ({
            note: Option.some(`${event.label} (${memory.streamKey})`),
          }),
        },
        Stop: S.OFF,
      },
    },
  },
}));
// [!endregion player-memory]

// [!region nested-player-def]
export const NestedPlayer = definition({
  id: "Media/NestedPlayer",
  states: ["OFF", { ON: ["PLAYING", "PAUSED"] }], // [!code hl]
  events: { Play: {}, Pause: {}, Resume: {}, Stop: {} },
});
// [!endregion nested-player-def]

// [!region nested-player-machine]
export const NestedPlayerMachine = machine(NestedPlayer, ({ S }) => ({
  default: S.OFF,
  on: { Stop: S.OFF }, // [!code hl]
  states: {
    OFF: { on: { Play: S.ON, Resume: S.ON.history } }, // [!code hl]
    ON: {
      default: S.ON.PLAYING,
      states: {
        PLAYING: {
          on: { Pause: S.ON.PAUSED, Play: { target: "self" } },
        },
        PAUSED: { on: { Resume: S.ON.PLAYING } },
      },
    },
  },
}));
// [!endregion nested-player-machine]

// [!region player-emits-def]
export const Player = definition({
  id: "Media/Player",
  states: ["OFF", "ON"],
  events: { Play: {}, Stop: {} },
  emits: { Ended: { trackId: Schema.String } }, // [!code hl]
  memory: { trackId: Flow.input(Schema.String) },
});
// [!endregion player-emits-def]

// [!region player-emits-machine]
export const PlayerMachine = machine(Player, ({ S, emits }) => ({
  default: S.OFF,
  states: {
    OFF: { on: { Play: S.ON } },
    ON: {
      on: {
        Stop: {
          target: S.OFF,
          emit: [emits.Ended.from(({ memory }) => ({ trackId: memory.trackId }))], // [!code hl]
        },
      },
    },
  },
}));
// [!endregion player-emits-machine]

// [!region player-setup]
export const playerActor = actorRef(PlayerMachine, { trackId: "track-1" });

export const playerSetup = runtimeSetup({
  app: app({ id: "guide/player", machines: { player: PlayerMachine } }),
});
// [!endregion player-setup]

// [!region player-send]
export const runPlayer = Effect.gen(function* () {
  const runtime = playerSetup.construct();
  yield* runtime.ready();
  const actor = runtime.ensureActor(playerActor);
  actor.send(Player.E.Play());
  const playing = Option.getOrThrow(actor.getSnapshot()); // → state: "ON", memory.trackId: "track-1"
  actor.send(Player.E.Stop());
  yield* runtime.dispose();

  return playing.state;
});
// [!endregion player-send]

export const basicSetup = runtimeSetup({
  app: app({
    id: "guide/player-variants",
    machines: {
      basic: BasicPlayerMachine,
      memory: MemoryPlayerMachine,
      nested: NestedPlayerMachine,
    },
  }),
});
// [!endregion full]

const memoryActor = actorRef(MemoryPlayerMachine, { trackId: "track-1" });

export const proveMemory = Effect.gen(function* () {
  const runtime = basicSetup.construct();
  yield* runtime.ready();
  const actor = runtime.ensureActor(memoryActor);
  actor.send(MemoryPlayer.E.Play());
  actor.send(MemoryPlayer.E.Rename({ label: "Intro" }));
  const snapshot = Option.getOrThrow(actor.getSnapshot());
  assert.equal(snapshot.memory.plays, 1);
  assert.deepEqual(snapshot.memory.note, Option.some("Intro (track-1-1)"));
  assert.equal(yield* runPlayer, "ON");
  yield* runtime.dispose();
});
