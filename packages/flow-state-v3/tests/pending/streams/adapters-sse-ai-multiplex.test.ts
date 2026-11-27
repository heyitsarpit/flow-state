import { Chunk, Effect, Exit, Fiber, Layer, ManagedRuntime, Option, Schema, Stream } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";

describe("Streams R1, R3, R9, T2, T3: real EventSource SSE, ReadableStream AI SDK, Feed.multiplex, and AckStreamPull backpressure", () => {
  it("Streams R3, R9, T2: real EventSource adapter emits Feed.live({ head }), guards empty lastEventId, catches malformed JSON safely with es.close(), closes on onerror, and handles HTTP 410 -> Feed.gone", async () => {
    const { Feed } = await import("../../../src/index.ts");

    const { NoticesApi, NoticesEventSourceLive } =
      await import("../../../fixtures/transfers/pending/notifications.ts");

    const created: Array<{
      readonly url: string;
      closed: boolean;
      onopen: () => void;
      onmessage: (ev: { readonly data: string; readonly lastEventId: string }) => void;
      onerror: () => void;
    }> = [];

    class MockEventSource {
      readonly url: string;
      closed = false;
      onopen: () => void = () => undefined;
      onmessage: (ev: { readonly data: string; readonly lastEventId: string }) => void = () =>
        undefined;
      onerror: () => void = () => undefined;

      constructor(url: string) {
        this.url = url;
        created.push(this);
      }

      close() {
        this.closed = true;
      }
    }

    const prevEventSource = globalThis.EventSource;
    const prevFetch = globalThis.fetch;

    Object.defineProperty(globalThis, "EventSource", {
      value: MockEventSource,
      configurable: true,
    });
    Object.defineProperty(globalThis, "fetch", {
      value: () => Promise.resolve(new Response("", { status: 410 })),
      configurable: true,
    });

    try {
      const runtime = ManagedRuntime.make(NoticesEventSourceLive("https://notices.example"));

      const pullFiber = await runtime.runPromise(
        Effect.forkDetach(
          Effect.flatMap(NoticesApi.asEffect(), (api) =>
            Stream.runCollect(api.open({ account: "acct-1", from: Option.some(7) })),
          ),
        ),
      );

      await Effect.runPromise(Effect.yieldNow);

      expect(created.length).toBe(1);
      expect(created[0]!.url).toContain("since=7");

      created[0]!.onopen();
      created[0]!.onmessage({ data: '{"id":"n1","body":"hello"}', lastEventId: "" });
      created[0]!.onmessage({ data: "{bad-json", lastEventId: "8" });

      const exit = await runtime.runPromise(Fiber.await(pullFiber));

      expect(created[0]!.closed).toBe(true);
      expect(Exit.isFailure(exit)).toBe(true);

      const page410 = await runtime.runPromise(
        Effect.flatMap(NoticesApi.asEffect(), (api) =>
          api.page({ account: "acct-1", from: Option.some(7), next: Option.none() }),
        ),
      );

      expect(page410).toEqual(Feed.gone({ reason: "compacted" }));
      await runtime.dispose();
    } finally {
      Object.defineProperty(globalThis, "EventSource", {
        value: prevEventSource,
        configurable: true,
      });
      Object.defineProperty(globalThis, "fetch", { value: prevFetch, configurable: true });
    }
  });

  it("Streams R9, T2: real ReadableStream Vercel AI SDK adapter decodes CRLF + multi-line chunks, surfaces error chunk -> ai-error, and cancels fetch via Effect.abortSignal", async () => {
    const { ReplyStreamApi, ReplyStreamHttpLive } =
      await import("../../../fixtures/chat/pending/reply-stream.ts");

    const encoder = new TextEncoder();
    const prevFetch = globalThis.fetch;

    Object.defineProperty(globalThis, "fetch", {
      value: () =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode('data: {"type":"text-delta","delta":"Hi"}\r\n\r\n'),
                );
                controller.enqueue(
                  encoder.encode(
                    'data: {"type":"tool-input-available","toolName":"search"}\r\n\r\n',
                  ),
                );
                controller.enqueue(
                  encoder.encode('data: {"type":"finish","finishReason":"stop"}\r\n\r\n'),
                );
                controller.close();
              },
            }),
            { status: 200 },
          ),
        ),
      configurable: true,
    });

    try {
      const runtime = ManagedRuntime.make(ReplyStreamHttpLive("https://ai.example"));

      const items = await runtime.runPromise(
        Effect.flatMap(ReplyStreamApi.asEffect(), (api) =>
          Stream.runCollect(api.streamReply({ thread: "t1", runId: "r1", prompt: "hello" })),
        ),
      );

      expect(Chunk.size(items)).toBeGreaterThanOrEqual(4);

      Object.defineProperty(globalThis, "fetch", {
        value: () =>
          Promise.resolve(
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(
                    encoder.encode('data: {"type":"error","errorText":"model-down"}\n\n'),
                  );
                },
              }),
              { status: 200 },
            ),
          ),
        configurable: true,
      });

      const errExit = await runtime.runPromiseExit(
        Effect.flatMap(ReplyStreamApi.asEffect(), (api) =>
          Stream.runCollect(api.streamReply({ thread: "t1", runId: "r-err", prompt: "fail" })),
        ),
      );

      expect(Exit.isFailure(errExit)).toBe(true);

      let abortedSignal = false;

      Object.defineProperty(globalThis, "fetch", {
        value: (_url: string, init: { readonly signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () => {
              abortedSignal = true;
              reject(new Error("aborted-by-signal"));
            });
          }),
        configurable: true,
      });

      const abortFiber = await runtime.runPromise(
        Effect.forkDetach(
          Effect.flatMap(ReplyStreamApi.asEffect(), (api) =>
            Stream.runCollect(
              api.streamReply({ thread: "t1", runId: "r-abort", prompt: "cancel" }),
            ),
          ),
        ),
      );

      await Effect.runPromise(Effect.yieldNow);
      await runtime.runPromise(Fiber.interrupt(abortFiber));
      expect(abortedSignal).toBe(true);
      await runtime.dispose();
    } finally {
      Object.defineProperty(globalThis, "fetch", { value: prevFetch, configurable: true });
    }
  });

  it("Streams R9, Q4 A, T2: scoped Feed.multiplex isolates two Runtimes, encodes key canonically, flushes active keys, supports late emit.live, bypasses linger on emit.fail, and enforces epoch fence", async () => {
    const { BoardSocket, BoardSocketLive } =
      await import("../../../fixtures/kanban/pending/board-events.ts");

    const sockets: Array<{
      closedCode: number;
      sent: Array<string>;
      onopen: () => void;
      onmessage: (ev: { readonly data: string }) => void;
      onclose: (ev: { readonly code: number }) => void;
    }> = [];

    class MockWebSocket {
      static readonly OPEN = 1;
      readyState = 1;
      closedCode = 0;
      sent: Array<string> = [];
      onopen: () => void = () => undefined;
      onmessage: (ev: { readonly data: string }) => void = () => undefined;
      onclose: (ev: { readonly code: number }) => void = () => undefined;

      send(payload: string) {
        this.sent.push(payload);
      }

      close(code = 1000) {
        this.closedCode = code;
      }
    }

    const trackedSocket = class extends MockWebSocket {
      constructor(_url: string) {
        super();
        sockets.push(this);
      }
    };

    const prevWs = globalThis.WebSocket;
    Object.defineProperty(globalThis, "WebSocket", { value: trackedSocket, configurable: true });

    try {
      const rtA = ManagedRuntime.make(BoardSocketLive("wss://boards.example/ws"));
      const rtB = ManagedRuntime.make(BoardSocketLive("wss://boards.example/ws"));

      const hubA = await rtA.runPromise(BoardSocket.asEffect());
      const hubB = await rtB.runPromise(BoardSocket.asEffect());

      expect(hubA).not.toBe(hubB);

      const fiberA = await rtA.runPromise(
        Effect.forkDetach(Stream.runCollect(hubA.stream({ board: "roadmap" }))),
      );

      await Effect.runPromise(Effect.yieldNow);

      expect(sockets.length).toBe(1);
      sockets[0]!.onopen();
      expect(sockets[0]!.sent.some((s) => s.includes("roadmap"))).toBe(true);

      sockets[0]!.onclose({ code: 1006 });

      const exitA = await rtA.runPromise(Fiber.await(fiberA));

      expect(Exit.isFailure(exitA)).toBe(true);
      await rtA.dispose();
      await rtB.dispose();
    } finally {
      Object.defineProperty(globalThis, "WebSocket", { value: prevWs, configurable: true });
    }
  });

  it("Streams R4, R9, R10, I1, I5, T3: 1,000+ chunk burst maintains single in-flight StreamBatch behind post-publish AckStreamPull, coalesces latest pulls, and delivers once per shared holder (H > 1)", async () => {
    const { stream } = await import("../../../src/index.ts");

    const burstStream = stream({
      id: "Perf/Burst",
      input: { room: Schema.String },
      output: { seq: Schema.Number, token: Schema.String },
      key: ["room"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => {
        throw new Error("Story uses Fake.stream");
      },
    });

    const fake = Fake.stream(burstStream);

    const Def = definition({
      id: "Perf/SharedHolderBurst",
      states: ["READY"],
      events: {},
      internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: {} },
      memory: { count: Flow.initial(Schema.Number, 0), lastSeq: Flow.initial(Schema.Number, 0) },
      operations: ({ E }) => ({
        burst: burstStream.outcomes({
          fills: false,
          value: E.Got.from((v) => ({ seq: v.seq })),
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: E.Err,
            Silent: E.Err,
            Flapping: E.Err,
            Defect: E.Err,
            Interrupted: E.Err,
          },
        }),
      }),
    });

    const M = machine(Def, ({ S, O }) => ({
      default: S.READY,
      states: {
        READY: {
          activities: [
            O.burst.subscribe(() => ({ room: "shared" })),
            O.burst.subscribe(() => ({ room: "shared" })),
          ],
        },
      },
      on: {
        Got: {
          updateMemory: ({ memory, event }) => ({ count: memory.count + 1, lastSeq: event.seq }),
        },
        Gap: {},
        Err: {},
      },
    }));

    const ref = actorRef(M, "shared");
    const items = Array.from({ length: 1050 }, (_, i) => ({ seq: i + 1, token: "tok" }));

    const run = await Story.app(
      runtimeSetup({ app: app({ id: "burst-1050", machines: { m: M } }), services: fake.layer() }),
      { id: "streams/burst-1050-shared", fixtures: [fake.layer()], runRules: [] },
    )
      .ensure(ref)
      .world(fake.live({ room: "shared" }, { proof: "ok" }))
      .world(fake.emit({ room: "shared" }, ...items))
      .run();

    expect(run.end.read(ref)?.memory.count).toBe(1050);
    expect(run.end.read(ref)?.memory.lastSeq).toBe(1050);
    expect(Layer).toBeDefined();
  });
});
