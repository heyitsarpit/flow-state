import { Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import {
  fakeLiveReadings,
  HomeReadingsSocket,
  HomeReadingsSocketLive,
  LiveReading,
  liveReadings,
} from "../streams/live-readings.ts";

/**
 * A wall panel showing the live reading of the room picked on it. Its author unplaces the
 * reading by naming no room, where `when` was meant: Flow lets the session go and shows why.
 */
export const RoomPicker = definition({
  id: "Home/RoomPicker",
  states: ["SHOWING"],
  events: { Pick: { room: Schema.String }, Clear: {} },
  internalEvents: { Reading: { reading: LiveReading }, Failed: {} },
  memory: {
    room: Flow.initial(Schema.NullOr(Schema.String), null),
    celsius: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    live: liveReadings.outcomes({
      value: E.Reading.from((reading) => ({ reading })),
      failure: {
        ReadingsDown: E.Failed,
        Closed: E.Failed,
        Silent: E.Failed,
        Flapping: E.Failed,
        Defect: E.Failed,
        Interrupted: E.Failed,
      },
    }),
  }),
});

/**
 * The panel: the picked room's reading is placed while it shows.
 */
export const RoomPickerMachine = machine(RoomPicker, ({ S, O }) => ({
  default: S.SHOWING,
  states: {
    SHOWING: {
      activities: [
        // A room can come from a link, its name percent-encoded; a garbled one throws, as
        // `decodeURIComponent` does.
        O.live.subscribe(({ memory }) =>
          memory.room === null ? undefined : { room: decodeURIComponent(memory.room) },
        ),
      ],
      on: {
        Pick: { updateMemory: ({ event }) => ({ room: event.room }) },
        Clear: { updateMemory: () => ({ room: null }) },
        Reading: { updateMemory: ({ event }) => ({ celsius: event.reading.celsius }) },
        Failed: {},
      },
    },
  },
}));

/**
 * The panel in the hall.
 */
export const hallPanel = actorRef(RoomPickerMachine, "hall");

const pickerSetup = runtimeSetup({
  app: app({ id: "home", machines: { picker: RoomPickerMachine } }),
  services: HomeReadingsSocketLive("wss://sensors.example/ws"),
});

/**
 * The panel starts with no room, a room is picked and read, then cleared: while no room is named
 * the panel shows SelectedNoKey and holds no session; once a room is named it shows none.
 */
export const pickAndClear = Story.app(pickerSetup, {
  id: "home/room-picker-pick-and-clear",
  fixtures: [fakeLiveReadings.layer(HomeReadingsSocket)],
  runRules,
})
  .ensure(hallPanel)
  .checkpoint("unpicked")
  .send(hallPanel, RoomPicker.E.Pick({ room: "kitchen" }))
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }))
  .world(
    fakeLiveReadings.emit({ room: "kitchen" }, { room: "kitchen", sensor: "t-1", celsius: 21 }),
  )
  .advance("300 millis")
  .checkpoint("picked")
  .send(hallPanel, RoomPicker.E.Clear())
  .advance("300 millis")
  .checkpoint("cleared");

/**
 * A room is picked and read, then a garbled link picks a room whose name cannot be read: the
 * select throws, the panel keeps the room it was reading and shows UserClosure.
 */
export const pickGarbled = Story.app(pickerSetup, {
  id: "home/room-picker-pick-garbled",
  fixtures: [fakeLiveReadings.layer(HomeReadingsSocket)],
  runRules,
})
  .ensure(hallPanel)
  .send(hallPanel, RoomPicker.E.Pick({ room: "kitchen" }))
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }))
  .world(
    fakeLiveReadings.emit({ room: "kitchen" }, { room: "kitchen", sensor: "t-1", celsius: 21 }),
  )
  .advance("300 millis")
  .send(hallPanel, RoomPicker.E.Pick({ room: "%E0" }))
  .advance("300 millis")
  .checkpoint("garbled");
