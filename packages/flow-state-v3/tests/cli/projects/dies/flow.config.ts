import { defineConfig } from "../../../../src/host/testing/index.ts";

// A config whose apps throw when read: discovery reads them, and the CLI must report a diagnostic
// with no stack, no Cause and no thrown message.
const listed = defineConfig({ apps: [] });

const config = Object.defineProperty({ ...listed }, "apps", {
  enumerable: true,
  get: () => {
    throw new Error("SECRET-thrown-while-listing");
  },
});

export default config;
