import { samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { AccountsFake, BankFake } from "../server/layer.ts";
import { bankStatementSetup, Statement, statementOf } from "./statement-domain.ts";
import { StatementFake, Statements } from "./statement-server.ts";

const fixtures = [BankFake, AccountsFake, StatementFake];

const statement = statementOf("acct-1");

/**
 * Story: a statement of 60 transfers loads its first page, then the next two, newest first.
 */
export const statementPages = Story.app(bankStatementSetup, {
  id: "transfers/statement-pages",
  fixtures,
  runRules,
})
  .world(Statements.schedule({ account: "acct-1", count: 60 }))
  .ensure(statement)
  .checkpoint("first")
  .send(statement, Statement.E.More())
  .send(statement, Statement.E.More())
  .checkpoint("all");

/**
 * Story: a scheduled transfer's new amount shows at once and is confirmed at its next version.
 */
export const amountPredicted = Story.app(bankStatementSetup, {
  id: "transfers/amount-predicted",
  fixtures,
  runRules,
})
  .world(Statements.schedule({ account: "acct-1", count: 3 }))
  .ensure(statement)
  .world(Statements.edit.hold())
  .send(statement, Statement.E.Edit({ id: "acct-1-t1", cents: 5000 }))
  .checkpoint("predicted")
  .world(Statements.edit.release())
  .checkpoint("confirmed");

/**
 * Story: the amount edit's answer is lost and the customer leaves it; a read makes the doubt quiet,
 * and a later read showing the transfer's version past the edit's base ends it.
 */
export const unknownEndedByVersion = Story.app(bankStatementSetup, {
  id: "transfers/unknown-ended-by-version",
  fixtures,
  runRules,
})
  .world(Statements.schedule({ account: "acct-1", count: 3 }))
  .ensure(statement)
  .world(Statements.edit.drop())
  .send(statement, Statement.E.Edit({ id: "acct-1-t1", cents: 5000 }))
  .checkpoint("unsure")
  .send(statement, Statement.E.LeaveEdit({ id: "acct-1-t1" }))
  .send(statement, Statement.E.Open({ id: "acct-1-t1" }))
  .checkpoint("quiet")
  .world(Statements.editBy({ id: "acct-1-t1", cents: 5000 }))
  .advance("1 minute")
  .send(statement, Statement.E.Open({ id: "acct-1-t1" }))
  .checkpoint("proved");

/**
 * Story of the wrong ending: another device changed the amount first, so the guarded edit is refused
 * and the statement shows the bank's amount, never the refused edit's.
 */
export const editChanged = Story.app(bankStatementSetup, {
  id: "transfers/edit-changed",
  fixtures,
  runRules,
})
  .world(Statements.schedule({ account: "acct-1", count: 3 }))
  .ensure(statement)
  .world(Statements.editBy({ id: "acct-1-t1", cents: 7777 }))
  .send(statement, Statement.E.Edit({ id: "acct-1-t1", cents: 5000 }))
  .checkpoint("refused");

/**
 * Story: a scheduled transfer cancelled on another device; opening it reads `Gone`, which leaves a
 * tombstone the statement's older page cannot bring back.
 */
export const cancelledElsewhere = Story.app(bankStatementSetup, {
  id: "transfers/cancelled-elsewhere",
  fixtures,
  runRules,
})
  .world(Statements.schedule({ account: "acct-1", count: 3 }))
  .world(Statements.page.hold())
  .ensure(statement)
  .world(Statements.cancelBy({ id: "acct-1-t2" }))
  .send(statement, Statement.E.Open({ id: "acct-1-t2" }))
  .checkpoint("gone")
  .world(Statements.page.release())
  .checkpoint("old-page-landed");

/**
 * Story of the wrong ending: the bank fails a cancel with `POST_DELETE_FAILED`; the hidden row comes
 * back with the code shown inline, never left hidden.
 */
export const reversalFailed = Story.app(bankStatementSetup, {
  id: "transfers/reversal-failed",
  fixtures,
  runRules,
})
  .world(Statements.schedule({ account: "acct-1", count: 3 }))
  .ensure(statement)
  .world(Statements.failCancelOf({ id: "acct-1-t1" }))
  .world(Statements.cancel.hold())
  .send(statement, Statement.E.Cancel({ id: "acct-1-t1" }))
  .checkpoint("hidden")
  .world(Statements.cancel.release())
  .checkpoint("restored");

/**
 * Story: the transfers to one payee, a set: a new amount on one of them repairs nothing, since the
 * set's condition reads no amount; a cancelled one leaving the set repairs it.
 */
export const payeeSet = Story.app(bankStatementSetup, {
  id: "transfers/payee-set",
  fixtures,
  runRules,
})
  .world(Statements.schedule({ account: "acct-1", count: 10 }))
  .ensure(statement)
  .send(statement, Statement.E.ShowPayee({ payee: "payee 1" }))
  .checkpoint("shown")
  .send(statement, Statement.E.Edit({ id: "acct-1-t1", cents: 4321 }))
  .checkpoint("edited")
  .send(statement, Statement.E.Cancel({ id: "acct-1-t6" }))
  .checkpoint("cancelled");

/**
 * Story: a search that reads every condition word: no payee chosen (`isNull`), one payee hidden
 * (`contains`), scheduled only (`oneOf`), an amount band (`gt`, `lt`), a due window (`gte`,
 * `lte`) and a period (`overlaps`). An unordered set repairs only when a transfer joins or leaves
 * it: new amounts that keep each transfer on its side ask nothing; amounts that leave the band ask
 * again, once each.
 */
export const searchConditions = Story.app(bankStatementSetup, {
  id: "transfers/search-conditions",
  fixtures,
  runRules,
})
  .world(Statements.schedule({ account: "acct-1", count: 10 }))
  .ensure(statement)
  .send(
    statement,
    Statement.E.Search({
      payee: null,
      hidden: ["payee 4"],
      statuses: ["scheduled"],
      above: 1000,
      below: 1100,
      from: 20_002,
      to: 20_007,
      period: [20_000, 20_006],
    }),
  )
  .checkpoint("searched")
  .send(statement, Statement.E.Edit({ id: "acct-1-t2", cents: 1050 }))
  .checkpoint("k0")
  .send(statement, Statement.E.Edit({ id: "acct-1-t1", cents: 1051 }))
  .checkpoint("k1")
  .send(statement, Statement.E.Edit({ id: "acct-1-t4", cents: 1052 }))
  .checkpoint("k2")
  .send(statement, Statement.E.Edit({ id: "acct-1-t3", cents: 1053 }))
  .checkpoint("k3")
  .send(statement, Statement.E.Edit({ id: "acct-1-t7", cents: 1054 }))
  .checkpoint("k4")
  .send(statement, Statement.E.Edit({ id: "acct-1-t8", cents: 1055 }))
  .checkpoint("k5")
  .checkpoint("kept")
  .send(statement, Statement.E.Edit({ id: "acct-1-t5", cents: 1200 }))
  .checkpoint("above-band")
  .send(statement, Statement.E.Edit({ id: "acct-1-t2", cents: 900 }))
  .checkpoint("below-band");

/**
 * Generated sample seed for the statement domain: pages, opens, edits and cancels, with lost and
 * refused answers and another device's changes.
 */
export const statementSamples = samplesOf({
  id: "transfers-statement",
  story: Story.app(bankStatementSetup, {
    id: "transfers-statement/samples",
    fixtures,
    runRules,
  }).world(Statements.schedule({ account: "acct-1", count: 30 })),
  names: { setup: "bankStatementSetup", fixtures: ["BankFake", "AccountsFake", "StatementFake"] },
  actors: { statement },
  servers: { Statements },
  failures: [
    Statements.editBy({ id: "acct-1-t1", cents: 3 }),
    Statements.failCancelOf({ id: "acct-1-t1" }),
  ],
  landedFailures: [],
  values: {
    bigEdit: Statement.E.Edit({ id: "acct-1-t1", cents: Number.MAX_SAFE_INTEGER }),
    zeroEdit: Statement.E.Edit({ id: "acct-1-t2", cents: 0 }),
  },
  controls: [
    Statements.editBy({ id: "acct-1-t2", cents: 1 }),
    Statements.cancelBy({ id: "acct-1-t3" }),
  ],
  steps: (story) =>
    story
      .ensure(statement)
      .send(statement, Statement.E.Edit({ id: "acct-1-t1", cents: 4200 }))
      .send(statement, Statement.E.Cancel({ id: "acct-1-t2" }))
      .send(statement, Statement.E.Open({ id: "acct-1-t3" }))
      .send(statement, Statement.E.More()),
});
