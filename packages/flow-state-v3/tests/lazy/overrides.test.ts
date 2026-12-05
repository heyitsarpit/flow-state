import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { Story } from "../../src/host/testing/index.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../src/index.ts";
import { runRules } from "../../fixtures/rules.ts";
import { entriesOf } from "./entries.ts";
import { SavedPlan, SavedPlanMachine } from "./machines.ts";

// A restored consumer whose saved context override names a lazy provider (Host R20, the Lazy
// entry table's Adopt row; Changes R26; Runtime O5). The default wiring is not the only way to a
// lazy provider: a ref's override saved in the consumer's record reaches one too.

const Notice = definition({
  id: "Lazy/Notice",
  persist: true,
  states: ["SHOWN"],
  events: { Ping: {} },
  memory: { pings: Flow.initial(Schema.Number, 0) },
  context: { tier: Flow.context(SavedPlan.M.tier) },
});

const NoticeMachine = machine(Notice, ({ S }) => ({
  default: S.SHOWN,
  on: { Ping: { updateMemory: ({ memory }) => ({ pings: memory.pings + 1 }) } },
}));

const plan = actorRef(SavedPlanMachine, "main");
const notice = actorRef(NoticeMachine, "n", { context: { tier: plan } });

const setup = runtimeSetup({
  app: app({
    id: "lazy-override",
    machines: {
      notice: NoticeMachine,
      plan: {
        id: "Lazy/SavedPlan",
        load: () => import("./machines.ts").then((m) => m.SavedPlanMachine),
      },
    },
  }),
  services: layerIndexedDb(),
  scope: "lazy-override",
  persistence: { captureMs: 0 },
});

const overridden = Story.app(setup, { id: "lazy/override-restored", fixtures: [], runRules })
  .ensure(notice)
  .send(plan, SavedPlan.E.Set({ tier: "team" }))
  .reload({ reattach: false })
  .send(notice, Notice.E.Ping())
  .checkpoint("sent")
  .ensure(plan)
  .checkpoint("adopted");

describe("a restored consumer bound to an unadopted lazy provider (Host R20; Changes R26)", () => {
  it("Host R20: restored by a send while the plan is Inactive, the notice takes its event and its tier slot reports MissingContextProvider, never a silent empty read", async () => {
    const run = await overridden.run();
    const sent = run.checkpoints.sent;

    expect(entriesOf(sent.inspection)["Lazy/SavedPlan"]).toBe("Inactive");
    expect(sent.read(notice)?.memory.pings).toBe(1);
    expect(sent.read(notice)?.issues.map((i) => i.code)).toEqual(["MissingContextProvider"]);
  });

  it("Host R20; Changes R26: adopting the plan binds the notice to it: the notice reads the saved tier and its report clears", async () => {
    const run = await overridden.run();
    const adopted = run.checkpoints.adopted;

    expect(adopted.read(notice)?.context.tier).toBe("team");
    expect(adopted.read(notice)?.issues).toEqual([]);
    expect(adopted.inspection.actors.map((a) => a.actor)).toContain("Lazy/SavedPlan/main");
  });
});
