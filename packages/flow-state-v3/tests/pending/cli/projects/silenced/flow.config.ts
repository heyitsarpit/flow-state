import { defineConfig } from "../../../../../src/host/testing/index.ts";
import { warnings } from "../../../../cli/projects/warnings/app.ts";

// The warnings app with SharedTransaction silenced for its one shared transaction. The option's
// name is the builder's call (the user, 2026-11-23); this file is outside the type check until it
// exists.
const config = defineConfig({
  apps: [{ app: warnings, stories: ["../../../../cli/projects/warnings/stories.ts"] }],
  silence: { SharedTransaction: ["Warnings/charge"] },
});

export default config;
