import { defineConfig } from "../../../../../src/host/testing/index.ts";
import { keyOmits } from "./app.ts";

const config = defineConfig({ apps: [{ app: keyOmits, stories: [] }] });

export default config;
