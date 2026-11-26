import assert from "node:assert/strict";
import { Cause, Context, Effect, Exit, Option, Predicate } from "effect";
import { describe, it } from "vite-plus/test";
import { Host, ScopeLock } from "../host.ts";
import { browserPlatform } from "./browser.ts";

// The random bits a seed can carry: a number holds at most 32 here (a Uint32), a hex text four
// per digit.
const bitsOf = (seed: unknown) => {
  if (Predicate.isString(seed)) return /^[0-9a-f]+$/u.test(seed) ? seed.length * 4 : 0;

  return Predicate.isNumber(seed) ? 32 : 0;
};

const seedOf = () => Context.get(browserPlatform(), Host).sessionSeed;

describe("the boot seed (WriteLanes I28, R5; WriteLanes T22)", () => {
  it("each boot's seed reaching Env.seed has at least 128 random bits, and two boots get their own", () => {
    const [one, two] = [seedOf(), seedOf()];
    assert.ok(bitsOf(one) >= 128, `a seed of ${bitsOf(one)} bits`);
    assert.notStrictEqual(one, two);
  });
});

// A page whose `navigator.locks.request` rejects at once, as the Web Locks API does in an opaque
// origin (SecurityError) or a document that is not fully active (InvalidStateError).
const withRejectingLocks = async <A>(run: () => Promise<A>) => {
  const had = ["document", "navigator"].map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );

  Object.defineProperty(globalThis, "document", {
    value: { visibilityState: "visible" },
    configurable: true,
  });
  Object.defineProperty(globalThis, "navigator", {
    value: {
      locks: { request: () => Promise.reject(new DOMException("opaque origin", "SecurityError")) },
    },
    configurable: true,
  });

  try {
    return await run();
  } finally {
    for (const [key, descriptor] of had)
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, key);
      else Object.defineProperty(globalThis, key, descriptor);
  }
};

// What an Effect succeeds with within a hundred tasks, or none: a claim that never answers is
// uninterruptible while it acquires, so the row bounds its wait and fails on its assertion, not
// its time limit.
const settledSoon = async <A, E>(effect: Effect.Effect<A, E>) => {
  const fiber = Effect.runFork(effect);

  for (let n = 0; n < 100 && fiber.pollUnsafe() === undefined; n += 1)
    await Effect.runPromise(Effect.yieldNow);

  return Option.flatMap(Option.fromUndefinedOr(fiber.pollUnsafe()), (exit) =>
    Exit.isSuccess(exit) ? Option.some(exit.value) : Option.none(),
  );
};

describe("a browser that refuses the scope's lock (Persistence O7)", () => {
  it("Persistence O7: a rejected navigator.locks.request claims as with no locks: the open owns and the store's fence decides", async () => {
    const claimed = await withRejectingLocks(() =>
      settledSoon(Effect.scoped(Context.get(browserPlatform(), ScopeLock).claim("test"))),
    );

    assert.deepStrictEqual(claimed, Option.some("Owner"));
  });
});

describe("a report on a host with no reportError (Host I5)", () => {
  it("Host I5: with no reportError, a report goes to the console's error stream and never throws", () => {
    const logged: Array<unknown> = [];
    const had = console.error;
    // The test worker may carry a reportError another file's environment left on globalThis: this
    // row's host has none, so it is taken away for the row and put back after.
    const reportError = Object.getOwnPropertyDescriptor(globalThis, "reportError");
    Reflect.deleteProperty(globalThis, "reportError");
    console.error = (error: unknown) => void logged.push(error);

    try {
      assert.equal(Reflect.has(globalThis, "reportError"), false);
      Context.get(browserPlatform(), Host).report(Cause.die(new Error("a listener's own bug")));
    } finally {
      console.error = had;

      if (reportError !== undefined) Object.defineProperty(globalThis, "reportError", reportError);
    }

    assert.equal(logged.length, 1);
  });
});
