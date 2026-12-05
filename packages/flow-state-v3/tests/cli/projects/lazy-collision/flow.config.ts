import { defineConfig } from "../../../../src/host/testing/index.ts";
import { actorRef, app } from "../../../../src/index.ts";
import { EditorMachine, PlanMachine } from "../../../lazy/machines.ts";

// The export feature, never opened in a session, names its contract as the editor's does.
const collided = app({
  id: "lazy-collision",
  machines: {
    editor: EditorMachine,
    plan: {
      id: "Lazy/Plan",
      load: () => import("../../../lazy/machines.ts").then((m) => m.PlanMachine),
    },
    export: {
      id: "Lazy/Export",
      load: () => import("../../../lazy/machines.ts").then((m) => m.ExportMachine),
      context: { tier: actorRef(PlanMachine, "main") },
    },
  },
});

const config = defineConfig({ apps: [{ app: collided, stories: [] }] });

export default config;
