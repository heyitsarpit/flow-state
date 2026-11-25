import { Fake, Story } from "../../../src/host/testing/index.ts";
import { account, bankSetup } from "../app.ts";
import { Transfers } from "../machines/transfers.ts";
import { BankFake } from "../server/layer.ts";

/**
 * The bank app over its port fakes in two tabs, with no steps yet.
 */
export const tabbedBank = (id: string) =>
  Story.app(bankSetup, { id, fixtures: [BankFake], tabs: ["second"] });

/**
 * A customer sends from one tab, puts it in the background, and Safari freezes it and drops its
 * lock without telling it. A second tab owns the account and sends; the first tab resumes and
 * sends again: its batch is refused, so the second tab's records are never overwritten.
 */
export const zombieTab = tabbedBank("transfers/zombie-tab")
  .ensure(account)
  .send(account, Transfers.E.Send({ transferId: "t1", cents: 100 }))
  .hideTab("main")
  .freezeTab("main")
  .world(Fake.locks.lose("main"))
  .openTab("second", (t) =>
    t
      .ensure(account)
      .send(account, Transfers.E.Send({ transferId: "t2", cents: 200 }))
      .checkpoint("owned", "second"),
  )
  .resumeTab("main")
  .send(account, Transfers.E.Send({ transferId: "t3", cents: 300 }))
  .checkpoint("resumed", "second");

/**
 * Two tabs of the bank where the browser has no `navigator.locks`: the last opener owns the
 * account, and the first tab's next transfer is refused and ends NotSent.
 */
export const lastOpenerOwns = Story.app(bankSetup, {
  id: "transfers/last-opener-owns",
  fixtures: [BankFake],
  tabs: ["second"],
  world: [Fake.locks.absent()],
})
  .ensure(account)
  .send(account, Transfers.E.Send({ transferId: "t1", cents: 100 }))
  .openTab("second", (t) => t.ensure(account).checkpoint("opened", "second"))
  .send(account, Transfers.E.Send({ transferId: "t2", cents: 200 }))
  .checkpoint("refused");

/**
 * Eight tabs of the bank opened one after another, each closed before the next opens (S8 churn
 * under L4): every new tab owns the account in turn and its transfer lands.
 */
export const tabChurn = Array.from({ length: 8 }, (_, n) => n).reduce(
  (story, n) =>
    story
      .closeTab(n === 0 ? "main" : "second")
      .openTab("second", (t) =>
        t
          .ensure(account)
          .send(account, Transfers.E.Send({ transferId: `t${String(n)}`, cents: n + 1 })),
      ),
  tabbedBank("transfers/tab-churn").ensure(account),
);

/**
 * Fifty transfers whose batches the store holds, issued behind one another by a hide, then the
 * tab dies under `land` (L2): every batch lands, in issue order.
 */
export const deepHeldQueue = Array.from({ length: 50 }, (_, n) => n)
  .reduce(
    (story, n) =>
      story
        .world(Fake.storage.hold())
        .send(account, Transfers.E.Send({ transferId: `q${String(n)}`, cents: n + 1 }))
        .hideTab("main")
        .showTab("main"),
    tabbedBank("transfers/deep-held-queue").ensure(account),
  )
  .closeTab("main", { inflight: "land" });
