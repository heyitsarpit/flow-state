import { defineConfig } from "../../../../../src/host/testing/index.ts";
import { holderCheckShop } from "../../../../../fixtures/shop/pending/inspection.ts";

const config = defineConfig({ apps: [{ app: holderCheckShop, stories: ["stories.ts"] }] });

export default config;
