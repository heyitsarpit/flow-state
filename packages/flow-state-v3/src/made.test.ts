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

    // Nested pre-frozen Map/Set inside Map/Set, SubMap, pre-frozen Date, and mutable spoof check.
    const nestedMap = frozen(new Map([["inner", preFrozenMap]]));
    const firstNested = nestedMap.get("inner");
    expect(firstNested).toBeDefined();
    expect(() => firstNested?.set("b", 2)).toThrow();

    const nestedSet = frozen(new Set([preFrozenSet]));
    const firstSet = [...nestedSet][0];
    expect(() => firstSet?.add("z")).toThrow();

    class SubMap extends Map<string, number> {}

    const sub = frozen({ s: new SubMap([["k", 1]]) });
    expect(sub.s instanceof SubMap).toBe(true);
    expect(() => sub.s.set("x", 2)).toThrow();

    // oxlint-disable-next-line flow-state/no-clock, lint-bomb/no-object-freeze -- tests pre-frozen Date immutability
    const frozenDate = Object.freeze(new Date(0));
    const dateHolder = frozen({ d: frozenDate });
    expect(() => dateHolder.d.setTime(1000)).toThrow();

    const spoofProto = { [MadeTypeId]: MadeTypeId };

    const unfrozenSpoof = {
      [InternalsId]: { kind: "definition", owner: Symbol("spoof"), internals: {} },
    };

    Reflect.setPrototypeOf(unfrozenSpoof, spoofProto);

    expect(madeOf("definition")(unfrozenSpoof, [])._tag).toBe("Failure");

    const sealedRootMap = frozen(preFrozenMap);
    expect(() => sealedRootMap.set("root", 9)).toThrow();
  });
});
