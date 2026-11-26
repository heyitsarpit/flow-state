import { type Cause, Effect, Option, Predicate, Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import {
  type Attempt,
  type BodyTokens,
  definition,
  deny,
  Flow,
  type Machine,
  machine,
  type ReadRow,
  resource,
  type Snapshot,
  transaction,
} from "../../src/index.ts";
import { BalanceCard } from "../../fixtures/transfers/machines/balance-card.ts";
import { Shopper } from "../../fixtures/shop/machines/shopper.ts";
import { send, upload } from "../../fixtures/chat/operations/writes.ts";

class FetchFailed extends Schema.TaggedError<FetchFailed>()("FetchFailed", {
  status: Schema.Number,
}) {}

declare const flipCoin: boolean;

const loadProfile = resource({
  id: "types/operations-rows/loadProfile",
  input: {},
  key: [],
  services: [],
  staleTime: 0,
  gcTime: 0,
  lookup: () =>
    Effect.fail(new FetchFailed({ status: 503 })).pipe(
      Effect.catch((_error) => Effect.succeed({ name: "Ada" })),
    ),
});

const ping = transaction({
  id: "types/operations-rows/ping",
  input: {},
  key: [],
  concurrency: "reject",
  services: [],
  commit: () => Effect.succeed({ ok: true }),
});

const searchLive = transaction({
  id: "types/operations-rows/searchLive",
  input: { q: Schema.String },
  key: ["q"],
  concurrency: "cancel",
  services: [],
  commit: () => Effect.succeed({ hits: 1 }),
});

const typedFailRead = resource({
  id: "types/operations-rows/typedFailRead",
  input: { itemId: Schema.String },
  key: ["itemId"],
  services: [],
  staleTime: 0,
  gcTime: 0,
  lookup: () =>
    flipCoin ? Effect.succeed({ title: "Widget" }) : Effect.fail(new FetchFailed({ status: 404 })),
});

const OrderOps = definition({
  id: "types/operations-rows/OrderOps",
  states: ["READY"],
  events: { Go: {} },
  internalEvents: {
    Sent: {},
    SendUnsure: Flow.uncertain({}),
    Uploaded: {},
    UploadUnsure: Flow.uncertain({}),
    Pinged: {},
    PingUnsure: Flow.uncertain({}),
    Searched: {},
    SearchUnsure: Flow.uncertain({}),
    Profiled: {},
    ProfileFailed: {},
    Loaded: {},
    LoadFailed: {},
  },
  context: { shopper: Flow.context(Shopper.M.name) },
  operations: ({ E }) => ({
    send: send.outcomes({ success: E.Sent, failure: {}, unknown: E.SendUnsure }),
    upload: upload.outcomes({ success: E.Uploaded, failure: {}, unknown: E.UploadUnsure }),
    ping: ping.outcomes({ success: E.Pinged, failure: {}, unknown: E.PingUnsure }),
    searchLive: searchLive.outcomes({ success: E.Searched, failure: {}, unknown: E.SearchUnsure }),
    profile: loadProfile.outcomes({
      value: E.Profiled,
      failure: { Defect: E.ProfileFailed, Interrupted: E.ProfileFailed },
    }),
    items: typedFailRead.outcomes({
      success: E.Loaded,
      failure: { FetchFailed: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
    }),
  }),
});

declare const orderSnap: Snapshot<typeof OrderOps>;
declare const balanceSnap: Snapshot<typeof BalanceCard>;

type CurrentOpName = "send" | "upload" | "ping" | "searchLive" | "profile" | "items";

type CurrentAnyRow =
  typeof orderSnap.operations extends ReadonlyMap<string, ReadonlyMap<string, infer R>> ? R : never;

const makeIdleGuard = ({ O }: BodyTokens<typeof OrderOps>) => O.ping.idle;

describe("Operations O6: write rows carry attempt, progress, and serialize outstanding; keyed rows are lists", () => {
  it("unkeyed write, cancel write, serialize outstanding, and progress row shapes", () => {
    expectTypeOf(makeIdleGuard).returns.toEqualTypeOf<typeof OrderOps.O.ping.idle>();

    const ops = orderSnap.operations;

    expectTypeOf(ops).toEqualTypeOf<
      ReadonlyMap<CurrentOpName, ReadonlyMap<string, CurrentAnyRow>>
    >();

    type PingRow = {
      readonly pending: boolean;
      readonly uncertain: boolean;
      readonly waiting: boolean;
      readonly retryCount: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent when the lane has no head
      readonly attempt?: Attempt<Record<never, never>, Record<never, never>>;
    };

    type CancelRow = {
      readonly pending: boolean;
      readonly retryCount: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent when the lane has no head
      readonly attempt?: Attempt<{ readonly q: string }, { readonly q: string }>;
    };

    type UploadKeyedRow = {
      readonly key: { readonly uploadId: string };
      readonly pending: boolean;
      readonly uncertain: boolean;
      readonly waiting: boolean;
      readonly retryCount: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent when the lane has no head
      readonly attempt?: Attempt<
        { readonly uploadId: string; readonly chunks: number },
        { readonly uploadId: string }
      >;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent until commit reports progress
      readonly progress?: number;
    };

    type SendKeyedRow = {
      readonly key: { readonly thread: string };
      readonly pending: boolean;
      readonly uncertain: boolean;
      readonly waiting: boolean;
      readonly retryCount: number;
      readonly outstanding: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent when the lane has no head
      readonly attempt?: Attempt<
        { readonly thread: string; readonly clientId: string; readonly text: string },
        { readonly thread: string }
      >;
    };

    // @ts-expect-error T150 builds operations
    expectTypeOf(ops.ping).toEqualTypeOf<PingRow>();
    // @ts-expect-error T150 builds operations
    expectTypeOf(ops.searchLive).toEqualTypeOf<
      ReadonlyArray<CancelRow & { readonly key: { readonly q: string } }>
    >();
    // @ts-expect-error T150 builds operations
    expectTypeOf(ops.send).toEqualTypeOf<ReadonlyArray<SendKeyedRow>>();
    // @ts-expect-error T150 builds operations
    expectTypeOf(ops.upload).toEqualTypeOf<ReadonlyArray<UploadKeyedRow>>();
    // @ts-expect-error T150 builds operations
    expectTypeOf(ops.profile).toEqualTypeOf<ReadRow | undefined>();
    // @ts-expect-error T150 builds operations
    expectTypeOf(ops.items).toEqualTypeOf<ReadonlyArray<ReadRow>>();
  });

  it("ReadRow carries typed data, error, and key across every variant", () => {
    type D = { readonly title: string };

    type K = { readonly itemId: string };

    type PendingData<R> =
      Extract<R, { readonly _tag: "Pending" }> extends { readonly data: infer A } ? A : never;

    type ReadyData<R> =
      Extract<R, { readonly _tag: "Ready" }> extends { readonly data: infer A } ? A : never;

    type RefreshData<R> =
      Extract<R, { readonly _tag: "Refreshing" }> extends {
        readonly data: infer A;
      }
        ? A
        : never;

    type FailErr<R> =
      Extract<R, { readonly _tag: "Failure" }> extends { readonly error: infer E } ? E : never;

    type DefectCause<R> =
      Extract<R, { readonly _tag: "Defect" }> extends {
        readonly cause: infer C;
      }
        ? C
        : never;

    type AnyKey<R> = R extends { readonly key: infer RK } ? RK : never;

    expectTypeOf<
      Extract<ReadRow, { readonly _tag: "Ready" }>["predicted"]
    >().toEqualTypeOf<boolean>();
    // @ts-expect-error T150 builds ReadRow
    expectTypeOf<PendingData<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<D | undefined>();
    // @ts-expect-error T150 builds ReadRow
    expectTypeOf<ReadyData<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<D>();
    // @ts-expect-error T150 builds ReadRow
    expectTypeOf<RefreshData<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<D>();
    // @ts-expect-error T150 builds ReadRow
    expectTypeOf<FailErr<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<FetchFailed>();
    // @ts-expect-error T150 builds ReadRow
    expectTypeOf<DefectCause<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<Cause.Cause<unknown>>();
    // @ts-expect-error T150 builds ReadRow
    expectTypeOf<AnyKey<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<K>();
    // @ts-expect-error Operations O6: ReadRow error is FetchFailed, never string
    expectTypeOf<FailErr<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<string>();
  });

  it("O.x.get reads keyed and unkeyed write rows and read rows and refuses wrong keys or snapshots", () => {
    // FLOW_STATE_ALLOW_UNKNOWN: current erased progress field before contract progress P lands
    type RawProgress = unknown;

    type BasicSend = Option.Option<{
      readonly pending: boolean;
      readonly uncertain: boolean;
      readonly waiting: boolean;
      readonly retryCount: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent until commit reports progress
      readonly progress?: RawProgress;
    }>;

    const ops = orderSnap.operations;
    const bOps = balanceSnap.operations;
    const currentSend = OrderOps.O.send.get(ops, { thread: "t1" });

    expectTypeOf(currentSend).toEqualTypeOf<BasicSend>();

    type SendOpt = Option.Option<{
      readonly pending: boolean;
      readonly uncertain: boolean;
      readonly waiting: boolean;
      readonly retryCount: number;
      readonly outstanding: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent when the lane has no head
      readonly attempt?: Attempt<
        { readonly thread: string; readonly clientId: string; readonly text: string },
        { readonly thread: string }
      >;
    }>;

    type PingRowOpt = Option.Option<{
      readonly pending: boolean;
      readonly uncertain: boolean;
      readonly waiting: boolean;
      readonly retryCount: number;
    }>;

    // @ts-expect-error T150 builds WriteHandle.get
    expectTypeOf(currentSend).toEqualTypeOf<SendOpt>();
    // @ts-expect-error T150 builds WriteHandle.get
    expectTypeOf(OrderOps.O.ping.get(ops)).toEqualTypeOf<PingRowOpt>();
    // @ts-expect-error T150 builds ReadHandle.get
    expectTypeOf(OrderOps.O.profile.get(ops)).toEqualTypeOf<Option.Option<ReadRow>>();
    // @ts-expect-error T150 builds ReadHandle.get
    expectTypeOf(OrderOps.O.items.get(ops, { itemId: "i1" })).toEqualTypeOf<
      Option.Option<ReadRow>
    >();
    // @ts-expect-error T150 builds PlacedReadHandle.get
    expectTypeOf(BalanceCard.O.available.get(bOps, { account: "a1" })).toEqualTypeOf<
      Option.Option<ReadRow>
    >();
    // @ts-expect-error Operations O6: refuses snapshot from another machine
    expectTypeOf(() => OrderOps.O.items.get(bOps, { itemId: "i1" })).toBeFunction();
    // @ts-expect-error Operations O6: refuses wrong key field on ReadHandle.get
    expectTypeOf(() => OrderOps.O.items.get(ops, { wrongKey: "i1" })).toBeFunction();
    // @ts-expect-error Operations O6: refuses wrong key field on WriteHandle.get
    expectTypeOf(() => OrderOps.O.send.get(ops, { wrongKey: "t1" })).toBeFunction();
    // @ts-expect-error Operations O6: refuses missing key on keyed WriteHandle.get
    expectTypeOf(() => OrderOps.O.send.get(ops)).toBeFunction();
  });

  it("GuardArg and WriteHandle guards idle() and retryable() carry definition context Cx", () => {
    const okMachine = machine(OrderOps, ({ S, O }) => ({
      default: S.READY,
      on: {
        Go: [
          {
            guard: [
              ({ context }) => {
                expectTypeOf(context.shopper).toEqualTypeOf<string | undefined>();

                return context.shopper !== undefined || deny("SignedOut");
              },
              O.send.idle(() => ({ thread: "general" })),
              O.upload.retryable(() => ({ uploadId: "u-1" }), { times: 2 }),
            ],
          },
          {},
        ],
      },
    }));

    expectTypeOf(okMachine).toEqualTypeOf<Machine<typeof OrderOps>>();

    // FLOW_STATE_ALLOW_UNKNOWN: current erased context is Readonly<Record<string, unknown>>
    type ValuesCtx = Readonly<Record<string, unknown>>;

    machine(OrderOps, ({ S, O }) => ({
      default: S.READY,
      on: {
        Go: [
          {
            guard: [
              O.send.idle(({ context }) => {
                expectTypeOf(context).toEqualTypeOf<ValuesCtx>();
                // @ts-expect-error T152 builds WriteHandleContext
                expectTypeOf(context.shopper).toEqualTypeOf<string | undefined>();

                return {
                  thread: Predicate.isString(context.shopper) ? context.shopper : "general",
                };
              }),
              O.upload.retryable(
                ({ context }) => {
                  expectTypeOf(context).toEqualTypeOf<ValuesCtx>();
                  // @ts-expect-error T152 builds WriteHandleContext
                  expectTypeOf(context.shopper).toEqualTypeOf<string | undefined>();

                  return {
                    uploadId: Predicate.isString(context.shopper) ? context.shopper : "u-1",
                  };
                },
                { times: 2 },
              ),
              ({ context }) => {
                // @ts-expect-error Types O1: refuses undeclared context slot typo
                void context.shoppr;

                return true;
              },
            ],
          },
          {},
        ],
      },
    }));

    const idle = OrderOps.O.send.idle;

    const okIdle = idle(() => ({ thread: "general" }));

    expectTypeOf(idle(() => ({ thread: "a" }))).toEqualTypeOf(okIdle);
    // @ts-expect-error T152 builds WriteHandleContext
    expectTypeOf(idle((c) => ({ thread: c.context.shoppr ?? "a" }))).toEqualTypeOf(okIdle);
  });
});
