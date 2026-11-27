/* oxlint-disable flow-state/paired-refusals, import/namespace -- limit pins: unbuilt Stream words sit under build-lifted @ts-expect-error directives alongside permanent two-sided refusals */
import { Context, Duration, Effect, Layer, Option, Schema, Scope, Stream } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import * as Internals from "../../src/host/internals.ts";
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
  transaction,
} from "../../src/index.ts";
import type * as Testing from "../../src/host/testing/index.ts";
import { Fake, samplesOf, Step, Story } from "../../src/host/testing/index.ts";

const NoticeItem = Schema.Struct({
  seq: Schema.Number,
  id: Schema.String,
  body: Schema.String,
});

const LatestSignalItem = Schema.Struct({ status: Schema.String });

class StreamClosedError extends Schema.TaggedError<StreamClosedError>()("StreamClosedError", {
  code: Schema.String,
}) {}

class HubLostError extends Schema.TaggedError<HubLostError>()("HubLostError", {
  code: Schema.Number,
}) {}

class NoticesService extends Context.Service<
  NoticesService,
  {
    readonly open: (input: {
      readonly account: string;
    }) => Stream.Stream<typeof NoticeItem.Type, StreamClosedError>;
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
        // @ts-expect-error T25 builds stream while param; delete this line when it types
        while: (err) => err.code !== "fatal",
        schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(2), attempts: 2 },
      },
      idleTime: Duration.seconds(15),
      // @ts-expect-error T25 builds stream subscribe param; delete this line when it types
      subscribe: ({ account }) =>
        Stream.unwrap(
          Effect.map(NoticesService, (api) =>
            Stream.map(api.open({ account }), ({ seq, body }) => ({ seq, body })),
          ),
        ),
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
      StreamClosedError,
      NoticesService,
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
    expectTypeOf(
      // @ts-expect-error T25 builds stream; delete this line when it types
      Root.stream({
        id: "Test/PairedStream",
        input: {},
        output: LatestSignalItem,
        key: [],
        services: [],
        delivers: "latest",
        subscribe: () => Stream.succeed({ status: "ok" }),
      }),
    ).toEqualTypeOf<ExpectedLatestContract>();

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

    // @ts-expect-error Streams R1: catchUp on "latest" stream is refused
    Root.stream({
      id: "Bad/LatestCatchUp",
      input: {},
      output: LatestSignalItem,
      key: [],
      services: [],
      delivers: "latest",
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

    // @ts-expect-error Streams R1: serviceful Schema.Codec (RD !== never) is refused in input
    Root.stream({
      id: "Bad/InputServicefulCodec",
      input: { id: servicefulCodec },
      output: LatestSignalItem,
      key: [],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.empty,
    });

    // @ts-expect-error Streams R1: serviceful Schema.Codec (RD !== never) is refused in output
    Root.stream({
      id: "Bad/OutputServicefulCodec",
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

    // @ts-expect-error Streams R1: missing key field absent from input is refused
    Root.stream({
      id: "Bad/MissingKeyField",
      input: { account: Schema.String },
      output: NoticeItem,
      key: ["absent"],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.empty,
    });

    // @ts-expect-error Streams R1: undeclared service requirement in subscribe is refused
    Root.stream({
      id: "Bad/MissingServiceSubscribe",
      input: { account: Schema.String },
      output: NoticeItem,
      key: ["account"],
      services: [],
      delivers: "latest",
      subscribe: () =>
        Stream.unwrap(Effect.map(NoticesService, (api) => api.open({ account: "a1" }))),
    });

    // @ts-expect-error Streams R1: undeclared service requirement in catchUp is refused
    Root.stream({
      id: "Bad/MissingServiceCatchUp",
      input: { account: Schema.String },
      output: NoticeItem,
      key: ["account"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => Stream.empty,
      catchUp: () =>
        Effect.flatMap(OtherService, (svc) => svc.ping).pipe(
          // @ts-expect-error T25 builds Feed.done; delete this line when it types
          Effect.as(Root.Feed.done({ items: [], proof: "ok", through: 0 })),
        ),
    });

    // @ts-expect-error Streams R1: subscribe yielding wrong item type is refused
    Root.stream({
      id: "Bad/SubscribeYieldType",
      input: {},
      output: LatestSignalItem,
      key: [],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.succeed({ wrongField: 42 }),
    });

    // @ts-expect-error Streams R1: catchUp returning wrong Pos type is refused
    Root.stream({
      id: "Bad/CatchUpThroughType",
      input: { account: Schema.String },
      output: NoticeItem,
      key: ["account"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => Stream.empty,
      catchUp: () =>
        // @ts-expect-error T25 builds Feed.done; delete this line when it types
        Effect.succeed(Root.Feed.done({ items: [], proof: "ok", through: "bad" })),
    });
  });
});

describe("StreamRow, O.x handles, Snapshot.operations, and zero-annotation BodyTokens/.Type (Streams R2, R13, R15)", () => {
  it("types EveryStreamRow, LatestStreamRow, O.x.get, O.x.subscribe.each, callable+token O.x.refetch, and O.x.bookmark with zero annotations", () => {
    // @ts-expect-error T25 builds EveryStreamRow; delete this line when it types
    type AccountNoticeRow = Root.EveryStreamRow<StreamClosedError, { readonly account: string }>;

    // @ts-expect-error T25 builds EveryStreamRow; delete this line when it types
    type PlainNoticeRow = Root.EveryStreamRow<never, { readonly account: string }>;

    // @ts-expect-error T25 builds LatestStreamRow; delete this line when it types
    type UnkeyedStatusRow = Root.LatestStreamRow<{ readonly status: string }, never>;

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
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: public stream row drop uses | undefined
      readonly drop: { readonly at: number } | undefined;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: public stream row failure uses | undefined
      readonly failure: StreamClosedError | ConcreteFeedFailureType | undefined;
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
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: public stream row drop uses | undefined
      readonly drop: { readonly at: number } | undefined;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: public stream row failure uses | undefined
      readonly failure: ConcreteFeedFailureType | undefined;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: latest stream value is undefined when not Live
      readonly value: { readonly status: string } | undefined;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: latest stream last is undefined before first value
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
    const unpositionedNotices = Root.stream({
      id: "TypePin/unpositionedNotices",
      input: { account: Schema.String },
      output: NoticeItem,
      key: ["account"],
      services: [],
      delivers: "every",
      subscribe: () => Stream.empty,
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

    const OtherDef = definition({
      id: "TypePin/Other",
      states: ["IDLE"],
      events: {},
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
            StreamClosedError: E.Down,
            Closed: E.Down,
            Silent: E.Down,
            Flapping: E.Down,
            Defect: E.Down,
            Interrupted: E.Down,
          },
        }),
        unpositioned: unpositionedNotices.outcomes({
          fills: "log",
          value: E.Got.from(() => ({ summary: "plain" })),
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: Flow.ignore,
            Silent: Flow.ignore,
            Flapping: Flow.ignore,
            Defect: Flow.ignore,
            Interrupted: Flow.ignore,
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

    const checkRows = (snap: Snapshot<typeof Watcher>, otherSnap: Snapshot<typeof OtherDef>) => {
      void otherSnap;
      expectTypeOf(Watcher.O.notices.get(snap.operations, { account: "a1" })).toEqualTypeOf<
        Option.Option<AccountNoticeRow>
      >();
      expectTypeOf(Watcher.O.status.get(snap.operations)).toEqualTypeOf<
        Option.Option<UnkeyedStatusRow>
      >();
      expectTypeOf(Watcher.O.unpositioned.get(snap.operations, { account: "a1" })).toEqualTypeOf<
        Option.Option<PlainNoticeRow>
      >();
      expectTypeOf(
        Watcher.O.notices.bookmark(() => ({ key: { account: "a1" }, at: 0 })),
      ).toEqualTypeOf(Watcher.O.notices.refetch(() => ({ account: "a1" })));

      expectTypeOf(snap.operations.notices).toEqualTypeOf<ReadonlyArray<AccountNoticeRow>>();
      expectTypeOf(snap.operations.status).toEqualTypeOf<ConcreteUnkeyedStatusRow | undefined>();

      // Inverted (Streams R2, R15): uncomment each `@ts-expect-error` when T25 builds
      // `PlacedStreamHandle`:
      // // @ts-expect-error Streams R2: .get on keyed stream requires explicit key
      // void Watcher.O.notices.get(snap.operations);
      // // @ts-expect-error Streams R2: .get rejects malformed key fields
      // void Watcher.O.notices.get(snap.operations, { nope: "a1" });
      // // @ts-expect-error Streams R2: unkeyed .get takes no key argument
      // void Watcher.O.status.get(snap.operations, { extra: "x" });
      // // @ts-expect-error Streams R2: .get rejects Operations from a different definition
      // void Watcher.O.notices.get(otherSnap.operations, { account: "a1" });
      // // @ts-expect-error Streams R2: latest stream has no .bookmark action
      // void Watcher.O.status.bookmark;
      // // @ts-expect-error Streams R2: unpositioned stream has no .bookmark action
      // void Watcher.O.unpositioned.bookmark;
      // // @ts-expect-error Streams R2: keyed .bookmark requires key field
      // void Watcher.O.notices.bookmark(() => ({ at: 0 }));
      // // @ts-expect-error Streams R2: .bookmark enforces declared position type for at
      // void Watcher.O.notices.bookmark(() => ({ key: { account: "a1" }, at: "wrong" }));
    };

    // @ts-expect-error T25 builds stream; delete this line when it types
    const everyPlainPin = Root.stream({
      id: "TypePin/everyPlain",
      input: { account: Schema.String },
      output: NoticeItem,
      key: ["account"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => Stream.empty,
    });

    // @ts-expect-error T25 builds stream; delete this line when it types
    const everyCatchUpPin = Root.stream({
      id: "TypePin/everyCatchUp",
      input: { account: Schema.String },
      output: NoticeItem,
      key: ["account"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => Stream.empty,
      catchUp: () => Stream.empty,
    });

    // @ts-expect-error T25 builds stream; delete this line when it types
    const everyServicePin = Root.stream({
      id: "TypePin/everyService",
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

    expectTypeOf(
      everyPlainPin.outcomes({
        fills: "log",
        value: Watcher.E.Got,
        missed: { Unproven: Watcher.E.Gap, Lost: Watcher.E.Gap, Reset: Watcher.E.Gap },
        failure: {
          Closed: Flow.ignore,
          Silent: Flow.ignore,
          Flapping: Flow.ignore,
          Defect: Flow.ignore,
          Interrupted: Flow.ignore,
        },
      })["~definition"],
    ).toEqualTypeOf<"TypePin/Watcher" | undefined>();

    expectTypeOf(
      everyCatchUpPin.outcomes({
        fills: "log",
        value: Watcher.E.Got,
        missed: { Unproven: Watcher.E.Gap, Lost: Watcher.E.Gap, Reset: Watcher.E.Gap },
        pages: { more: Watcher.E.Got, done: Watcher.E.Got, gone: Watcher.E.Got },
        failure: {
          Closed: Flow.ignore,
          Silent: Flow.ignore,
          Flapping: Flow.ignore,
          Defect: Flow.ignore,
          Interrupted: Flow.ignore,
        },
      })["~definition"],
    ).toEqualTypeOf<"TypePin/Watcher" | undefined>();

    expectTypeOf(
      latest.outcomes({
        value: Watcher.E.Status,
        failure: {
          Closed: Flow.ignore,
          Silent: Flow.ignore,
          Flapping: Flow.ignore,
          Defect: Flow.ignore,
          Interrupted: Flow.ignore,
        },
      })["~definition"],
    ).toEqualTypeOf<"TypePin/Watcher" | undefined>();

    expectTypeOf(
      definition({
        id: "TypePin/ValidEveryDef",
        states: ["A"],
        events: {},
        internalEvents: { X: {}, Y: {} },
        memory: { okLog: Flow.initial(Schema.Array(Schema.String), []) },
        operations: ({ E }) => ({
          ok: everyServicePin.outcomes({
            fills: "okLog",
            value: E.X,
            missed: { Unproven: E.Y, Lost: E.Y, Reset: E.Y },
            failure: {
              StreamClosedError: E.Y,
              Closed: E.Y,
              Silent: E.Y,
              Flapping: E.Y,
              Defect: E.Y,
              Interrupted: E.Y,
            },
          }),
        }),
      }).id,
    ).toEqualTypeOf<"TypePin/ValidEveryDef">();

    const _badEveryOutcomes = () =>
      definition({
        id: "TypePin/BadEveryOutcomes",
        states: ["A"],
        events: {},
        internalEvents: { X: {}, Y: {} },
        memory: {
          bad: Flow.initial(Schema.String, ""),
          okLog: Flow.initial(Schema.Array(Schema.String), []),
        },
        // Inverted (Streams R2): `everyPlainPin` and `everyServicePin` inherit `any` from
        // unbuilt `Root.stream` today. Uncomment each `@ts-expect-error Streams R2:` directive
        // below when T25 builds `Root.stream`:
        operations: ({ E }) => ({
          badFillsType: everyServicePin.outcomes({
            // INVERTED: // @ts-expect-error Streams R2: string field fails ValidFills
            fills: "bad",
            value: E.X,
            missed: { Unproven: E.Y, Lost: E.Y, Reset: E.Y },
            failure: {
              StreamClosedError: E.Y,
              Closed: E.Y,
              Silent: E.Y,
              Flapping: E.Y,
              Defect: E.Y,
              Interrupted: E.Y,
            },
          }),
          missingValue:
            // INVERTED: // @ts-expect-error Streams R2: missing value on "every"
            everyPlainPin.outcomes({
              fills: "okLog",
              missed: { Unproven: E.Y, Lost: E.Y, Reset: E.Y },
              failure: {
                Closed: E.Y,
                Silent: E.Y,
                Flapping: E.Y,
                Defect: E.Y,
                Interrupted: E.Y,
              },
            }),
          missingMissed:
            // INVERTED: // @ts-expect-error Streams R2: missing missed on "every"
            everyPlainPin.outcomes({
              fills: "okLog",
              value: E.X,
              failure: {
                Closed: E.Y,
                Silent: E.Y,
                Flapping: E.Y,
                Defect: E.Y,
                Interrupted: E.Y,
              },
            }),
          missingFills:
            // INVERTED: // @ts-expect-error Streams R2: missing fills on "every"
            everyPlainPin.outcomes({
              value: E.X,
              missed: { Unproven: E.Y, Lost: E.Y, Reset: E.Y },
              failure: {
                Closed: E.Y,
                Silent: E.Y,
                Flapping: E.Y,
                Defect: E.Y,
                Interrupted: E.Y,
              },
            }),
          missingFeedTag: everyPlainPin.outcomes({
            fills: "okLog",
            value: E.X,
            missed: { Unproven: E.Y, Lost: E.Y, Reset: E.Y },
            // INVERTED: // @ts-expect-error Streams R2: missing Silent tag
            failure: {
              Closed: E.Y,
              Flapping: E.Y,
              Defect: E.Y,
              Interrupted: E.Y,
            },
          }),
          missingDeclaredErr: everyServicePin.outcomes({
            fills: "okLog",
            value: E.X,
            missed: { Unproven: E.Y, Lost: E.Y, Reset: E.Y },
            // INVERTED: // @ts-expect-error Streams R2: missing StreamClosedError tag
            failure: {
              Closed: E.Y,
              Silent: E.Y,
              Flapping: E.Y,
              Defect: E.Y,
              Interrupted: E.Y,
            },
          }),
          pagesWithoutCatchUp: everyPlainPin.outcomes({
            fills: "okLog",
            value: E.X,
            missed: { Unproven: E.Y, Lost: E.Y, Reset: E.Y },
            // INVERTED: // @ts-expect-error Streams R2: pages without catchUp
            pages: { more: E.X, done: E.Y },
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

    // Inverted (Streams R2): uncomment each call and directive below when T25 builds `Root.stream`:
    // void latest.outcomes({
    //   value: Watcher.E.Status,
    //   // @ts-expect-error Streams R2: latest does not allow missed
    //   missed: { Unproven: Watcher.E.Gap },
    //   failure: {
    //     Closed: Flow.ignore,
    //     Silent: Flow.ignore,
    //     Flapping: Flow.ignore,
    //     Defect: Flow.ignore,
    //     Interrupted: Flow.ignore,
    //   },
    // });
    // void latest.outcomes({
    //   // @ts-expect-error Streams R2: latest does not allow fills
    //   fills: "log",
    //   value: Watcher.E.Status,
    //   failure: {
    //     Closed: Flow.ignore,
    //     Silent: Flow.ignore,
    //     Flapping: Flow.ignore,
    //     Defect: Flow.ignore,
    //     Interrupted: Flow.ignore,
    //   },
    // });
    // void latest.outcomes({
    //   value: Watcher.E.Status,
    //   // @ts-expect-error Streams R2: latest does not allow pages
    //   pages: { more: Watcher.E.Got },
    //   failure: {
    //     Closed: Flow.ignore,
    //     Silent: Flow.ignore,
    //     Flapping: Flow.ignore,
    //     Defect: Flow.ignore,
    //     Interrupted: Flow.ignore,
    //   },
    // });

    void app({ id: "tp", machines: { w: WatcherMachine } });
    void runtimeSetup;
    void watcherRef;
    void noticesLayer;
    void checkRows;
    void _badEveryOutcomes;
  });
});

describe("Feed.*, Feed.multiplex, Fake.stream, and Story.world Census-clean pins (Streams R9, R14, R15)", () => {
  it("types Feed constructors, scoped Feed.multiplex, Fake.stream layer/world words, and refuses wrong services, payloads, or world words", () => {
    const HubKey = Schema.Struct({ room: Schema.String });
    const HubItem = Schema.Struct({ seq: Schema.Number, ok: Schema.Boolean });

    class HubSocket extends Context.Service<
      HubSocket,
      // @ts-expect-error T25 builds Feed.MultiplexHub; delete this line when it types
      Root.Feed.MultiplexHub<typeof HubKey.Type, typeof HubItem.Type, HubLostError, number>
    >()("test/Streams/HubSocket") {}

    // @ts-expect-error T25 builds Feed.multiplex; delete this line when it types
    const multiplexEffect = Root.Feed.multiplex<
      typeof HubKey.Type,
      typeof HubItem.Type,
      HubLostError,
      number
    >({
      key: HubKey,
      linger: 0,
      // @ts-expect-error T25 builds Feed.multiplex connect param; delete this line when it types
      connect: ({ activeKeys, add, remove, emit }) =>
        Effect.sync(() => {
          for (const k of activeKeys()) emit.to(k, { seq: 1, ok: true });
          emit.live({ proof: "ok" });
          // @ts-expect-error T25 builds Feed.multiplex add key param; delete this line when it types
          add((k) => emit.live({ head: 1 }, k));
          remove(() => undefined);
          emit.fail(new HubLostError({ code: 1006 }));
        }),
    });

    const hubLayer = Layer.effect(
      HubSocket,
      // @ts-expect-error T25 builds Feed.multiplex; delete this line when it types
      Root.Feed.multiplex({ key: HubKey, linger: 0, connect: () => Effect.void }),
    );

    expectTypeOf(multiplexEffect).toEqualTypeOf<
      Effect.Effect<
        // @ts-expect-error T25 builds Feed.MultiplexHub; delete this line when it types
        Root.Feed.MultiplexHub<typeof HubKey.Type, typeof HubItem.Type, HubLostError, number>,
        never,
        Scope.Scope
      >
    >();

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

    const PinDef = definition({
      id: "FakePin/Actor",
      states: ["READY"],
      events: {},
    });

    const PinMachine = machine(PinDef, ({ S }) => ({ default: S.READY, states: { READY: {} } }));

    const pinSetup = runtimeSetup({ app: app({ id: "fake-pin", machines: { a: PinMachine } }) });
    const baseStory = Story.app(pinSetup, { id: "fake-pin/base", fixtures: [], runRules: [] });
    const baseMachineStory = Story.machine(PinMachine, { id: "fake-pin/machine", runRules: [] });

    // @ts-expect-error T25 builds StreamWord; delete this line when it types
    type ExpectedStreamWord = Testing.StreamWord;

    // @ts-expect-error T25 builds Fake.stream.down; delete this line when it types
    const downWord = Fake.stream(goodNoticesContract).down({ account: "a1" });

    expectTypeOf(downWord).toEqualTypeOf<ExpectedStreamWord>();
    expectTypeOf(baseStory.world(downWord)).toEqualTypeOf<typeof baseStory>();
    expectTypeOf(baseMachineStory.world(downWord)).toEqualTypeOf<typeof baseMachineStory>();
    expectTypeOf(Step.world({ words: [downWord] })).toEqualTypeOf(Step.world({ words: [] }));
    expectTypeOf(
      samplesOf({
        id: "fake-pin/samples",
        story: baseStory,
        names: { setup: "pinSetup", fixtures: [] },
        actors: {},
        servers: {},
        failures: [downWord],
        landedFailures: [downWord],
        controls: [downWord],
        values: {},
        steps: (story) => story,
      }),
    ).toEqualTypeOf<Testing.Samples<typeof PinDef>>();
    expectTypeOf(
      // @ts-expect-error T25 builds Fake.stream.emit; delete this line when it types
      Fake.stream(goodNoticesContract).emit({ account: "a1" }, { seq: 1, id: "1", body: "a" }),
    ).toEqualTypeOf<ExpectedStreamWord>();
    expectTypeOf(
      // @ts-expect-error T25 builds Fake.stream.live; delete this line when it types
      Fake.stream(goodNoticesContract).live({ account: "a1" }),
    ).toEqualTypeOf<ExpectedStreamWord>();
    expectTypeOf(
      // @ts-expect-error T25 builds Fake.stream.down; delete this line when it types
      Fake.stream(goodNoticesContract).down({ account: "a1" }),
    ).toEqualTypeOf<ExpectedStreamWord>();
    expectTypeOf(
      // @ts-expect-error T25 builds Fake.stream.fail; delete this line when it types
      Fake.stream(goodNoticesContract).fail({ account: "a1" }, new Error("fail")),
    ).toEqualTypeOf<ExpectedStreamWord>();
    expectTypeOf(
      // @ts-expect-error T25 builds Fake.stream.catchUpPage; delete this line when it types
      Fake.stream(goodNoticesContract).catchUpPage(
        { account: "a1" },
        // @ts-expect-error T25 builds Feed.done; delete this line when it types
        Root.Feed.done<typeof NoticeItem.Type, number>({ items: [], proof: "ok", through: 1 }),
      ),
    ).toEqualTypeOf<ExpectedStreamWord>();
    void Story.app(pinSetup, {
      id: "fake-pin/init-world",
      fixtures: [],
      runRules: [],
      world: [downWord],
    });
    void samplesOf({
      id: "fake-pin/bad-samples",
      story: baseStory,
      names: { setup: "pinSetup", fixtures: [] },
      actors: {},
      servers: {},
      // @ts-expect-error Streams R14: samplesOf refuses non-world strings in failures
      failures: ["not-a-word"],
      landedFailures: [],
      // @ts-expect-error Streams R14: samplesOf refuses non-world strings in controls
      controls: ["not-a-word"],
      values: {},
      steps: (story) => story,
    });
    void hubLayer;

    // @ts-expect-error Streams R14: Story.world refuses invalid world words
    void baseStory.world("not-a-world-word");

    // @ts-expect-error Streams R14: MachineStory.world refuses invalid world words
    void baseMachineStory.world({ nope: true });

    // @ts-expect-error Streams R14: Step.world refuses invalid world words
    void Step.world({ words: ["not-a-world-word"] });

    // @ts-expect-error Streams R14: Fake.stream.layer rejects service absent from contract
    void Fake.stream(goodNoticesContract).layer(OtherService);

    // @ts-expect-error Streams R14: Fake.stream.emit rejects malformed key
    void Fake.stream(goodNoticesContract).emit({ wrongKey: "x" }, { seq: 1, id: "1", body: "a" });

    // @ts-expect-error Streams R14: Fake.stream.emit rejects malformed item payload
    void Fake.stream(goodNoticesContract).emit({ account: "a1" }, { seq: "bad" });

    // @ts-expect-error Streams R14: Fake.stream.fail rejects wrong key or wrong error
    void Fake.stream(goodNoticesContract).fail({ wrongKey: "x" }, "bad-error");

    // @ts-expect-error Streams R14: Fake.stream.down rejects wrong key
    void Fake.stream(goodNoticesContract).down({ wrongKey: "x" });

    // @ts-expect-error Streams R14: Fake.stream.live rejects wrong key
    void Fake.stream(goodNoticesContract).live({ wrongKey: "x" });

    // @ts-expect-error Streams R14: Fake.stream.catchUpPage rejects wrong key/items
    void Fake.stream(goodNoticesContract).catchUpPage({ wrongKey: "x" }, { items: [] });

    expectTypeOf(
      // @ts-expect-error T25 builds Feed.more; delete this line when it types
      Root.Feed.more<typeof NoticeItem.Type, number>({
        items: [{ seq: 1, id: "1", body: "ok" }],
        next: "c2",
        through: 1,
      }),
    ).toEqualTypeOf<
      // @ts-expect-error T25 builds Feed.CatchUpResult; delete this line when it types
      Root.Feed.CatchUpResult<typeof NoticeItem.Type, number>
    >();
    expectTypeOf(
      // @ts-expect-error T25 builds Feed.done; delete this line when it types
      Root.Feed.done<typeof NoticeItem.Type, number>({
        items: [{ seq: 1, id: "1", body: "ok" }],
        proof: "ok",
        through: 1,
      }),
    ).toEqualTypeOf<
      // @ts-expect-error T25 builds Feed.CatchUpResult; delete this line when it types
      Root.Feed.CatchUpResult<typeof NoticeItem.Type, number>
    >();
    expectTypeOf(
      // @ts-expect-error T25 builds Feed.gone; delete this line when it types
      Root.Feed.gone<typeof NoticeItem.Type, number>({
        reason: "compacted",
        items: [{ seq: 2, id: "2", body: "ok" }],
        through: 2,
      }),
    ).toEqualTypeOf<
      // @ts-expect-error T25 builds Feed.CatchUpResult; delete this line when it types
      Root.Feed.CatchUpResult<typeof NoticeItem.Type, number>
    >();
    expectTypeOf(
      // @ts-expect-error T25 builds Feed.live; delete this line when it types
      Root.Feed.live<number>({ proof: "ok", head: 2 }),
    ).toEqualTypeOf<
      // @ts-expect-error T25 builds Feed.Signal; delete this line when it types
      Root.Feed.Signal<number>
    >();

    // @ts-expect-error Streams R1: Feed.more refuses item/through position type mismatch
    void Root.Feed.more<typeof NoticeItem.Type, number>({
      items: [{ seq: "wrong", id: "1", body: "x" }],
      next: "c2",
      through: "wrong",
    });

    // @ts-expect-error Streams R1: Feed.done refuses item/through position type mismatch
    void Root.Feed.done<typeof NoticeItem.Type, number>({
      items: [{ seq: "wrong", id: "1", body: "x" }],
      proof: "ok",
      through: "wrong",
    });

    // @ts-expect-error Streams R1: Feed.gone refuses missing reason
    void Root.Feed.gone<typeof NoticeItem.Type, number>({
      items: [{ seq: 1, id: "1", body: "x" }],
      through: 1,
    });

    // @ts-expect-error Streams R1: Feed.gone refuses mismatched through position
    void Root.Feed.gone<typeof NoticeItem.Type, number>({
      reason: "compacted",
      items: [{ seq: 1, id: "1", body: "x" }],
      through: "wrong",
    });

    // @ts-expect-error Streams R1: Feed.live refuses non-matching Pos head type
    void Root.Feed.live<number>({ head: "wrong" });

    void HubSocket;
    void actorRef;
    void runtimeSetup;
  });
});

describe("isWriteRow exclusion of stream rows (Streams R13, T5)", () => {
  it("narrows write rows while excluding EveryStreamRow and LatestStreamRow", () => {
    const writeOp = transaction({
      id: "TypePin/WriteRowTx",
      input: {},
      key: [],
      concurrency: "reject",
      services: [],
      commit: () => Effect.void,
    });

    const WriteHost = definition({
      id: "TypePin/WriteRowHost",
      states: ["READY"],
      events: {},
      internalEvents: { Ok: {}, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        commit: writeOp.outcomes({ success: E.Ok, failure: {}, unknown: E.Unsure }),
      }),
    });

    type WriteRowType = Snapshot<typeof WriteHost>["operations"]["commit"];

    type ConcreteEveryStreamRow = {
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
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: public stream row drop uses | undefined
      readonly drop: { readonly at: number } | undefined;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: public stream row failure uses | undefined
      readonly failure: ConcreteFeedFailureType | undefined;
      readonly catchingUp: boolean;
    };

    type ConcreteLatestStreamRow = {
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
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: public stream row drop uses | undefined
      readonly drop: { readonly at: number } | undefined;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: public stream row failure uses | undefined
      readonly failure: ConcreteFeedFailureType | undefined;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: latest stream value is undefined when not Live
      readonly value: { readonly status: string } | undefined;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Streams R13: latest stream last is undefined before first value
      readonly last:
        | { readonly value: { readonly status: string }; readonly at: number }
        | undefined;
    };

    const classifyRow = (row: WriteRowType | ConcreteEveryStreamRow | ConcreteLatestStreamRow) => {
      expectTypeOf(row).toEqualTypeOf<
        WriteRowType | ConcreteEveryStreamRow | ConcreteLatestStreamRow
      >();

      // @ts-expect-error Streams R13: WriteRow has no connection field before narrowing
      void row.connection;

      // @ts-expect-error T25 builds Internals.isWriteRow; delete this line when it types
      if (Internals.isWriteRow(row)) {
        // INVERTED (Streams R13, T5): uncomment when T25 builds Internals.isWriteRow:
        // expectTypeOf(row).toEqualTypeOf<WriteRowType>();
        // @ts-expect-error Streams R13: isWriteRow narrows away stream rows (no connection field)
        void row.connection;

        return row;
      }

      return undefined;
    };

    expectTypeOf(classifyRow)
      .parameter(0)
      .toEqualTypeOf<WriteRowType | ConcreteEveryStreamRow | ConcreteLatestStreamRow>();

    // @ts-expect-error T25 builds Internals.isWriteRow; delete this line when it types
    expectTypeOf(Internals.isWriteRow).returns.toEqualTypeOf<boolean>();
  });
});
