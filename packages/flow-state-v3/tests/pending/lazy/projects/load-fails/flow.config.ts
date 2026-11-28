import { defineConfig } from "../../../../../src/host/testing/index.ts";
import { app } from "../../../../../src/index.ts";
import { loose } from "../../../../../src/test/loose.ts";
import { BookingMachine } from "../../../../../fixtures/wizard/machines/booking.ts";
import { OrgMachine } from "../../../../../fixtures/session/machines/org.ts";

// The explainer's chunk is missing from the deploy: its import rejects.
const explained = app(
  loose({
    id: "wizard-offline",
    machines: {
      booking: BookingMachine,
      explainer: {
        id: "Wizard/Explainer",
        load: () =>
          import("../../../../../fixtures/wizard/machines/explainer.ts").then(() =>
            Promise.reject(new Error("chunk explainer.ts failed to load")),
          ),
      },
    },
  }),
);

// Billing's chunk is behind a network that drops the request.
const billed = app(
  loose({
    id: "workspace-offline",
    machines: {
      org: OrgMachine,
      billing: {
        id: "Workspace/Billing",
        load: () =>
          import("../../../../../fixtures/session/machines/billing.ts").then(() =>
            Promise.reject(new Error("chunk billing.ts failed to load")),
          ),
      },
    },
  }),
);

const config = defineConfig({
  apps: [
    { app: explained, stories: [] },
    { app: billed, stories: [] },
  ],
});

export default config;
