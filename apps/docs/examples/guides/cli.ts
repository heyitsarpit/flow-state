// CLI config guide
import { app } from "flow-state";
import { defineConfig } from "flow-state/testing";
import { bankApp } from "../bank/index.ts";

// [!region flow-config]
export const flowConfig = defineConfig({
  apps: [{ app: bankApp, stories: ["stories/*.story.ts"] }], // [!code hl]
  digestKey: "0123456789abcdef".repeat(4),
});
// [!endregion flow-config]

export const cliDummyApp = app({ id: "guide/cli-config", machines: {} });
