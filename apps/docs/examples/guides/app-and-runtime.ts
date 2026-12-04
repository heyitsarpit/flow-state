// App and runtime guide
// [!region full]
import assert from "node:assert/strict";
import { Context, Effect, Layer, Option, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "flow-state";

// [!region tagged-api]
export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {
  why: Schema.String,
}) {}

export class BankApi extends Context.Service<
  BankApi,
  {
    readonly deposit: (input: {
      readonly account: string;
      readonly cents: number;
    }) => Effect.Effect<{ readonly cents: number }, NoResponse>;
  }
>()("Guide/RuntimeBankApi") {}

export const BankLive = Layer.succeed(BankApi, {
  deposit: ({ cents }) => Effect.succeed({ cents }),
});

export const deposit = transaction({
  id: "Guide/runtimeDeposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject",
  services: [BankApi],
  commit: (input) =>
    BankApi.use((bank) => bank.deposit(input)).pipe(
      Effect.flatMap(Outcome.success),
      Effect.catchTag("NoResponse", Outcome.unknown),
    ),
});
// [!endregion tagged-api]

const MAIN_ACCOUNT = { account: "main" } as const;
const byMain = () => MAIN_ACCOUNT;

// [!region runtime-machine]
export const Deposit = definition({
  id: "Guide/RuntimeDeposit",
  states: ["OPEN", "DONE", "REFUSED", "CHECKING"],
  events: { Send: { cents: Schema.Number }, Dismiss: {}, Retry: {}, Reset: {} },
  internalEvents: { Done: {}, NotSent: { why: Schema.String }, Unsure: Flow.uncertain({}) },
  memory: { account: Flow.input(Schema.String) }, // [!code hl]
  operations: ({ E }) => ({
    deposit: deposit.outcomes({
      success: E.Done,
      failure: {},
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })),
      unknown: E.Unsure,
    }),
  }),
});

export const DepositMachine = machine(Deposit, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Done: S.DONE,
    NotSent: [
      { guard: [({ event }) => event.why === "Rejected" || deny("OtherReason")] },
      { target: S.REFUSED },
    ],
    Unsure: S.CHECKING,
    Reset: { target: S.OPEN, actions: [O.deposit.cancel(byMain)] },
  },
  states: {
    OPEN: {
      on: {
        Send: {
          guard: [O.deposit.idle(byMain)],
          actions: [
            O.deposit.commit(({ memory, event }) => ({
              account: memory.account,
              cents: event.cents,
            })),
          ],
        },
      },
    },
    DONE: {},
    REFUSED: { on: { Dismiss: S.OPEN } },
    CHECKING: {
      on: {
        Retry: {
          guard: [O.deposit.retryable(byMain, { times: 2 })],
          target: S.OPEN,
          actions: [O.deposit.retry(byMain)],
        },
        Dismiss: { target: S.OPEN, actions: [O.deposit.cancel(byMain)] },
      },
    },
  },
}));
// [!endregion runtime-machine]

export const checkingDeposit = actorRef(DepositMachine, { account: "checking" });

// [!region app-setup]
export const bankApp = app({
  id: "guide/app-and-runtime",
  machines: { deposit: DepositMachine },
});

export const bankSetup = runtimeSetup({
  app: bankApp,
  services: BankLive, // [!code hl]
});
// [!endregion app-setup]

// [!region lazy-app]
export const lazyBankApp = app({
  id: "guide/app-and-runtime-lazy",
  machines: {
    deposit: DepositMachine,
    verifyPanel: {
      id: "Guide/VerifyPanel",
      load: () => import("./parts/verify-panel.ts").then((module) => module.VerifyPanelMachine), // [!code hl]
    },
  },
});
// [!endregion lazy-app]

// [!region lifecycle]
export const program = Effect.gen(function* () {
  const runtime = bankSetup.construct();
  yield* runtime.ready(); // [!code hl]
  const actor = runtime.ensureActor(checkingDeposit);
  actor.send(Deposit.E.Send({ cents: 500 }));
  assert.equal(Option.getOrThrow(actor.getSnapshot()).state, "DONE");
  yield* runtime.dispose();
});
// [!endregion lifecycle]

export const lazySetup = runtimeSetup({ app: lazyBankApp, services: BankLive });
// [!endregion full]
