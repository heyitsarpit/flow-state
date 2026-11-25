import { defineConfig } from "../../../../src/host/testing/index.ts";
import { forged } from "./app.ts";

const config = defineConfig({ apps: [{ app: forged, stories: ["stories.ts"] }] });

export default config;
