// CLI config guide
import { app } from "flow-state";
import { defineConfig } from "flow-state/testing";
import { bankApp } from "../bank/index.ts";

// [!region flow-config]
const apps = [{ app: bankApp, stories: ["stories/*.story.ts"] }]; // [!code hl]
const digestKey = process.env.FLOW_DIGEST_KEY;

export const flowConfig =
  digestKey === undefined ? defineConfig({ apps }) : defineConfig({ apps, digestKey });
// [!endregion flow-config]

export const cliDummyApp = app({ id: "guide/cli-config", machines: {} });
