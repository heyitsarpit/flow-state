import { defineConfig } from "../../../../src/host/testing/index.ts";
import { warnings } from "../warnings/app.ts";

// The warnings app with SharedTransaction silenced for one of its two shared transactions, and
// ExitUnreachable for the subroutine whose exit no state takes.
const config = defineConfig({
  apps: [{ app: warnings, stories: ["../warnings/stories.ts"] }],
  silence: { SharedTransaction: ["Warnings/charge"], ExitUnreachable: ["Warnings/Confirm"] },
});

export default config;
