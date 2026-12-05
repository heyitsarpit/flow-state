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
import { ChatStreamError } from "./errors.ts";

/**
 * One streamed chat message delivered with its monotonic sequence cursor.
 */
export const StreamedChatMessage = Schema.Struct({
  seq: Schema.Number,
  id: Schema.String,
  author: Schema.String,
  text: Schema.String,
});

/**
 * Thread typing/presence snapshot pushed from the chat presence channel.
 */
export const PresenceState = Schema.Struct({
  typing: Schema.Array(Schema.String),
});

const ThreadKey = Schema.Struct({ thread: Schema.String });

const MsgWire = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("msg"),
    thread: Schema.String,
    seq: Schema.Number,
    id: Schema.String,
    author: Schema.String,
    text: Schema.String,
  }),
  Schema.Struct({ op: Schema.Literal("live"), thread: Schema.String, head: Schema.Number }),
]);

const MsgCtrl = Schema.Struct({ op: Schema.Literals(["sub", "unsub"]), thread: Schema.String });
const decodeMsgWire = Schema.decodeUnknownResult(Schema.fromJsonString(MsgWire));
const encodeMsgCtrl = Schema.encodeSync(Schema.fromJsonString(MsgCtrl));
const decodePresence = Schema.decodeUnknownResult(Schema.fromJsonString(PresenceState));

/**
 * Port streaming multiplexed thread messages and catch-up pages.
 */
export class ChatMessagesStreamApi extends Context.Service<
  ChatMessagesStreamApi,
  {
    readonly subscribe: (input: {
      readonly thread: string;
      readonly from: Option.Option<number>;
    }) => Stream.Stream<typeof StreamedChatMessage.Type | Feed.Signal<number>, ChatStreamError>;
    readonly catchUp: (input: {
      readonly thread: string;
      readonly from: Option.Option<number>;
      readonly next: Option.Option<string>;
    }) => Effect.Effect<
      Feed.CatchUpResult<typeof StreamedChatMessage.Type, number>,
      ChatStreamError
    >;
  }
>()("flow-state-v3/fixtures/chat/ChatMessagesStreamApi") {}

/**
 * Port streaming latest typing presence per thread.
 */
export class PresenceStreamApi extends Context.Service<
  PresenceStreamApi,
  {
    readonly watch: (input: {
      readonly thread: string;
    }) => Stream.Stream<typeof PresenceState.Type | Feed.Signal, ChatStreamError>;
  }
>()("flow-state-v3/fixtures/chat/PresenceStreamApi") {}

/**
 * Live WebSocket multiplex (`ChatMessagesStreamApi`) + EventSource (`PresenceStreamApi`) layer pair.
 */
export const ChatStreamsLive = Layer.merge(
  Layer.effect(
    ChatMessagesStreamApi,
    Feed.multiplex<typeof ThreadKey.Type, typeof StreamedChatMessage.Type, ChatStreamError, number>(
      {
        key: ThreadKey,
        linger: 0,
        connect: ({ activeKeys, add, remove, emit, signal }) =>
          Effect.gen(function* () {
            const ws = yield* Effect.acquireRelease(
              Effect.sync(() => new WebSocket("wss://chat.example/ws")),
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

              for (const k of activeKeys()) ws.send(encodeMsgCtrl({ op: "sub", thread: k.thread }));

              emit.live({ head: 0 });
            };

            ws.onmessage = (ev) => {
              if (signal.aborted) return;

              const decoded = decodeMsgWire(String(ev.data));

              if (Result.isFailure(decoded)) return;

              const msg = decoded.success;

              if (msg.op === "live") emit.live({ head: msg.head }, { thread: msg.thread });
              else
                emit.to(
                  { thread: msg.thread },
                  { seq: msg.seq, id: msg.id, author: msg.author, text: msg.text },
                );
            };

            ws.onclose = () => {
              if (!signal.aborted)
                emit.fail(new ChatStreamError({ reason: "network", message: "ws-closed" }));
            };

            add((k) => {
              if (ws.readyState === WebSocket.OPEN)
                ws.send(encodeMsgCtrl({ op: "sub", thread: k.thread }));
            });

            remove((k) => {
              if (ws.readyState === WebSocket.OPEN)
                ws.send(encodeMsgCtrl({ op: "unsub", thread: k.thread }));
            });
          }),
      },
    ).pipe(
      Effect.map((hub) => ({
        subscribe: ({ thread }) => hub.stream({ thread }),
        catchUp: ({ from }) =>
          Effect.succeed(
            Feed.done({
              items: [],
              proof: "caught-up",
              through: Option.getOrElse(from, () => 0),
            }),
          ),
      })),
    ),
  ),
  Layer.succeed(PresenceStreamApi, {
    watch: ({ thread }) =>
      Feed.callback<typeof PresenceState.Type | Feed.Signal, ChatStreamError>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            let active = true;
            const es = new EventSource(`https://chat.example/threads/${thread}/presence`);

            es.onopen = () => {
              if (active) Queue.offerUnsafe(queue, Feed.live({ proof: "live" }));
            };

            es.onmessage = (ev) => {
              if (!active) return;

              const decoded = decodePresence(String(ev.data));

              if (Result.isSuccess(decoded)) Queue.offerUnsafe(queue, decoded.success);
            };

            es.onerror = () => {
              if (!active) return;

              active = false;
              es.close();
              Queue.failCauseUnsafe(
                queue,
                Cause.fail(new ChatStreamError({ reason: "network", message: "sse-lost" })),
              );
            };

            return es;
          }),
          (es) => Effect.sync(() => es.close()),
        ),
      ),
  }),
);

/**
 * Positioned `"every"` stream of thread messages with catch-up, reconnect schedule, and idle detection.
 */
export const chatMessagesStream = stream({
  id: "Chat/messages",
  input: { thread: Schema.String },
  output: StreamedChatMessage,
  key: ["thread"],
  services: [ChatMessagesStreamApi],
  delivers: "every",
  position: "seq",
  subscribe: (input, { from }) =>
    Stream.unwrap(
      Effect.map(ChatMessagesStreamApi, (api) =>
        api.subscribe({ thread: input.thread, from: Option.fromUndefinedOr(from) }),
      ),
    ),
  catchUp: (input, { from, next }) =>
    ChatMessagesStreamApi.use((api) =>
      api.catchUp({
        thread: input.thread,
        from: Option.fromUndefinedOr(from),
        next: Option.fromUndefinedOr(next),
      }),
    ),
  reconnect: {
    while: (err) => err.reason !== "ai-error",
    schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(2), attempts: 2 },
  },
  idleTime: Duration.seconds(10),
});

/**
 * Latest-value typing presence stream per thread.
 */
export const chatPresenceStream = stream({
  id: "Chat/presence",
  input: { thread: Schema.String },
  output: PresenceState,
  key: ["thread"],
  services: [PresenceStreamApi],
  delivers: "latest",
  subscribe: (input) => Stream.unwrap(Effect.map(PresenceStreamApi, (api) => api.watch(input))),
});
