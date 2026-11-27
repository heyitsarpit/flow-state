import { describe, expect, it } from "vite-plus/test";
import { InternalsId } from "./core/compiled.ts";
import { frozen, madeOf, MadeTypeId } from "./made.ts";

describe("made trust and sealing", () => {
  it("Operations R10: madeOf guards throwing card internals and frozen seals pre-frozen Map and Set", () => {
    const poisoned = {
      [MadeTypeId]: true,
      [InternalsId]: new Proxy(
        {},
        {
          get: () => {
            // oxlint-disable-next-line lint-bomb/no-throw-in-core -- hostile card trap
            throw new Error("card trap");
          },
          has: () => {
            // oxlint-disable-next-line lint-bomb/no-throw-in-core -- hostile card trap
            throw new Error("card trap");
          },
        },
      ),
    };

    expect(madeOf("definition")(poisoned, [])._tag).toBe("Failure");

    // oxlint-disable-next-line lint-bomb/no-object-freeze -- tests pre-frozen Map/Set defense
    const preFrozenMap = Object.freeze(new Map<string, number>([["a", 1]]));
    // oxlint-disable-next-line lint-bomb/no-object-freeze -- tests pre-frozen Map/Set defense
    const preFrozenSet = Object.freeze(new Set<string>(["x"]));
    const sealedContainer = frozen({ map: preFrozenMap, set: preFrozenSet });

    expect(() => sealedContainer.map.set("b", 2)).toThrow();
    expect(() => sealedContainer.set.add("y")).toThrow();
  });
});
