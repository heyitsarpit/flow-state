import { defineConfig } from "../../../../src/host/testing/index.ts";
import { errors } from "../errors/app.ts";

// A project root with no package.json: discovery never reads it as a project.
const config = defineConfig({ apps: [{ app: errors, stories: ["../errors/stories.ts"] }] });

export default config;
