import { defineConfig } from "../../../../src/host/testing/index.ts";
import { unusedAndHolds } from "./app.ts";

const config = defineConfig({ apps: [{ app: unusedAndHolds, stories: [] }] });

export default config;
