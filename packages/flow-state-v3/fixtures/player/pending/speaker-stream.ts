// @effect-diagnostics unstableApiUsage:off -- matches player/app.ts HttpClient composition
import { Cause, Context, Duration, Effect, Layer, Queue, Result, Schema, Stream } from "effect";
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
import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { SpeakerFake } from "../server/layer.ts";
import { Speaker as SpeakerServer } from "../server/speaker.ts";
import { SpeakerHttp } from "../adapters/speaker.ts";
import { musicHome } from "../app.ts";

/**
 * Current state pushed from a speaker device.
 */
export const SpeakerSnapshot = Schema.Struct({
  trackId: Schema.String,
  playing: Schema.Boolean,
  volume: Schema.Number,
});

/**
 * Transport failure from the speaker state stream.
 */
export class SpeakerLost extends Schema.TaggedError<SpeakerLost>()("SpeakerLost", {}) {}

/**
 * Streaming port emitting latest speaker device state per room.
 */
export class SpeakerStreamApi extends Context.Service<
  SpeakerStreamApi,
  {
    readonly watch: (input: {
      readonly room: string;
    }) => Stream.Stream<typeof SpeakerSnapshot.Type | Feed.Signal, SpeakerLost>;
  }
>()("flow-state-v3/fixtures/player/SpeakerStreamApi") {}

const decodeSpeakerState = Schema.decodeUnknownResult(Schema.fromJsonString(SpeakerSnapshot));

/**
 * Live `Feed.callback` speaker stream adapter using `EventSource` per room.
 */
export const SpeakerStreamLive = (baseUrl: string) =>
  Layer.succeed(SpeakerStreamApi, {
    watch: ({ room }) =>
      Feed.callback<typeof SpeakerSnapshot.Type | Feed.Signal, SpeakerLost>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            let active = true;
            const es = new EventSource(`${baseUrl}/speakers/${room}/state`);

            es.onopen = () => {
              if (active) Queue.offerUnsafe(queue, Feed.live({ proof: "ok" }));
            };

            es.onmessage = (ev) => {
              if (!active) return;

              const decoded = decodeSpeakerState(String(ev.data));

              if (Result.isSuccess(decoded)) Queue.offerUnsafe(queue, decoded.success);
            };

            es.onerror = () => {
              if (!active) return;

              active = false;
              es.close();
              Queue.failCauseUnsafe(queue, Cause.fail(new SpeakerLost()));
            };

            return es;
          }),
          (es) => Effect.sync(() => es.close()),
        ),
      ),
  });

/**
 * Latest-value speaker stream keyed by `room`.
 */
export const speakerState = stream({
  id: "Music/speakerState",
  input: { room: Schema.String },
  output: SpeakerSnapshot,
  key: ["room"],
  services: [SpeakerStreamApi],
  delivers: "latest",
  reconnect: {
    schedule: { base: Duration.millis(200), factor: 2, max: Duration.seconds(2), attempts: 2 },
  },
  idleTime: Duration.seconds(10),
  subscribe: (input) => Stream.unwrap(Effect.map(SpeakerStreamApi, (api) => api.watch(input))),
});

/**
 * Shared room speaker controller tracking speaker playback state via `speakerState`.
 */
export const Speaker = definition({
  id: "Music/Speaker",
  states: ["ACTIVE", "MUTED"],
  events: { Mute: {}, Unmute: {} },
  internalEvents: {
    StateUpdated: { trackId: Schema.String, playing: Schema.Boolean, volume: Schema.Number },
    StreamLost: {},
  },
  memory: {
    room: Flow.input(Schema.String),
    currentTrack: Flow.initial(Schema.String, ""),
    volume: Flow.initial(Schema.Number, 50),
    updatesDelivered: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    speakerState: speakerState.outcomes({
      value: E.StateUpdated.from((v) => ({
        trackId: v.trackId,
        playing: v.playing,
        volume: v.volume,
      })),
      failure: {
        SpeakerLost: E.StreamLost,
        Closed: E.StreamLost,
        Silent: E.StreamLost,
        Flapping: E.StreamLost,
        Defect: E.StreamLost,
        Interrupted: E.StreamLost,
      },
    }),
  }),
});

/**
 * Speaker machine holding two placements (`ACTIVE` + `MUTED` sub-path check via unplace on `MUTED`) or shared key.
 */
export const SpeakerMachine = machine(Speaker, ({ S }) => ({
  default: S.ACTIVE,
  states: {
    ACTIVE: {
      activities: [Speaker.O.speakerState.subscribe(({ memory }) => ({ room: memory.room }))],
      on: { Mute: S.MUTED },
    },
    MUTED: {
      on: { Unmute: S.ACTIVE },
    },
  },
  on: {
    StateUpdated: {
      updateMemory: ({ event, memory }) => ({
        currentTrack: event.trackId,
        volume: event.volume,
        updatesDelivered: memory.updatesDelivered + 1,
      }),
    },
    StreamLost: {},
  },
}));

/**
 * Secondary room controller subscribing to the same `speakerState` contract to verify intra-app operation sharing or intra-actor multiple placements.
 */
export const SpeakerMonitor = definition({
  id: "Music/SpeakerMonitor",
  states: ["WATCHING"],
  events: { ToggleSecondHolder: {} },
  internalEvents: {
    Seen: { trackId: Schema.String, volume: Schema.Number },
  },
  memory: {
    room: Flow.input(Schema.String),
    dualHold: Flow.initial(Schema.Boolean, true),
    seenCount: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    speakerState: speakerState.outcomes({
      value: E.Seen.from((v) => ({ trackId: v.trackId, volume: v.volume })),
      failure: {
        SpeakerLost: Flow.ignore,
        Closed: Flow.ignore,
        Silent: Flow.ignore,
        Flapping: Flow.ignore,
        Defect: Flow.ignore,
        Interrupted: Flow.ignore,
      },
    }),
  }),
});

/**
 * Machine mounting two active placements of `O.speakerState.subscribe` when `dualHold` is true.
 */
export const SpeakerMonitorMachine = machine(SpeakerMonitor, ({ S, O }) => ({
  default: S.WATCHING,
  states: {
    WATCHING: {
      activities: [
        O.speakerState.subscribe(({ memory }) => ({ room: memory.room })),
        O.speakerState.subscribe(({ memory }) => ({ room: memory.room }), {
          when: ({ memory }) => memory.dualHold,
        }),
      ],
    },
  },
  on: {
    ToggleSecondHolder: { updateMemory: ({ memory }) => ({ dualHold: !memory.dualHold }) },
    Seen: { updateMemory: ({ memory }) => ({ seenCount: memory.seenCount + 1 }) },
  },
}));

/**
 * Music app extended with `SpeakerMachine` and `SpeakerMonitorMachine` under the music app id.
 */
export const musicWithSpeakerApp = app({
  id: "music",
  machines: {
    ...musicHome.machines,
    speaker: SpeakerMachine,
    monitor: SpeakerMonitorMachine,
  },
});

/**
 * Runtime setup for the speaker-stream music app.
 */
export const musicWithSpeakerSetup = runtimeSetup({
  app: musicWithSpeakerApp,
  services: Layer.merge(
    SpeakerHttp("https://speaker.example").pipe(Layer.provide(FetchHttpClient.layer)),
    SpeakerStreamLive("https://speaker.example"),
  ),
});

/**
 * Lounge speaker actor ref.
 */
export const loungeSpeaker = actorRef(SpeakerMachine, { room: "lounge" });

/**
 * Lounge speaker monitor actor ref exercising shared-holder refcounting.
 */
export const loungeSpeakerMonitor = actorRef(SpeakerMonitorMachine, { room: "lounge" });

/**
 * Deterministic `Fake.stream` handle for `speakerState`.
 */
export const fakeSpeakerState = Fake.stream(speakerState);

/**
 * Story: two placements of the same `(actor, operation, key)` receive ONE delivery per chunk and survive dropping one holder (`2 -> 1`), plus disconnect `drop.at`.
 */
export const speakerSharedDeliveryStory = Story.app(musicWithSpeakerSetup, {
  id: "player/speaker-shared-delivery",
  fixtures: [SpeakerFake, fakeSpeakerState.layer(SpeakerStreamApi)],
  runRules,
})
  .ensure(loungeSpeakerMonitor)
  .world(fakeSpeakerState.live({ room: "lounge" }, { proof: "s1" }))
  .world(fakeSpeakerState.emit({ room: "lounge" }, { trackId: "t1", playing: true, volume: 40 }))
  .send(loungeSpeakerMonitor, SpeakerMonitor.E.ToggleSecondHolder())
  .world(fakeSpeakerState.emit({ room: "lounge" }, { trackId: "t2", playing: true, volume: 65 }))
  .advance("400 millis")
  .world(fakeSpeakerState.down({ room: "lounge" }))
  .checkpoint("dropped");

/**
 * Story of wrong ending: unplaced stream refusing abort via `ignoreAbort` holds `ReleaseOverdue` past `5s` until `close` settles release.
 */
export const speakerReleaseOverdueStory = Story.app(musicWithSpeakerSetup, {
  id: "player/speaker-release-overdue",
  fixtures: [SpeakerFake, fakeSpeakerState.layer(SpeakerStreamApi)],
  runRules,
})
  .ensure(loungeSpeaker)
  .world(fakeSpeakerState.ignoreAbort({ room: "lounge" }))
  .world(fakeSpeakerState.live({ room: "lounge" }, { proof: "s1" }))
  .send(loungeSpeaker, Speaker.E.Mute())
  .advance("6 seconds")
  .checkpoint("overdue")
  .world(fakeSpeakerState.close({ room: "lounge" }))
  .checkpoint("settled");

/**
 * Story: unplaced `ignoreAbort` stream keeps `ReleaseOverdue` live past `disposalBound` and reports it when disposal waits.
 */
export const speakerIgnoreAbortDisposeStory = Story.app(musicWithSpeakerSetup, {
  id: "player/speaker-ignore-abort",
  fixtures: [SpeakerFake, fakeSpeakerState.layer(SpeakerStreamApi)],
  runRules,
})
  .ensure(loungeSpeaker)
  .world(fakeSpeakerState.ignoreAbort({ room: "lounge" }))
  .world(fakeSpeakerState.live({ room: "lounge" }, { proof: "s1" }))
  .send(loungeSpeaker, Speaker.E.Mute())
  .advance("6 seconds")
  .checkpoint("still-overdue")
  .disposeRuntime()
  .checkpoint("disposed")
  .world(fakeSpeakerState.close({ room: "lounge" }))
  .checkpoint("settled");

/**
 * Sample event muting the lounge speaker.
 */
export const muteSpeakerEvent = Speaker.E.Mute();

/**
 * Sample event unmuting the lounge speaker.
 */
export const unmuteSpeakerEvent = Speaker.E.Unmute();

/**
 * Sample event toggling the second monitor holder.
 */
export const toggleDualMonitorEvent = SpeakerMonitor.E.ToggleSecondHolder();

/**
 * Generated sample seed for `speakerState` shared-holder and disconnect scenarios.
 */
export const speakerStreamSamples = samplesOf({
  id: "player-speaker",
  story: Story.app(musicWithSpeakerSetup, {
    id: "player-speaker/samples",
    fixtures: [SpeakerFake, fakeSpeakerState.layer(SpeakerStreamApi)],
    runRules,
  }),
  names: {
    setup: "musicWithSpeakerSetup",
    fixtures: ["SpeakerFake", "fakeSpeakerState.layer(SpeakerStreamApi)"],
  },
  actors: { loungeSpeaker, loungeSpeakerMonitor },
  servers: { Speaker: SpeakerServer },
  failures: [
    SpeakerServer.block({ trackId: "t1" }),
    fakeSpeakerState.down({ room: "lounge" }),
    fakeSpeakerState.fail({ room: "lounge" }, new SpeakerLost()),
  ],
  landedFailures: [],
  values: { muteSpeakerEvent, unmuteSpeakerEvent, toggleDualMonitorEvent },
  controls: [
    fakeSpeakerState.live({ room: "lounge" }, { proof: "s1" }),
    fakeSpeakerState.emit({ room: "lounge" }, { trackId: "t1", playing: true, volume: 40 }),
  ],
  steps: (story) =>
    story
      .ensure(loungeSpeaker)
      .ensure(loungeSpeakerMonitor)
      .send(loungeSpeaker, muteSpeakerEvent)
      .send(loungeSpeaker, unmuteSpeakerEvent)
      .send(loungeSpeakerMonitor, toggleDualMonitorEvent),
});
