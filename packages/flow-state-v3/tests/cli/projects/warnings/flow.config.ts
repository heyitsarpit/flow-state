import { defineConfig } from "../../../../src/host/testing/index.ts";
import { warnings } from "./app.ts";

const config = defineConfig({ apps: [{ app: warnings, stories: ["stories.ts"] }] });

export default config;
