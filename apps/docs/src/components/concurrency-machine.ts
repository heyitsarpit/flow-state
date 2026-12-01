import { Context, Effect, Layer, Option, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
  type WriteRow,
} from "flow-state";
import type { CodeLine } from "./diagram-kit";

export type Lane = "reject" | "serialize" | "cancel" | "latest";

export type AttemptStatus =
  | "queued"
  | "in-flight"
  | "done"
  | "refused"
  | "unknown"
  | "cancelled"
  | "superseded"
  | "notSent";

export type AttemptEntry = {
  readonly id: number;
  readonly cents: number;
  readonly status: AttemptStatus;
  readonly detail: string;
};

export type ResolutionKind = "ok" | "decline" | "drop";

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

export type PendingResolver = {
  readonly id: number;
  readonly cents: number;
  readonly resolve: (kind: ResolutionKind) => void;
};

export const LANE_SUMMARY: Record<Lane, string> = {
  reject: "While a write is in-flight, extra clicks end immediately as notSent.",
  serialize: "Extra clicks wait in a FIFO queue and run one after another.",
  cancel: "A new click interrupts the in-flight request and starts immediately.",
  latest: "While busy, Flow keeps only the newest queued intent and supersedes older ones.",
};

export const createDepositApp = (lane: Lane, layer: Layer.Layer<BankApi>, runVersion: number) => {
  const depositTx = transaction({
    id: `DocsDemo/deposit-${lane}-${runVersion}`,
    input: { account: Schema.String, tag: Schema.Number, cents: Schema.Number },
    key: ["account"],
    concurrency: lane,
    services: [BankApi],
    commit: (input) =>
      BankApi.use((bank) => bank.deposit(input)).pipe(
        Effect.flatMap((done) => Outcome.success(done)),
        Effect.catchTag("Declined", (error) => Outcome.failure(error)),
        Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
      ),
  });

  const Deposit = definition({
    id: `DocsDemo/Deposit-${lane}-${runVersion}`,
    states: ["READY", "SENDING", "DONE", "REFUSED", "CHECKING"],
    events: { Send: { tag: Schema.Number, cents: Schema.Number }, Reset: {} },
    internalEvents: {
      Done: { balance: Schema.Number },
      Refused: { code: Schema.String },
      Busy: { why: Schema.String },
      Unsure: Flow.uncertain({}),
    },
    memory: {
      confirmedCents: Flow.initial(Schema.Number, 0),
      declinedCode: Flow.initial(Schema.String, ""),
      busyCount: Flow.initial(Schema.Number, 0),
    },
    operations: ({ E }) => ({
      deposit: depositTx.outcomes({
        success: E.Done.from((done) => ({ balance: done.balance })),
        failure: { Declined: E.Refused.from((error) => ({ code: error.code })) },
        notSent: E.Busy.from((error) => ({ why: error._tag })),
        unknown: E.Unsure,
      }),
    }),
  });

  const DepositMachine = machine(Deposit, ({ S, O }) => ({
    default: S.READY,
    on: {
      Done: {
        target: S.DONE,
        updateMemory: ({ event }) => ({ confirmedCents: event.balance, declinedCode: "" }),
      },
      Refused: {
        target: S.REFUSED,
        updateMemory: ({ event }) => ({ declinedCode: event.code }),
      },
      Busy: { updateMemory: ({ memory }) => ({ busyCount: memory.busyCount + 1 }) },
      Unsure: S.CHECKING,
      Reset: {
        target: S.READY,
        updateMemory: () => ({ confirmedCents: 0, declinedCode: "", busyCount: 0 }),
      },
    },
    states: {
      READY: {
        on: {
          Send: {
            target: S.SENDING,
            actions: [
              O.deposit.commit(({ event }) => ({
                account: "main",
                tag: event.tag,
                cents: event.cents,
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
                account: "main",
                tag: event.tag,
                cents: event.cents,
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
                account: "main",
                tag: event.tag,
                cents: event.cents,
              })),
            ],
          },
        },
      },
      REFUSED: {
        on: {
          Send: {
            target: S.SENDING,
            actions: [
              O.deposit.commit(({ event }) => ({
                account: "main",
                tag: event.tag,
                cents: event.cents,
              })),
            ],
          },
        },
      },
      CHECKING: {},
    },
  }));

  const accountRef = actorRef(DepositMachine, "main");

  const setup = runtimeSetup({
    app: app({
      id: `docs-concurrency-${lane}-${runVersion}`,
      machines: { deposit: DepositMachine },
    }),
    services: layer,
  });

  return { Deposit, accountRef, setup };
};

type ControllerStore = {
  seq: number;
  balance: number;
  entries: ReadonlyArray<AttemptEntry>;
  activePending: PendingResolver | undefined;
};

export const createConcurrencyController = (
  lane: Lane,
  runVersion: number,
  onChange: () => void,
) => {
  const store: ControllerStore = {
    seq: 0,
    balance: 0,
    entries: [],
    activePending: undefined,
  };

  const updateEntry = (id: number, status: AttemptStatus, detail: string) => {
    store.entries = store.entries.map((entry) =>
      entry.id === id ? { ...entry, status, detail } : entry,
    );
  };

  const supersedeQueuedBefore = (dispatchedId: number) => {
    store.entries = store.entries.map((entry) =>
      entry.status === "queued" && entry.id < dispatchedId
        ? {
            ...entry,
            status: "superseded",
            detail: `superseded by #${dispatchedId} in latest lane`,
          }
        : entry,
    );
  };

  const beginDispatch = (
    input: { readonly tag: number; readonly cents: number },
    resume: (eff: Effect.Effect<{ readonly balance: number }, Declined | NoResponse>) => void,
  ) => {
    let settled = false;

    if (lane === "latest") supersedeQueuedBefore(input.tag);

    updateEntry(input.tag, "in-flight", "wire request active on BankApi");

    const resolve = (kind: ResolutionKind) => {
      if (settled) return;

      settled = true;

      if (store.activePending?.id === input.tag) store.activePending = undefined;

      if (kind === "ok") {
        store.balance += input.cents;
        updateEntry(input.tag, "done", `200 OK → server $${(store.balance / 100).toFixed(2)}`);
        onChange();
        resume(Effect.succeed({ balance: store.balance }));

        return;
      }

      if (kind === "decline") {
        updateEntry(input.tag, "refused", '422 Declined({ code: "limit" })');
        onChange();
        resume(Effect.fail(new Declined({ code: "limit" })));

        return;
      }

      store.balance += input.cents;
      updateEntry(
        input.tag,
        "unknown",
        `server committed +$${(input.cents / 100).toFixed(2)}, ACK lost mid-wire`,
      );
      onChange();
      resume(Effect.fail(new NoResponse({ why: "ACK dropped" })));
    };

    store.activePending = { id: input.tag, cents: input.cents, resolve };
    onChange();

    return () => {
      if (settled) return;

      settled = true;

      if (store.activePending?.id === input.tag) store.activePending = undefined;

      updateEntry(input.tag, "cancelled", "interrupted mid-flight by cancel lane");
      onChange();
    };
  };

  const bankLayer = Layer.succeed(BankApi, {
    deposit: (input) =>
      Effect.callback<{ readonly balance: number }, Declined | NoResponse>((resume) => {
        const cancel = beginDispatch(input, resume);

        return Effect.sync(cancel);
      }),
  });

  const wired = createDepositApp(lane, bankLayer, runVersion);

  const noteIntent = (tag: number, cents: number) => {
    const hasActiveOrQueued =
      store.activePending !== undefined ||
      store.entries.some((entry) => entry.status === "queued" || entry.status === "in-flight");

    if (!hasActiveOrQueued) {
      store.entries = [
        ...store.entries,
        { id: tag, cents, status: "in-flight", detail: "dispatching to BankApi" },
      ];
      onChange();

      return;
    }

    if (lane === "reject") {
      store.entries = [
        ...store.entries,
        { id: tag, cents, status: "notSent", detail: "skipped by reject lane — never hit server" },
      ];
    } else if (lane === "serialize") {
      store.entries = [
        ...store.entries,
        { id: tag, cents, status: "queued", detail: "waiting in FIFO serialize queue" },
      ];
    } else if (lane === "latest") {
      store.entries = [
        ...store.entries.map((entry) =>
          entry.status === "queued"
            ? { ...entry, status: "superseded" as const, detail: `replaced by #${tag} in latest` }
            : entry,
        ),
        { id: tag, cents, status: "queued", detail: "holding latest slot until head settles" },
      ];
    } else {
      store.entries = [
        ...store.entries,
        { id: tag, cents, status: "in-flight", detail: "displacing active write" },
      ];
    }

    onChange();
  };

  return {
    get serverBalance() {
      return store.balance;
    },
    get entries() {
      return store.entries;
    },
    get inFlight() {
      return store.activePending;
    },
    nextTag: () => {
      store.seq += 1;

      return store.seq;
    },
    noteIntent,
    resetLog: () => {
      store.seq = 0;
      store.balance = 0;
      store.entries = [];
      store.activePending = undefined;
      onChange();
    },
    wired,
  };
};

export const laneSummaryText = (rowOption: Option.Option<WriteRow>, busyCount: number) => {
  if (Option.isNone(rowOption)) return `idle · notSent: ${busyCount}`;

  const row = rowOption.value;
  const parts: Array<string> = [`pending: ${String(row.pending)}`];

  if ("waiting" in row) parts.push(`waiting: ${String(row.waiting)}`);

  if ("outstanding" in row) parts.push(`outstanding: ${row.outstanding}`);

  if ("uncertain" in row) parts.push(`uncertain: ${String(row.uncertain)}`);

  if (busyCount > 0) parts.push(`notSent: ${busyCount}`);

  return parts.join(" · ");
};

export const buildConcurrencyCodeLines = (lane: Lane) => {
  const noteByLane: Record<Lane, string> = {
    reject: "drops extra clicks immediately",
    serialize: "queues FIFO behind head",
    cancel: "interrupts in-flight fiber",
    latest: "keeps newest intent only",
  };

  const lines: ReadonlyArray<CodeLine> = [
    { id: "tx", code: "export const deposit = transaction({" },
    { id: "concurrency", code: `  concurrency: "${lane}",`, tone: "mark", note: noteByLane[lane] },
    { id: "commit", code: "  commit: (input) => BankApi.use((b) => b.deposit(input)).pipe(" },
    {
      id: "success",
      code: "    Effect.flatMap((done) => Outcome.success(done)),",
      tone: "ok",
      note: "committed → DONE",
    },
    {
      id: "failure",
      code: '    Effect.catchTag("Declined", (e) => Outcome.failure(e)),',
      tone: "err",
      note: "refusal → REFUSED",
    },
    {
      id: "unknown",
      code: '    Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),',
      tone: "warn",
      note: "ACK lost → CHECKING",
    },
    {
      id: "notSent",
      code: "  // notSent: E.Busy,  // skipped before reaching BankApi",
      tone: "warn",
      note: "rejected off-wire",
    },
    {
      id: "checking",
      code: "  // Unsure: S.CHECKING, // holds lane (uncertain: true)",
      tone: "warn",
      note: "honest uncertainty",
    },
  ];

  return lines;
};
