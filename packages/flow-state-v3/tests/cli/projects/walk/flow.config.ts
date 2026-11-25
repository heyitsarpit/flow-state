import { defineConfig } from "../../../../src/host/testing/index.ts";
import { walk } from "./app.ts";

const config = defineConfig({ apps: [{ app: walk, stories: ["stories.ts"] }] });

export default config;
