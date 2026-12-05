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
import { Feed, stream } from "../../../src/index.ts";

/**
 * Latest room telemetry reading emitted over the multiplexed room socket.
 */
export const LiveReading = Schema.Struct({
  room: Schema.String,
  sensor: Schema.String,
  celsius: Schema.Number,
});

/**
 * Sequenced room alert item delivered by the companion `"every"` alerts feed.
 */
export const RoomAlert = Schema.Struct({
  seq: Schema.Number,
  room: Schema.String,
  level: Schema.Literals(["warn", "critical"]),
  message: Schema.String,
});

/**
 * Key schema identifying a subscribed room on `HomeReadingsSocket`.
 */
export const HomeRoomKey = Schema.Struct({ room: Schema.String });

const HomeWire = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("reading"),
    room: Schema.String,
    sensor: Schema.String,
    celsius: Schema.Number,
  }),
  Schema.Struct({ op: Schema.Literal("live"), room: Schema.String, proof: Schema.String }),
]);

const HomeControl = Schema.Struct({ op: Schema.Literals(["sub", "unsub"]), room: Schema.String });

/**
 * Transport failure raised by the home readings socket or alerts feed.
 */
export class ReadingsDown extends Schema.TaggedError<ReadingsDown>()("ReadingsDown", {
  why: Schema.String,
}) {}

/**
 * Multiplexed WebSocket hub sharing one socket across all active home rooms for latest telemetry.
 */
export class HomeReadingsSocket extends Context.Service<
  HomeReadingsSocket,
  Feed.MultiplexHub<typeof HomeRoomKey.Type, typeof LiveReading.Type, ReadingsDown>
>()("flow-state-v3/fixtures/home/HomeReadingsSocket") {}

/**
 * Alerts feed and catch-up port providing `"every"` sequenced events with `Feed.live` proof and `missed` recovery.
 */
export class RoomAlertsApi extends Context.Service<
  RoomAlertsApi,
  {
    readonly open: (input: {
      readonly room: string;
      readonly from: Option.Option<number>;
    }) => Stream.Stream<typeof RoomAlert.Type | Feed.Signal<number>, ReadingsDown>;
    readonly catchUp: (input: {
      readonly room: string;
      readonly from: Option.Option<number>;
      readonly next: Option.Option<string>;
    }) => Effect.Effect<Feed.CatchUpResult<typeof RoomAlert.Type, number>, ReadingsDown>;
  }
>()("flow-state-v3/fixtures/home/RoomAlertsApi") {}

const encodeHomeControl = Schema.encodeSync(Schema.fromJsonString(HomeControl));
const decodeHomeWire = Schema.decodeUnknownResult(Schema.fromJsonString(HomeWire));
const decodeAlert = Schema.decodeUnknownResult(Schema.fromJsonString(RoomAlert));

const decodeAlertPage = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Struct({
      items: Schema.Array(RoomAlert),
      next: Schema.optionalKey(Schema.String),
      through: Schema.optionalKey(Schema.Number),
      proof: Schema.optionalKey(Schema.String),
    }),
  ),
);

/**
 * Per-Runtime scoped `Feed.multiplex` hub sharing one WebSocket connection across every room.
 */
export const HomeReadingsSocketLive = (wsUrl: string) =>
  Layer.effect(
    HomeReadingsSocket,
    Feed.multiplex({
      key: HomeRoomKey,
      linger: 0,
      connect: ({ activeKeys, add, remove, emit, signal }) =>
        Effect.gen(function* () {
          const ws = yield* Effect.acquireRelease(
            Effect.sync(() => new WebSocket(wsUrl)),
            (sock) =>
              Effect.sync(() => {
                sock.onopen = null;
                sock.onmessage = null;
                sock.onclose = null;
                sock.close(1000);
              }),
          );

          ws.onopen = () => {
            if (signal.aborted) return;

            for (const key of activeKeys())
              ws.send(encodeHomeControl({ op: "sub", room: key.room }));

            emit.live({ proof: "connected" });
          };

          ws.onmessage = (ev) => {
            if (signal.aborted) return;

            const decoded = decodeHomeWire(String(ev.data));

            if (Result.isFailure(decoded)) return;

            const msg = decoded.success;

            if (msg.op === "live") emit.live({ proof: msg.proof }, { room: msg.room });
            else
              emit.to(
                { room: msg.room },
                { room: msg.room, sensor: msg.sensor, celsius: msg.celsius },
              );
          };

          ws.onclose = (ev) => {
            if (!signal.aborted) emit.fail(new ReadingsDown({ why: `ws:${String(ev.code)}` }));
          };

          add((key) => {
            if (ws.readyState === WebSocket.OPEN)
              ws.send(encodeHomeControl({ op: "sub", room: key.room }));
          });

          remove((key) => {
            if (ws.readyState === WebSocket.OPEN)
              ws.send(encodeHomeControl({ op: "unsub", room: key.room }));
          });
        }),
    }),
  );

/**
 * Live EventSource and HTTP paged catch-up adapter for `RoomAlertsApi`.
 */
export const RoomAlertsLive = (baseUrl: string) =>
  Layer.succeed(RoomAlertsApi, {
    open: ({ room, from }) =>
      Feed.callback<typeof RoomAlert.Type | Feed.Signal<number>, ReadingsDown>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            let active = true;
            let lastSeq = Option.getOrElse(from, () => 0);

            const es = new EventSource(`${baseUrl}/rooms/${room}/alerts?since=${String(lastSeq)}`);

            es.onopen = () => {
              if (active) Queue.offerUnsafe(queue, Feed.live({ head: lastSeq }));
            };

            es.onmessage = (ev) => {
              if (!active) return;

              const decoded = decodeAlert(String(ev.data));

              if (Result.isSuccess(decoded)) {
                lastSeq = decoded.success.seq;
                Queue.offerUnsafe(queue, decoded.success);
              }
            };

            es.onerror = () => {
              if (!active) return;

              active = false;
              es.close();
              Queue.failCauseUnsafe(queue, Cause.fail(new ReadingsDown({ why: "sse-lost" })));
            };

            return es;
          }),
          (es) => Effect.sync(() => es.close()),
        ),
      ),
    catchUp: ({ room, from, next }) =>
      Effect.scoped(
        Effect.gen(function* () {
          const signal = yield* Effect.abortSignal;
          const qs = new URLSearchParams();

          if (Option.isSome(from)) qs.set("since", String(from.value));

          if (Option.isSome(next)) qs.set("cursor", next.value);

          // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: fetches paged room alert catch-up history with AbortSignal
          const res = yield* Effect.tryPromise({
            try: () =>
              fetch(`${baseUrl}/rooms/${room}/alerts/catchup?${qs.toString()}`, { signal }),
            catch: (error) => new ReadingsDown({ why: `catchup-network:${String(error)}` }),
          });

          if (res.status === 410) return Feed.gone({ reason: "compacted" });

          if (!res.ok) return yield* new ReadingsDown({ why: `http:${String(res.status)}` });

          // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: reads catch-up response body after status validation
          const raw = yield* Effect.tryPromise({
            try: () => res.text(),
            catch: (error) => new ReadingsDown({ why: `catchup-body:${String(error)}` }),
          });

          const parsed = decodeAlertPage(raw);

          if (Result.isFailure(parsed)) return yield* Effect.die(parsed.failure);

          const body = parsed.success;

          return body.next !== undefined
            ? Feed.more({ items: body.items, next: body.next, through: body.through })
            : Feed.done({ items: body.items, proof: body.proof ?? "ok", through: body.through });
        }),
      ),
  });

/**
 * Latest-value live room readings stream multiplexed over `HomeReadingsSocket`.
 */
export const liveReadings = stream({
  id: "Home/liveReadings",
  input: { room: Schema.String },
  output: LiveReading,
  key: ["room"],
  services: [HomeReadingsSocket],
  delivers: "latest",
  subscribe: (input) =>
    Stream.service(HomeReadingsSocket).pipe(
      Stream.flatMap((hub) => hub.stream({ room: input.room })),
    ),
  reconnect: {
    while: (err) => err.why !== "forbidden",
    schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(1), attempts: 2 },
  },
  idleTime: Duration.seconds(5),
});

/**
 * Positioned `"every"` room alerts stream exercising `Feed.live` proof headers and `missed` transitions.
 */
export const roomAlerts = stream({
  id: "Home/roomAlerts",
  input: { room: Schema.String },
  output: RoomAlert,
  key: ["room"],
  services: [RoomAlertsApi],
  delivers: "every",
  position: "seq",
  subscribe: (input, { from }) =>
    Stream.unwrap(
      Effect.map(RoomAlertsApi, (api) =>
        api.open({ room: input.room, from: Option.fromUndefinedOr(from) }),
      ),
    ),
  catchUp: (input, { from, next }) =>
    RoomAlertsApi.use((api) =>
      api.catchUp({
        room: input.room,
        from: Option.fromUndefinedOr(from),
        next: Option.fromUndefinedOr(next),
      }),
    ),
  reconnect: {
    while: (err) => err.why !== "forbidden",
    schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(1), attempts: 2 },
  },
  idleTime: Duration.seconds(5),
});
