import { describe, expectTypeOf, it } from "vite-plus/test";
import { Sensor } from "../../../fixtures/home/machines/sensor.ts";
import { ThreeDSecure } from "../../../fixtures/shop/machines/three-d-secure.ts";

// Typed `.rules(build)` on a trait and a subroutine (Types R9; Rules O7), two-sided. `.rules` is
// built with the Rules (on a machine too); until then this file is outside the type check.

describe("rules on a fragment (Types R9; Rules O7)", () => {
  it("a trait's builder has `E` and `turn` and no `S`, `terminals` or `in`", () => {
    Sensor.rules(({ E, turn }) => ({
      turns: { PausedStays: turn({ on: E.Pause, check: ({ after }) => after.memory.paused }) },
    }));
    // @ts-expect-error Types R9: a trait has no states, so its builder has no `S`
    Sensor.rules(({ S }) => ({ invariants: { Never: { in: S.ANY, check: () => true } } }));
    // @ts-expect-error Types R9: a trait has no `terminals`
    Sensor.rules(() => ({ terminals: [] }));
  });

  it("a subroutine's builder has its own `S` and `E`, `hostEvents` included", () => {
    ThreeDSecure.rules(({ S, E, turn }) => ({
      invariants: { HelpCounted: { in: S.HELP, check: ({ memory }) => memory.helpOpened > 0 } },
      turns: { AnsweredLeaves: turn({ on: E.Answered, check: () => true }) },
    }));
    // @ts-expect-error Types R9: a subroutine's `S` is its own, not its host's
    ThreeDSecure.rules(({ S }) => ({ invariants: { X: { in: S.PAY, check: () => true } } }));
  });

  it("an app Story's rule tokens include those of the fragments its definitions place, at depth two", () => {
    const Ruled = Sensor.rules(({ E, turn }) => ({
      turns: { PausedStays: turn({ on: E.Pause, check: ({ after }) => after.memory.paused }) },
    }));

    expectTypeOf(Ruled.rules.PausedStays).toEqualTypeOf<{
      readonly "~rule": "Home/Sensor.PausedStays";
    }>();
    // @ts-expect-error Types R9: a rule name the build does not declare
    expectTypeOf(Ruled.rules.Typo).not.toBeAny();
  });
});
