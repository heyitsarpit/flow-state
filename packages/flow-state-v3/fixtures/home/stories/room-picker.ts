import { actorRef } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { RoomPicker, RoomPickerMachine } from "../machines/room-picker.ts";
import {
  fakeLiveReadings,
  homeLiveReadingsSetup,
  homeStreamFixtures,
} from "../streams/live-readings.ts";

/**
 * The panel in the hall.
 */
export const hallPanel = actorRef(RoomPickerMachine, "hall");

/**
 * The panel starts with no room, a room is picked and read, then cleared: while no room is named
 * the panel shows SelectedNoKey and holds no session; once a room is named it shows none.
 */
export const pickAndClear = Story.app(homeLiveReadingsSetup, {
  id: "home/room-picker-pick-and-clear",
  fixtures: homeStreamFixtures,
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
export const pickGarbled = Story.app(homeLiveReadingsSetup, {
  id: "home/room-picker-pick-garbled",
  fixtures: homeStreamFixtures,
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
