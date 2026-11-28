import { defineConfig } from "../../../../src/host/testing/index.ts";
import { cardShop } from "../../../../fixtures/shop/stories/inspection.ts";

const config = defineConfig({ apps: [{ app: cardShop, stories: ["stories.ts"] }] });

export default config;
