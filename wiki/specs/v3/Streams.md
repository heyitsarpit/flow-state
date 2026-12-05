# Streams: design companion to the Spec

**Bottom line:** Flow Streams adds `stream(...)`, `Feed` (including scoped `Feed.multiplex` with `linger: 0`),
`Fake.stream`, and slice-atomic `[operation][keyText]` bookmarks (`FORMAT = 8`) on top of @spec.Operations,
@spec.Changes, @spec.Records, and @spec.Host — reusing `World.releasing` and `Alarm.Release` for `ReleaseOverdue`,
integrating Effect v4.1.4's `Effect.abortSignal` and `Stream.toPull` demand loops, routing Entity Store `listen`
through `StreamTarget`, and eliminating quadratic `.each` placement cloning. See @spec.Streams
(`wiki/specs/v3/Streams.spec`) for formal Requirements, Invariants, and Tests.

Code paths are under `packages/flow-state-v3/`. Every keyword in code examples is marked `// NEW:`, `// existing:`,
or `// user-defined:`. Nothing outside `wiki/specs/v3/Streams.{spec,md}` is modified here.

---

## 1. What is added vs dropped

**Added (public `src/index.ts` & `src/host/testing/index.ts`):**
- `stream(...)` contract constructor (`src/contract-streams.ts`), accepting `Fields` or service-free
  `Schema.Codec<T, unknown, never, never>` for both `input` and `output`, `KeySpec<In>` off `SpecType<In>`,
  `"every" | "latest"` delivery, `position`, `catchUp`, co-required `reconnect` + `idleTime`, and `subscribe`.
- `Feed` namespace (`Feed.live`, `Feed.ping`, `Feed.down`, `Feed.more`, `Feed.done`, `Feed.gone` in
  `src/contract-streams.ts`; `Feed.callback` and `Feed.multiplex` with `linger: 0` default in `src/host/streams.ts`
  re-exported via `src/index.ts`) — delegating queuing directly to Effect `Stream.callback`.
- `StreamHandle` / `PlacedStreamHandle` (`O.x.subscribe`, `O.x.subscribe.each`, callable + bare token `O.x.refetch`,
  `O.x.get` returning `Option.Option<Row>`, positioned `"every"` `O.x.bookmark`), `StreamRow` (`EveryStreamRow`,
  `LatestStreamRow` with `value: A | undefined` and Census-safe `K = Record<never, never>`), `"stream"` support on
  `Bound` (`src/definition.ts:302`), `Handles`, `SnapshotOperation`, `isWriteRow` exclusion (`core/rows.ts:65`), and
  `FillsCheck<O, MemoryOf<M>>` on `definition`.
- `Fake.stream` (`flow-state/testing`), returning Census-clean `StreamWord` values for `Step.world`, `Story.world`,
  `MachineStory.world`, and `Story.app({ world })`, working with **existing** `Fake.network.offline()` / `.online()`.

**Added (internal core/host architecture, NOT public `src/index.ts` exports):**
- `core/streams.ts` session FSM (`StreamSession` holding `reconnectAttempt`, `reconnectSeries`, `reconnectCause`,
  `restoredRetryUsed`; `SessionPhase`: `Waiting` with `releasingCalls: ReadonlySet<CallId>`, `Connecting`, `Live`,
  `Repairing`, `Reconnecting`, `Flapping`, `Down`), `StreamTarget` (`ActorHolder | StoreListen`, no bookmark on
  `StoreListen`), `flappingSessions` `O(F)` index, refcounted `StreamHolders` delivering once per chunk (`O(1)`),
  sequential `StreamBatch` serving via `tx.serving` + `followUps` checking `apply` `Change.Refused`, and
  `DeliveryDenied` cursor advancement.
- `core/releases.ts` extracted from `entry-releases.ts`: shared `World.releasing`, `Alarm.Release({ call })`,
  `releasingByActor`, `disposal.ts#disposalEnds` checking `world.releasing.size > 0`, `call-work.ts#workOfCall`, and
  `0`-holder `callIssues`.
- Slice-scoped `bookmarks` on `Incarnation` and `Instance` (`PositionFields.bookmarks` / `Instance.bookmarks` keyed by
  `[operation][keyText]` per @spec.Streams.Q3, `Schema.optionalKey` omitted when empty, `FORMAT = 8`, `envelopeOf`
  `[6, 7, 8]` for `core/record-structure.ts:157-161`, Stage-2 leaf decode in `admit-position.ts` returning
  `corruptBookmarks` separately from `FieldDropped`, `encodePosition`/`texts` propagating leaf `UnencodableValue`, and
  `core/stamp.ts#signatureOf` covering `delivers`/`position`/`output`).
- Internal `ConnectionRestored` (`Context.Reference` in `src/host/host.ts`, wired to browser `online` and existing
  `Fake.network.online()`), `Input.PageResumed` from tagged `pagehideCalls` reconnecting streams on `pageshow`
  (`bfcache`) with @spec.Streams.Q2 grace re-arm, post-`publish()` `AckStreamPull`, and shared 5s bound in
  `host/close.ts` deduplicating `Act.ReleaseOverdue`.
- `CorruptBookmark`, `FillsOtherKey`, and runtime `DuplicateSession` as `ReportCode`s in `CATALOG` (runtime diagnostics
  via `Act.Reported`, NOT static `core/checks.ts` `CHECKS`; optional static `SharedStream` stays in `CHECKS`).

**Dropped / Forbidden:**
- **No `Flow.abortSignal`**: installed `effect@4.1.4` (`src/Effect.ts`) ALREADY exports `Effect.abortSignal:
  Effect<AbortSignal, never, Scope>`, chosen in @plan.Operations.O1. Adapters read `yield* Effect.abortSignal` inside
  `Stream.unwrap`.
- **No invented `IssueCode`s**: placement throws and `.each` non-array / missing keys use existing `IssueCode: "Defect"`
  (`IssueSource.Placement`, `vocabulary.ts`). `DeliveryDenied` is `Act.DeliveryDenied` evidence; `CorruptBookmark`,
  `FillsOtherKey`, and runtime `DuplicateSession` are `ReportCode`s in `CATALOG`.
- **No bookmark on `StoreListen`**: Entity Store `listen(stream)` has no persisted bookmark (@plan.EntityDomains.O1).
- **No `"Down"` tag on `FeedFailureTag`**, no `Queue.failUnsafe` (Effect v4 exports `Queue.failCauseUnsafe`), no
  `persist` / `staleTime` / `gcTime` on `stream(...)`, no `placeholder` / `lookup` / `invalidate` / `clear` on
  `StreamHandle`, no `Flow.ignore` on `"every"`. (Whether `"latest"` bookmarks retain `heard` from @plan.Operations.O4
  / @plan.Persistence.O2 is open at @spec.Streams.Q6.)

---

## 2. State Inventory & Transition Tables (One Owner per State)

### State Inventory

- **`world.streams`** (`core/streams.ts`): `ReadonlyMap<StreamSessionKey, StreamSession>`. Created on `0 -> 1` or
  `StoreListen` attach; mutated solely by `core/streams.ts`. Keyed by `(target, operation, keyText)` where `ActorHolder`
  includes `subject` (`""` root or `AddressKey` fragment). `StreamSession` owns `reconnectAttempt`, `reconnectSeries`,
  `reconnectCause`, and `restoredRetryUsed` so `Waiting`, `Connecting`, and `Repairing` never drop reconnect state.
- **`world.streamHolders`** (`core/streams.ts`): `ReadonlyMap<StreamSessionKey, ReadonlySet<Holder>>`. Written in
  `applyStreamPlacement` (`0 -> 1` opens, `1 -> 0` releases); delivers ONCE per chunk per `(actor, subject, operation)`.
- **`world.flappingSessions`** (`core/streams.ts`): `ReadonlySet<StreamSessionKey>`. Indexed on `Flapping` entry/exit so
  `ConnectionRestored` runs in `O(F)`.
- **`world.releasing` + `releasingByActor`** (`core/releases.ts`): `ReadonlyMap<CallId, Releasing>` (`Read | Stream`).
  Shared by `entries.ts`, `streams.ts`, `disposal.ts#disposalEnds`, `call-work.ts#workOfCall`, and
  `issues-of.ts#callIssues`.
- **`world.alarms`** (`core/alarms.ts` via `tx`): `Alarm.StreamIdle`, `Alarm.StreamReconnect`, `Alarm.Release`
  (verified by `core/alarm-drift.ts`).
- **`Incarnation.bookmarks` / `Instance.bookmarks`** (`core/streams.ts`, `admit-position.ts`): `[operation][keyText] ->
  BookmarkShape` (`FORMAT = 8`, `optionalKey`, omitted when empty). Storing inside `Incarnation` / `Instance`
  invalidates `persist.ts`'s `texts` `WeakMap<Incarnation, ...>` automatically on any bookmark write.
- **`host.streamFibers` + `driver.activeCalls` + `pagehideCalls` + `pullAcks`** (`host/streams.ts`, `driver.ts`): scoped
  `Stream.toPull` fibers under `work: Owner` (`call/${id}`), tagged `"stream"` call metadata for `pagehide` ->
  `Input.PageResumed` drain, and `Deferred<void>` pull acks resolved after `publication.publish()` in `sliceEnd()`.
- **`fakeStreams`** (`host/testing/fake.ts`): Per-contract registry in `FakeWorld`. Driven by `Fake.stream` words and
  existing `Fake.network.online()` / `.offline()`.

### Transition Table A — `StreamSession` Phase (`src/core/streams.ts`)

| Phase          | Event / Condition              | Next Phase                   | Actions / Side Effects                                      |
| -------------- | ------------------------------ | ---------------------------- | ----------------------------------------------------------- |
| `Absent`       | `0->1`, releasing exists       | `Waiting { calls, Initial }` | Wait for all calls; `"Waiting"`.                            |
| `Absent`       | `0->1`, none releasing         | `Connecting { call }`        | Mint `CallId`, `OpenStream`, arm `StreamIdle`.              |
| `Waiting`      | `StreamEnded` on releasing     | `Wait` or `Connecting`       | Drop `call`; preserve session reconnect fields.             |
| `Connecting`   | `Feed.live({ proof })`         | `Live`                       | `filled = true` (`"every"`); clear `resetPending`.          |
| `Connecting`   | `Feed.live({ restartAt })`     | `Live`                       | `at = restartAt`; emit `missed.Unproven`.                   |
| `Connecting`   | `Feed.live({ head })` / none   | `Repairing` / `Live`         | `Repairing` if `catchUp`; else `Unproven`.                  |
| `Connecting`   | `Feed.ping`                    | `Connecting`                 | Reset `StreamIdle` only (does not prove live).              |
| `Connecting`   | Direct data chunk              | `Repairing` or `Live`        | Implicit unproved sync (if `catchUp`, buffer chunk).        |
| `Live`         | Data (`"latest"` coalesced)    | `Live`                       | Reset `StreamIdle`; Turn; `row.value = v`, `last`.          |
| `Live`         | Data batch (`"every"`)         | `Live`                       | Reset `StreamIdle`; sequential Turns (`tx.serving` + `I8`). |
| `Live`         | `Feed.ping`                    | `Live`                       | Reset `StreamIdle`; Ack; no Turn or Snapshot write.         |
| `Live`         | `Feed.live` (hub re-sync)      | `Live` / `Repairing`         | Update `proof`/`at`, emit `Unproven` or repair.             |
| `Repairing`    | Data chunk                     | `Repairing`                  | Append `buffered`; reset `StreamIdle`.                      |
| `Repairing`    | `Feed.live` mid-repair         | `Repairing` / `Live`         | Move prior `catchUpCall` to `releasing`; re-sync.           |
| `Repairing`    | `CatchUp` `Feed.more`          | `Repairing`                  | Deliver `pages`/`value`; advance `through`; next page.      |
| `Repairing`    | `CatchUp` `Feed.done`          | `Live` or `Repairing`        | If `overflowed`, re-sync; else drain `> through`.           |
| `Repairing`    | `CatchUp` `Feed.gone`          | `Live { call, none }`        | Optional items, `missed.Lost`, drain, keep head.            |
| `Repairing`    | `catchUpCall` E/Defect/Int     | `Reconn` / `Down`            | Release BOTH calls; `Reconnecting` or `Down`.               |
| `Active`       | `Feed.down` (with `reconnect`) | `Reconnecting`               | Release BOTH; `cause="Down"`; arm reconnect; clear `v`.     |
| `Active`       | `Feed.down` (no `reconnect`)   | `Down { Closed }`            | Release BOTH; clear `value`; `failure.Closed`.              |
| `Active`       | Clean `StreamEnded` (`Done`)   | `Down { Closed }`            | Clear `StreamIdle`, `value`; emit `failure.Closed`.         |
| `Active`       | Fatal `E` / `Defect` / `Int`   | `Down { cause }`             | Clear `StreamIdle`, `value`; keep `last`; emit tag.         |
| `Active`       | `Alarm.StreamIdle` (@Q1 A)     | `Reconnecting`               | Release BOTH; clear `v`; `cause="Silent"`; step schedule.   |
| `Active`       | `Input.PageResumed` (@Q2 A)    | `Wait` / `Connecting`        | Reconnect `pagehide` calls + `idleGraceMs` re-arm.          |
| `Reconnecting` | `StreamReconnect` due          | `Wait` / `Connecting`        | Keep session `attempt`/`series`/`cause`; open.              |
| `Reconnecting` | Schedule exhausted             | `Flapping { cause }`         | `cause="Silent"` -> `failure.Silent`, else `Flapping`.      |
| `Flapping`     | `ConnectionRestored` (`!used`) | `Wait` / `Connecting`        | `used=true`; reset `attempt`/`series`/`cause`.              |
| `Any`          | `O.x.refetch` while held       | `Wait` / `Connecting`        | Forget bookmark; release; clr `v`; reset all counters.      |
| `Any`          | `1->0` / Freeze / End          | `Absent`                     | Cancel idle/reconn; move calls -> `World.releasing`.        |

### Transition Table B — Bookmark & Mid-Batch Outcomes (`I8`)

| Outcome at `#i` | `"every"` `bookmark.at` | Batch Action                    | Evidence & Diagnostics                             |
| --------------- | ----------------------- | ------------------------------- | -------------------------------------------------- |
| `Accepted`      | Advances to `#i` pos    | Continue `#i+1`                 | `Turned` + `Published`; 1 slice `Later` mark.      |
| `Unhandled`     | Advances atomically     | Continue `#i+1`                 | `Act.Unhandled`; skipped messages never replay.    |
| `Denied`        | Advances atomically     | Continue `#i+1`                 | `Act.DeliveryDenied`; stream stays healthy (`I8`). |
| `Refused`       | Holds at `#i-1`         | Halt, no Ack, release -> `Down` | `Act.Refused` + `failure.Defect`; tail unacked.    |
| `Discarded`     | Unchanged (`#i-1`)      | Discard `#i..K-1` + Ack         | `DiscardedOnRelease` (stale gen / unplace).        |

---

## 3. Complete Real-World SDK Integrations (Before / After)

All examples write complete contracts, definitions, machines, and adapters (`no ...`), with every keyword marked.

### A. Vercel AI SDK (`streamText` + `UIMessageChunk` SSE stream, Tool Deltas, `error`, & `Effect.abortSignal`)

**Before (manual `useChat` / `useEffect` + `AbortController` race & `structuredClone` per chunk):**
```ts
const controllerRef = useRef<AbortController | null>(null);
useEffect(() => {
  const controller = new AbortController();
  controllerRef.current = controller;
  fetch(`/api/chat/${chatId}`, { method: "POST", signal: controller.signal }).then(async (res) => {
    const chunks = res.body!.pipeThrough(new TextDecoderStream()).pipeThrough(parseJsonEventStream());
    for await (const msg of readUIMessageStream({ stream: chunks })) {
      setMessage(msg); // runs structuredClone per token; manual unmount races if abort lags
    }
  });
  return () => controller.abort();
}, [chatId]);
```

**After (Flow `stream(...)` + `Effect.abortSignal` + full SSE framing + `Closed` vs `"error"`):**
```ts
import { Context, Effect, Layer, Schema, Stream } from "effect";
// NEW: stream, Feed
// existing: definition, Flow, machine
import { definition, Feed, Flow, machine, stream } from "@flow-state/v3";

// user-defined: ChatReplyChunk, AiError, AiChatService, AiChatHttpLive, chatReplyStream, ReplyThread, ReplyMachine
export const ChatReplyChunk = Schema.Union([
  Schema.Struct({ type: Schema.Literal("start"), messageId: Schema.String }),
  Schema.Struct({ type: Schema.Literal("text-start"), id: Schema.String }),
  Schema.Struct({ type: Schema.Literal("text-delta"), id: Schema.String, delta: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("tool-input-start"),
    toolCallId: Schema.String,
    toolName: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("tool-input-delta"), toolCallId: Schema.String, delta: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("tool-input-available"),
    toolCallId: Schema.String,
    toolName: Schema.String,
    input: Schema.Json,
  }),
  Schema.Struct({ type: Schema.Literal("tool-call"), id: Schema.String, name: Schema.String }),
  Schema.Struct({ type: Schema.Literal("finish"), finishReason: Schema.String }),
  Schema.Struct({ type: Schema.Literal("error"), errorText: Schema.String }),
]);
export type ChatReplyChunk = typeof ChatReplyChunk.Type;

export class AiError extends Schema.TaggedError<AiError>()("AiError", {
  message: Schema.String,
  retryable: Schema.Boolean,
}) {}

export class AiChatService extends Context.Service<
  AiChatService,
  {
    readonly streamReply: (input: {
      readonly thread: string;
      readonly promptId: string;
    }) => Stream.Stream<ChatReplyChunk | Feed.Signal, AiError>;
  }
>()("chat/AiChatService") {}

// Full SSE decoder: handles `\r\n\r\n`, multi-line `data:` concatenation, and trailing EOF flush.
const decodeSseChunks = (body: ReadableStream<Uint8Array>): ReadableStream<ChatReplyChunk> => {
  let buffer = "";
  const parse = Schema.decodeUnknownSync(Schema.fromJsonString(ChatReplyChunk));
  const emitFrame = (frame: string, controller: TransformStreamDefaultController<ChatReplyChunk>) => {
    const dataLines = frame
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => (l.startsWith("data: ") ? l.slice(6) : l.slice(5)));
    if (dataLines.length === 0) return;
    const raw = dataLines.join("\n").trim();
    if (raw !== "" && raw !== "[DONE]") controller.enqueue(parse(raw));
  };
  const parser = new TransformStream<string, ChatReplyChunk>({
    transform(piece, controller) {
      buffer += piece;
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) emitFrame(frame, controller);
    },
    flush(controller) {
      if (buffer.trim() !== "") emitFrame(buffer, controller);
      buffer = "";
    },
  });
  return body.pipeThrough(new TextDecoderStream()).pipeThrough(parser);
};

export const AiChatHttpLive = (baseUrl: string) =>
  Layer.succeed(AiChatService, {
    streamReply: ({ thread, promptId }) =>
      // Stream.unwrap provides Scope covering BOTH `fetch` headers AND `fromReadableStream` body streaming!
      Stream.unwrap(
        Effect.gen(function* () {
          // existing: Effect.abortSignal (effect@4.1.4)
          const signal = yield* Effect.abortSignal;
          const encodePrompt = Schema.encodeSync(
            Schema.fromJsonString(Schema.Struct({ promptId: Schema.String })),
          );
          const response = yield* Effect.tryPromise({
            try: () =>
              fetch(`${baseUrl}/threads/${thread}/reply`, {
                method: "POST",
                body: encodePrompt({ promptId }),
                signal,
              }),
            catch: (cause) => new AiError({ message: String(cause), retryable: true }),
          });
          if (!response.ok || response.body === null) {
            return yield* Effect.fail(
              new AiError({ message: `HTTP ${response.status}`, retryable: response.status >= 500 }),
            );
          }
          // Emit Feed.live ONLY AFTER HTTP fetch succeeds cleanly!
          const sse = decodeSseChunks(response.body);
          return Stream.concat(
            Stream.succeed(Feed.live({ proof: "new" })),
            Stream.fromReadableStream({
              evaluate: () => sse,
              onError: (cause) => new AiError({ message: String(cause), retryable: true }),
              releaseLockOnEnd: false,
            }),
          );
        }),
      ),
  });

export const chatReplyStream = stream({                             // NEW: stream
  id: "Chat/reply",
  input: { thread: Schema.String, promptId: Schema.String },
  output: ChatReplyChunk,
  key: ["thread", "promptId"],
  services: [AiChatService],
  delivers: "every",                                                // NEW: delivers
  reconnect: { while: (e) => e.retryable },                         // NEW: e inferred as AiError
  idleTime: "20 seconds",                                           // NEW: co-required with reconnect
  subscribe: (input) =>
    Stream.service(AiChatService).pipe(Stream.flatMap((api) => api.streamReply(input))),
});

export const ReplyThread = definition({
  id: "Chat/ReplyThread",
  states: ["IDLE", "STREAMING", "DONE", "FAILED"],
  events: { Ask: { promptId: Schema.String }, Stop: {} },
  internalEvents: {
    Chunk: { chunk: ChatReplyChunk },
    ReplyDone: {},
    ReplyFailed: { reason: Schema.String },
    Missed: {},
  },
  memory: {
    thread: Flow.input(Schema.String),
    promptId: Flow.initial(Schema.String, ""),
    text: Flow.initial(Schema.String, ""),
    tools: Flow.initial(Schema.Array(Schema.String), []),
    errorText: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    reply: chatReplyStream.outcomes({                               // NEW: stream outcomes
      value: E.Chunk.from((chunk) => ({ chunk })),
      fills: "tools",
      missed: { Unproven: E.Missed, Lost: E.Missed, Reset: E.Missed },
      failure: {
        AiError: E.ReplyFailed.from((e) => ({ reason: e.message })),
        Closed: E.ReplyDone,
        Silent: E.ReplyFailed.from(() => ({ reason: "silent" })),
        Flapping: E.ReplyFailed.from(() => ({ reason: "offline" })),
        Defect: E.ReplyFailed.from(() => ({ reason: "defect" })),
        Interrupted: E.ReplyDone,
      },
    }),
  }),
});

export const ReplyMachine = machine(ReplyThread, ({ S, O }) => ({
  default: S.IDLE,
  on: {
    Ask: {
      target: S.STREAMING,
      update: ({ event }) => ({ promptId: event.promptId, text: "", tools: [], errorText: "" }),
    },
  },
  states: {
    STREAMING: {
      activities: [
        O.reply.subscribe(({ memory }) => ({
          thread: memory.thread,
          promptId: memory.promptId,
        })),
      ],
      on: {
        Chunk: [
          {
            guard: ({ event }) => event.chunk.type === "error",
            target: S.FAILED,
            update: ({ event }) => ({
              errorText: event.chunk.type === "error" ? event.chunk.errorText : "",
            }),
          },
          {
            update: ({ memory, event }) =>
              event.chunk.type === "text-delta"
                ? { text: memory.text + event.chunk.delta }
                : event.chunk.type === "tool-call"
                  ? { tools: [...memory.tools, event.chunk.name] }
                  : {},
          },
        ],
        Stop: S.IDLE,                                               // unplaces O.reply -> aborts HTTP + reader
        ReplyDone: S.DONE,
        ReplyFailed: { target: S.FAILED, update: ({ event }) => ({ errorText: event.reason }) },
      },
    },
    DONE: {},
    FAILED: {},
  },
}));
```

---

### B. Browser `EventSource` SSE, `catchUp` Paging, & `Fake.stream` Test

**Traps with native browser `EventSource`:** (1) `es.onerror` emits an opaque browser `Event` with **no HTTP status**
(401, 410, 503 all look identical on `es.onerror`), and silently shadow-retries unless `es.close()` runs immediately;
use `Queue.failCauseUnsafe` (`Queue.failUnsafe` does not exist in `effect@4.1.4`), wrap `JSON.parse(ev.data)` in
`try/catch` (or `Schema.decodeUnknownResult`) so malformed SSE payloads never throw uncaught inside `onmessage`, and
guard `ev.lastEventId !== ""` so absent SSE `id:` headers do not coerce `Number("") === 0`.

```ts
import { Cause, Context, Effect, Layer, Queue, Schema, Stream } from "effect";
// NEW: stream, Feed, Fake.stream
// existing: actorRef, app, definition, Flow, machine, runtimeSetup, Fake.network, Story
import { actorRef, app, definition, Feed, Flow, machine, runtimeSetup, stream } from "@flow-state/v3";
import { Fake, Story } from "@flow-state/v3/testing";

// user-defined: NoticeItem, FeedDownError, NoticesApi, noticesStream, CustomerNotices, CustomerNoticesMachine
export const NoticeItem = Schema.Struct({ seq: Schema.Number, id: Schema.String, body: Schema.String });
export class FeedDownError extends Schema.TaggedError<FeedDownError>()("FeedDownError", {
  reason: Schema.Literals(["connection-lost", "http-error"]),
  status: Schema.optionalKey(Schema.Number),
}) {}

export class NoticesApi extends Context.Service<
  NoticesApi,
  {
    readonly open: (input: {
      readonly account: string;
      readonly from: number | undefined;
    }) => Stream.Stream<typeof NoticeItem.Type | Feed.Signal<number>, FeedDownError>;
    readonly page: (input: {
      readonly account: string;
      readonly from: number | undefined;
      readonly next: string | undefined;
    }) => Effect.Effect<Feed.CatchUpResult<typeof NoticeItem.Type, number>, FeedDownError>;
  }
>()("bank/NoticesApi") {}

export const NoticesEventSourceLive = (baseUrl: string) =>
  Layer.succeed(NoticesApi, {
    open: ({ account, from }) =>
      Feed.callback<typeof NoticeItem.Type | Feed.Signal<number>, FeedDownError>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            let active = true;
            let lastSeenSeq = from;
            const url = from === undefined ? `${baseUrl}/${account}` : `${baseUrl}/${account}?since=${from}`;
            const es = new EventSource(url);
            es.onopen = () => {
              if (active) Queue.offerUnsafe(queue, Feed.live({ head: lastSeenSeq ?? 0 }));
            };
            es.onmessage = (ev) => {
              if (!active) return;
              let parsed: { seq?: number; id: string; body: string };
              try {
                parsed = JSON.parse(String(ev.data)) as { seq?: number; id: string; body: string };
              } catch (cause) {
                active = false;
                es.close();
                Queue.failCauseUnsafe(queue, Cause.die(cause));
                return;
              }
              const idNum = ev.lastEventId !== "" ? Number(ev.lastEventId) : Number.NaN;
              const seq = Number.isFinite(idNum) ? idNum : parsed.seq;
              if (seq === undefined) {
                active = false;
                es.close();
                Queue.failCauseUnsafe(
                  queue,
                  Cause.die(new Error("Missing SSE sequence id on notice frame")),
                );
                return;
              }
              lastSeenSeq = seq;
              Queue.offerUnsafe(queue, { seq, id: parsed.id, body: parsed.body });
            };
            es.addEventListener("ping", () => {
              if (active) Queue.offerUnsafe(queue, Feed.ping);
            });
            es.onerror = () => {
              active = false;
              es.close(); // prevent native EventSource shadow-retries behind Flow's Schedule
              Queue.failCauseUnsafe(
                queue,
                Cause.fail(new FeedDownError({ reason: "connection-lost" })),
              );
            };
            return es;
          }),
          (es) => Effect.sync(() => es.close()),
        ),
      ),
    page: ({ account, from, next }) =>
      Effect.gen(function* () {
        const res = yield* Effect.tryPromise({
          try: (signal) =>
            fetch(`${baseUrl}/${account}/history?from=${from ?? 0}&cursor=${next ?? ""}`, { signal }),
          catch: () => new FeedDownError({ reason: "connection-lost" }),
        });
        if (res.status === 410) return Feed.gone({ reason: "compacted" });
        if (!res.ok) return yield* Effect.fail(new FeedDownError({ reason: "http-error", status: res.status }));
        const body = yield* Effect.tryPromise({
          try: () =>
            res.json() as Promise<{
              items: ReadonlyArray<typeof NoticeItem.Type>;
              next?: string;
              through?: number;
              proof?: string;
            }>,
          catch: () => new FeedDownError({ reason: "http-error", status: 502 }),
        });
        return body.next !== undefined
          ? Feed.more({ items: body.items, next: body.next, through: body.through })
          : Feed.done({ items: body.items, proof: body.proof ?? "ok", through: body.through });
      }),
  });

export const noticesStream = stream({
  id: "Bank/notifications",
  input: { account: Schema.String },
  output: NoticeItem,
  key: ["account"],
  services: [NoticesApi],
  delivers: "every",
  position: "seq",                                                  // NEW: position field
  reconnect: {
    while: (e) => e.reason === "connection-lost" || (e.status !== undefined && e.status >= 500),
  },
  idleTime: "30 seconds",
  subscribe: (input, { from }) =>
    Stream.service(NoticesApi).pipe(Stream.flatMap((api) => api.open({ ...input, from }))),
  catchUp: (input, { from, next }) => NoticesApi.use((api) => api.page({ ...input, from, next })),
});

export const CustomerNotices = definition({
  id: "Bank/CustomerNotices",
  states: ["WATCHING", "LOST"],
  events: { Rewind: { account: Schema.String, seq: Schema.Number } },
  internalEvents: { Noticed: { item: NoticeItem }, HistoryLost: {}, Offline: {} },
  memory: {
    account: Flow.input(Schema.String),
    items: Flow.initial(Schema.Array(NoticeItem), []),
  },
  operations: ({ E }) => ({
    notices: noticesStream.outcomes({
      value: E.Noticed.from((item) => ({ item })),
      fills: "items",
      missed: { Unproven: E.HistoryLost, Lost: E.HistoryLost, Reset: E.HistoryLost },
      failure: {
        FeedDownError: E.Offline,
        Closed: E.Offline,
        Silent: E.Offline,
        Flapping: E.Offline,
        Defect: E.Offline,
        Interrupted: E.Offline,
      },
    }),
  }),
});

export const CustomerNoticesMachine = machine(CustomerNotices, ({ S, O }) => ({
  default: S.WATCHING,
  persist: true,
  states: {
    WATCHING: {
      activities: [O.notices.subscribe(({ memory }) => ({ account: memory.account }))],
      on: {
        Noticed: { update: ({ memory, event }) => ({ items: [...memory.items, event.item] }) },
        Rewind: {
          actions: [O.notices.bookmark(({ event }) => ({ key: { account: event.account }, at: event.seq }))],
        },
        HistoryLost: S.LOST,
        Offline: S.LOST,
      },
    },
    LOST: {},
  },
}));

const fakeNotices = Fake.stream(noticesStream);                     // NEW: Fake.stream
const alice = actorRef(CustomerNoticesMachine, { account: "a1" });
const bankApp = app({ id: "bank", machines: { notices: CustomerNoticesMachine } });
const setup = runtimeSetup({ app: bankApp, services: NoticesEventSourceLive("https://bank.example") });

export const noticesStory = Story.app(setup, {
  id: "bank/notices-reconnect",
  fixtures: [fakeNotices.layer(NoticesApi)],                        // typed Effect Layer for NoticesApi
  runRules: [],
})
  .ensure(alice)
  .world(fakeNotices.live({ account: "a1" }, { head: 1 }))
  .world(fakeNotices.emit({ account: "a1" }, { seq: 2, id: "n2", body: "Paid" }))
  .reload()                                                         // resumes from persisted bookmark seq = 2!
  .world(Fake.network.offline())                                    // existing: Fake.network.offline
  .advance("10 seconds")
  .world(Fake.network.online());                                    // existing: triggers ConnectionRestored
```

---

### C. Shared WebSocket Multiplex (`Feed.multiplex`, Per-Runtime Scoped) & `AsyncIterable` Adapter

`Feed.multiplex({ key, linger?, connect })` lives in `src/host/streams.ts` (avoiding `no-effect-runtime` in
`src/contract-streams.ts`), uses the declared `key` Schema for canonical key text (no `JSON.stringify` per
`no-json-stringify`), returns a `Scope`-managed Effect (`Effect<MultiplexHub<K, A, E, Pos>, never, Scope>`) placed in
a per-Runtime `Layer` (zero module-level mutable state per `no-module-level-mutable-state`), exposes `hub.stream(key)`
to subscribers, fences stale callbacks with hub-level `epoch`, flushes active keys in `onopen`, supports `emit.live(sig,
key?)` for late-joining keys (with `Live` reconciling `Feed.live`), and bypasses non-zero `linger` on `emit.fail`:

```ts
import { Context, Effect, Layer, Schema, Stream } from "effect";
// NEW: Feed, stream
import { Feed, stream } from "@flow-state/v3";

// user-defined: BoardKey, BoardEvent, BoardWire, BoardControl, SocketLost, BoardSocket, BoardSocketLive, boardStream
export const BoardKey = Schema.Struct({ board: Schema.String });
export const BoardEvent = Schema.Struct({ seq: Schema.Number, cardId: Schema.String, column: Schema.String });
export const BoardWire = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("event"),
    board: Schema.String,
    seq: Schema.Number,
    cardId: Schema.String,
    column: Schema.String,
  }),
  Schema.Struct({ op: Schema.Literal("sub-ack"), board: Schema.String, head: Schema.Number }),
]);
export const BoardControl = Schema.Struct({ op: Schema.Literals(["sub", "unsub"]), board: Schema.String });
export class SocketLost extends Schema.TaggedError<SocketLost>()("SocketLost", { code: Schema.Number }) {}

export class BoardSocket extends Context.Service<
  BoardSocket,
  Feed.MultiplexHub<typeof BoardKey.Type, typeof BoardEvent.Type, SocketLost, number>
>()("kanban/BoardSocket") {}

const encodeControl = Schema.encodeSync(Schema.fromJsonString(BoardControl));
const decodeWire = Schema.decodeUnknownResult(Schema.fromJsonString(BoardWire));

// Per-Runtime scoped Layer: zero module-level mutable state; Effect Scope disposes socket on runtime close.
export const BoardSocketLive = Layer.effect(
  BoardSocket,
  Feed.multiplex({                                                  // NEW: Feed.multiplex (linger: 0 default)
    key: BoardKey,
    linger: 0,
    connect: ({ activeKeys, add, remove, emit, signal }) =>
      Effect.gen(function* () {
        const ws = yield* Effect.acquireRelease(
          Effect.sync(() => new WebSocket("wss://boards.example/ws")),
          (sock) =>
            Effect.sync(() => {
              sock.onopen = null;
              sock.onmessage = null;
              sock.onclose = null;
              sock.close(1000);
            }),
        );
        ws.onopen = () => {
          if (signal.aborted) return; // hub also checks its per-connection epoch before dispatching emit.*
          for (const key of activeKeys()) ws.send(encodeControl({ op: "sub", ...key }));
          emit.live({ head: 0 });
        };
        ws.onmessage = (ev) => {
          if (signal.aborted) return;
          const decoded = decodeWire(String(ev.data));
          if (decoded._tag === "Failure") return;
          const msg = decoded.success;
          if (msg.op === "sub-ack") emit.live({ head: msg.head }, { board: msg.board }); // late-joining key
          else emit.to({ board: msg.board }, { seq: msg.seq, cardId: msg.cardId, column: msg.column });
        };
        ws.onclose = (ev) => {
          if (!signal.aborted) emit.fail(new SocketLost({ code: ev.code })); // bypasses any non-zero linger
        };
        add((key) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(encodeControl({ op: "sub", ...key }));
        });
        remove((key) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(encodeControl({ op: "unsub", ...key }));
        });
      }),
  }),
);

export const boardStream = stream({
  id: "Kanban/boardEvents",
  input: { board: Schema.String },
  output: BoardEvent,
  key: ["board"],
  services: [BoardSocket],
  delivers: "every",
  position: "seq",
  subscribe: (input) =>
    // Subscriber calls `hub.stream(key)` on the scoped MultiplexHub service!
    Stream.service(BoardSocket).pipe(Stream.flatMap((hub) => hub.stream({ board: input.board }))),
});

// AsyncIterable helper: `Channel.fromAsyncIterable` (Effect v4 Channel.ts) DOES await `iter.return()` when
// `!pulling`, firing it synchronously without await only while a `next()` promise is pending (because JS
// async generators queue `.return()` behind pending `.next()`). Pairing `Effect.abortSignal` cancels hung
// iterators immediately on interrupt!
export const abortableAsyncIterable = <A, E>(
  open: (signal: AbortSignal) => AsyncIterable<A>,
  onError: (cause: unknown) => E,
): Stream.Stream<A, E> =>
  Stream.unwrap(
    Effect.map(Effect.abortSignal, (signal) => Stream.fromAsyncIterable(open(signal), onError)),
  );
```

---

## 4. Exact TypeScript Surface (`PT1`-`PT8` & Census Compliance)

### A. Core Type Signatures (`src/contract-streams.ts`, `src/contract-types.ts`, `src/tokens.ts`)

```ts
// NEW: accepts Fields or service-free Schema.Codec (RD = never, RE = never synchronous encode/decode)
export type SchemaSpec<T = unknown> = Fields | Schema.Codec<T, unknown, never, never>;

export type SpecType<S> =
  S extends Fields ? StructType<S> : S extends Schema.Codec<infer A, unknown, never, never> ? A : never;

type RequiredKeyOf<T> = {
  readonly [P in keyof T]-?: Record<never, never> extends Pick<T, P> ? never : P;
}[keyof T];

// KeySpec<In> & StreamKeyRecord work off SpecType<In> (fixing contract-types.ts:288 Fields constraint!):
export type KeySpec<In extends SchemaSpec> =
  SpecType<In> extends Readonly<Record<string, unknown>>
    ? string extends keyof SpecType<In>
      ? readonly []
      : ReadonlyArray<RequiredKeyOf<SpecType<In>> & string>
    : readonly [];

export type StreamKeyRecord<InType, Key extends ReadonlyArray<string>> = Pick<
  InType,
  Key[number] & keyof InType
>;

type HasCatchUpOf<C> =
  C extends { readonly catchUp: (...args: ReadonlyArray<never>) => unknown } ? true : false;

// Inferred E & R span BOTH subscribe and catchUp without NoInfer blocking inference (`NoInfer<E>` only on `while`):
export const stream: <
  const In extends SchemaSpec,
  const Out extends SchemaSpec,
  const Key extends KeySpec<In>,
  ES,
  EC = never,
  const S extends Services = readonly [],
  RS extends ServiceIds<S> = never,
  RC extends ServiceIds<S> = never,
  const D extends "every" | "latest" = "every",
  const Pos extends keyof SpecType<Out> & string = never,
  const X extends StreamConfigBase<In, Out, Key, ES, EC, S, RS, RC, D, Pos> =
    StreamConfigBase<In, Out, Key, ES, EC, S, RS, RC, D, Pos>,
>(
  config: X & PositionCheck<Out, Pos>,
) => StreamContract<
  SpecType<In>,
  SpecType<Out>,
  StreamKeyRecord<SpecType<In>, Key>,
  ES | EC,
  RS | RC,
  D,
  Pos,
  HasCatchUpOf<X>
>;
```

Key type integration rules (`PT1`-`PT4`):
1. **`Bound`, `Handles`, `SnapshotOperation`, `PlacedStreamHandle` (`src/definition.ts:302`, `src/tokens.ts`):**
   `Bound` adds `"stream"` to its union (`Bound<"write" | "read" | "stream", ...>` in `src/definition.ts:302` as well
   as `contract.ts`). `Handles` maps `"stream"` to `PlacedStreamHandle`:
   - `subscribe(select, { when? })` and `subscribe.each(select, { when? })`
   - `refetch`: **`ActionToken<unknown, Id> & (<Ev>(key: (input: SelectArg<M, Ev>) => K) => ActionToken<Ev, Id>)`**
     (callable AND bare token, matching `WriteHandle.retry` at `src/tokens.ts:163`!)
   - `get(operations, key?)` -> `Option.Option<EveryStreamRow<E, K> | LatestStreamRow<A, E, K>>`
   - `bookmark(select)` (only when `[Pos] extends [never]` is false): unkeyed `{ at: Pos | undefined }`, keyed
     `{ key: K; at: Pos | undefined }`.
2. **`isWriteRow` (`core/rows.ts:65`) & `LatestStreamRow` (@plan.Operations.O6):** `core/rows.ts:65` currently checks
   `!Predicate.hasProperty(row, "_tag")`. Because `StreamRow` has `kind: "stream"` and no `_tag`, `isWriteRow` MUST
   exclude `kind: "stream"` rows. Inside `LatestStreamRow`, `value` is `A | undefined`.
3. **PT4 Census Compliance (`tests/types/census.test-d.ts`):** `EveryStreamRow` and `LatestStreamRow` default `K =
   Record<never, never>` (never `Values`), preventing `ValuesLike extends M` leaks. `Fake.stream` returns `StreamWord`
   containing only typed/JSON primitives (zero `Values`, `unknown[]`, or `object`), and `Step.world`, `Story.world`,
   `MachineStory.world`, and `Story.app({ world })` widen to `WorldWord | StreamWord` cleanly with `ErasedIn = never`.

### B. Exact `PT7` Pins (`tests/types/streams.test-d.ts`)

**Positive exact `toEqualTypeOf` pins:**
- `O.notices.get(snapshot.operations, { account: "a1" })` `toEqualTypeOf<Option.Option<EveryStreamRow<FeedDownError, {
  readonly account: string }>>>()`.
- Both `O.notices.refetch` (bare token) and `O.notices.refetch(({ event }) => ({ account: event.account }))` compile.
- Helper typed with `typeof NoticeItem.Type` and `BodyTokens<typeof ReplyThread>` compiles with zero manual annotations
  on `stream(...)`, `outcomes(...)`, or `machine(...)`.
- `snapshot.operations.notices` on keyed stream matches `ReadonlyArray<EveryStreamRow<...>>`; unkeyed `latest` matches
  `LatestStreamRow<...> | undefined`.

**Negative `@ts-expect-error` pins:**
- Serviceful `Schema.Codec` (`Schema.Codec<T, unknown, SomeService>`) in `input` or `output` -> error.
- Optional field named in `key: [...]` -> error.
- `position: "seq"` on `"latest"`, or `position: "typo"` on `"every"` -> error.
- `catchUp` on `"latest"` or unpositioned `"every"` -> error.
- `reconnect` without `idleTime`, or `idleTime` without `reconnect` -> error.
- `subscribe` or `catchUp` requiring a service absent from `services` -> error.
- `"every"` `outcomes` missing `value`, `missed`, `fills`, `failure`, a `FeedFailureTag`, or `Flow.ignore` -> error.
- `"every"` `outcomes` passing `pages` without `catchUp`, or `fills` on missing/`string` field -> error.
- `"latest"` `outcomes` passing `missed`, `fills`, or `pages` -> error.
- `O.x.bookmark` on `"latest"` or unpositioned `"every"` -> error; missing `key` on keyed `bookmark` -> error.
- `O.x.get(operations)` missing key on keyed stream, extra key on unkeyed stream, or foreign machine map -> error.
- `Fake.stream(noticesStream).layer(WrongService)` -> layer type mismatch error.
- `Feed.more` / `Feed.done` / `Feed.gone` `items` or `through` mismatching `Out` / `Pos` (`Feed.Signal<WrongPos>`) ->
  error; `Fake.stream` `.emit` / `.fail` with wrong key/value/error -> error.

---

## 5. Honest Host Pull Loop, Entity Store Seam, Scaling & Wiring Traps

### A. Host Pull Loop, `AckStreamPull`, & `pagehide` / `bfcache` Truth (`src/host/streams.ts`, `driver.ts`)

`Feed.callback` wraps `Stream.callback`, whose `Queue.make()` defaults to `capacity: Infinity` (`effect/Queue`) unless
the caller supplies explicit `bufferSize` / `strategy`. Pull backpressure operates between `Stream.toPull`
(`host/streams.ts`) and core: at most ONE `Input.StreamBatch` is in flight per active call, and `driver.ts` resolves
`Command.AckStreamPull`'s `Deferred` **AFTER `publication.publish()`** in `sliceEnd()` (NOT inside `perform(command)`
which runs before `sliceEnd()`!).

On `pagehide`, `driver.ts#interruptCalls()` cancels active stream fibers and buffers tagged stream entries in
`pagehideCalls` while Open (`edge.ts` flushes `AtOnce`). On `pageshow` (`PageResume`), `resumeAfterPagehide()` does NOT
route them into `Input.StreamEnded(Interrupted)` -> `Down { Interrupted }`: instead it emits `Input.PageResumed` so core
reconnects them (`Waiting` if any predecessor releasing call remains, else `Connecting`) and applies @spec.Streams.Q2
`idleGraceMs` re-arm. **Honest scope:** `PageResume` (`pageshow`) covers `bfcache` freeze/restore cycles ONLY, NOT plain
background-throttled hidden tabs (@spec.Host R17 forbids `freeze`/`resume` listeners on the host).

### B. Entity Store `listen(stream)` Seam (@plan.EntityDomains.O1, @task.V3.T24)

Entity Store listens connect via `StreamTarget.StoreListen { listenerId, scopeKey }`, which **carries NO persisted
bookmark** (@plan.EntityDomains.O1):
- **Non-actor identity:** `StreamSessionKey` keys by `listenerId` + `scopeKey` + `operation` + `keyText` (requiring no
  `ActorId` or `SubjectKey`).
- **Frame delivery & doubt (`onBatch`):** Delivers `Entity.delta` / `Entity.row` / `Entity.delete` frames; a delta
  missing its required version drops cleanly and reports `Act.InvalidUpdate` / `Defect` (`Act.InvalidUpdate` and
  `CleanupOf` accept optional/store target rather than requiring `ActorId`); unversioned frames differing from unechoed
  store writes enter Entity Store doubt until confirmed.
- **Gap lifecycle (`onGap`):** Emits `Unproven`, `Lost`, `Reset`, end, or release (`1 -> 0`) so Entity Store refetches
  covered answers that have subscribers and marks remaining covered answers stale.

### C. Eliminating Quadratic Placement Clones & Truthful Batch Costs

1. **Per-life inner placements draft (`entry-view.ts#withOne`, `entry-placements.ts`, `O(N^2) -> O(N)`):** Existing
   `withOne` calls `new Map(kept)` cloning the per-life inner `Map<string, Held<Placement>>` on every placement
   add/remove. Drafting BOTH outer `world.placements` and the target life's inner `Map` ONCE per `placeScopes` pass
   reduces `256`-room `.each` updates (`home/liveReadings`) from `O(N^2)` to `O(N)`.
2. **`reconcile` `byScope` push (`core/instances.ts`, `O(C^2) -> O(C)`):** Replace `[...existing, next]` array copy in
   the local grouping map with `.push()`.
3. **Single per-chunk delivery (`O(1)` vs `H` holders):** Multiple placements of the same `(actor, subject, operation,
   keyText)` share one `StreamSession` and deliver ONCE per chunk (`O(1)`), not `H` times per chunk.
4. **Honest per-turn vs per-slice costs (`core/apply.ts` & `core/placements.ts:28`):**
   - `core/apply.ts` (`tx.env.admit(turn.memory)`, `shownIn`, `Act.Published`) and `core/serve.ts` (`tx.env.admit`) run
     per turn across `K <= RuntimeDefaults.streamBatchYield` (`64`, fairness yield matching `core/defaults.ts`) turns;
     `makeFreezer()` `WeakSet` skips unchanged subgraphs, while host `Publication.publish()`, `tx.draft` flush, and
     `Later` persistence marks coalesce to once per slice (`sliceEnd()`).
   - `core/placements.ts:28` currently scans all `entries.placementsOf(incarnation)` (`O(P_inc)`) even when one scope
     changed. Indexing placements per scope and batching `shownIn`/`Act.Published` are future optimization targets —
     NOT claimed `O(1)` today.
5. **Indexed scans:** `O.x.get` reads `Snapshot`'s `ReadonlyMap` (`O(1)`), `flappingSessions` wakes only flapping keys
   (`O(F)`), and `releasingByActor` avoids scanning `world.releasing` inside `callIssues` (`O(R_actor)`).

### D. Rigorous Big-O Complexity Table

Symbols: `N` = `.each` keys; `K` = `streamBatchYield` (`<= 64`); `P` = page items; `M` = repair buffer items; `P_inc` =
incarnation placements; `F` = flapping sessions; `B_k` / `B_b` = bookmark count & bytes; `R_a` = actor releasing calls.

| Operation                      | Time                     | Space    | Mechanism & Caveats                               |
| ------------------------------ | ------------------------ | -------- | ------------------------------------------------- |
| Incoming `"latest"` chunk      | `O(1)`                   | `O(1)`   | Host coalesces values; 1 turn + 1 slice mark.     |
| `"every"` burst (`K <= 64`)    | `O(K)` + `O(1)`          | `O(K)`   | Per-turn `admit`/`shownIn`; 1 host `publish`.     |
| Placement (`N` `.each` copies) | `O(N)` (was `O(N^2)`)    | `O(N)`   | Single inner `placements` draft + `byScope` push. |
| Placement check on scope       | `O(P_inc)`               | `O(0)`   | `placements.ts:28` scans `placementsOf` (target). |
| Shared `(actor, op, key)`      | `O(1)`                   | `O(1)`   | Refcounted `StreamHolders`; 1 delivery per chunk. |
| `catchUp` & tail dedupe        | `O(P)` + `O(M)`          | `O(M)`   | Ordered page delivery + tail drain `> through`.   |
| Reload / restore (`B_k`)       | `O(B_k + B_b)`           | `O(B_k)` | Stage-2 per-leaf decode; corrupt reset `O(1)`.    |
| `O.x.get`, wake, `callIssues`  | `O(1)`, `O(F)`, `O(R_a)` | `O(0)`   | `Map`, `flappingSessions`, `releasingByActor`.    |

### E. Builder Wiring Checklist (Verified Codebase Traps)

- `src/contract-types.ts:288`: generalize `KeySpec<In>` & `StreamKeyRecord` off `SpecType<In>`, not `Fields`.
- `src/definition.ts:302` & `src/tokens.ts`: widen `Bound` with `"stream"`, type `O.x.refetch` as `ActionToken & fn`.
- `src/core/rows.ts:65`: update `isWriteRow` to exclude `kind: "stream"` rows.
- `src/core/evidence.ts:185` / `evidence-of.ts:100`: give `Act.InvalidUpdate` & `CleanupOf` optional/store target.
- `src/core/checks.ts` vs `catalog.ts`: keep `CHECKS` static-only; route `FillsOtherKey` & runtime `DuplicateSession`
  to `CATALOG` (`ReportCode`) via `Act.Reported`.
- `src/core/record-shape.ts:337`, `record-structure.ts:157-161`, `admit-position.ts`, `record.ts`, `persist.ts`:
  `bookmarks: Schema.optionalKey(...)` omitted when empty on `PositionFields` & `Instance`, `envelopeOf` `[6, 7, 8]`,
  `corruptBookmarks` returned separately from `FieldDropped`, `encodePosition`/`texts` propagating omitted-leaf
  `UnencodableValue`, and `core/stamp.ts#signatureOf` covering `delivers`/`position`/`output`.
- `src/core/apply.ts:461`: `stepStreamBatch` inspects `apply(...)` return for `Change.Refused` (`loopGuard`) +
  `drainYield`.
- `src/core/alarm-drift.ts`, `call-work.ts`, `actor-writes.ts`: cover `StreamIdle`/`StreamReconnect`, `workOfCall` for
  stream calls, and `dropped` releasing actor/instance streams.
- `src/host/driver.ts` & `close.ts`: resolve `AckStreamPull` in `sliceEnd()` AFTER `publication.publish()`, tag
  `pagehideCalls` streams for `Input.PageResumed`, and share one `5s` `disposalBound` across `close.ts` 2-stage wait
  deduplicating `Act.ReleaseOverdue`.
- `src/host/testing/*`: widen `Step.world`, `MachineStory.world`, `Story.app({ world })` alongside `Story.world`.

---

## 6. Accepted Decisions & Open Design Questions

### Accepted Decisions (2026-11-27)

- **Q1. Silent recovery before outcomes (`idleTime` + `Silent`)** [decided: user 2026-11-27] (@spec.Streams.Q1):
  Recover silently via `Reconnecting` on `Alarm.StreamIdle`; emit `failure.Silent` ONLY if `reconnect` stops/exhausts
  after silence.
  Why: recovers transparently before firing outcomes, avoiding spurious `Silent` transitions on transient stalls.
  Reverse: emit `failure.Silent` immediately on every `idleTime` expiry while retrying.

- **Q2. `idleTime` across `bfcache` (`PageResume` / `pageshow`)** [decided: user 2026-11-27] (@spec.Streams.Q2): Grant
  one short grace re-arm (`idleGraceMs`) via `Input.PageResumed` on `PageResume` (`pageshow`) — keeping @spec.Host
  R17's no-freeze-listener rule — while plain hidden tabs and Stories remain strictly monotonic.
  Why: avoids spurious `Silent` on `bfcache` resume without adding forbidden freeze/resume listeners.
  Reverse: enforce raw wall-clock `now + idleTime` unconditionally across `pageshow` restore.

- **Q3. Slice bookmark partition key `[operation][keyText]`** [decided: user 2026-11-27] (@spec.Streams.Q3): Key
  `PositionFields.bookmarks` and `Instance.bookmarks` by `[operation][keyText]` (amending @spec.Records line 286).
  Why: isolates two operations in one actor sharing one `stream` contract, matching `schedules`.
  Reverse: key by `[contract][keyText]` per @spec.Records line 286.

- **Q4. `Feed.multiplex` ownership and `linger: 0` default** [decided: user 2026-11-27] (@spec.Streams.Q4): Ship
  `Feed.multiplex({ key, linger?, connect })` beside `Feed` (@plan.Operations.O4) with default `linger: 0` and scoped
  hub runtime in `src/host/`.
  Why: deterministic `1 -> 0` teardown in Stories/`ReleaseOverdue` with opt-in `linger` when debouncing flicker.
  Reverse: non-zero default linger, or keeping `multiplex` strictly as a userland pattern in docs.

### Open Questions for Decision Round

- **Q5. Silent-loop prevention across `Live` with zero data (`Q1 A`)** [open: 2026-11-27; recommend A]
  (@spec.Streams.Q5): Under `Q1 A`, if a server connects (`Feed.live() -> Live`) and hangs with ZERO data frames
  until `Alarm.StreamIdle`, resetting `reconnectAttempt` immediately on `Feed.live()` loops `Live -> Silent ->
  Reconnecting -> Live` forever without ever delivering `failure.Silent`.
  - **Option A (Recommend):** Reset `reconnectAttempt`, `reconnectSeries`, and `reconnectCause` in `Live` ONLY once real
    data or `catchUp` progress arrives, so repeated connect-then-hang cycles still exhaust `reconnect` and deliver
    `failure.Silent`.
  - **Option B:** Reset `reconnectAttempt` immediately on entering `Live`.

- **Q6. `"latest"` bookmark `heard` flag on reload** [open: 2026-11-27; recommend B] (@spec.Streams.Q6):
  @plan.Operations.O4 (line 341) and @plan.Persistence.O2 (line 68) include `heard` on `"latest"` bookmarks so an
  unchanged confirmation after reload avoids overwriting restored drafts (@plan.Persistence.O2 line 63), whereas R4
  clears `row.value = undefined` on disconnect/reload.
  - **Option A:** Omit `heard` so every fresh post-reload `"latest"` frame fires `outcomes.value` (and amend
    @plan.Operations.O4 & @plan.Persistence.O2).
  - **Option B (Recommend):** Keep `heard` (`Equal.equals` check suppressing unchanged post-reload `value` once) per
    @plan.Operations.O4 & @plan.Persistence.O2.
