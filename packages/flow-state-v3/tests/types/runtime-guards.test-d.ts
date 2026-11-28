import { describe, expectTypeOf, it } from "vite-plus/test";
import { RuntimeDefaults } from "../../src/index.ts";

// Each `@ts-expect-error` names the rule its line breaks; beside it the correct use is asserted
// exactly.

describe("the storm count is a named Runtime default (Operations R18, PT7)", () => {
  it("Operations R18: RuntimeDefaults.turnStorm is the literal count", () => {
    expectTypeOf(RuntimeDefaults.turnStorm).toEqualTypeOf<10>();

    // @ts-expect-error Operations R18: the default is named turnStorm
    void RuntimeDefaults.stormCount;
  });
});
