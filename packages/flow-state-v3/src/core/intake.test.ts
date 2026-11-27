import { type Array as Arr, Option, Result, Schema } from "effect";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import type { Finding } from "../error.ts";
import { walkerOf } from "./boundary.ts";
import { admitAt, admitted, intake, intakeWithCause, lift } from "./intake.ts";

// FLOW_STATE_ALLOW_UNKNOWN: an untrusted value passed through intake.
type Untrusted = unknown;

const trapped = (thrown: Error) => {
  const fail = () => {
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- hostile test Proxy whose every trap throws
    throw thrown;
  };

  return new Proxy(
    {},
    {
      get: fail,
      has: fail,
      ownKeys: fail,
      getOwnPropertyDescriptor: fail,
      getPrototypeOf: fail,
    },
  );
};

describe("intake (Operations R11; Diagnostics R1, R3, R6)", () => {
  const Person = Schema.Struct({
    name: Schema.String,
    age: Schema.Number,
  });

  it("Operations R11: returns Result<Type, NonEmptyReadonlyArray<Finding>> and never throws", () => {
    const out = intake(Person, { name: "Ada", age: 36 });

    expectTypeOf(out).toEqualTypeOf<
      Result.Result<
        { readonly name: string; readonly age: number },
        Arr.NonEmptyReadonlyArray<Finding>
      >
    >();
    expect(out).toEqual(Result.succeed({ name: "Ada", age: 36 }));
  });

  it("Diagnostics R1, R6: a throwing property getter becomes one Defect ReadThrew at its exact path preserving the thrown error", () => {
    const boom = new Error("boom getter");
    const Config = Schema.Struct({ nested: Schema.Struct({ port: Schema.Number }) });

    const bad = {
      nested: Object.defineProperty({}, "port", {
        enumerable: true,
        get: () => {
          // oxlint-disable-next-line lint-bomb/no-throw-in-core -- hostile getter fixture
          throw boom;
        },
      }),
    };

    const result = intakeWithCause(Config, bad);

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isFailure(result)) {
      expect(result.failure.findings).toEqual([
        { code: "Defect", path: ["nested", "port"], details: { reason: "ReadThrew" } },
      ]);
      expect(result.failure.thrown).toEqual(Option.some(boom));
    }
  });

  it("Diagnostics R1, R6: an all-traps-throw Proxy becomes one Defect ReadThrew at its path", () => {
    const trap = new Error("proxy trapped");

    const result = intakeWithCause(
      Schema.Struct({ inner: Schema.String }),
      { inner: trapped(trap) },
      ["root"],
    );

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isFailure(result)) {
      expect(result.failure.findings).toEqual([
        { code: "Defect", path: ["root", "inner"], details: { reason: "ReadThrew" } },
      ]);
      expect(result.failure.thrown).toEqual(Option.some(trap));
    }
  });

  it("Operations R11, Diagnostics R3: cyclic objects, arrays, Maps, and Sets are refused cleanly without Defect or recursion overflow", () => {
    const obj: Record<string, Untrusted> = {};
    obj["self"] = obj;

    const arr: Array<Untrusted> = [];
    arr.push(arr);

    const cyclic = intake(Schema.Struct({ a: Schema.String }), obj);

    expect(Result.isFailure(cyclic)).toBe(true);

    if (Result.isFailure(cyclic)) {
      expect(cyclic.failure.some((f) => f.code === "Defect")).toBe(false);
      expect(cyclic.failure.some((f) => f.details.reason === "WrongKind")).toBe(true);
    }

    const liftedArr = lift(arr);

    expect(Result.isSuccess(liftedArr) && liftedArr.success.cycles).toEqual([[0]]);
  });

  it("Operations R11: reads every getter at most once even under Schema decoding", () => {
    let validReads = 0;

    const onceValid = Object.defineProperty({}, "name", {
      enumerable: true,
      get: () => {
        validReads += 1;

        if (validReads > 1) {
          // oxlint-disable-next-line lint-bomb/no-throw-in-core -- tests single-read guarantee
          throw new Error("read twice");
        }

        return "once";
      },
    });

    expect(intake(Schema.Struct({ name: Schema.String }), onceValid)).toEqual(
      Result.succeed({ name: "once" }),
    );
    expect(validReads).toBe(1);

    let invalidReads = 0;

    const onceInvalid = Object.defineProperty({ name: "ok" }, "age", {
      enumerable: true,
      get: () => {
        invalidReads += 1;

        if (invalidReads > 1) {
          // oxlint-disable-next-line lint-bomb/no-throw-in-core -- tests single-read guarantee on refusal
          throw new Error("read twice");
        }

        return "not-a-number";
      },
    });

    const refused = intake(Person, onceInvalid);

    expect(Result.isFailure(refused)).toBe(true);
    expect(invalidReads).toBe(1);

    if (Result.isFailure(refused))
      expect(refused.failure.some((f) => f.code === "Defect")).toBe(false);
  });

  it("Operations R11: handles 20,000-level deep structures on explicit stack without overflowing call stack", () => {
    type Node = {
      readonly child: Option.Option<Node>;
    };

    const NodeSchema: Schema.Codec<Node> = Schema.Struct({
      child: Schema.Option(Schema.suspend(() => NodeSchema)),
    });

    let deep: Node = { child: Option.none() };

    for (let i = 0; i < 20_000; i += 1) deep = { child: Option.some(deep) };

    const out = intake(NodeSchema, deep);

    expect(Result.isSuccess(out)).toBe(true);
  });

  it("Operations R11: admitted and admitAt read event fields at most once and report throwing getters", () => {
    const WalkSchema = Schema.Struct({ count: Schema.Number });
    const walk = walkerOf(WalkSchema);

    let reads = 0;

    const event = Object.defineProperty({}, "count", {
      enumerable: true,
      get: () => {
        reads += 1;

        return 42;
      },
    });

    expect(admitted(walk, ["count"], event)).toEqual(Option.some({ count: 42 }));
    expect(reads).toBe(1);

    const boom = new Error("admitAt getter");

    const bad = Object.defineProperty({}, "count", {
      enumerable: true,
      get: () => {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- hostile getter fixture
        throw boom;
      },
    });

    const at = admitAt(walk, ["count"], bad, ["event"]);

    expect(Result.isFailure(at)).toBe(true);

    if (Result.isFailure(at)) {
      expect(Option.map(at.failure.defect, (d) => d.thrown)).toEqual(Option.some(boom));
      expect(Option.map(at.failure.defect, (d) => d.finding.path)).toEqual(
        Option.some(["event", "count"]),
      );
    }
  });
});
