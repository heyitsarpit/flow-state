// Bank runtime
import { actorRef, app, runtimeSetup } from "flow-state";
import { BankLive } from "./parts/api.ts";
import { DepositMachine, QuickPresetMachine } from "./parts/deposit.ts";

export {
  accountBalance,
  Balance,
  balanceFeed,
  BankApi,
  BankLive,
  Declined,
  deposit,
  NoResponse,
  type DepositInput,
} from "./parts/api.ts";

export { Deposit, DepositMachine, QuickPreset, QuickPresetMachine } from "./parts/deposit.ts";

export { Debounce, RetryCooldown, VerifyCode } from "./parts/fragments.ts";

// [!region actors-and-app]
export const depositActor = actorRef(DepositMachine, "main");

export const bankApp = app({
  id: "bank",
  machines: {
    deposit: DepositMachine,
    quickPreset: QuickPresetMachine,
  },
});

export const bankSetup = runtimeSetup({ app: bankApp, services: BankLive });
// [!endregion actors-and-app]
