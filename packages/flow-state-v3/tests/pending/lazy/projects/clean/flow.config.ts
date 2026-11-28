import { defineConfig } from "../../../../../src/host/testing/index.ts";
import { workspaceBilling } from "../../../../../fixtures/session/pending/billing.ts";
import { wizardExplained } from "../../../../../fixtures/wizard/pending/explainer.ts";
import { kanbanLazyDetail } from "../../../../../fixtures/kanban/pending/lazy-detail.ts";

const config = defineConfig({
  apps: [
    { app: workspaceBilling, stories: [] },
    { app: wizardExplained, stories: [] },
    { app: kanbanLazyDetail, stories: [] },
  ],
});

export default config;
