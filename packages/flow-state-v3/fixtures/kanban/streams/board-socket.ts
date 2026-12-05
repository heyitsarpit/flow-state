import { Context, Duration, Effect, Layer, Result, Schema, Stream } from "effect";
import { Feed, stream } from "../../../src/index.ts";

/**
 * Key schema identifying a subscribed board on the shared WebSocket hub.
 */
export const BoardKey = Schema.Struct({ board: Schema.String });

/**
 * Board stream item pushed when another user or server changes a board.
 */
export const BoardEvent = Schema.Struct({
  seq: Schema.Number,
  cardId: Schema.String,
  column: Schema.String,
});

const BoardWire = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("event"),
    board: Schema.String,
    seq: Schema.Number,
    cardId: Schema.String,
    column: Schema.String,
  }),
  Schema.Struct({ op: Schema.Literal("sub-ack"), board: Schema.String, head: Schema.Number }),
]);

const BoardControl = Schema.Struct({ op: Schema.Literals(["sub", "unsub"]), board: Schema.String });

/**
 * Shared WebSocket disconnect error.
 */
export class BoardSocketLost extends Schema.TaggedError<BoardSocketLost>()("BoardSocketLost", {
  code: Schema.Number,
}) {}

/**
 * Multiplexed WebSocket service shared across every active board inside one Runtime.
 */
export class BoardSocket extends Context.Service<
  BoardSocket,
  Feed.MultiplexHub<typeof BoardKey.Type, typeof BoardEvent.Type, BoardSocketLost, number>
>()("flow-state-v3/fixtures/kanban/BoardSocket") {}

const encodeControl = Schema.encodeSync(Schema.fromJsonString(BoardControl));
const decodeWire = Schema.decodeUnknownResult(Schema.fromJsonString(BoardWire));

/**
 * Per-Runtime scoped `Feed.multiplex` Layer (`linger: 0` default) multiplexing all open boards over one WebSocket.
 */
export const BoardSocketLive = (wsUrl: string) =>
  Layer.effect(
    BoardSocket,
    Feed.multiplex({
      key: BoardKey,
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

            for (const key of activeKeys()) ws.send(encodeControl({ op: "sub", board: key.board }));

            emit.live({ head: 0 });
          };

          ws.onmessage = (ev) => {
            if (signal.aborted) return;

            const decoded = decodeWire(String(ev.data));

            if (Result.isFailure(decoded)) return;

            const msg = decoded.success;

            if (msg.op === "sub-ack") emit.live({ head: msg.head }, { board: msg.board });
            else
              emit.to(
                { board: msg.board },
                { seq: msg.seq, cardId: msg.cardId, column: msg.column },
              );
          };

          ws.onclose = (ev) => {
            if (!signal.aborted) emit.fail(new BoardSocketLost({ code: ev.code }));
          };

          add((key) => {
            if (ws.readyState === WebSocket.OPEN)
              ws.send(encodeControl({ op: "sub", board: key.board }));
          });

          remove((key) => {
            if (ws.readyState === WebSocket.OPEN)
              ws.send(encodeControl({ op: "unsub", board: key.board }));
          });
        }),
    }),
  );

/**
 * Positioned `"every"` stream of per-board events routed through the shared `BoardSocket` hub.
 */
export const boardEvents = stream({
  id: "Kanban/boardEvents",
  input: { board: Schema.String },
  output: BoardEvent,
  key: ["board"],
  services: [BoardSocket],
  delivers: "every",
  position: "seq",
  subscribe: (input) =>
    Stream.service(BoardSocket).pipe(Stream.flatMap((hub) => hub.stream({ board: input.board }))),
  catchUp: (_input, { from }) =>
    Effect.succeed(
      Feed.done({ items: [], proof: `catchup:${String(from ?? 0)}`, through: from ?? 0 }),
    ),
  reconnect: {
    while: (e) => e.code !== 4403,
    schedule: { base: Duration.millis(150), factor: 2, max: Duration.seconds(2), attempts: 2 },
  },
  idleTime: Duration.seconds(20),
});
