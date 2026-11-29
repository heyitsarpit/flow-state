import { Evidence } from "../../src/host/internals.ts";
import { readdirSync, readFileSync } from "node:fs";
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Option, Ref, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Story, StoryInvalidCommand } from "../../src/host/testing/index.ts";
import { onEvidence } from "../../src/host/internals.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  FlowError,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";

// The Runtime's life through its public calls (Actors R2, R4, R22, T24, I42): what ready,
// ensureActor, disposeActor and dispose do before ready, while Booting, after a failed bootstrap,
// while Disposing and after. A per-actor forget has no public word and a Story runs only an open
// Runtime, so the forget cells are rows of the Runtime life owner's, named below.

class Lamp extends Context.Service<Lamp, { readonly on: Effect.Effect<void> }>()(
  "flow-state-v3/tests/actors/life/Lamp",
) {}

// The service a ring's commit calls: each ring waits until the row answers it.
class Bell extends Context.Service<
  Bell,
  { readonly ring: (attempt: string) => Effect.Effect<string, string> }
>()("flow-state-v3/tests/actors/life/Bell") {}

const ring = transaction({
  id: "Life/ring",
  input: {},
  key: [],
  concurrency: "reject",
  services: [Bell],
  commit: (_input, { attempt }) =>
    Effect.flatMap(Effect.service(Bell), (bell) => bell.ring(attempt.id)).pipe(
      Effect.catch((e) => Outcome.unknown(e)),
    ),
});

const Room = definition({
  id: "Life/Room",
  states: ["DARK", "LIT"],
  events: { Switch: { by: Schema.String }, Ring: {} },
  internalEvents: { Rang: {}, NotRung: { why: Schema.String }, Unsure: Flow.uncertain({}) },
  memory: {},
  operations: ({ E }) => ({
    ring: ring.outcomes({
      success: E.Rang,
      failure: {},
      notSent: E.NotRung.from((e) => ({ why: e._tag })),
      unknown: E.Unsure,
    }),
  }),
});

const RoomMachine = machine(Room, ({ S, O }) => ({
  default: S.DARK,
  on: { Ring: { actions: [O.ring.commit(() => ({}))] }, Rang: {}, NotRung: {}, Unsure: {} },
  states: { DARK: { on: { Switch: { target: S.LIT } } } },
}));

const hall = actorRef(RoomMachine, "hall");

// A bell whose rings wait until the row answers them.
const bellOf = () => {
  const rung: Array<Deferred.Deferred<string, string>> = [];

  const layer = Layer.succeed(
    Bell,
    Bell.of({
      ring: () =>
        Effect.flatMap(Deferred.make<string, string>(), (answer) => {
          rung.push(answer);

          return Deferred.await(answer);
        }),
    }),
  );

  const answerAll = () => {
    for (const answer of rung.splice(0)) Deferred.doneUnsafe(answer, Exit.succeed("rang"));
  };

  return { layer, rung, answerAll };
};

// The code of the FlowError a call threw, "ran" when it returned.
const codeOf = (f: () => unknown) => {
  try {
    f();

    return "ran";
  } catch (e) {
    return e instanceof FlowError ? e.code : "threw";
  }
};

// How an Effect fiber ended: still pending, ran, or the code of the FlowError it failed with.
const codeAt = (fiber: Fiber.Fiber<void, FlowError>) =>
  Option.match(Option.fromUndefinedOr(fiber.pollUnsafe()), {
    onNone: () => "pending",
    onSome: (exit) =>
      Exit.isSuccess(exit)
        ? "ran"
        : Option.match(Cause.findErrorOption(exit.cause), {
            onNone: () => "threw",
            onSome: (e) => e.code,
          }),
  });

// A Runtime of the rooms over the given services, with every report kept, not yet ready.
const constructed = (services: Layer.Layer<Bell | Lamp, unknown>) => {
  const runtime = runtimeSetup({
    app: app({ id: "life", machines: { room: RoomMachine } }),
    services,
  }).construct();

  const seen: Array<Evidence> = [];
  onEvidence(runtime, (e) => void seen.push(e));

  return { runtime, seen };
};

// How a ready ends: "ran", the code it rejects with, or "waits" when it has not settled within a
// second, as a ready that waits for a bootstrap that never runs would not.
const readyCode = (runtime: { readonly ready: () => Effect.Effect<void, FlowError> }) =>
  runtime
    .ready()
    .pipe(
      Effect.match({ onSuccess: () => "ran", onFailure: (e) => e.code }),
      Effect.timeoutOption("1 second"),
      Effect.map(Option.getOrElse(() => "waits")),
    );

const lamp = Layer.succeed(Lamp, Lamp.of({ on: Effect.void }));

const disposals = (seen: ReadonlyArray<Evidence>) =>
  seen.filter((e) => Evidence.$is("RuntimeDisposed")(e)).length;

// A Runtime whose bootstrap waits for its Lamp until the row answers it, so its life stays Booting.
const booting = () => {
  const acquiring: Array<Deferred.Deferred<void, string>> = [];

  const held = Layer.effect(
    Lamp,
    Effect.flatMap(Deferred.make<void, string>(), (answer) => {
      acquiring.push(answer);

      return Effect.as(Deferred.await(answer), Lamp.of({ on: Effect.void }));
    }),
  );

  const { runtime, seen } = constructed(Layer.merge(held, bellOf().layer));
  const first = Effect.runFork(runtime.ready());

  const acquire = (answer: Exit.Exit<void, string>) =>
    Effect.runPromise(
      Effect.forEach(acquiring.splice(0), (d) => Deferred.done(d, answer), { concurrency: 1 }).pipe(
        Effect.andThen(Effect.yieldNow),
      ),
    );

  return { runtime, seen, first, acquire, acquiring };
};

describe("Runtime life (Actors R2, R4, R22, I42)", () => {
  it("Actors R4: before ready, disposeActor rejects RuntimeNotReady and starts nothing", () => {
    const { runtime, seen } = constructed(Layer.merge(bellOf().layer, lamp));

    expect(codeOf(() => runtime.disposeActor(hall))).toBe("RuntimeNotReady");
    expect(seen).toEqual([]);
  });

  it("Actors R22: after dispose, disposeActor is dropped", async () => {
    const { runtime } = constructed(Layer.merge(bellOf().layer, lamp));
    await Effect.runPromise(runtime.ready());
    await Effect.runPromise(runtime.dispose());

    expect(codeOf(() => runtime.disposeActor(hall))).toBe("ran");
  });

  it("Actors R2, R4: a failed bootstrap is shared by every later ready with no retry; ensureActor rejects RuntimeNotReady; dispose ends at once", async () => {
    const tries = Ref.makeUnsafe(0);

    const broken = Layer.effect(
      Lamp,
      Ref.update(tries, (n) => n + 1).pipe(Effect.andThen(Effect.fail("no power"))),
    );

    const { runtime, seen } = constructed(Layer.merge(broken, bellOf().layer));
    const first = await Effect.runPromise(Effect.exit(runtime.ready()));
    const second = await Effect.runPromise(Effect.exit(runtime.ready()));

    expect(Exit.isFailure(first) && Exit.isFailure(second)).toBe(true);
    expect(Ref.getUnsafe(tries)).toBe(1);
    expect(codeOf(() => runtime.ensureActor(hall))).toBe("RuntimeNotReady");

    await Effect.runPromise(runtime.dispose());

    expect(disposals(seen)).toBe(1);
  });

  it("Actors R2, R22: dispose before ready ends at once and reports once; ready then rejects RuntimeDisposed, and a second dispose restarts nothing", async () => {
    const { runtime, seen } = constructed(Layer.merge(bellOf().layer, lamp));

    await Effect.runPromise(runtime.dispose());
    await Effect.runPromise(runtime.dispose());

    const ready = await Effect.runPromise(readyCode(runtime));

    expect(ready).toBe("RuntimeDisposed");
    expect(codeOf(() => runtime.ensureActor(hall))).toBe("RuntimeDisposed");
    expect(disposals(seen)).toBe(1);
  });

  it("Actors R22, I42: while the disposal waits for a call on the wire, ready rejects RuntimeDisposed, ensureActor and send reject it, and disposeActor and a second dispose are dropped; the call's answer ends the disposal once", async () => {
    const bell = bellOf();
    const { runtime, seen } = constructed(Layer.merge(bell.layer, lamp));
    await Effect.runPromise(runtime.ready());
    const room = runtime.ensureActor(hall);
    room.send(Room.E.Ring());
    await Effect.runPromise(Effect.yieldNow);
    const disposing = Effect.runFork(runtime.dispose());
    const again = Effect.runFork(runtime.dispose());
    await Effect.runPromise(Effect.yieldNow);

    const ready = await Effect.runPromise(readyCode(runtime));

    expect(bell.rung).toHaveLength(1);
    expect(disposals(seen)).toBe(0);
    expect(ready).toBe("RuntimeDisposed");
    expect(codeOf(() => runtime.ensureActor(hall))).toBe("RuntimeDisposed");
    expect(codeOf(() => room.send(Room.E.Switch({ by: "me" })))).toBe("RuntimeDisposed");
    expect(codeOf(() => runtime.disposeActor(hall))).toBe("ran");

    bell.answerAll();
    await Effect.runPromise(Fiber.join(disposing));
    await Effect.runPromise(Fiber.join(again));

    expect(disposals(seen)).toBe(1);
  });
});

describe("each reachable admit cell through the Runtime's calls (Actors T24, I42)", () => {
  it("Actors I42: while Booting, a second ready waits for the one bootstrap, and ensureActor and disposeActor reject RuntimeNotReady", async () => {
    const { runtime, first, acquire, acquiring } = booting();
    await Effect.runPromise(Effect.yieldNow);
    const second = Effect.runFork(runtime.ready());
    await Effect.runPromise(Effect.yieldNow);

    expect(acquiring).toHaveLength(1);
    expect(codeAt(second)).toBe("pending");
    expect(codeOf(() => runtime.ensureActor(hall))).toBe("RuntimeNotReady");
    expect(codeOf(() => runtime.disposeActor(hall))).toBe("RuntimeNotReady");

    await acquire(Exit.void);
    await Effect.runPromise(
      Effect.all([Fiber.await(first), Fiber.await(second)], { concurrency: "unbounded" }),
    );

    expect([codeAt(first), codeAt(second)]).toEqual(["ran", "ran"]);
    await Effect.runPromise(runtime.dispose());
  });

  it("Actors I42: after a failed bootstrap, disposeActor rejects RuntimeNotReady", async () => {
    const { runtime, first, acquire } = booting();
    await Effect.runPromise(Effect.yieldNow);
    await acquire(Exit.fail("no power"));
    await Effect.runPromise(Fiber.await(first));

    expect(codeOf(() => runtime.disposeActor(hall))).toBe("RuntimeNotReady");
  });

  it("Actors T24: a dispose while Booting makes ready fail RuntimeDisposed, its service's late failure included, with one disposal", async () => {
    const { runtime, seen, first, acquire } = booting();
    await Effect.runPromise(Effect.yieldNow);
    const disposing = Effect.runFork(runtime.dispose());
    await acquire(Exit.fail("no power"));
    await Effect.runPromise(
      Effect.all([Fiber.await(first), Fiber.await(disposing)], { concurrency: "unbounded" }),
    );

    expect(codeAt(first)).toBe("RuntimeDisposed");
    expect(disposals(seen)).toBe(1);
  });
});

const Shelf = definition({
  id: "Life/Shelf",
  persist: true,
  states: ["ON"],
  events: { Poke: {} },
  memory: {},
  operations: () => ({}),
});

const shelf = machine(Shelf, ({ S }) => ({ default: S.ON, states: { ON: {} } }));

const top = actorRef(shelf, "top");

describe("a forget outside an open Runtime has no route (owner: Runtime life)", () => {
  // A per-actor forget is a Story word, and a Story runs only an open Runtime: a forget before
  // ready, while Booting, after a failed bootstrap or once disposal starts cannot be written. The
  // admit table refuses each (Actors I42, src/core/life.test.ts); this row holds that no route
  // reaches them, and turns red when one does, so its rows are written then.
  it("Actors R4, R22, T24, I42 (owner: Runtime life): a Story refuses a forget after disposeRuntime as a fault of its script", async () => {
    const story = Story.app(runtimeSetup({ app: app({ id: "shelves", machines: { shelf } }) }), {
      id: "life/forget-after-disposal",
      fixtures: [],
      runRules: [],
    })
      .disposeRuntime()
      .dispose(top, { how: "forget" });

    const failed = await story.run().then(
      () => "ran",
      (e: unknown) => (e instanceof StoryInvalidCommand ? `${e.name} ${e.reason}` : "threw"),
    );

    expect(failed).toBe("StoryInvalidCommand RuntimeDisposed");
  });
});

const HOST = new URL("../../src/host/", import.meta.url);

const hostSources = () =>
  readdirSync(HOST, { recursive: true, encoding: "utf8" })
    // The test tooling's own script state (a Story step after disposeRuntime) is not the Runtime's.
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("testing/"))
    .map((f) => [f, readFileSync(new URL(f, HOST), "utf8")] as const);

const LIFE_TAG =
  /\$is\("(?:Inert|Booting|Open|Failed|Disposing|Disposed|Stopped)"\)|\blife\._tag\b/u;

const FLAG = /\blet (?:started|open|closed|booted|disposed|admitting)\b/u;

describe("one owner of the Runtime's life (Actors I42)", () => {
  it("Actors I42: no host module matches or reads a life tag or keeps a lifecycle flag; admission follows admit alone", () => {
    const deciders = hostSources().flatMap(([f, text]) =>
      LIFE_TAG.test(text) || FLAG.test(text) ? [f] : [],
    );

    expect(deciders).toEqual([]);
  });
});
