// Bank runtime
import { actorRef, app, runtimeSetup } from "flow-state";
import { BankLive } from "./parts/api.ts";
import { DepositMachine, QuickPresetMachine } from "./parts/deposit.ts";
import { ThemeMachine } from "./parts/theme.ts";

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

export { Theme, ThemeMachine } from "./parts/theme.ts";

// [!region actors-and-app]
export const themeActor = actorRef(ThemeMachine, "main");
export const depositActor = actorRef(DepositMachine, "main");

export const bankApp = app({
  id: "bank",
  machines: {
    theme: ThemeMachine,
    deposit: { machine: DepositMachine, context: { mode: themeActor, isDark: themeActor } },
    quickPreset: QuickPresetMachine,
  },
});

export const bankSetup = runtimeSetup({ app: bankApp, services: BankLive });
// [!endregion actors-and-app]
