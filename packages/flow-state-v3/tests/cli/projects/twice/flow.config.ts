import { defineConfig } from "../../../../src/host/testing/index.ts";
import { twice } from "./app.ts";

const config = defineConfig({ apps: [{ app: twice, stories: ["stories.ts"] }] });

export default config;
