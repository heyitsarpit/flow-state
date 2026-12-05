import { Fake, Story, Tab } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { account, bankSetup } from "../app.ts";
import { Transfers } from "../machines/transfers.ts";
import { Bank } from "../server/bank.ts";
import { BankFake } from "../server/layer.ts";

const second = Tab("second");

/**
 * The bank app over its port fakes in two tabs, with no steps yet.
 */
export const tabbedBank = (id: string) =>
  Story.app(bankSetup, { id, fixtures: [BankFake], runRules });

/**
 * A customer sends from one tab, puts it in the background, and Safari freezes it and drops its
 * lock without telling it. A second tab owns the account and sends; the first tab resumes and
 * sends again: its batch is refused, so the second tab's records are never overwritten.
 */
export const zombieTab = tabbedBank("transfers/zombie-tab")
  .ensure(account)
  .send(account, Transfers.E.Send({ transferId: "t1", cents: 100 }))
  .hide()
  .freeze()
  .world(Fake.locks.lose())
  .openTab(second, (t) =>
    t
      .ensure(account)
      .send(account, Transfers.E.Send({ transferId: "t2", cents: 200 }))
      .checkpoint("owned"),
  )
  .resume()
  .send(account, Transfers.E.Send({ transferId: "t3", cents: 300 }))
  .checkpoint("resumed");

/**
 * Two tabs of the bank where the browser has no `navigator.locks`: the last opener owns the
 * account, and the first tab's next transfer is refused and ends NotSent.
 */
export const lastOpenerOwns = Story.app(bankSetup, {
  id: "transfers/last-opener-owns",
  fixtures: [BankFake],
  world: [Fake.locks.absent()],
  runRules,
})
  .ensure(account)
  .send(account, Transfers.E.Send({ transferId: "t1", cents: 100 }))
  .openTab(second, (t) => t.ensure(account).checkpoint("opened"))
  .send(account, Transfers.E.Send({ transferId: "t2", cents: 200 }))
  .checkpoint("refused");

/**
 * Eight tabs of the bank opened one after another, each closed before the next opens (S8 churn
 * under L4): every new tab owns the account in turn and its transfer lands.
 */
export const tabChurn = Array.from({ length: 8 }, (_, n) => n).reduce(
  (story, n) =>
    (n === 0 ? story.closeTab() : story.closeTab(second)).openTab(second, (t) =>
      t
        .ensure(account)
        .send(account, Transfers.E.Send({ transferId: `t${String(n)}`, cents: n + 1 })),
    ),
  tabbedBank("transfers/tab-churn").ensure(account),
);

/**
 * Fifty transfers sent while the store holds one batch, each followed by a hide: one batch waits
 * behind the held one and the rest wait unissued, so the page's death issues one batch carrying
 * every acknowledgement; the tab dies under `land` (L2) and every batch lands, in issue order.
 */
export const deepHeldQueue = Array.from({ length: 50 }, (_, n) => n)
  .reduce(
    (story, n) =>
      story
        .send(account, Transfers.E.Send({ transferId: `q${String(n)}`, cents: n + 1 }))
        .hide()
        .show(),
    tabbedBank("transfers/deep-held-queue").ensure(account).world(Fake.storage.hold()),
  )
  .closeTab({ inflight: "land" });

const third = Tab("third");

const fourth = Tab("fourth");

const send = (transferId: string, cents: number) => Transfers.E.Send({ transferId, cents });

/**
 * The account is open in three tabs when the first one closes: the other two stay without
 * persistence, as the Plan has it, until one of them reloads and owns the account; the other
 * still saves nothing.
 */
export const threeTabsOwnerCloses = tabbedBank("transfers/three-tabs-owner-closes")
  .ensure(account)
  .openTab(second, (t) => t.ensure(account))
  .openTab(third, (t) => t.ensure(account))
  .closeTab()
  .inTab(second, (t) => t.send(account, send("b1", 10)))
  .inTab(third, (t) => t.send(account, send("c1", 20)))
  .reload(second)
  .inTab(second, (t) => t.ensure(account).send(account, send("b2", 30)))
  .inTab(third, (t) => t.send(account, send("c2", 40)));

/**
 * A chain of tabs, each frozen in the background and losing its lock in turn: the first tab owns,
 * a second owns after the first's lock is lost, a third after the second's. The frozen two resume
 * and send: each is refused, and only the third's records land.
 */
export const chainOfFences = tabbedBank("transfers/chain-of-fences")
  .ensure(account)
  .send(account, send("a1", 10))
  .hide()
  .freeze()
  .world(Fake.locks.lose())
  .openTab(second, (t) => t.ensure(account).send(account, send("b1", 20)))
  .hide(second)
  .freeze(second)
  .world(Fake.locks.lose(second))
  .openTab(third, (t) => t.ensure(account).send(account, send("c1", 30)))
  .inTab(third, (t) => t.checkpoint("third owns"))
  .resume()
  .send(account, send("a2", 40))
  .resume(second)
  .inTab(second, (t) => t.send(account, send("b2", 50)))
  .inTab(third, (t) => t.checkpoint("after the zombies"));

/**
 * Four tabs at once: the owner hidden with a write in flight, a second tab frozen in the
 * background, a third reloaded while the owner's write is still held, and a fourth just opened.
 * Every transfer ends once: landed by the owner, or not sent where a tab has no persistence.
 */
export const fourTabsMixed = tabbedBank("transfers/four-tabs-mixed")
  .ensure(account)
  .world(Fake.storage.hold())
  .send(account, send("a1", 10))
  .hide()
  .openTab(second, (t) => t.ensure(account).send(account, send("b1", 20)))
  .hide(second)
  .freeze(second)
  .openTab(third, (t) => t.ensure(account))
  .reload({ inflight: "land" })
  .ensure(account)
  .send(account, send("a2", 30))
  .inTab(third, (t) => t.send(account, send("c1", 40)))
  .openTab(fourth, (t) => t.ensure(account).send(account, send("d1", 50)));

/**
 * The owner dies with a transfer's call held at the bank and a second transfer's write in flight,
 * while three other tabs keep sending: nothing of the dead tab is answered or written after its death.
 */
export const deathAmongThree = tabbedBank("transfers/death-among-three")
  .ensure(account)
  .openTab(second, (t) => t.ensure(account))
  .openTab(third, (t) => t.ensure(account))
  .openTab(fourth, (t) => t.ensure(account))
  .world(Bank.transfer.hold())
  .send(account, send("a1", 10))
  .world(Fake.storage.hold())
  .send(account, send("a2", 15))
  .checkpoint("before the death")
  .closeTab({ inflight: "abort" })
  .inTab(second, (t) => t.send(account, send("b1", 20)))
  .inTab(third, (t) => t.send(account, send("c1", 30)))
  .inTab(fourth, (t) => t.send(account, send("d1", 40)))
  .world(Bank.transfer.release());

/**
 * The tab Stories, for the manifest.
 */
export const tabStories = {
  zombieTab,
  lastOpenerOwns,
  tabChurn,
  deepHeldQueue,
  threeTabsOwnerCloses,
  chainOfFences,
  fourTabsMixed,
  deathAmongThree,
};
