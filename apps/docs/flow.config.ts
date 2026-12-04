import { defineConfig } from "flow-state/testing";
import { bankApp } from "./examples/bank/index.ts";

// The app `flow graph` reads for the docs' generated diagrams (`nub run docs:generate`).
const config = defineConfig({ apps: [{ app: bankApp, stories: [] }] });

export default config;
