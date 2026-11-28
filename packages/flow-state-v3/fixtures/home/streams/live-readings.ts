// @effect-diagnostics unstableApiUsage:off -- mirrors home/app.ts HttpClient setup
import { Layer, Option, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  actorRef,
  app,
  definition,
  FeedFailure,
  Flow,
  machine,
  runtimeSetup,
  type Snapshot,
} from "../../../src/index.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { SensorsFake, ThermostatFake } from "../server/layer.ts";
import { Sensors } from "../server/sensors.ts";
import { Thermostat } from "../server/thermostat.ts";
import { SensorsHttp } from "../adapters/sensors.ts";
import { ThermostatHttp } from "../adapters/thermostat.ts";
import { homeProbesApp } from "../grown-app.ts";
import { RoomPickerMachine } from "../machines/room-picker.ts";
import { Sensor as SensorTrait } from "../machines/sensor.ts";
import {
  HomeReadingsSocket,
  HomeReadingsSocketLive,
  LiveReading,
  liveReadings,
  ReadingsDown,
  RoomAlert,
  roomAlerts,
  RoomAlertsApi,
  RoomAlertsLive,
} from "./adapters.ts";

export {
  HomeReadingsSocket,
  HomeReadingsSocketLive,
  HomeRoomKey,
  LiveReading,
  liveReadings,
  ReadingsDown,
  RoomAlert,
  roomAlerts,
  RoomAlertsApi,
  RoomAlertsLive,
} from "./adapters.ts";

const SensorMeta = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["temperature", "motion"]),
});

/**
 * Room definition combining `"latest"` `liveReadings`, companion `"every"` `roomAlerts`, shadow `auditReadings`, and 256+ room capacity.
 */
export const RoomWithReadings = definition({
  id: "Home/RoomWithReadings",
  persist: true,
  states: [
    "OFFLINE",
    {
      ONLINE: Flow.state(["IDLE", "HEATING"], {
        traits: { probes: SensorTrait.each({ of: "sensors", by: "id", max: 300 }).resumable() },
      }),
    },
  ],
  events: {
    Connected: {},
    Disconnected: {},
    ToggleShadowStream: {},
  },
  internalEvents: {
    ReadingArrived: { reading: LiveReading },
    AlertArrived: { alert: RoomAlert },
    GapReported: { kind: Schema.String },
    StreamFailure: { kind: Schema.String },
  },
  memory: {
    room: Flow.input(Schema.String),
    sensors: Flow.initial(Schema.Array(SensorMeta), []),
    alerts: Flow.initial(Schema.Array(RoomAlert), []),
    lastCelsius: Flow.initial(Schema.Number, 19),
    readingCount: Flow.initial(Schema.Number, 0),
    gapCount: Flow.initial(Schema.Number, 0),
    streamFailure: Flow.initial(Schema.String, ""),
    shadowActive: Flow.initial(Schema.Boolean, false),
  },
  operations: ({ E }) => ({
    liveReadings: liveReadings.outcomes({
      value: E.ReadingArrived.from((r) => ({ reading: r })),
      failure: {
        ReadingsDown: E.StreamFailure.from((e) => ({ kind: e.why })),
        Closed: E.StreamFailure.from(() => ({ kind: "Closed" })),
        Silent: E.StreamFailure.from(() => ({ kind: "Silent" })),
        Flapping: E.StreamFailure.from(() => ({ kind: "Flapping" })),
        Defect: E.StreamFailure.from(() => ({ kind: "Defect" })),
        Interrupted: E.StreamFailure.from(() => ({ kind: "Interrupted" })),
      },
    }),
    auditReadings: liveReadings.outcomes({
      value: E.ReadingArrived.from((r) => ({ reading: r })),
      failure: {
        ReadingsDown: E.StreamFailure.from(() => ({ kind: "audit-down" })),
        Closed: Flow.ignore,
        Silent: Flow.ignore,
        Flapping: Flow.ignore,
        Defect: Flow.ignore,
        Interrupted: Flow.ignore,
      },
    }),
    roomAlerts: roomAlerts.outcomes({
      fills: "alerts",
      value: E.AlertArrived.from((alert) => ({ alert })),
      missed: {
        Unproven: E.GapReported.from(() => ({ kind: "Unproven" })),
        Lost: E.GapReported.from(() => ({ kind: "Lost" })),
        Reset: E.GapReported.from(() => ({ kind: "Reset" })),
      },
      failure: {
        ReadingsDown: E.StreamFailure.from((e) => ({ kind: e.why })),
        Closed: E.StreamFailure.from(() => ({ kind: "alerts-Closed" })),
        Silent: E.StreamFailure.from(() => ({ kind: "alerts-Silent" })),
        Flapping: E.StreamFailure.from(() => ({ kind: "alerts-Flapping" })),
        Defect: E.StreamFailure.from(() => ({ kind: "alerts-Defect" })),
        Interrupted: E.StreamFailure.from(() => ({ kind: "alerts-Interrupted" })),
      },
    }),
  }),
});

/**
 * Room machine placing `liveReadings` and `roomAlerts` only while `ONLINE` (`OFFLINE` unplaces for `UnplacedStream` coverage).
 */
export const RoomWithReadingsMachine = machine(RoomWithReadings, ({ S, O }) => ({
  default: S.OFFLINE,
  states: {
    OFFLINE: { on: { Connected: S.ONLINE.IDLE } },
    ONLINE: {
      default: S.ONLINE.IDLE,
      traits: {
        probes: {
          input: ({ item, memory }) => ({ id: item.id, room: memory.room, kind: item.kind }),
          callbacks: {
            onFailed: {
              updateMemory: ({ payload, memory }) => ({
                sensors: memory.sensors.filter((s) => s.id !== payload.id),
              }),
            },
          },
        },
      },
      activities: [
        O.liveReadings.subscribe(({ memory }) => ({ room: memory.room })),
        O.roomAlerts.subscribe(({ memory }) => ({ room: memory.room })),
        O.auditReadings.subscribe(({ memory }) => ({ room: memory.room }), {
          when: ({ memory }) => memory.shadowActive,
        }),
      ],
      on: { Disconnected: S.OFFLINE },
    },
  },
  on: {
    ToggleShadowStream: { updateMemory: ({ memory }) => ({ shadowActive: !memory.shadowActive }) },
    ReadingArrived: {
      updateMemory: ({ event, memory }) => ({
        lastCelsius: event.reading.celsius,
        readingCount: memory.readingCount + 1,
      }),
    },
    AlertArrived: {
      updateMemory: ({ event, memory }) => ({ alerts: [...memory.alerts, event.alert] }),
    },
    GapReported: { updateMemory: ({ memory }) => ({ gapCount: memory.gapCount + 1 }) },
    StreamFailure: { updateMemory: ({ event }) => ({ streamFailure: event.kind }) },
  },
}));

/**
 * Multi-room controller subscribing one `.each` `liveReadings` stream across 256 rooms concurrently.
 */
export const MultiRoomMonitor = definition({
  id: "Home/MultiRoomMonitor",
  states: ["MONITORING"],
  events: { SetRooms: { rooms: Schema.Array(Schema.String) } },
  internalEvents: { Reading: { reading: LiveReading }, Fail: { why: Schema.String } },
  memory: {
    rooms: Flow.initial(Schema.Array(Schema.String), []),
    received: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    liveReadings: liveReadings.outcomes({
      value: E.Reading.from((r) => ({ reading: r })),
      failure: {
        ReadingsDown: E.Fail.from((e) => ({ why: e.why })),
        Closed: E.Fail.from(() => ({ why: "Closed" })),
        Silent: E.Fail.from(() => ({ why: "Silent" })),
        Flapping: E.Fail.from(() => ({ why: "Flapping" })),
        Defect: E.Fail.from(() => ({ why: "Defect" })),
        Interrupted: E.Fail.from(() => ({ why: "Interrupted" })),
      },
    }),
  }),
});

/**
 * Multi-room `.each` subscriber machine verifying `O(N)` placement scaling (`256` rooms) and `> 1,024` bursts.
 */
export const MultiRoomMonitorMachine = machine(MultiRoomMonitor, ({ S, O }) => ({
  default: S.MONITORING,
  states: {
    MONITORING: {
      activities: [
        O.liveReadings.subscribe.each(({ memory }) => memory.rooms.map((room) => ({ room }))),
      ],
    },
  },
  on: {
    SetRooms: { updateMemory: ({ event }) => ({ rooms: event.rooms }) },
    Reading: { updateMemory: ({ memory }) => ({ received: memory.received + 1 }) },
    Fail: {},
  },
}));

/**
 * Home app extended with multiplexed `liveReadings`, companion `roomAlerts`, the 256-room monitor and
 * the hall's room picker, under the home app id.
 */
export const homeLiveReadingsApp = app({
  id: "home",
  machines: {
    ...homeProbesApp.machines,
    streamRooms: RoomWithReadingsMachine,
    monitor: MultiRoomMonitorMachine,
    picker: RoomPickerMachine,
  },
});

/**
 * Runtime setup for `homeLiveReadingsApp`.
 */
export const homeLiveReadingsSetup = runtimeSetup({
  app: homeLiveReadingsApp,
  services: Layer.mergeAll(
    SensorsHttp("https://sensors.example").pipe(Layer.provide(FetchHttpClient.layer)),
    ThermostatHttp("https://thermostat.example").pipe(Layer.provide(FetchHttpClient.layer)),
    HomeReadingsSocketLive("wss://sensors.example/ws"),
    RoomAlertsLive("https://sensors.example"),
    layerIndexedDb(),
  ),
  scope: "home",
  persistence: { captureMs: 0 },
});

/**
 * Kitchen room actor ref.
 */
/**
 * What a room's card says about its feed: `quiet` once the sensors went silent past every retry,
 * `down` for any other failure, `live` otherwise.
 */
export const feedNoteOf = (
  room: Snapshot<typeof RoomWithReadings>,
  key: { readonly room: string },
) =>
  Option.match(RoomWithReadings.O.liveReadings.get(room.operations, key), {
    onNone: () => "live" as const,
    onSome: (row) => {
      if (row.failure === undefined) return "live" as const;

      return FeedFailure.$is("Silent")(row.failure) ? ("quiet" as const) : ("down" as const);
    },
  });

export const kitchenReadingsRoom = actorRef(RoomWithReadingsMachine, { room: "kitchen" });

/**
 * Multi-room monitor actor ref.
 */
export const multiRoomMonitor = actorRef(MultiRoomMonitorMachine, "all-rooms");

/**
 * Deterministic `Fake.stream` handle for `liveReadings`.
 */
export const fakeLiveReadings = Fake.stream(liveReadings);

/**
 * Deterministic `Fake.stream` handle for companion `roomAlerts`.
 */
export const fakeRoomAlerts = Fake.stream(roomAlerts);

export const homeStreamFixtures = [
  SensorsFake,
  ThermostatFake,
  fakeLiveReadings.layer(HomeReadingsSocket),
  fakeRoomAlerts.layer(RoomAlertsApi),
] as const;

const baseHomeFixtures = homeStreamFixtures;

/**
 * Sample event placing kitchen and lounge monitor streams.
 */
export const setTwoRoomsEvent = MultiRoomMonitor.E.SetRooms({ rooms: ["kitchen", "lounge"] });

/**
 * Sample event connecting the kitchen readings room.
 */
export const connectKitchenEvent = RoomWithReadings.E.Connected();

/**
 * Sample event toggling the duplicate shadow readings session.
 */
export const toggleShadowRoomEvent = RoomWithReadings.E.ToggleShadowStream();

/**
 * Story: two independent operations on the same `(actor, contract, key)` create independent sessions and emit `DuplicateSession`.
 */
export const liveReadingsDuplicateSessionStory = Story.app(homeLiveReadingsSetup, {
  id: "home/live-readings-duplicate-session",
  fixtures: baseHomeFixtures,
  runRules,
})
  .ensure(kitchenReadingsRoom)
  .send(kitchenReadingsRoom, RoomWithReadings.E.Connected())
  .send(kitchenReadingsRoom, RoomWithReadings.E.ToggleShadowStream())
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }))
  .world(
    fakeLiveReadings.emit({ room: "kitchen" }, { room: "kitchen", sensor: "t-1", celsius: 22.5 }),
  )
  .advance("300 millis")
  .world(fakeLiveReadings.down({ room: "kitchen" }))
  .checkpoint("dropped");

/**
 * Story: silent timeout recovers silently via `Reconnecting`, and zero-data connect-hang cycles exhaust into `failure.Silent`.
 */
export const liveReadingsSilentStory = Story.app(homeLiveReadingsSetup, {
  id: "home/live-readings-silent",
  fixtures: baseHomeFixtures,
  runRules,
})
  .ensure(kitchenReadingsRoom)
  .send(kitchenReadingsRoom, RoomWithReadings.E.Connected())
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }))
  .advance("6 seconds")
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }))
  .advance("6 seconds")
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }))
  .advance("6 seconds");

/**
 * Story: going offline unplaces `liveReadings`, and `ignoreAbort` holds `ReleaseOverdue` past `5s` until `close` settles cleanly.
 */
export const liveReadingsReleaseOverdueStory = Story.app(homeLiveReadingsSetup, {
  id: "home/live-readings-release-overdue",
  fixtures: baseHomeFixtures,
  runRules,
})
  .ensure(kitchenReadingsRoom)
  .send(kitchenReadingsRoom, RoomWithReadings.E.Connected())
  .world(fakeLiveReadings.ignoreAbort({ room: "kitchen" }))
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }))
  .send(kitchenReadingsRoom, RoomWithReadings.E.Disconnected())
  .advance("6 seconds")
  .checkpoint("overdue")
  .world(fakeLiveReadings.close({ room: "kitchen" }))
  .checkpoint("settled");

const emptyRoomsEvent = MultiRoomMonitor.E.SetRooms({ rooms: [] });

/**
 * Generated sample seed for `liveReadings` and `roomAlerts`.
 */
export const homeLiveReadingsSamples = samplesOf({
  id: "home-live-readings",
  story: Story.app(homeLiveReadingsSetup, {
    id: "home-live-readings/samples",
    fixtures: baseHomeFixtures,
    runRules,
  }),
  names: {
    setup: "homeLiveReadingsSetup",
    fixtures: [
      "SensorsFake",
      "ThermostatFake",
      "fakeLiveReadings.layer(HomeReadingsSocket)",
      "fakeRoomAlerts.layer(RoomAlertsApi)",
    ],
  },
  actors: { kitchenReadingsRoom, multiRoomMonitor },
  servers: { Thermostat, Sensors },
  failures: [
    Thermostat.unplug({ room: "kitchen" }),
    fakeLiveReadings.down({ room: "kitchen" }),
    fakeLiveReadings.fail({ room: "kitchen" }, new ReadingsDown({ why: "socket-drop" })),
  ],
  landedFailures: [],
  values: { emptyRoomsEvent, setTwoRoomsEvent, connectKitchenEvent, toggleShadowRoomEvent },
  controls: [
    Sensors.warm({ room: "kitchen", celsius: 24 }),
    fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }),
    fakeLiveReadings.emit({ room: "kitchen" }, { room: "kitchen", sensor: "t-1", celsius: 21 }),
  ],
  steps: (story) =>
    story
      .ensure(kitchenReadingsRoom)
      .ensure(multiRoomMonitor)
      .send(multiRoomMonitor, emptyRoomsEvent)
      .send(multiRoomMonitor, setTwoRoomsEvent)
      .send(kitchenReadingsRoom, connectKitchenEvent)
      .send(kitchenReadingsRoom, toggleShadowRoomEvent)
      .send(kitchenReadingsRoom, RoomWithReadings.E.Disconnected())
      .send(kitchenReadingsRoom, connectKitchenEvent),
});
