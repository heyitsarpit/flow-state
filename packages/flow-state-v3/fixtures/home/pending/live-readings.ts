// @effect-diagnostics unstableApiUsage:off -- mirrors home/app.ts HttpClient setup
import {
  Cause,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Result,
  Schema,
  Stream,
} from "effect";
import { FetchHttpClient } from "effect/http";
import {
  actorRef,
  app,
  definition,
  Feed,
  Flow,
  machine,
  runtimeSetup,
  stream,
} from "../../../src/index.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { SensorsFake, ThermostatFake } from "../server/layer.ts";
import { SensorsHttp } from "../adapters/sensors.ts";
import { ThermostatHttp } from "../adapters/thermostat.ts";
import { HouseMachine } from "../machines/house.ts";
import { Sensor as SensorTrait } from "../machines/sensor.ts";

/**
 * Sensor reading item delivered by the home hub stream.
 */
export const LiveReading = Schema.Struct({
  seq: Schema.Number,
  room: Schema.String,
  sensor: Schema.String,
  celsius: Schema.Number,
});

/**
 * Stream disconnect failure raised by the home readings port.
 */
export class ReadingsDown extends Schema.TaggedError<ReadingsDown>()("ReadingsDown", {
  why: Schema.String,
}) {}

/**
 * Home live readings stream and catch-up port.
 */
export class LiveReadingsApi extends Context.Service<
  LiveReadingsApi,
  {
    readonly open: (input: {
      readonly room: string;
      readonly from: Option.Option<number>;
    }) => Stream.Stream<typeof LiveReading.Type | Feed.Signal<number>, ReadingsDown>;
    readonly catchUp: (input: {
      readonly room: string;
      readonly from: Option.Option<number>;
      readonly next: Option.Option<string>;
    }) => Effect.Effect<Feed.CatchUpResult<typeof LiveReading.Type, number>, ReadingsDown>;
  }
>()("flow-state-v3/fixtures/home/LiveReadingsApi") {}

const decodeReading = Schema.decodeUnknownResult(Schema.fromJsonString(LiveReading));

/**
 * Live adapter over EventSource for `LiveReadingsApi`.
 */
export const LiveReadingsLive = (baseUrl: string) =>
  Layer.succeed(LiveReadingsApi, {
    open: ({ room, from }) =>
      Feed.callback<typeof LiveReading.Type | Feed.Signal<number>, ReadingsDown>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            let active = true;

            const qs = Option.match(from, {
              onNone: () => "",
              onSome: (seq) => `?since=${String(seq)}`,
            });

            const es = new EventSource(`${baseUrl}/rooms/${room}/readings${qs}`);

            es.onopen = () => {
              if (active) Queue.offerUnsafe(queue, Feed.live({ proof: "ok" }));
            };

            es.onmessage = (ev) => {
              if (!active) return;

              const decoded = decodeReading(String(ev.data));

              if (Result.isSuccess(decoded)) Queue.offerUnsafe(queue, decoded.success);
            };

            es.onerror = () => {
              if (!active) return;

              active = false;
              es.close();
              Queue.failCauseUnsafe(queue, Cause.fail(new ReadingsDown({ why: "socket-error" })));
            };

            return es;
          }),
          (es) => Effect.sync(() => es.close()),
        ),
      ),
    catchUp: ({ room, from }) =>
      Effect.succeed(
        Feed.done({
          items: [],
          proof: `${room}:${String(Option.getOrElse(from, () => 0))}`,
          through: Option.getOrElse(from, () => 0),
        }),
      ),
  });

/**
 * Room live readings stream supporting reconnect, idle detection (`Silent`), and paged `catchUp`.
 */
export const liveReadings = stream({
  id: "Home/liveReadings",
  input: { room: Schema.String },
  output: LiveReading,
  key: ["room"],
  services: [LiveReadingsApi],
  delivers: "every",
  position: "seq",
  reconnect: {
    while: (err) => err.why !== "forbidden",
    schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(1), attempts: 2 },
  },
  idleTime: Duration.seconds(5),
  subscribe: (input, { from }) =>
    Stream.unwrap(
      Effect.map(LiveReadingsApi, (api) =>
        api.open({ room: input.room, from: Option.fromUndefinedOr(from) }),
      ),
    ),
  catchUp: (input, { from, next }) =>
    LiveReadingsApi.use((api) =>
      api.catchUp({
        room: input.room,
        from: Option.fromUndefinedOr(from),
        next: Option.fromUndefinedOr(next),
      }),
    ),
});

const SensorMeta = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["temperature", "motion"]),
});

/**
 * Room definition extended with `liveReadings` stream, second shadow binding for `DuplicateSession`, and 256+ `.each` room/sensor capacity.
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
    AddSensor: SensorMeta.fields,
    RemoveSensor: { id: Schema.String },
    ToggleShadowStream: {},
  },
  internalEvents: {
    ReadingArrived: { reading: LiveReading },
    GapReported: { kind: Schema.String },
    StreamFailure: { kind: Schema.String },
  },
  memory: {
    room: Flow.input(Schema.String),
    sensors: Flow.initial(Schema.Array(SensorMeta), []),
    readings: Flow.initial(Schema.Array(LiveReading), []),
    lastCelsius: Flow.initial(Schema.Number, 19),
    gapCount: Flow.initial(Schema.Number, 0),
    streamFailure: Flow.initial(Schema.String, ""),
    shadowActive: Flow.initial(Schema.Boolean, false),
  },
  operations: ({ E }) => ({
    liveReadings: liveReadings.outcomes({
      fills: "readings",
      value: E.ReadingArrived.from((r) => ({ reading: r })),
      missed: {
        Unproven: E.GapReported.from(() => ({ kind: "Unproven" })),
        Lost: E.GapReported.from(() => ({ kind: "Lost" })),
        Reset: E.GapReported.from(() => ({ kind: "Reset" })),
      },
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
      fills: false,
      value: E.ReadingArrived.from((r) => ({ reading: r })),
      missed: {
        Unproven: E.GapReported.from(() => ({ kind: "Unproven" })),
        Lost: E.GapReported.from(() => ({ kind: "Lost" })),
        Reset: E.GapReported.from(() => ({ kind: "Reset" })),
      },
      failure: {
        ReadingsDown: E.StreamFailure.from(() => ({ kind: "audit-down" })),
        Closed: E.StreamFailure.from(() => ({ kind: "audit-closed" })),
        Silent: E.StreamFailure.from(() => ({ kind: "audit-silent" })),
        Flapping: E.StreamFailure.from(() => ({ kind: "audit-flapping" })),
        Defect: E.StreamFailure.from(() => ({ kind: "audit-defect" })),
        Interrupted: E.StreamFailure.from(() => ({ kind: "audit-interrupted" })),
      },
    }),
  }),
});

/**
 * Room machine subscribing to `liveReadings` when `ONLINE` and optional shadow `auditReadings` on demand.
 */
export const RoomWithReadingsMachine = machine(RoomWithReadings, ({ S, O }) => ({
  default: S.OFFLINE,
  states: {
    OFFLINE: { on: { Connected: S.ONLINE.IDLE } },
    ONLINE: {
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
        O.auditReadings.subscribe(({ memory }) => ({ room: memory.room }), {
          when: ({ memory }) => memory.shadowActive,
        }),
      ],
      on: { Disconnected: S.OFFLINE },
    },
  },
  on: {
    AddSensor: {
      updateMemory: ({ event, memory }) => ({
        sensors: [...memory.sensors, { id: event.id, kind: event.kind }],
      }),
    },
    RemoveSensor: {
      updateMemory: ({ event, memory }) => ({
        sensors: memory.sensors.filter((s) => s.id !== event.id),
      }),
    },
    ToggleShadowStream: { updateMemory: ({ memory }) => ({ shadowActive: !memory.shadowActive }) },
    ReadingArrived: {
      updateMemory: ({ event, memory }) => ({
        readings: [...memory.readings, event.reading],
        lastCelsius: event.reading.celsius,
      }),
    },
    GapReported: { updateMemory: ({ memory }) => ({ gapCount: memory.gapCount + 1 }) },
    StreamFailure: { updateMemory: ({ event }) => ({ streamFailure: event.kind }) },
  },
}));

/**
 * Controller subscribing one `.each` `liveReadings` stream across up to 256 rooms concurrently.
 */
export const MultiRoomMonitor = definition({
  id: "Home/MultiRoomMonitor",
  states: ["MONITORING"],
  events: { SetRooms: { rooms: Schema.Array(Schema.String) } },
  internalEvents: { Reading: { reading: LiveReading }, Fail: { why: Schema.String }, Gap: {} },
  memory: {
    rooms: Flow.initial(Schema.Array(Schema.String), []),
    received: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    liveReadings: liveReadings.outcomes({
      fills: false,
      value: E.Reading.from((r) => ({ reading: r })),
      missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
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
 * Multi-room `.each` subscriber machine testing `O(N)` placement scaling (`256` rooms) and `> 1,024` chunk bursts.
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
    Gap: {},
  },
}));

/**
 * Home app extended with live readings room and 256-room monitor machines.
 */
export const homeLiveReadingsApp = app({
  id: "home-live-readings",
  machines: {
    house: HouseMachine,
    rooms: RoomWithReadingsMachine,
    monitor: MultiRoomMonitorMachine,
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
    LiveReadingsLive("https://sensors.example"),
    layerIndexedDb(),
  ),
  scope: "home-live-readings",
  persistence: { captureMs: 0 },
});

/**
 * Kitchen room actor ref for single-room readings Scenarios.
 */
export const kitchenReadingsRoom = actorRef(RoomWithReadingsMachine, { room: "kitchen" });

/**
 * Multi-room monitor actor ref for 256-room `.each` and >1024 mailbox Scenarios.
 */
export const multiRoomMonitor = actorRef(MultiRoomMonitorMachine, "all-rooms");

/**
 * Deterministic `Fake.stream` handle for `liveReadings`.
 */
export const fakeLiveReadings = Fake.stream(liveReadings);

/**
 * Story: two independent operations on the same `(actor, contract, key)` create independent sessions and emit `DuplicateSession`.
 */
export const liveReadingsDuplicateSessionStory = Story.app(homeLiveReadingsSetup, {
  id: "home/live-readings-duplicate-session",
  fixtures: [SensorsFake, ThermostatFake, fakeLiveReadings.layer(LiveReadingsApi)],
  runRules: [],
})
  .ensure(kitchenReadingsRoom)
  .send(kitchenReadingsRoom, RoomWithReadings.E.Connected())
  .send(kitchenReadingsRoom, RoomWithReadings.E.ToggleShadowStream())
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }));

/**
 * Story: silent timeout recovers silently via `Reconnecting`, and zero-data connect-hang cycles exhaust into `failure.Silent`.
 */
export const liveReadingsSilentStory = Story.app(homeLiveReadingsSetup, {
  id: "home/live-readings-silent",
  fixtures: [SensorsFake, ThermostatFake, fakeLiveReadings.layer(LiveReadingsApi)],
  runRules: [],
})
  .ensure(kitchenReadingsRoom)
  .send(kitchenReadingsRoom, RoomWithReadings.E.Connected())
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }))
  .advance("6 seconds")
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }))
  .advance("6 seconds")
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }))
  .advance("6 seconds");
