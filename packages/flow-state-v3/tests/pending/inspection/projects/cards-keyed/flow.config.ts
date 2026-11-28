import { defineConfig } from "../../../../../src/host/testing/index.ts";
import { cardShop } from "../../../../../fixtures/shop/pending/inspection.ts";

// A test key, standing in for the project's key a real config reads from its environment.
const config = defineConfig({
  apps: [{ app: cardShop, stories: ["stories.ts"] }],
  digestKey: "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0",
});

export default config;
