import { defineConfig } from "../../../../../src/host/testing/index.ts";
import { asksForever } from "./app.ts";

const config = defineConfig({ apps: [{ app: asksForever, stories: [] }] });

export default config;
