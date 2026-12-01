import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { switchedOn } from "../../switches.ts";

// Keeps the superseded happy-dom unit suites skipped behind one named switch once the React run
// rules and their Stories replace them (Stories R31).

describe("happy-dom React rule tests switch gate (Stories R31)", () => {
  it("FLOW_REACT_DOM_TESTS defaults off and guards props, emits, and views happy-dom suites once replaced", () => {
    expect(switchedOn("FLOW_REACT_DOM_TESTS")).toBe(false);

    for (const file of ["props.test.ts", "emits.test.ts", "views.test.ts"]) {
      const source = readFileSync(new URL(`../../react/${file}`, import.meta.url), "utf8");

      expect(source).toContain('switchedOn("FLOW_REACT_DOM_TESTS")');
    }
  });
});
