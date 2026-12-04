import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = resolve(here, "../..");
const v3Src = resolve(repoRoot, "packages/flow-state-v3/src");

const stubHappyDomInBrowser = (): Plugin => {
  const virtualId = "\0happy-dom-browser-stub";

  return {
    name: "stub-happy-dom-in-browser",
    enforce: "pre",
    resolveId(id) {
      if (id === "happy-dom") return virtualId;

      return null;
    },
    load(id) {
      if (id === virtualId) return "export class Window {}";

      return null;
    },
  };
};

export default defineConfig({
  root: here,
  plugins: [react(), stubHappyDomInBrowser()],
  resolve: {
    alias: [
      { find: /^flow-state$/, replacement: resolve(v3Src, "index.ts") },
      { find: /^flow-state\/react$/, replacement: resolve(v3Src, "react/index.ts") },
      { find: /^flow-state\/testing$/, replacement: resolve(v3Src, "host/testing/index.ts") },
      { find: /^flow-state\/persistence$/, replacement: resolve(v3Src, "host/persistence.ts") },
      { find: /^flow-state\/inspect$/, replacement: resolve(v3Src, "host/inspect.ts") },
    ],
  },
  build: {
    target: "esnext",
  },
  optimizeDeps: {
    exclude: ["happy-dom"],
  },
  server: {
    fs: {
      allow: [repoRoot],
    },
  },
});
