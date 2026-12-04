import { Context, Effect, Layer, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "flow-state";

export type Lane = "reject" | "latest" | "serialize" | "cancel";

export const LANES: ReadonlyArray<Lane> = ["reject", "latest", "serialize", "cancel"];

export type LaneAttemptStatus = "sending" | "queued" | "ok" | "err" | "notSent";

export type LaneAttempt = {
  readonly tag: number;
  readonly status: LaneAttemptStatus;
};

export class Declined extends Schema.TaggedError<Declined>()("Declined", {
  code: Schema.String,
}) {}

export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {
  why: Schema.String,
}) {}

export class BankApi extends Context.Service<
  BankApi,
  {
    readonly deposit: (input: {
      readonly account: string;
      readonly tag: number;
      readonly cents: number;
    }) => Effect.Effect<{ readonly balance: number }, Declined | NoResponse>;
  }
>()("DocsDemo/BankApi") {}

const makeLaneDeposit = (lane: Lane, runVersion: number) => {
  const tx = transaction({
    id: `DocsCard/deposit-${lane}-${runVersion}`,
    input: { account: Schema.String, tag: Schema.Number, dollars: Schema.Number },
    key: ["account"],
    concurrency: lane,
    services: [BankApi],
    commit: (input) =>
      BankApi.use((bank) =>
        bank.deposit({ account: input.account, tag: input.tag, cents: input.dollars }),
      ).pipe(
        Effect.flatMap((done) => Outcome.success(done)),
        Effect.catchTag("Declined", (error) => Outcome.failure(error)),
        Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
      ),
  });

  const Def = definition({
    id: `DocsCard/Deposit-${lane}-${runVersion}`,
    states: ["READY", "SENDING", "DONE", "CHECKING"],
    events: { Send: { tag: Schema.Number, dollars: Schema.Number }, Reset: {} },
    internalEvents: {
      Done: { balance: Schema.Number },
      Refused: { code: Schema.String },
      NotSent: { why: Schema.String },
      Unsure: Flow.uncertain({}),
    },
    memory: {
      confirmedDollars: Flow.initial(Schema.Number, 0),
      busyCount: Flow.initial(Schema.Number, 0),
    },
    operations: ({ E }) => ({
      deposit: tx.outcomes({
        success: E.Done.from((done) => ({ balance: done.balance })),
        failure: { Declined: E.Refused.from((error) => ({ code: error.code })) },
        notSent: E.NotSent.from((error) => ({ why: error._tag })),
        unknown: E.Unsure,
      }),
    }),
  });

  const Machine = machine(Def, ({ S, O }) => ({
    default: S.READY,
    on: {
      Done: {
        target: S.DONE,
        updateMemory: ({ event }) => ({ confirmedDollars: event.balance }),
      },
      Refused: S.READY,
      NotSent: { updateMemory: ({ memory }) => ({ busyCount: memory.busyCount + 1 }) },
      Unsure: S.CHECKING,
      Reset: {
        target: S.READY,
        updateMemory: () => ({ confirmedDollars: 0, busyCount: 0 }),
      },
    },
    states: {
      READY: {
        on: {
          Send: {
            target: S.SENDING,
            actions: [
              O.deposit.commit(({ event }) => ({
                account: lane,
                tag: event.tag,
                dollars: event.dollars,
              })),
            ],
          },
        },
      },
      SENDING: {
        on: {
          Send: {
            actions: [
              O.deposit.commit(({ event }) => ({
                account: lane,
                tag: event.tag,
                dollars: event.dollars,
              })),
            ],
          },
        },
      },
      DONE: {
        on: {
          Send: {
            target: S.SENDING,
            actions: [
              O.deposit.commit(({ event }) => ({
                account: lane,
                tag: event.tag,
                dollars: event.dollars,
              })),
            ],
          },
        },
      },
      CHECKING: {},
    },
  }));

  return { Def, Machine, ref: actorRef(Machine, lane) };
};

export const createLanesController = (
  runVersion: number,
  getDelayMs: () => number,
  onChange: () => void,
) => {
  const balances: Record<Lane, number> = { reject: 0, latest: 0, serialize: 0, cancel: 0 };

  const attemptsByLane: Record<Lane, ReadonlyArray<LaneAttempt>> = {
    reject: [],
    latest: [],
    serialize: [],
    cancel: [],
  };

  const setAttemptStatus = (lane: Lane, tag: number, status: LaneAttemptStatus) => {
    attemptsByLane[lane] = attemptsByLane[lane].map((item) =>
      item.tag === tag ? { ...item, status } : item,
    );
  };

  const isLaneKey = (value: string): value is Lane =>
    value === "reject" || value === "latest" || value === "serialize" || value === "cancel";

  const beginLaneDispatch = (
    input: { readonly account: string; readonly tag: number; readonly cents: number },
    resume: (eff: Effect.Effect<{ readonly balance: number }, Declined | NoResponse>) => void,
  ) => {
    if (!isLaneKey(input.account)) return () => undefined;

    const lane = input.account;
    let settled = false;

    if (lane === "latest") {
      attemptsByLane.latest = attemptsByLane.latest.map((item) =>
        item.status === "queued" && item.tag < input.tag ? { ...item, status: "err" } : item,
      );
    }

    setAttemptStatus(lane, input.tag, "sending");
    onChange();

    const timer = window.setTimeout(() => {
      if (settled) return;

      settled = true;
      balances[lane] += input.cents;
      setAttemptStatus(lane, input.tag, "ok");
      onChange();
      resume(Effect.succeed({ balance: balances[lane] }));
    }, getDelayMs());

    return () => {
      window.clearTimeout(timer);

      if (settled) return;

      settled = true;
      setAttemptStatus(lane, input.tag, "err");
      onChange();
    };
  };

  const bankLayer = Layer.succeed(BankApi, {
    deposit: (input) =>
      Effect.callback<{ readonly balance: number }, Declined | NoResponse>((resume) => {
        const cancel = beginLaneDispatch(input, resume);

        return Effect.sync(cancel);
      }),
  });

  const lanes = {
    reject: makeLaneDeposit("reject", runVersion),
    latest: makeLaneDeposit("latest", runVersion),
    serialize: makeLaneDeposit("serialize", runVersion),
    cancel: makeLaneDeposit("cancel", runVersion),
  };

  const setup = runtimeSetup({
    app: app({
      id: `docs-lanes-${runVersion}`,
      machines: {
        reject: lanes.reject.Machine,
        latest: lanes.latest.Machine,
        serialize: lanes.serialize.Machine,
        cancel: lanes.cancel.Machine,
      },
    }),
    services: bankLayer,
  });

  const noteClick = (tag: number) => {
    for (const lane of LANES) {
      const list = attemptsByLane[lane];
      const hasBusy = list.some((item) => item.status === "sending" || item.status === "queued");

      if (!hasBusy) {
        attemptsByLane[lane] = [...list, { tag, status: "sending" }];
      } else if (lane === "reject") {
        attemptsByLane[lane] = [...list, { tag, status: "notSent" }];
      } else if (lane === "latest") {
        attemptsByLane[lane] = [
          ...list.map((item) =>
            item.status === "queued" ? { ...item, status: "err" as const } : item,
          ),
          { tag, status: "queued" },
        ];
      } else if (lane === "serialize") {
        attemptsByLane[lane] = [...list, { tag, status: "queued" }];
      } else {
        attemptsByLane[lane] = [...list, { tag, status: "sending" }];
      }
    }

    onChange();
  };

  return {
    lanes,
    setup,
    getAttempts: (lane: Lane) => attemptsByLane[lane],
    noteClick,
  };
};

type LostReplyStore = {
  serverCents: number;
  wireCut: boolean;
  cutHandler: (() => void) | undefined;
};

export const createLostReplyController = (
  runVersion: number,
  getReplyDelayMs: () => number,
  onChange: () => void,
) => {
  const store: LostReplyStore = {
    serverCents: 0,
    wireCut: false,
    cutHandler: undefined,
  };

  const beginLostDispatch = (
    input: { readonly cents: number },
    resume: (eff: Effect.Effect<{ readonly balance: number }, Declined | NoResponse>) => void,
  ) => {
    let settled = false;
    store.serverCents += input.cents;
    store.wireCut = false;

    const timer = window.setTimeout(() => {
      if (settled) return;

      settled = true;
      store.cutHandler = undefined;
      onChange();
      resume(Effect.succeed({ balance: store.serverCents }));
    }, getReplyDelayMs());

    store.cutHandler = () => {
      if (settled) return;

      settled = true;
      window.clearTimeout(timer);
      store.wireCut = true;
      store.cutHandler = undefined;
      onChange();
      resume(Effect.fail(new NoResponse({ why: "Reply lost mid-wire" })));
    };

    onChange();

    return () => {
      window.clearTimeout(timer);

      if (!settled) {
        settled = true;
        store.cutHandler = undefined;
      }
    };
  };

  const bankLayer = Layer.succeed(BankApi, {
    deposit: (input) =>
      Effect.callback<{ readonly balance: number }, Declined | NoResponse>((resume) => {
        const cancel = beginLostDispatch(input, resume);

        return Effect.sync(cancel);
      }),
  });

  const wired = makeLaneDeposit("reject", runVersion);

  const setup = runtimeSetup({
    app: app({
      id: `docs-lost-reply-${runVersion}`,
      machines: { deposit: wired.Machine },
    }),
    services: bankLayer,
  });

  return {
    ...wired,
    setup,
    get serverCents() {
      return store.serverCents;
    },
    get wireCut() {
      return store.wireCut;
    },
    get canCut() {
      return store.cutHandler !== undefined;
    },
    cutWire: () => store.cutHandler?.(),
  };
};
