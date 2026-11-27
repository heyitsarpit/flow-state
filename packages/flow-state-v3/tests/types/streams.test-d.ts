/* oxlint-disable flow-state/paired-refusals, import/namespace, lint-bomb/no-optional-domain-properties -- limit pins: unbuilt Stream words sit under build-lifted directives alongside permanent two-sided refusals */
import { Context, Duration, Effect, Layer, Option, Schema, Scope, Stream } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import * as Root from "../../src/index.ts";
import {
  actorRef,
  app,
  type BodyTokens,
  definition,
  Flow,
  machine,
  type Snapshot,
  runtimeSetup,
} from "../../src/index.ts";
import type * as Testing from "../../src/host/testing/index.ts";
import { Fake, Story } from "../../src/host/testing/index.ts";

const NoticeItem = Schema.Struct({
  seq: Schema.Number,
  id: Schema.String,
  body: Schema.String,
});

const LatestSignalItem = Schema.Struct({ status: Schema.String });

class NoticesService extends Context.Service<
  NoticesService,
  {
    readonly open: (input: { readonly account: string }) => Stream.Stream<typeof NoticeItem.Type>;
  }
>()("test/Streams/NoticesService") {}

class OtherService extends Context.Service<OtherService, { readonly ping: Effect.Effect<void> }>()(
  "test/Streams/OtherService",
) {}

class CodecService extends Context.Service<
  CodecService,
  { readonly decodeId: (raw: string) => Effect.Effect<string> }
>()("test/Streams/CodecService") {}

declare const servicefulCodec: Schema.Codec<string, string, CodecService>;
declare const noticesLayer: Layer.Layer<NoticesService>;

const ConcreteFeedFailure = Schema.Union([
  Schema.TaggedStruct("Closed", {}),
  Schema.TaggedStruct("Silent", {}),
  Schema.TaggedStruct("Flapping", {}),
  Schema.TaggedStruct("Defect", { cause: Schema.Unknown }),
  Schema.TaggedStruct("Interrupted", {}),
]);

type ConcreteFeedFailureType = typeof ConcreteFeedFailure.Type;

describe("stream contract construction and Schema/Key/Service constraints (Streams R1, R15)", () => {
  it("accepts plain output field maps and Schema.Struct with matching position, key, reconnect, and idleTime, while refusing invalid configs", () => {
    // @ts-expect-error T25 builds stream; delete this line when it types
    const fieldOutputStream = Root.stream({
      id: "Test/FieldOutput",
      input: { account: Schema.String },
      output: { seq: Schema.Number, body: Schema.String },
      key: ["account"],
      services: [NoticesService],
      delivers: "every",
      position: "seq",
      reconnect: {
        while: (err: Error) => err.message !== "fatal",
        schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(2), attempts: 2 },
      },
      idleTime: Duration.seconds(15),
      // @ts-expect-error T25 builds stream subscribe param; delete this line when it types
      subscribe: ({ account }) =>
        Stream.unwrap(Effect.map(NoticesService, (api) => api.open({ account }))),
      // @ts-expect-error T25 builds stream catchUp params; delete this line when it types
      catchUp: (_input, { from }) =>
        // @ts-expect-error T25 builds Feed.done; delete this line when it types
        Effect.succeed(Root.Feed.done({ items: [], proof: "ok", through: from ?? 0 })),
    });

    // @ts-expect-error T25 builds stream; delete this line when it types
    const latestUnkeyed = Root.stream({
      id: "Test/LatestUnkeyed",
      input: {},
      output: LatestSignalItem,
      key: [],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.succeed({ status: "ready" }),
    });

    // @ts-expect-error T25 builds StreamContract; delete this line when it types
    type ExpectedFieldContract = Root.StreamContract<
      { readonly account: string },
      { readonly seq: number; readonly body: string },
      { readonly account: string },
      never,
      "test/Streams/NoticesService",
      "every",
      "seq",
      true
    >;

    // @ts-expect-error T25 builds StreamContract; delete this line when it types
    type ExpectedLatestContract = Root.StreamContract<
      Record<never, never>,
      { readonly status: string },
      Record<never, never>,
      never,
      never,
      "latest",
      never,
      false
    >;

    expectTypeOf(fieldOutputStream).toEqualTypeOf<ExpectedFieldContract>();
    expectTypeOf(latestUnkeyed).toEqualTypeOf<ExpectedLatestContract>();

    // @ts-expect-error Streams R1: typo position field ("sequence" vs "seq") is refused
    Root.stream({
      id: "Bad/Position",
      input: { account: Schema.String },
      output: { seq: Schema.Number, body: Schema.String },
      key: ["account"],
      services: [],
      delivers: "every",
      position: "sequence",
      subscribe: () => Stream.empty,
    });

    // @ts-expect-error Streams R1: position on "latest" stream is refused
    Root.stream({
      id: "Bad/LatestPosition",
      input: {},
      output: { seq: Schema.Number },
      key: [],
      services: [],
      delivers: "latest",
      position: "seq",
      subscribe: () => Stream.empty,
    });

    // @ts-expect-error Streams R1: catchUp requires positioned "every" stream
    Root.stream({
      id: "Bad/UnpositionedCatchUp",
      input: { account: Schema.String },
      output: NoticeItem,
      key: ["account"],
      services: [],
      delivers: "every",
      subscribe: () => Stream.empty,
      catchUp: () => Effect.die("unreachable"),
    });

    // @ts-expect-error Streams R1: reconnect requires idleTime (must appear together or neither)
    Root.stream({
      id: "Bad/ReconnectOnly",
      input: {},
      output: LatestSignalItem,
      key: [],
      services: [],
      delivers: "latest",
      reconnect: { schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(1) } },
      subscribe: () => Stream.empty,
    });

    // @ts-expect-error Streams R1: idleTime without reconnect is refused
    Root.stream({
      id: "Bad/IdleOnly",
      input: {},
      output: LatestSignalItem,
      key: [],
      services: [],
      delivers: "latest",
      idleTime: Duration.seconds(10),
      subscribe: () => Stream.empty,
    });

    // @ts-expect-error Streams R1: serviceful Schema.Codec (RD !== never) is refused in output
    Root.stream({
      id: "Bad/ServicefulCodec",
      input: {},
      output: { seq: Schema.Number, id: servicefulCodec },
      key: [],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.empty,
    });

    // @ts-expect-error Streams R1: optional field named in key is refused
    Root.stream({
      id: "Bad/OptionalKey",
      input: { account: Schema.optionalKey(Schema.String) },
      output: NoticeItem,
      key: ["account"],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.empty,
    });

    // @ts-expect-error Streams R1: undeclared service requirement in subscribe is refused
    Root.stream({
      id: "Bad/MissingService",
      input: { account: Schema.String },
      output: NoticeItem,
      key: ["account"],
      services: [],
      delivers: "latest",
      subscribe: () =>
        Stream.unwrap(Effect.map(NoticesService, (api) => api.open({ account: "a1" }))),
    });
  });
});

describe("StreamRow, O.x handles, Snapshot.operations, and zero-annotation BodyTokens/.Type (Streams R2, R13, R15)", () => {
  it("types EveryStreamRow, LatestStreamRow, O.x.get, O.x.subscribe.each, callable+token O.x.refetch, and O.x.bookmark with zero annotations", () => {
    // @ts-expect-error T25 builds EveryStreamRow; delete this line when it types
    type AccountNoticeRow = Root.EveryStreamRow<OtherService, { readonly account: string }>;

    // @ts-expect-error T25 builds LatestStreamRow; delete this line when it types
    type UnkeyedStatusRow = Root.LatestStreamRow<{ readonly status: string }, OtherService>;

    // @ts-expect-error T25 builds FeedFailure; delete this line when it types
    type BuiltFeedFailure = Root.FeedFailure;

    expectTypeOf<BuiltFeedFailure>().toEqualTypeOf<ConcreteFeedFailureType>();

    expectTypeOf<AccountNoticeRow>().toEqualTypeOf<{
      readonly kind: "stream";
      readonly key: { readonly account: string };
      readonly connection:
        | "Waiting"
        | "Connecting"
        | "Live"
        | "Repairing"
        | "Reconnecting"
        | "Flapping"
        | "Down";
      readonly drop: { readonly at: number } | undefined;
      readonly failure: OtherService | ConcreteFeedFailureType | undefined;
      readonly catchingUp: boolean;
    }>();

    type ConcreteUnkeyedStatusRow = {
      readonly kind: "stream";
      readonly key: Record<never, never>;
      readonly connection:
        | "Waiting"
        | "Connecting"
        | "Live"
        | "Repairing"
        | "Reconnecting"
        | "Flapping"
        | "Down";
      readonly drop: { readonly at: number } | undefined;
      readonly failure: OtherService | ConcreteFeedFailureType | undefined;
      readonly value: { readonly status: string } | undefined;
      readonly last:
        | { readonly value: { readonly status: string }; readonly at: number }
        | undefined;
    };

    expectTypeOf<UnkeyedStatusRow>().toEqualTypeOf<ConcreteUnkeyedStatusRow>();

    // Zero-annotation user helper snippet off Schema .Type and BodyTokens.
    const summarizeNotice = (item: typeof NoticeItem.Type) => `${String(item.seq)}:${item.body}`;

    // @ts-expect-error T25 builds stream; delete this line when it types
    const notices = Root.stream({
      id: "TypePin/notices",
      input: { account: Schema.String },
      output: NoticeItem,
      key: ["account"],
      services: [NoticesService],
      delivers: "every",
      position: "seq",
      // @ts-expect-error T25 builds stream subscribe param; delete this line when it types
      subscribe: ({ account }) =>
        Stream.unwrap(Effect.map(NoticesService, (api) => api.open({ account }))),
    });

    // @ts-expect-error T25 builds stream; delete this line when it types
    const latest = Root.stream({
      id: "TypePin/status",
      input: {},
      output: LatestSignalItem,
      key: [],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.succeed({ status: "ok" }),
    });

    const Watcher = definition({
      id: "TypePin/Watcher",
      states: ["ACTIVE"],
      events: {
        Refresh: {},
        RefreshFor: { account: Schema.String },
        Rewind: { seq: Schema.Number },
      },
      internalEvents: {
        Got: { summary: Schema.String },
        Gap: {},
        Down: {},
        Status: { status: Schema.String },
      },
      memory: {
        accounts: Flow.initial(Schema.Array(Schema.String), []),
        log: Flow.initial(Schema.Array(Schema.String), []),
        headline: Flow.initial(Schema.String, ""),
      },
      operations: ({ E }) => ({
        notices: notices.outcomes({
          fills: "log",
          // @ts-expect-error T25 builds stream outcome item type; delete this line when it types
          value: E.Got.from((item) => ({ summary: summarizeNotice(item) })),
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: E.Down,
            Silent: E.Down,
            Flapping: E.Down,
            Defect: E.Down,
            Interrupted: E.Down,
          },
        }),
        status: latest.outcomes({
          // @ts-expect-error T25 builds stream outcome item type; delete this line when it types
          value: E.Status.from((v) => ({ status: v.status })),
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

    const selectEachAccounts = ({ memory }: { readonly memory: typeof Watcher.Memory.Type }) =>
      memory.accounts.map((account) => ({ account }));

    const buildBody = ({ S, O }: BodyTokens<typeof Watcher>) => ({
      default: S.ACTIVE,
      states: {
        ACTIVE: {
          activities: [
            O.notices.subscribe.each(selectEachAccounts),
            O.status.subscribe(() => ({})),
          ],
        },
      },
      on: {
        Refresh: { actions: [O.notices.refetch] },
        RefreshFor: {
          // @ts-expect-error T25 builds callable refetch(key); delete this line when it types
          actions: [O.notices.refetch(({ event }) => ({ account: event.account }))],
        },
        Rewind: {
          // @ts-expect-error T25 builds bookmark; delete this line when it types
          actions: [O.notices.bookmark(({ event }) => ({ key: { account: "a1" }, at: event.seq }))],
        },
      },
    });

    const WatcherMachine = machine(Watcher, buildBody);
    const watcherRef = actorRef(WatcherMachine, "w1");

    const checkRows = (snap: Snapshot<typeof Watcher>) => {
      const oneRow = Watcher.O.notices.get(snap.operations, { account: "a1" });
      const unkeyedRow = Watcher.O.status.get(snap.operations);

      expectTypeOf(oneRow).toEqualTypeOf<Option.Option<AccountNoticeRow>>();
      expectTypeOf(unkeyedRow).toEqualTypeOf<Option.Option<UnkeyedStatusRow>>();

      expectTypeOf(snap.operations.notices).toEqualTypeOf<ReadonlyArray<AccountNoticeRow>>();
      expectTypeOf(snap.operations.status).toEqualTypeOf<ConcreteUnkeyedStatusRow | undefined>();

      return {
        missingKeyGet: () => Watcher.O.notices.get(snap.operations),
        latestNoBookmark: () => Watcher.O.status.bookmark(() => ({ at: 0 })),
      };
    };

    const _badFillsDef = () =>
      definition({
        id: "TypePin/BadFills",
        states: ["A"],
        events: {},
        internalEvents: { X: {}, Y: {} },
        memory: { bad: Flow.initial(Schema.String, "") },
        operations: ({ E }) => ({
          // @ts-expect-error Streams R2: bad string memory field fails ValidFills constraint
          notices: Root.stream({
            id: "TypePin/noticesBad",
            input: { account: Schema.String },
            output: NoticeItem,
            key: ["account"],
            services: [],
            delivers: "every",
            position: "seq",
            subscribe: () => Stream.empty,
          }).outcomes({
            fills: "bad",
            value: E.X,
            missed: { Unproven: E.Y, Lost: E.Y, Reset: E.Y },
            failure: { Closed: E.Y, Silent: E.Y, Flapping: E.Y, Defect: E.Y, Interrupted: E.Y },
          }),
        }),
      });

    // @ts-expect-error Streams R2: "latest" outcomes reject missed/fills/pages
    void Root.stream({
      id: "TypePin/statusBad",
      input: {},
      output: LatestSignalItem,
      key: [],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.empty,
    }).outcomes({ missed: { Unproven: Watcher.E.Gap } });

    void app({ id: "tp", machines: { w: WatcherMachine } });
    void runtimeSetup;
    void watcherRef;
    void noticesLayer;
    void checkRows;
    void _badFillsDef;
  });
});

describe("Feed.*, Feed.multiplex, and Fake.stream Census-clean Story pins (Streams R9, R14, R15)", () => {
  it("types Feed constructors, scoped Feed.multiplex, Fake.stream layer/world words, and refuses wrong services or payloads", () => {
    const HubKey = Schema.Struct({ room: Schema.String });

    // @ts-expect-error T25 builds Feed.multiplex; delete this line when it types
    const multiplexEffect = Root.Feed.multiplex({
      key: HubKey,
      linger: 0,
      // @ts-expect-error T25 builds Feed.multiplex connect params; delete this line when it types
      connect: ({ activeKeys, add, remove, emit }) =>
        Effect.sync(() => {
          for (const k of activeKeys()) emit.to(k, { ok: true });
          emit.live({ proof: "ok" });
          // @ts-expect-error T25 builds Feed.multiplex add key param; delete this line when it types
          add((k) => emit.live({ head: 1 }, k));
          remove(() => undefined);
          emit.fail(new Error("closed"));
        }),
    });

    expectTypeOf(multiplexEffect).toExtend<Effect.Effect<unknown, never, Scope.Scope>>();

    // @ts-expect-error T25 builds Fake.stream.layer; delete this line when it types
    const goodNoticesContract = Root.stream({
      id: "FakePin/notices",
      input: { account: Schema.String },
      output: NoticeItem,
      key: ["account"],
      services: [NoticesService],
      delivers: "every",
      position: "seq",
      subscribe: () => Stream.empty,
    });

    // @ts-expect-error T25 builds Fake.stream.layer; delete this line when it types
    const goodLayer = Fake.stream(goodNoticesContract).layer(NoticesService);

    expectTypeOf(goodLayer).toEqualTypeOf<Layer.Layer<NoticesService, never, Testing.FakeWorld>>();

    // @ts-expect-error Streams R14: Fake.stream.layer rejects service absent from contract
    void Fake.stream(goodNoticesContract).layer(OtherService);

    // @ts-expect-error Streams R14: Fake.stream.emit rejects malformed key or item payload
    void Fake.stream(goodNoticesContract).emit({ wrongKey: "x" }, { seq: "bad" });

    // @ts-expect-error Streams R1: Feed.done refuses item/through position type mismatch
    void Root.Feed.done<typeof NoticeItem.Type, number>({
      items: [{ seq: "wrong", id: "1", body: "x" }],
      proof: "ok",
      through: "wrong",
    });

    void Story;
  });
});
