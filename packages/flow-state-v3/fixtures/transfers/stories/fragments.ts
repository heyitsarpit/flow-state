import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { mainCustomer } from "../app.ts";
import { Customer } from "../machines/customer.ts";
import { AccountsFake, BankFake } from "../server/layer.ts";
import { bankStepUpSetup, checkedForm } from "../grown-app.ts";
import { TransferForm } from "../machines/transfer-form.ts";

/**
 * The grown bank app over its fakes: every extra-check Story starts here.
 */
export const stepUpStory = (id: string) =>
  Story.app(bankStepUpSetup, { id, fixtures: [BankFake, AccountsFake], runRules });

/**
 * A transfer of 80 from the first account, ready and confirmed into the extra check.
 */
export const inCheck = (id: string) =>
  stepUpStory(id)
    .ensure(mainCustomer)
    .send(mainCustomer, Customer.E.Choose({ account: "acct-1" }))
    .ensure(checkedForm)
    .send(checkedForm, TransferForm.E.Amount({ cents: 8_000 }))
    .send(checkedForm, TransferForm.E.Check())
    .send(checkedForm, TransferForm.E.Confirm());

/**
 * One refused code, then an accepted one: the check verifies and the transfer is confirmed.
 */
export const stepUpVerified = inCheck("transfers/step-up-verified")
  .checkpoint("checking")
  .send(checkedForm, TransferForm.E.CodeRefused())
  .send(checkedForm, TransferForm.E.CodeAccepted())
  .checkpoint("confirmed");

/**
 * Three refused codes: the check fails by its exit and the form is back to editing.
 */
export const stepUpFailed = inCheck("transfers/step-up-failed")
  .send(checkedForm, TransferForm.E.CodeRefused())
  .send(checkedForm, TransferForm.E.CodeRefused())
  .send(checkedForm, TransferForm.E.CodeRefused())
  .checkpoint("failed");

/**
 * The customer switches account mid-check: the form's own transition abandons the check.
 */
export const stepUpAbandoned = inCheck("transfers/step-up-abandoned")
  .send(mainCustomer, Customer.E.Choose({ account: "acct-2" }))
  .checkpoint("abandoned")
  .reload()
  .checkpoint("reloaded");

/**
 * Every extra-check Story, by name.
 */
export const stepUpStories = { stepUpVerified, stepUpFailed, stepUpAbandoned };
