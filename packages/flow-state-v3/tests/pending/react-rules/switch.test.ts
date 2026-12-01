import { readFileSync } from "node:fs";
import { Config, ConfigProvider, Effect } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { switchedOn } from "../../switches.ts";

// Keeps the superseded happy-dom unit suites skipped behind one named switch once the React run
// rules and their Story replacements land (Stories R31).

const switchFromProvider = (provider: ConfigProvider.ConfigProvider) =>
  Effect.runSync(
    Config.Boolean("FLOW_REACT_DOM_TESTS").pipe(
      Config.withDefault(false),
      Effect.provide(ConfigProvider.layer(provider)),
    ),
  );

describe("happy-dom React rule tests switch gate (Stories R31)", () => {
  it("switchedOn('FLOW_REACT_DOM_TESTS') honors env flags cleanly and gates props, emits, and views", () => {
    expect(switchFromProvider(ConfigProvider.fromEnv({ env: {} }))).toBe(false);
    expect(
      switchFromProvider(ConfigProvider.fromEnv({ env: { FLOW_REACT_DOM_TESTS: "false" } })),
    ).toBe(false);
    expect(
      switchFromProvider(ConfigProvider.fromEnv({ env: { FLOW_REACT_DOM_TESTS: "true" } })),
    ).toBe(true);
    expect(switchedOn("FLOW_REACT_DOM_TESTS")).toBe(switchFromProvider(ConfigProvider.fromEnv()));

    for (const file of ["props.test.ts", "emits.test.ts", "views.test.ts"]) {
      const source = readFileSync(new URL(`../../react/${file}`, import.meta.url), "utf8");

      expect(source).toContain('switchedOn("FLOW_REACT_DOM_TESTS")');
    }

    // Non-superseded suites (server rendering, lazy, reads, lifecycle) stay un-gated.
    for (const kept of ["server.test.ts", "reads.test.ts", "lazy.test.ts", "lifecycle.test.ts"]) {
      const source = readFileSync(new URL(`../../react/${kept}`, import.meta.url), "utf8");

      expect(source).not.toContain('switchedOn("FLOW_REACT_DOM_TESTS")');
    }
  });
});
