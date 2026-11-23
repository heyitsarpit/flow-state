import { Layer } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../../src/index.ts";
import { AccountsLive } from "../adapters/accounts.ts";
import { BankLive } from "../adapters/bank.ts";
import { mainCustomer } from "../app.ts";
import { CustomerMachine } from "../machines/customer.ts";
import { TransfersMachine } from "../machines/transfers.ts";
import { TransferFormMachine } from "./transfer-form.ts";

/**
 * The send form, with the bank's extra check.
 */
export const checkedForm = actorRef(TransferFormMachine, { form: "send-1" });

/**
 * The bank app grown with the extra check, under the bank's app id.
 */
export const bankStepUp = app({
  id: "bank",
  machines: {
    transfers: TransfersMachine,
    customer: CustomerMachine,
    form: { machine: TransferFormMachine, context: { customer: mainCustomer } },
  },
});

/**
 * The grown app's real setup, as the bank's: both services over HTTP, persisted, each capture
 * written at once.
 */
export const bankStepUpSetup = runtimeSetup({
  app: bankStepUp,
  services: Layer.mergeAll(
    BankLive("https://bank.example"),
    AccountsLive("https://accounts.example"),
    layerIndexedDb(),
  ),
  scope: "bank",
  persistence: { captureMs: 0 },
});
