import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  ManagedRuntime,
  Option,
  Queue,
  Ref,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../fixtures/rules.ts";
import { attachInspector } from "../../src/host/inspect.ts";
import { Fake, Story } from "../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Feed,
  Flow,
  machine,
  runtimeSetup,
  RuntimeDefaults,
} from "../../src/index.ts";

describe("Streams R1, R3, R9, T2, T3: real EventSource SSE, ReadableStream AI SDK, Feed.multiplex, and AckStreamPull backpressure", () => {
  it("Streams R3, R9, T2: EventSource emits Feed.live({ head }), coerces non-empty lastEventId while ignoring empty, closes on malformed JSON and onerror -> FeedDownError, and maps HTTP 200/410 -> Feed.more/done/gone", async () => {
    const { FeedDownError, NoticeItem, NoticesApi, NoticesEventSourceLive } =
      await import("../../fixtures/transfers/streams/notifications.ts");

    const encodeCatchUpWire = Schema.encodeSync(
      Schema.fromJsonString(
        Schema.Struct({
          items: Schema.Array(NoticeItem),
          next: Schema.optionalKey(Schema.String),
          proof: Schema.optionalKey(Schema.String),
          through: Schema.Number,
        }),
      ),
    );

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
      value: (url: string) => {
        if (url.includes("cursor=c1")) {
          return Promise.resolve(
            new Response(
              encodeCatchUpWire({
                items: [{ seq: 9, id: "n9", body: "done" }],
                proof: "p-end",
                through: 9,
              }),
              { status: 200 },
            ),
          );
        }

        if (url.includes("since=8")) {
          return Promise.resolve(
            new Response(
              encodeCatchUpWire({
                items: [{ seq: 8, id: "n8", body: "page1" }],
                next: "c1",
                through: 8,
              }),
              { status: 200 },
            ),
          );
        }

        return Promise.resolve(new Response("", { status: 410 }));
      },
      configurable: true,
    });

    try {
      const runtime = ManagedRuntime.make(NoticesEventSourceLive("https://notices.example"));

      const receivedOne: Array<unknown> = [];

      const pullFiber1 = await runtime.runPromise(
        Effect.forkDetach(
          Effect.flatMap(NoticesApi, (api) =>
            Stream.runForEach(api.open({ account: "acct-1", from: Option.some(7) }), (chunk) =>
              Effect.sync(() => void receivedOne.push(chunk)),
            ),
          ),
        ),
      );

      await Effect.runPromise(Effect.yieldNow);

      expect(created.length).toBe(1);
      expect(created[0]!.url).toContain("since=7");

      created[0]!.onopen();
      created[0]!.onmessage({ data: '{"id":"n1","body":"ignored-empty-id"}', lastEventId: "" });
      created[0]!.onmessage({ data: '{"id":"n9","body":"from-header-id"}', lastEventId: "9" });
      await Effect.runPromise(Effect.yieldNow);

      expect(receivedOne).toEqual([
        Feed.live({ head: 7 }),
        { seq: 9, id: "n9", body: "from-header-id" },
      ]);

      created[0]!.onmessage({ data: "{bad-json", lastEventId: "10" });
      const badJsonExit = await runtime.runPromise(Fiber.await(pullFiber1));

      expect(created[0]!.closed).toBe(true);
      expect(Exit.isFailure(badJsonExit)).toBe(true);

      const errFiber = await runtime.runPromise(
        Effect.forkDetach(
          Effect.flatMap(NoticesApi, (api) =>
            Stream.runCollect(api.open({ account: "acct-1", from: Option.none() })),
          ),
        ),
      );

      await Effect.runPromise(Effect.yieldNow);
      expect(created.length).toBe(2);
      created[1]!.onerror();
      const onErrorExit = await runtime.runPromise(Fiber.await(errFiber));

      expect(created[1]!.closed).toBe(true);
      expect(onErrorExit).toEqual(Exit.fail(new FeedDownError({ reason: "connection-lost" })));

      const pageMore = await runtime.runPromise(
        Effect.flatMap(NoticesApi, (api) =>
          api.page({ account: "acct-1", from: Option.some(8), next: Option.none() }),
        ),
      );

      const pageDone = await runtime.runPromise(
        Effect.flatMap(NoticesApi, (api) =>
          api.page({ account: "acct-1", from: Option.some(8), next: Option.some("c1") }),
        ),
      );

      const page410 = await runtime.runPromise(
        Effect.flatMap(NoticesApi, (api) =>
          api.page({ account: "acct-1", from: Option.some(7), next: Option.none() }),
        ),
      );

      expect(pageMore).toEqual(
        Feed.more({ items: [{ seq: 8, id: "n8", body: "page1" }], next: "c1", through: 8 }),
      );
      expect(pageDone).toEqual(
        Feed.done({ items: [{ seq: 9, id: "n9", body: "done" }], proof: "p-end", through: 9 }),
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

  it("Streams R9, T2: ReadableStream AI SDK adapter joins multi-line data: blocks, flushes trailing EOF frame without blank line, emits error -> ai-error, and cancels fetch via Effect.abortSignal", async () => {
    const { ChatStreamError } = await import("../../fixtures/chat/streams/errors.ts");

    const { ReplyStreamApi, ReplyStreamHttpLive } =
      await import("../../fixtures/chat/streams/reply-stream.ts");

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
                  encoder.encode('data: {"type":"text-delta",\ndata: "delta":"Multi"}\n\n'),
                );
                controller.enqueue(
                  encoder.encode(
                    'data: {"type":"tool-input-available","toolName":"search"}\r\n\r\n',
                  ),
                );
                controller.enqueue(encoder.encode('data: {"type":"finish","finishReason":"stop"}'));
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
        Effect.flatMap(ReplyStreamApi, (api) =>
          Stream.runCollect(api.streamReply({ thread: "t1", runId: "r1", prompt: "hello" })),
        ),
      );

      expect(items).toEqual([
        Feed.live({ proof: "r1" }),
        { seq: 1, kind: "text-delta", delta: "Hi" },
        { seq: 2, kind: "text-delta", delta: "Multi" },
        { seq: 3, kind: "tool-call", toolName: "search" },
        { seq: 4, kind: "finish", reason: "stop" },
      ]);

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
        Effect.flatMap(ReplyStreamApi, (api) =>
          Stream.runCollect(api.streamReply({ thread: "t1", runId: "r-err", prompt: "fail" })),
        ),
      );

      expect(Exit.isFailure(errExit)).toBe(true);
      expect(
        Exit.match(errExit, {
          onFailure: (cause) => Cause.squash(cause),
          onSuccess: () => undefined,
        }),
      ).toEqual(new ChatStreamError({ reason: "ai-error", message: "model-down" }));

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
          Effect.flatMap(ReplyStreamApi, (api) =>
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

  it("Streams R9, T2: scoped Feed.multiplex isolates Runtimes, defaults linger: 0, delivers per-key emit.to + emit.live({ head }, key), bypasses linger on emit.fail, and fences stale epoch callbacks", async () => {
    const { BoardSocket, BoardSocketLive } =
      await import("../../fixtures/kanban/streams/board-socket.ts");

    class MockWebSocket {
      static readonly OPEN = 1;
      readyState = 1;
      closedCode = 0;
      sent: Array<string> = [];
      private _onopen: () => void = () => undefined;
      private _onmessage: (ev: { readonly data: string }) => void = () => undefined;
      private _onclose: (ev: { readonly code: number }) => void = () => undefined;

      get onopen() {
        return this._onopen;
      }

      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- implements WebSocket DOM cleanup setting sock.onopen = null
      set onopen(cb: (() => void) | null) {
        this._onopen = cb ?? (() => undefined);
      }

      get onmessage() {
        return this._onmessage;
      }

      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- implements WebSocket DOM cleanup setting sock.onmessage = null
      set onmessage(cb: ((ev: { readonly data: string }) => void) | null) {
        this._onmessage = cb ?? (() => undefined);
      }

      get onclose() {
        return this._onclose;
      }

      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- implements WebSocket DOM cleanup setting sock.onclose = null
      set onclose(cb: ((ev: { readonly code: number }) => void) | null) {
        this._onclose = cb ?? (() => undefined);
      }

      send(payload: string) {
        this.sent.push(payload);
      }

      close(code = 1000) {
        this.closedCode = code;
      }
    }

    const sockets: Array<MockWebSocket> = [];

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

      const hubA = await rtA.runPromise(BoardSocket.use(Effect.succeed));
      const hubB = await rtB.runPromise(BoardSocket.use(Effect.succeed));

      expect(hubA).not.toBe(hubB);

      const roadmapItems: Array<unknown> = [];
      const bugsItems: Array<unknown> = [];

      const fiberR = await rtA.runPromise(
        Effect.forkDetach(
          Stream.runForEach(hubA.stream({ board: "roadmap" }), (v) =>
            Effect.sync(() => void roadmapItems.push(v)),
          ),
        ),
      );

      await Effect.runPromise(Effect.yieldNow);
      expect(sockets.length).toBe(1);
      sockets[0]!.onopen?.();
      expect(sockets[0]!.sent.some((s) => s.includes("roadmap"))).toBe(true);

      const fiberB = await rtA.runPromise(
        Effect.forkDetach(
          Stream.runForEach(hubA.stream({ board: "bugs" }), (v) =>
            Effect.sync(() => void bugsItems.push(v)),
          ),
        ),
      );

      await Effect.runPromise(Effect.yieldNow);
      expect(sockets.length).toBe(1);

      sockets[0]!.onmessage?.({
        data: '{"op":"sub-ack","board":"bugs","head":5}',
      });
      sockets[0]!.onmessage?.({
        data: '{"op":"event","board":"roadmap","seq":1,"cardId":"c1","column":"doing"}',
      });
      await Effect.runPromise(Effect.yieldNow);

      expect(roadmapItems).toEqual([
        Feed.live({ head: 0 }),
        { seq: 1, cardId: "c1", column: "doing" },
      ]);
      expect(bugsItems).toEqual([Feed.live({ head: 5 })]);

      await rtA.runPromise(Fiber.interrupt(fiberB));
      await rtA.runPromise(Fiber.interrupt(fiberR));
      await Effect.runPromise(Effect.yieldNow);
      expect(sockets[0]!.closedCode).toBe(1000);

      const fiberR2 = await rtA.runPromise(
        Effect.forkDetach(Stream.runCollect(hubA.stream({ board: "roadmap" }))),
      );

      await Effect.runPromise(Effect.yieldNow);
      expect(sockets.length).toBe(2);
      sockets[1]!.onopen?.();
      sockets[1]!.onclose?.({ code: 1006 });

      const exitR2 = await rtA.runPromise(Fiber.await(fiberR2));

      expect(Exit.isFailure(exitR2)).toBe(true);

      const HubKey = Schema.Struct({ k: Schema.String });

      type EpochEmit = {
        readonly to: (k: { readonly k: string }, v: { readonly seq: number }) => void;
        readonly live: (signal: { readonly proof: string }, k: { readonly k: string }) => void;
        readonly fail: (err: Error) => void;
      };

      const epochs: Array<EpochEmit> = [];

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const acquiresRef = yield* Ref.make(0);
            const releasesRef = yield* Ref.make(0);

            const hub = yield* Feed.multiplex<typeof HubKey.Type, { readonly seq: number }, Error>({
              key: HubKey,
              linger: 200,
              connect: ({ emit }) =>
                Effect.acquireRelease(
                  Ref.update(acquiresRef, (n) => n + 1).pipe(
                    Effect.tap(() => Effect.sync(() => void epochs.push(emit))),
                  ),
                  () => Ref.update(releasesRef, (n) => n + 1),
                ),
            });

            const f1 = yield* Effect.forkChild(Stream.runCollect(hub.stream({ k: "a" })));

            yield* Effect.yieldNow;
            expect(yield* Ref.get(acquiresRef)).toBe(1);
            expect(yield* Ref.get(releasesRef)).toBe(0);

            yield* Fiber.interrupt(f1);
            yield* TestClock.adjust(Duration.millis(100));
            expect(yield* Ref.get(releasesRef)).toBe(0);

            const fReuse = yield* Effect.forkChild(Stream.runCollect(hub.stream({ k: "a" })));

            yield* Effect.yieldNow;
            expect(yield* Ref.get(acquiresRef)).toBe(1);

            yield* Fiber.interrupt(fReuse);
            yield* TestClock.adjust(Duration.millis(250));
            expect(yield* Ref.get(releasesRef)).toBe(1);

            const epoch2Seen: Array<unknown> = [];

            const f2 = yield* Effect.forkChild(
              Stream.runForEach(hub.stream({ k: "a" }), (v) =>
                Effect.sync(() => void epoch2Seen.push(v)),
              ),
            );

            yield* Effect.yieldNow;
            expect(yield* Ref.get(acquiresRef)).toBe(2);
            expect(epochs.length).toBe(2);

            const staleEmit = epochs[0]!;
            const liveEmit = epochs[1]!;

            staleEmit.live({ proof: "stale-proof" }, { k: "a" });
            staleEmit.to({ k: "a" }, { seq: 999 });
            staleEmit.fail(new Error("stale-epoch-failure"));

            liveEmit.live({ proof: "fresh" }, { k: "a" });
            liveEmit.to({ k: "a" }, { seq: 42 });
            yield* Effect.yieldNow;

            expect(epoch2Seen).toEqual([Feed.live({ proof: "fresh" }), { seq: 42 }]);

            liveEmit.fail(new Error("bypass-linger"));
            const f2Exit = yield* Fiber.await(f2);

            expect(Exit.isFailure(f2Exit)).toBe(true);
            expect(yield* Ref.get(releasesRef)).toBe(2);
          }),
        ).pipe(Effect.provide(TestClock.layer())),
      );

      await rtA.dispose();
      await rtB.dispose();
    } finally {
      Object.defineProperty(globalThis, "WebSocket", { value: prevWs, configurable: true });
    }
  });

  it("Streams R4, R9, R10, I1, I5, T3: 1,050-chunk burst delivers once per shared holder behind AckStreamPull backpressure and coalesces synchronous latest pulls into one turn", async () => {
    const { stream } = await import("../../src/index.ts");

    const order: Array<string | { readonly published: unknown }> = [];
    const gateTwo = Deferred.makeUnsafe<void>();
    const secondPull = Deferred.makeUnsafe<void>();

    const backpressureStream = stream({
      id: "Perf/Backpressure",
      input: { room: Schema.String },
      output: { seq: Schema.Number, token: Schema.String },
      key: ["room"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () =>
        Stream.concat(
          Stream.fromIterable([Feed.live({ proof: "ok" }), { seq: 1, token: "batch-1" }]),
          Stream.fromEffect(
            Effect.sync(() => {
              order.push("pull 2");
              Deferred.doneUnsafe(secondPull, Exit.void);
            }).pipe(
              Effect.andThen(Deferred.await(gateTwo)),
              Effect.as({ seq: 2, token: "batch-2" }),
            ),
          ),
        ),
    });

    const latestCoalesce = stream({
      id: "Perf/LatestCoalesce",
      input: {},
      output: { v: Schema.Number },
      key: [],
      services: [],
      delivers: "latest",
      subscribe: () =>
        Feed.callback<{ readonly v: number } | Feed.Signal>((q) => {
          Queue.offerUnsafe(q, Feed.live({ proof: "ok" }));
          Queue.offerUnsafe(q, { v: 1 });
          Queue.offerUnsafe(q, { v: 2 });
          Queue.offerUnsafe(q, { v: 3 });

          return Effect.void;
        }),
    });

    const CoalesceDef = definition({
      id: "Perf/CoalesceHost",
      states: ["READY"],
      events: {},
      internalEvents: { Got: { v: Schema.Number }, Err: {} },
      memory: {
        turns: Flow.initial(Schema.Number, 0),
        lastV: Flow.initial(Schema.Number, 0),
      },
      operations: ({ E }) => ({
        latest: latestCoalesce.outcomes({
          value: E.Got.from((x) => ({ v: x.v })),
          failure: {
            Closed: Flow.ignore,
            Silent: Flow.ignore,
            Flapping: Flow.ignore,
            Defect: Flow.ignore,
            Interrupted: Flow.ignore,
          },
        }),
      }),
    });

    const CoalesceMachine = machine(CoalesceDef, ({ S, O }) => ({
      default: S.READY,
      states: { READY: { activities: [O.latest.subscribe(() => ({}))] } },
      on: {
        Got: {
          updateMemory: ({ event, memory }) => ({ turns: memory.turns + 1, lastV: event.v }),
        },
        Err: {},
      },
    }));

    const coalesceRt = runtimeSetup({
      app: app({ id: "coalesce-rt", machines: { c: CoalesceMachine } }),
    }).construct();

    try {
      await Effect.runPromise(coalesceRt.ready());
      const cRef = actorRef(CoalesceMachine, "c1");
      const handle = coalesceRt.ensureActor(cRef);
      const published = Deferred.makeUnsafe<void>();

      const unsub = handle.subscribe(() => {
        Option.map(handle.getSnapshot(), (snap) => {
          if (snap.memory.lastV === 3) Deferred.doneUnsafe(published, Exit.void);
        });
      });

      await Effect.runPromise(Deferred.await(published));
      unsub();

      const snap = Option.getOrThrow(handle.getSnapshot());

      expect(snap.memory.turns).toBe(1);
      expect(snap.memory.lastV).toBe(3);
    } finally {
      await Effect.runPromise(coalesceRt.dispose());
    }

    const BpDef = definition({
      id: "Perf/BackpressureHost",
      states: ["READY"],
      events: {},
      internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: {} },
      memory: { seqs: Flow.initial(Schema.Array(Schema.Number), []) },
      operations: ({ E }) => ({
        bp: backpressureStream.outcomes({
          fills: false,
          value: E.Got.from((i) => ({ seq: i.seq })),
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

    const BpMachine = machine(BpDef, ({ S, O }) => ({
      default: S.READY,
      states: { READY: { activities: [O.bp.subscribe(() => ({ room: "bp" }))] } },
      on: {
        Got: { updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }) },
        Gap: {},
        Err: {},
      },
    }));

    const bpRt = runtimeSetup({
      app: app({ id: "bp-rt", machines: { b: BpMachine } }),
    }).construct();

    try {
      await Effect.runPromise(bpRt.ready());

      const inspector = attachInspector(bpRt, (ev) => {
        if (ev._tag === "Published") order.push({ published: ev.memory["seqs"] });
      });

      const bHandle = bpRt.createActor(BpMachine, { input: {} });
      const secondPublished = Deferred.makeUnsafe<void>();

      const unsubBp = bHandle.subscribe(() => {
        if (Option.exists(bHandle.getSnapshot(), (snap) => snap.memory.seqs.includes(2)))
          Deferred.doneUnsafe(secondPublished, Exit.void);
      });

      await Effect.runPromise(Deferred.await(secondPull));
      expect(order).toEqual([{ published: [] }, { published: [1] }, "pull 2"]);

      Deferred.doneUnsafe(gateTwo, Exit.void);
      await Effect.runPromise(Deferred.await(secondPublished));
      unsubBp();
      inspector.dispose();
      expect(order.slice(0, 4)).toEqual([
        { published: [] },
        { published: [1] },
        "pull 2",
        { published: [1, 2] },
      ]);
      expect(Option.getOrThrow(bHandle.getSnapshot()).memory.seqs).toEqual([1, 2]);
    } finally {
      await Effect.runPromise(bpRt.dispose());
    }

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
      runtimeSetup({ app: app({ id: "burst-1050", machines: { m: M } }) }),
      {
        id: "streams/burst-1050-shared",
        fixtures: [fake.layer()],
        runRules,
      },
    )
      .ensure(ref)
      .world(fake.live({ room: "shared" }, { proof: "ok" }))
      .world(fake.emit({ room: "shared" }, items[0]!, ...items.slice(1)))
      .run();

    expect(RuntimeDefaults.streamBatchYield).toBe(64);
    expect(run.end.read(ref)?.memory.count).toBe(1050);
    expect(run.end.read(ref)?.memory.lastSeq).toBe(1050);
    expect(Layer).toBeDefined();
  });
});
