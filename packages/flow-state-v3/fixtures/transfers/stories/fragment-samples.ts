import { samplesOf } from "../../../src/host/testing/index.ts";
import { mainCustomer } from "../app.ts";
import { Customer } from "../machines/customer.ts";
import { checkedForm } from "../grown-app.ts";
import { stepUpStory } from "./fragments.ts";
import { TransferForm } from "../machines/transfer-form.ts";

/**
 * What a customer does with a transfer and its extra check, for generated runs: amounts of 0,
 * just under and at the check's threshold, codes refused and accepted, and a change of account.
 */
export const stepUpSamples = samplesOf({
  id: "transfers-step-up",
  story: stepUpStory("transfers-step-up/samples"),
  names: { setup: "bankStepUpSetup", fixtures: ["BankFake", "AccountsFake"] },
  actors: { mainCustomer, checkedForm },
  servers: {},
  failures: [],
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(mainCustomer, Customer.E.Choose({ account: "acct-1" }))
      .send(checkedForm, TransferForm.E.Amount({ cents: 0 }))
      .send(checkedForm, TransferForm.E.Amount({ cents: 4_999 }))
      .send(checkedForm, TransferForm.E.Amount({ cents: 5_000 }))
      .send(checkedForm, TransferForm.E.Check())
      .send(checkedForm, TransferForm.E.Confirm())
      .send(checkedForm, TransferForm.E.CodeRefused())
      .send(checkedForm, TransferForm.E.CodeAccepted())
      .send(mainCustomer, Customer.E.Choose({ account: "acct-2" })),
});
