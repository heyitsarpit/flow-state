import { defineConfig } from "../../../../src/host/testing/index.ts";
import { warnings } from "../warnings/app.ts";

// The warnings app with SharedTransaction silenced for one of its two shared transactions.
const config = defineConfig({
  apps: [{ app: warnings, stories: ["../warnings/stories.ts"] }],
  silence: { SharedTransaction: ["Warnings/charge"] },
});

export default config;
