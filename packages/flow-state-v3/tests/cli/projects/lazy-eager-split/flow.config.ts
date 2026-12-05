import { defineConfig } from "../../../../src/host/testing/index.ts";
import { actorRef, app } from "../../../../src/index.ts";
import { BannerMachine, PlanMachine } from "../../../lazy/machines.ts";

// The eager banner is wired to the lazy plan, so readiness adopts the plan and its code loads up
// front.
const split = app({
  id: "lazy-eager-split",
  machines: {
    banner: { machine: BannerMachine, context: { tier: actorRef(PlanMachine, "main") } },
    plan: {
      id: "Lazy/Plan",
      load: () => import("../../../lazy/machines.ts").then((m) => m.PlanMachine),
    },
  },
});

const config = defineConfig({ apps: [{ app: split, stories: [] }] });

export default config;
