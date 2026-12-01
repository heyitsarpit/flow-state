import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type PluginOption } from "vite-plus";
import { vocs } from "vocs/vite";

const docsRoot = dirname(fileURLToPath(import.meta.url));
const workspaceRoot = resolve(docsRoot, "..", "..");
const flowStateSrc = resolve(workspaceRoot, "packages", "flow-state-v3", "src");

const browserRoutes = {
  "flow-state": "index.ts",
  "flow-state/react": "react/index.ts",
  "flow-state/persistence": "host/persistence.ts",
  "flow-state/inspect": "host/inspect.ts",
  "flow-state/server": "host/server.ts",
} as const;

const flowStateDocsPlugin = () =>
  ({
    name: "flow-state:docs-resolve",
    enforce: "pre",
    resolveId(source, importer) {
      if (source === "flow-state/testing") {
        return this.error(
          `Browser docs modules must not import "flow-state/testing" (pulls happy-dom and top-level await); imported by ${importer ?? "unknown"}.`,
        );
      }

      return null;
    },
    config() {
      return {
        server: {
          fs: {
            allow: [docsRoot, workspaceRoot],
          },
        },
        ssr: {
          noExternal: [/^flow-state($|\/)/u],
        },
      };
    },
  }) satisfies PluginOption;

const docsViteConfig = defineConfig({
  resolve: {
    alias: Object.entries(browserRoutes).map(([route, entry]) => ({
      find: new RegExp(`^${route}$`, "u"),
      replacement: resolve(flowStateSrc, entry),
    })),
  },
  plugins: [flowStateDocsPlugin(), react(), vocs()],
  build: {
    outDir: "dist",
  },
});

export default docsViteConfig;
