import { Effect, Option, Predicate, Schema } from "effect";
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
import type { NoAnswer } from "../../fixtures/transfers/services.ts";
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

    type ProfileD = { readonly name: string };

    type ItemD = { readonly title: string };

    type ItemK = { readonly itemId: string };

    type NoK = Record<never, never>;

    type UnkeyedRow<R> = R | undefined;

    // @ts-expect-error Operations O6: builds operations; delete when built
    expectTypeOf(ops.ping).toEqualTypeOf<PingRow>();
    // @ts-expect-error Operations O6: builds operations; delete when built
    expectTypeOf(ops.searchLive).toEqualTypeOf<
      ReadonlyArray<CancelRow & { readonly key: { readonly q: string } }>
    >();
    // @ts-expect-error Operations O6: builds operations; delete when built
    expectTypeOf(ops.send).toEqualTypeOf<ReadonlyArray<SendKeyedRow>>();
    // @ts-expect-error Operations O6: builds operations; delete when built
    expectTypeOf(ops.upload).toEqualTypeOf<ReadonlyArray<UploadKeyedRow>>();
    // @ts-expect-error Operations O6: parameterized ReadRow and ops.profile; delete when built
    expectTypeOf(ops.profile).toEqualTypeOf<UnkeyedRow<ReadRow<ProfileD, never, NoK>>>();
    // @ts-expect-error Operations O6: parameterized ReadRow and ops.items; delete when built
    expectTypeOf(ops.items).toEqualTypeOf<ReadonlyArray<ReadRow<ItemD, FetchFailed, ItemK>>>();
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

    type FailureData<R> =
      Extract<R, { readonly _tag: "Failure" }> extends { readonly data: infer A } ? A : never;

    type DefectData<R> =
      Extract<R, { readonly _tag: "Defect" }> extends { readonly data: infer A } ? A : never;

    type InterruptedData<R> =
      Extract<R, { readonly _tag: "Interrupted" }> extends { readonly data: infer A } ? A : never;

    type AnyKey<R> = R extends { readonly key: infer RK } ? RK : never;

    expectTypeOf<
      Extract<ReadRow, { readonly _tag: "Ready" }>["predicted"]
    >().toEqualTypeOf<boolean>();

    type UnparamDefect = Extract<ReadRow, { readonly _tag: "Defect" }>;

    type DefectWithCause = "_tag" | "key" | "data" | "predicted" | "cause";

    expectTypeOf<keyof UnparamDefect>().toEqualTypeOf<"_tag" | "key" | "data" | "predicted">();
    // @ts-expect-error Operations O6: ReadRow.Defect carries data & key, never cause
    expectTypeOf<keyof UnparamDefect>().toEqualTypeOf<DefectWithCause>();
    expectTypeOf((r: UnparamDefect) => r.data).returns.toBeUnknown();
    // @ts-expect-error Operations O6: parameterized ReadRow; delete when built
    expectTypeOf<PendingData<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<D | undefined>();
    // @ts-expect-error Operations O6: parameterized ReadRow; delete when built
    expectTypeOf<ReadyData<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<D>();
    // @ts-expect-error Operations O6: parameterized ReadRow; delete when built
    expectTypeOf<RefreshData<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<D>();
    // @ts-expect-error Operations O6: parameterized ReadRow; delete when built
    expectTypeOf<FailErr<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<FetchFailed>();
    // @ts-expect-error Operations O6: parameterized ReadRow; delete when built
    expectTypeOf<FailureData<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<D | undefined>();
    // @ts-expect-error Operations O6: parameterized ReadRow; delete when built
    expectTypeOf<DefectData<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<D | undefined>();
    // @ts-expect-error Operations O6: parameterized ReadRow; delete when built
    expectTypeOf<InterruptedData<ReadRow<D, FetchFailed, K>>>().toEqualTypeOf<D | undefined>();
    // @ts-expect-error Operations O6: parameterized ReadRow; delete when built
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
    // @ts-expect-error Operations O6: send.get returns write row Option, never Option<number>
    expectTypeOf(currentSend).toEqualTypeOf<Option.Option<number>>();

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

    type UploadOpt = Option.Option<{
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
    }>;

    type PingRowOpt = Option.Option<{
      readonly pending: boolean;
      readonly uncertain: boolean;
      readonly waiting: boolean;
      readonly retryCount: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent when the lane has no head
      readonly attempt?: Attempt<Record<never, never>, Record<never, never>>;
    }>;

    type PD = { readonly name: string };

    type ID = { readonly title: string };

    type IK = { readonly itemId: string };

    type BD = { readonly cents: number };

    type BK = { readonly account: string };

    type NoK = Record<never, never>;

    type Opt<T> = Option.Option<T>;

    const o = OrderOps.O;
    const b = BalanceCard.O;
    const iKey = { itemId: "i1" } as const;
    const aKey = { account: "a1" } as const;

    // @ts-expect-error Operations O6: builds WriteHandle.get; delete when built
    expectTypeOf(currentSend).toEqualTypeOf<SendOpt>();
    // @ts-expect-error Operations O6: builds WriteHandle.get; delete when built
    expectTypeOf(o.upload.get(ops, { uploadId: "u-1" })).toEqualTypeOf<UploadOpt>();
    // @ts-expect-error Operations O6: builds 1-arg WriteHandle.get; delete when built
    expectTypeOf(o.ping.get(ops)).toEqualTypeOf<PingRowOpt>();
    expectTypeOf(o.ping.get).parameter(0).toEqualTypeOf<typeof ops>();
    // @ts-expect-error Operations O6: parameterized ReadRow and ReadHandle.get; delete when built
    expectTypeOf(o.profile.get(ops)).toEqualTypeOf<Opt<ReadRow<PD, never, NoK>>>();
    // @ts-expect-error Operations O6: parameterized ReadRow and ReadHandle.get; delete when built
    expectTypeOf(o.items.get(ops, iKey)).toEqualTypeOf<Opt<ReadRow<ID, FetchFailed, IK>>>();
    // @ts-expect-error Operations O6: parameterized ReadRow and PlacedReadHandle.get; delete when built
    expectTypeOf(b.available.get(bOps, aKey)).toEqualTypeOf<Opt<ReadRow<BD, NoAnswer, BK>>>();

    const readTitle = (row: Extract<ReadRow, { readonly _tag: "Ready" }>) => row.data;

    type TitleOfReady<R> =
      Extract<R, { readonly _tag: "Ready" }> extends { readonly data: { readonly title: infer T } }
        ? T
        : never;

    expectTypeOf(readTitle).returns.not.toBeNever();
    // @ts-expect-error Operations O6: parameterized Ready ReadRow narrows data.title; delete when built
    expectTypeOf<TitleOfReady<ReadRow<ID, FetchFailed, IK>>>().toEqualTypeOf<string>();

    const sendFlag = (m: typeof ops) =>
      Option.map(o.send.get(m, { thread: "t1" }), (r) => r.pending);

    expectTypeOf(sendFlag).returns.toEqualTypeOf<Opt<boolean>>();

    const gItems = o.items;

    type ItemDataOpt = Opt<ID | undefined>;

    // @ts-expect-error Operations O6: ReadHandle.get user snippet infers data; delete when built
    expectTypeOf(Option.map(gItems.get(ops, iKey), (r) => r.data)).toEqualTypeOf<ItemDataOpt>();

    type ActualSendRow = Option.Option.Value<typeof currentSend>;

    // @ts-expect-error Operations O6: SendRow without progress carries no progress; delete when built
    expectTypeOf<"progress" extends keyof ActualSendRow ? true : false>().toEqualTypeOf<false>();
    // @ts-expect-error Operations O6: serialize SendRow exposes outstanding; delete when built
    expectTypeOf<"outstanding" extends keyof ActualSendRow ? true : false>().toEqualTypeOf<true>();

    const currentUpload = o.upload.get(ops, { uploadId: "u-1" });

    type ActualUploadRow = Option.Option.Value<typeof currentUpload>;

    expectTypeOf<
      "outstanding" extends keyof ActualUploadRow ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<"progress" extends keyof ActualUploadRow ? true : false>().toEqualTypeOf<true>();

    // @ts-expect-error Operations O6: refuses snapshot from another machine
    expectTypeOf(() => o.items.get(bOps, iKey)).toBeFunction();
    // @ts-expect-error Operations O6: refuses wrong key field on ReadHandle.get
    expectTypeOf(() => o.items.get(ops, { wrongKey: "i1" })).toBeFunction();
    // @ts-expect-error Operations O6: refuses missing key on keyed ReadHandle.get
    expectTypeOf(() => o.items.get(ops)).toBeFunction();
    // @ts-expect-error Operations O6: refuses key argument on unkeyed ReadHandle.get
    expectTypeOf(() => o.profile.get(ops, { id: "p1" })).toBeFunction();
    // @ts-expect-error Operations O6: refuses wrong key field on WriteHandle.get
    expectTypeOf(() => o.send.get(ops, { wrongKey: "t1" })).toBeFunction();
    // @ts-expect-error Operations O6: refuses missing key on keyed WriteHandle.get
    expectTypeOf(() => o.send.get(ops)).toBeFunction();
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
                // @ts-expect-error Types R1: WriteHandleContext carries Cx; delete when built
                expectTypeOf(context.shopper).toEqualTypeOf<string | undefined>();

                return {
                  thread: Predicate.isString(context.shopper) ? context.shopper : "general",
                };
              }),
              O.upload.retryable(
                ({ context }) => {
                  expectTypeOf(context).toEqualTypeOf<ValuesCtx>();
                  // @ts-expect-error Types R1: WriteHandleContext carries Cx; delete when built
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
    // @ts-expect-error Types R1: WriteHandleContext refuses typo; delete when built
    expectTypeOf(idle((c) => ({ thread: c.context.shoppr ?? "a" }))).toEqualTypeOf(okIdle);
  });
});
