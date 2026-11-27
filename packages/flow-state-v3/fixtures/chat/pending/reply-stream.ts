import { Cause, Context, Effect, Layer, Queue, Result, Schema, Stream } from "effect";
import { Feed, stream } from "../../../src/index.ts";
import { ChatStreamError } from "./errors.ts";

/**
 * Normalized reply stream chunk converted from Vercel AI SDK `UIMessageChunk`.
 */
export const ReplyChunk = Schema.Union([
  Schema.Struct({ seq: Schema.Number, kind: Schema.Literal("text-delta"), delta: Schema.String }),
  Schema.Struct({ seq: Schema.Number, kind: Schema.Literal("tool-call"), toolName: Schema.String }),
  Schema.Struct({ seq: Schema.Number, kind: Schema.Literal("tool-result"), output: Schema.String }),
  Schema.Struct({ seq: Schema.Number, kind: Schema.Literal("finish"), reason: Schema.String }),
]);

/**
 * Port streaming an AI assistant reply keyed by `(thread, runId)`.
 */
export class ReplyStreamApi extends Context.Service<
  ReplyStreamApi,
  {
    readonly streamReply: (input: {
      readonly thread: string;
      readonly runId: string;
      readonly prompt: string;
    }) => Stream.Stream<typeof ReplyChunk.Type | Feed.Signal<number>, ChatStreamError>;
  }
>()("flow-state-v3/fixtures/chat/ReplyStreamApi") {}

const UiChunkWire = Schema.Union([
  Schema.Struct({ type: Schema.Literal("text-delta"), delta: Schema.String }),
  Schema.Struct({ type: Schema.Literal("tool-input-available"), toolName: Schema.String }),
  Schema.Struct({ type: Schema.Literal("tool-output-available"), output: Schema.String }),
  Schema.Struct({ type: Schema.Literal("finish"), finishReason: Schema.String }),
  Schema.Struct({ type: Schema.Literal("error"), errorText: Schema.String }),
]);

const decodeUiChunk = Schema.decodeUnknownResult(Schema.fromJsonString(UiChunkWire));

const mapUiChunk = (ev: typeof UiChunkWire.Type, seq: number) => {
  if (ev.type === "text-delta") return { seq, kind: "text-delta" as const, delta: ev.delta };

  if (ev.type === "tool-input-available")
    return { seq, kind: "tool-call" as const, toolName: ev.toolName };

  if (ev.type === "tool-output-available")
    return { seq, kind: "tool-result" as const, output: ev.output };

  return { seq, kind: "finish" as const, reason: ev.type === "finish" ? ev.finishReason : "error" };
};

const emitUiSseBlock = (
  block: string,
  queue: Queue.Queue<typeof ReplyChunk.Type | Feed.Signal<number>, ChatStreamError | Cause.Done>,
  seqState: { count: number },
) => {
  const dataLines: Array<string> = [];

  for (const line of block.split("\n")) {
    if (line.startsWith("data: ")) dataLines.push(line.slice(6));
    else if (line.startsWith("data:")) dataLines.push(line.slice(5));
  }

  if (dataLines.length === 0) return true;

  const payload = dataLines.join("\n").trim();

  if (payload === "[DONE]" || payload === "") return true;

  const decoded = decodeUiChunk(payload);

  if (Result.isFailure(decoded)) {
    Queue.failCauseUnsafe(queue, Cause.die(decoded.failure));

    return false;
  }

  const ev = decoded.success;

  if (ev.type === "error") {
    Queue.failCauseUnsafe(
      queue,
      Cause.fail(new ChatStreamError({ reason: "ai-error", message: ev.errorText })),
    );

    return false;
  }

  seqState.count += 1;
  Queue.offerUnsafe(queue, mapUiChunk(ev, seqState.count));

  return true;
};

const drainUiSseBody = async (
  body: ReadableStream<Uint8Array>,
  queue: Queue.Queue<typeof ReplyChunk.Type | Feed.Signal<number>, ChatStreamError | Cause.Done>,
) => {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const seqState = { count: 0 };
  let buffer = "";

  while (true) {
    const next = await reader.read();

    if (next.done) break;

    buffer += decoder.decode(next.value, { stream: true }).replaceAll("\r\n", "\n");
    let boundary = buffer.indexOf("\n\n");

    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);

      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");

      if (!emitUiSseBlock(block, queue, seqState)) return;
    }
  }

  const tail = buffer + decoder.decode().replaceAll("\r\n", "\n");

  if (tail.trim() !== "" && !emitUiSseBlock(tail, queue, seqState)) return;

  Queue.endUnsafe(queue);
};

/**
 * Parses Vercel AI SDK `data: <json>\n\n` SSE frames over HTTP `ReadableStream` using `Effect.abortSignal`.
 */
export const ReplyStreamHttpLive = (baseUrl: string) =>
  Layer.succeed(ReplyStreamApi, {
    streamReply: ({ thread, runId, prompt }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const signal = yield* Effect.abortSignal;

          // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps Web fetch + AbortSignal for AI SSE HTTP stream
          const res = yield* Effect.tryPromise({
            try: () =>
              fetch(`${baseUrl}/threads/${thread}/reply`, {
                method: "POST",
                body: prompt,
                signal,
              }),
            catch: (error) =>
              new ChatStreamError({
                reason: "network",
                message: error instanceof Error ? error.message : String(error),
              }),
          });

          if (!res.ok || res.body === null) {
            return yield* new ChatStreamError({
              reason: "ai-error",
              message: `HTTP ${String(res.status)}`,
            });
          }

          const body = res.body;

          const chunks = Feed.callback<
            typeof ReplyChunk.Type | Feed.Signal<number>,
            ChatStreamError
          >((queue) =>
            Effect.forkScoped(
              // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: pumps Web ReadableStream<Uint8Array> SSE lines into Effect Queue
              Effect.tryPromise({
                try: () => drainUiSseBody(body, queue),
                catch: (error) =>
                  new ChatStreamError({
                    reason: "network",
                    message: error instanceof Error ? error.message : String(error),
                  }),
              }).pipe(
                Effect.catch((err) =>
                  Effect.sync(() => Queue.failCauseUnsafe(queue, Cause.fail(err))),
                ),
              ),
            ),
          );

          return Stream.concat(Stream.succeed(Feed.live({ proof: runId })), chunks);
        }),
      ),
  });

/**
 * Streaming AI reply chunks per `(thread, runId)` with clean stop cancellation (`Effect.abortSignal`).
 */
export const chatReplyStream = stream({
  id: "Chat/reply",
  input: { thread: Schema.String, runId: Schema.String, prompt: Schema.String },
  output: ReplyChunk,
  key: ["thread", "runId"],
  services: [ReplyStreamApi],
  delivers: "every",
  position: "seq",
  subscribe: (input) => Stream.unwrap(Effect.map(ReplyStreamApi, (api) => api.streamReply(input))),
});
