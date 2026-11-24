import { defineConfig } from "../../../../src/host/testing/index.ts";
import { located } from "./lamp.ts";

const config = defineConfig({ apps: [{ app: located, stories: ["stories.ts"] }] });

export default config;
