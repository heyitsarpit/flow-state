import { defineConfig } from "../../../../src/host/testing/index.ts";
import { app } from "../../../../src/index.ts";
import { PlanMachine } from "../../../lazy/machines.ts";

// The plan's loader hands back a machine already imported: no split, and no literal import().
const opaque = app({
  id: "lazy-not-import",
  machines: { plan: { id: "Lazy/Plan", load: async () => PlanMachine } },
});

const config = defineConfig({ apps: [{ app: opaque, stories: [] }] });

export default config;
