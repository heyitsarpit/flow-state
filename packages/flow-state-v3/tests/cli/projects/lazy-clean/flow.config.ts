import { defineConfig } from "../../../../src/host/testing/index.ts";
import { workspaceBilling } from "../../../../fixtures/session/stories/billing.ts";
import { wizardExplained } from "../../../../fixtures/wizard/stories/explainer.ts";
import { kanbanLazyDetail } from "../../../../fixtures/kanban/stories/lazy-detail.ts";

const config = defineConfig({
  apps: [
    { app: workspaceBilling, stories: [] },
    { app: wizardExplained, stories: [] },
    { app: kanbanLazyDetail, stories: [] },
  ],
});

export default config;
