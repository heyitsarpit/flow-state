import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { House } from "../machines/house.ts";
import { SensorsFake, ThermostatFake } from "../server/layer.ts";
import { Sensors } from "../server/sensors.ts";
import { card, homeProbesSetup, house, probedRoom } from "../grown-app.ts";
import { Room } from "../machines/room.ts";

/**
 * The grown home app over its thermostat and sensors fakes: every probes Story starts here.
 */
export const probesStory = (id: string) =>
  Story.app(homeProbesSetup, { id, fixtures: [ThermostatFake, SensorsFake], runRules });

/**
 * The lounge, the room the probes Stories use.
 */
export const lounge = probedRoom("lounge");

/**
 * The lounge online with three sensors, listed temperature, motion, temperature, and its
 * thermometer card shown. The room's reading is fresh for 30 seconds, so a calibration asked within
 * them is answered from it.
 */
export const loungeProbed = (story: ReturnType<typeof probesStory>) =>
  story
    .ensure(house)
    .ensure(lounge)
    .ensure(card("lounge"))
    .send(lounge, Room.E.Connected())
    .send(lounge, Room.E.AddSensor({ id: "t1", kind: "temperature" }))
    .send(lounge, Room.E.AddSensor({ id: "m1", kind: "motion" }))
    .send(lounge, Room.E.AddSensor({ id: "t2", kind: "temperature" }));

/**
 * Each listed sensor is a probe, in list order; a calibration reaches every probe and each reads
 * the room; the house's vacation pauses every probe and coming home resumes them.
 */
export const probesUsual = loungeProbed(probesStory("home/probes-usual"))
  .checkpoint("listed")
  .world(Sensors.warm({ room: "lounge", celsius: 21 }))
  .send(lounge, Room.E.Calibrate())
  .checkpoint("calibrated")
  .send(house, House.E.StartVacation({ until: 36_000_000 }))
  .checkpoint("away")
  .send(house, House.E.Arrive())
  .checkpoint("home");

/**
 * Once the room's reading is stale, the room goes offline while each probe's calibration read is
 * on the wire: the probes freeze as
 * they were, their reads are told they were interrupted only once they are back, and the card's
 * read of the room runs on. Back online, the same probes resume and hear it.
 */
export const probesOffline = loungeProbed(probesStory("home/probes-offline"))
  .checkpoint("listed")
  .advance("31 seconds")
  .world(Sensors.reading.hold())
  .send(lounge, Room.E.Calibrate())
  .checkpoint("asked")
  .send(lounge, Room.E.Disconnected())
  .checkpoint("offline")
  .world(Sensors.reading.release())
  .checkpoint("answered offline")
  .send(lounge, Room.E.Connected())
  .checkpoint("online again");

/**
 * A sensor removed while the room is offline takes its frozen probe with it; the others come back.
 */
export const probeRemovedOffline = loungeProbed(probesStory("home/probe-removed-offline"))
  .send(lounge, Room.E.Calibrate())
  .send(lounge, Room.E.Disconnected())
  .send(lounge, Room.E.RemoveSensor({ id: "m1" }))
  .checkpoint("removed")
  .send(lounge, Room.E.Connected())
  .checkpoint("online again");

/**
 * A calibration's read is on the wire when the room goes offline, so the frozen probe is owed its
 * interrupted read; the sensor is removed while offline and listed again under the same id, and
 * the room comes back. The new probe never asked, so it hears nothing of the old probe's read.
 * Wrong ending: the new probe counts the old probe's miss.
 */
export const probeListedAgain = probesStory("home/probe-listed-again")
  .ensure(house)
  .ensure(lounge)
  .ensure(card("lounge"))
  .send(lounge, Room.E.Connected())
  .send(lounge, Room.E.AddSensor({ id: "t1", kind: "temperature" }))
  .advance("31 seconds")
  .world(Sensors.reading.hold())
  .send(lounge, Room.E.Calibrate())
  .send(lounge, Room.E.Disconnected())
  .send(lounge, Room.E.RemoveSensor({ id: "t1" }))
  .send(lounge, Room.E.AddSensor({ id: "t1", kind: "temperature" }))
  .send(lounge, Room.E.Connected())
  .checkpoint("listed again");

/**
 * As above, with the page reloaded while the room is offline: the frozen probe's interrupted read
 * is its life's and is not saved, and the probe listed again hears nothing of it.
 */
export const probeListedAgainReloaded = probesStory("home/probe-listed-again-reloaded")
  .ensure(house)
  .ensure(lounge)
  .ensure(card("lounge"))
  .send(lounge, Room.E.Connected())
  .send(lounge, Room.E.AddSensor({ id: "t1", kind: "temperature" }))
  .advance("31 seconds")
  .world(Sensors.reading.hold())
  .send(lounge, Room.E.Calibrate())
  .send(lounge, Room.E.Disconnected())
  .reload()
  .send(lounge, Room.E.RemoveSensor({ id: "t1" }))
  .send(lounge, Room.E.AddSensor({ id: "t1", kind: "temperature" }))
  .send(lounge, Room.E.Connected())
  .checkpoint("listed again");

/**
 * The hub reports the motion sensor failed: its own probe counts the fault and hands it to the
 * room, which drops the sensor in the same turn, so that probe ends and its recheck is never
 * armed. The other probes heard the report and keep their rechecks held, being healthy.
 */
export const probeFailed = loungeProbed(probesStory("home/probe-failed"))
  .send(lounge, Room.E.SensorFailed({ id: "m1" }))
  .checkpoint("failed")
  .advance("2 minutes")
  .checkpoint("later");

/**
 * A sensor reported flaky is kept, and its probe rechecks it a minute later. The room going
 * offline freezes the probe and takes the recheck's alarm with it; back online, the alarm is set
 * again at the recheck's deadline.
 */
export const probeRecheckFrozen = loungeProbed(probesStory("home/probe-recheck-frozen"))
  .send(lounge, Room.E.SensorFlaky({ id: "t1" }))
  .checkpoint("rechecking")
  .send(lounge, Room.E.Disconnected())
  .checkpoint("offline")
  .advance("2 minutes")
  .checkpoint("still offline")
  .send(lounge, Room.E.Connected())
  .checkpoint("online again");

/**
 * The hub reports two sensors failed at once: each one's probe hands its fault to the room, and
 * the room drops both from its list in the one turn.
 */
export const probesFailedTogether = loungeProbed(probesStory("home/probes-failed-together"))
  .send(lounge, Room.E.HubFailed({ ids: ["t1", "t2"] }))
  .checkpoint("failed");

/**
 * Reloads with the probes live, then frozen: each comes back with its memory, frozen ones frozen,
 * and nothing starts or ends at the reload.
 */
export const probesReloaded = loungeProbed(probesStory("home/probes-reloaded"))
  .send(lounge, Room.E.Calibrate())
  .checkpoint("calibrated")
  .reload()
  .checkpoint("reloaded live")
  .send(lounge, Room.E.Disconnected())
  .reload()
  .checkpoint("reloaded frozen")
  .send(lounge, Room.E.Connected())
  .checkpoint("online again");

const thirtyThree = Array.from({ length: 33 }, (_, n) => `s${String(n).padStart(2, "0")}`);

/**
 * Thirty-three sensors on a room that places at most 32 probes: the last is left without one, and
 * becomes a probe once the first sensor goes.
 */
export const probesPastMax = thirtyThree
  .reduce(
    (story, id) => story.send(lounge, Room.E.AddSensor({ id, kind: "temperature" })),
    probesStory("home/probes-past-max")
      .ensure(house)
      .ensure(lounge)
      .send(lounge, Room.E.Connected()),
  )
  .checkpoint("full")
  .send(lounge, Room.E.RemoveSensor({ id: "s00" }))
  .checkpoint("one gone");

/**
 * The same sensor listed twice is one probe, at its first position.
 */
export const probesDuplicate = probesStory("home/probes-duplicate")
  .ensure(house)
  .ensure(lounge)
  .send(lounge, Room.E.Connected())
  .send(lounge, Room.E.AddSensor({ id: "t1", kind: "temperature" }))
  .send(lounge, Room.E.AddSensor({ id: "m1", kind: "motion" }))
  .send(lounge, Room.E.AddSensor({ id: "t1", kind: "motion" }))
  .checkpoint("twice");

/**
 * A vacation in a room with no sensors: the pause is raised into no probes, recorded, and changes
 * nothing.
 */
export const probesNone = probesStory("home/probes-none")
  .ensure(house)
  .ensure(lounge)
  .send(lounge, Room.E.Connected())
  .send(house, House.E.StartVacation({ until: 36_000_000 }))
  .checkpoint("away");

/**
 * The pause reaches each of the room's 32 probes in list order, under a burst of sensor changes.
 */
export const probesMany = Array.from({ length: 32 }, (_, n) => `p${String(n).padStart(2, "0")}`)
  .reduce(
    (story, id) => story.send(lounge, Room.E.AddSensor({ id, kind: "motion" })),
    probesStory("home/probes-many").ensure(house).ensure(lounge).send(lounge, Room.E.Connected()),
  )
  .send(lounge, Room.E.SensorChanged({ id: "p03", kind: "temperature" }))
  .send(house, House.E.StartVacation({ until: 36_000_000 }))
  .send(lounge, Room.E.RemoveSensor({ id: "p05" }))
  .checkpoint("away");

/**
 * A sensor is removed while its probe's calibration read is on the wire and listed again at once:
 * the new probe is another life, and the old read's ending never reaches it.
 */
export const probeReturned = loungeProbed(probesStory("home/probe-returned"))
  .advance("31 seconds")
  .world(Sensors.reading.hold())
  .send(lounge, Room.E.Calibrate())
  .send(lounge, Room.E.RemoveSensor({ id: "t1" }))
  .send(lounge, Room.E.AddSensor({ id: "t1", kind: "temperature" }))
  .checkpoint("returned")
  .world(Sensors.reading.release())
  .checkpoint("answered");

/**
 * A burst of forty sensors listed and some removed while the room's reading is held, a vacation
 * starting and ending among them; the answer comes after the burst.
 */
export const probesBurst = Array.from({ length: 40 }, (_, n) => `b${String(n).padStart(2, "0")}`)
  .reduce(
    (story, id, n) =>
      (n % 5 === 4
        ? story.send(lounge, Room.E.RemoveSensor({ id: `b${String(n - 2).padStart(2, "0")}` }))
        : story
      ).send(lounge, Room.E.AddSensor({ id, kind: n % 2 === 0 ? "temperature" : "motion" })),
    probesStory("home/probes-burst")
      .ensure(house)
      .ensure(lounge)
      .send(lounge, Room.E.Connected())
      .advance("31 seconds")
      .world(Sensors.reading.hold())
      .send(lounge, Room.E.AddSensor({ id: "first", kind: "temperature" }))
      .send(house, House.E.StartVacation({ until: 36_000_000 })),
  )
  .send(house, House.E.Arrive())
  .checkpoint("burst")
  .world(Sensors.reading.release())
  .checkpoint("answered");

/**
 * The room is disposed while its probes are live and one's read is on the wire (the host first):
 * the room ends, and ensured again it starts with nothing.
 */
export const probesRoomDisposed = loungeProbed(probesStory("home/probes-room-disposed"))
  .advance("31 seconds")
  .world(Sensors.reading.hold())
  .send(lounge, Room.E.Calibrate())
  .dispose(lounge)
  .world(Sensors.reading.release())
  .checkpoint("disposed")
  .ensure(lounge)
  .checkpoint("again");

/**
 * Each sensor is removed, then the room is disposed (the copies first).
 */
export const probesChildFirst = loungeProbed(probesStory("home/probes-child-first"))
  .send(lounge, Room.E.RemoveSensor({ id: "t1" }))
  .send(lounge, Room.E.RemoveSensor({ id: "m1" }))
  .send(lounge, Room.E.RemoveSensor({ id: "t2" }))
  .checkpoint("emptied")
  .dispose(lounge)
  .ensure(lounge)
  .checkpoint("again");

/**
 * The room is forgotten while its probes are live and offline: it ends with its record, and
 * ensured again it starts with nothing.
 */
export const probesRoomForgotten = loungeProbed(probesStory("home/probes-room-forgotten"))
  .send(lounge, Room.E.Disconnected())
  .dispose(lounge, { how: "forget" })
  .checkpoint("forgotten")
  .ensure(lounge)
  .checkpoint("again");

/**
 * A room with one sensor and no card: the probe's placement is the only hold on the room's
 * reading, so going offline lets the reading go, and coming back asks for it again.
 */
export const probePlacementFreeze = probesStory("home/probe-placement-freeze")
  .ensure(house)
  .ensure(lounge)
  .send(lounge, Room.E.Connected())
  .send(lounge, Room.E.AddSensor({ id: "t1", kind: "temperature" }))
  .checkpoint("placed")
  .send(lounge, Room.E.Disconnected())
  .checkpoint("offline")
  .send(lounge, Room.E.Connected())
  .checkpoint("online again");

/**
 * Multi-copy probes Story exercising frozen offline and resumed online periods across ruled copies.
 */
export const multiCopyProbesStory = Story.app(homeProbesSetup, {
  id: "home/ruled-probes-multi-copy",
  fixtures: [ThermostatFake, SensorsFake],
  runRules,
})
  .ensure(house)
  .ensure(probedRoom("lounge"))
  .send(probedRoom("lounge"), Room.E.Connected())
  .send(probedRoom("lounge"), Room.E.AddSensor({ id: "t1", kind: "temperature" }))
  .send(probedRoom("lounge"), Room.E.AddSensor({ id: "t2", kind: "motion" }))
  .world(Sensors.warm({ room: "lounge", celsius: 21 }))
  .send(probedRoom("lounge"), Room.E.Calibrate())
  .checkpoint("calibrated")
  .send(house, House.E.StartVacation({ until: 36_000_000 }))
  .checkpoint("away")
  .send(house, House.E.Arrive())
  .send(probedRoom("lounge"), Room.E.Disconnected())
  .checkpoint("offline")
  .send(probedRoom("lounge"), Room.E.Connected())
  .send(probedRoom("lounge"), Room.E.RemoveSensor({ id: "t1" }))
  .checkpoint("removed");

/**
 * Every probes Story, by name.
 */
export const probesStories = {
  probesUsual,
  probesOffline,
  probeRemovedOffline,
  probeFailed,
  probeRecheckFrozen,
  probesFailedTogether,
  probesReloaded,
  probesPastMax,
  probesDuplicate,
  probesNone,
  probesMany,
  probeReturned,
  probeListedAgain,
  probeListedAgainReloaded,
  probesBurst,
  probesRoomDisposed,
  probesChildFirst,
  probesRoomForgotten,
  probePlacementFreeze,
  multiCopyProbesStory,
};
