// App and runtime guide
// [!region full]
import { Effect } from "effect";
import { app, runtimeSetup } from "flow-state";
import { BankLive, bankSetup, Deposit, DepositMachine, depositActor } from "../bank/index.ts";

// [!region lifecycle]
export const program = Effect.gen(function* () {
  const runtime = bankSetup.construct();
  yield* runtime.ready(); // [!code hl]
  const actor = runtime.ensureActor(depositActor);
  actor.send(Deposit.E.Send({ cents: 500 }));
  const unsettled = runtime.unsettledWrites();
  yield* runtime.dispose();

  return unsettled.map((identity) => identity.lanes.map((lane) => lane.state));
});
// [!endregion lifecycle]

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

export const lazySetup = runtimeSetup({ app: lazyBankApp, services: BankLive });
// [!endregion lazy-app]
// [!endregion full]
