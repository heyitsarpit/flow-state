import { Schema } from "effect";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";

const AccountNumber = Schema.String.annotate({ sensitive: true });

/**
 * A payee the account holder saves: the account number is annotated sensitive at every depth it
 * sits, in the event, in memory, inside the list of saved payees and as a key of the nicknames.
 */
export const Payees = definition({
  id: "Bank/Payees",
  states: ["READY"],
  events: { Saved: { name: Schema.String, accountNumber: AccountNumber } },
  memory: {
    payees: Flow.initial(
      Schema.Array(Schema.Struct({ name: Schema.String, accountNumber: AccountNumber })),
      [],
    ),
    nicknames: Flow.initial(Schema.Record(AccountNumber, Schema.String), {}),
  },
});

/**
 * The payee list: saving a payee appends it.
 */
export const PayeesMachine = machine(Payees, ({ S }) => ({
  default: S.READY,
  on: {
    Saved: {
      updateMemory: ({ event, memory }) => ({
        payees: [...memory.payees, { name: event.name, accountNumber: event.accountNumber }],
        nicknames: { ...memory.nicknames, [event.accountNumber]: event.name },
      }),
    },
  },
}));

/**
 * The account number every redaction check looks for, raw.
 */
export const ACCOUNT_NUMBER = "DE89370400440532013000";

/**
 * The account holder's payee list.
 */
export const payees = actorRef(PayeesMachine, "main");

/**
 * The bank's payee app and its setup.
 */
export const payeeBank = app({ id: "bank/payees", machines: { payees: PayeesMachine } });

/**
 * The payee app's setup.
 */
export const payeeBankSetup = runtimeSetup({ app: payeeBank });

/**
 * Story of the wrong ending: two payees saved, one of them twice. Right ending: the account number
 * is raw in the checkpoint, and equal values give equal digests out of the process. Wrong ending:
 * the number inside the saved list leaves raw because only the top-level field was walked.
 */
export const payeesRedacted = Story.app(payeeBankSetup, {
  id: "transfers/payees-redacted",
  fixtures: [],
  runRules,
})
  .ensure(payees)
  .send(payees, Payees.E.Saved({ name: "Landlord", accountNumber: ACCOUNT_NUMBER }))
  .send(payees, Payees.E.Saved({ name: "Landlord again", accountNumber: ACCOUNT_NUMBER }))
  .checkpoint("saved");
