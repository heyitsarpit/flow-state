import { defineConfig } from "../../../../src/host/testing/index.ts";
import { errors } from "../errors/app.ts";

const config = defineConfig({ apps: [{ app: errors, stories: ["stories.ts"] }] });

export default config;
