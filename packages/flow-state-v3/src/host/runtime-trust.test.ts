import assert from "node:assert/strict";
import { Cause, Context, Effect, Exit, Layer, Option, Ref, Schema } from "effect";
import { describe, it } from "vite-plus/test";
import { actorRef, app, definition, FlowError, machine, runtimeSetup } from "../index.ts";
import { loose } from "../test/loose.ts";
import { Host } from "./host.ts";
import { inspect } from "./inspect.ts";
import { buildRuntime } from "./runtime.ts";
import { Store } from "./store.ts";

class Bell extends Context.Service<
  Bell,
  { readonly ring: (tone: string) => Effect.Effect<string> }
>()("flow-state-v3/src/host/runtime-trust.test/Bell") {}

const Door = definition({
  id: "Test/TrustDoor",
  states: ["SHUT"],
  events: {},
});

const DoorMachine = machine(Door, ({ S }) => ({ default: S.SHUT }));

describe("runtime trust across onEmit, step defects, dispose forget, and ensureActor (Operations R10)", () => {
  it("onEmit validates handlers upfront, step defects carry FlowError in ready(), dispose(forget) runs close.join on admit throw, and ensureActor checks madeOf before ref.machine", async () => {
    const EmitDef = definition({
      id: "Test/EmitTrust",
      states: ["ON"],
      events: { Fire: {} },
      emits: { Ping: { n: Schema.Number } },
    });

    const EmitM = machine(EmitDef, ({ S, emits }) => ({
      default: S.ON,
      on: { Fire: { emit: [emits.Ping.from(() => ({ n: 1 }))] } },
    }));

    const emitRt = runtimeSetup({
      app: app({ id: "emit-trust", machines: { emit: EmitM } }),
    }).construct();

    await Effect.runPromise(emitRt.ready());
    const actor = emitRt.ensureActor(actorRef(EmitM, "e"));

    const proxyFail = () => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- hostile proxy trap
      throw new Error("emit proxy trap");
    };

    const badProxy = new Proxy(
      {},
      { get: proxyFail, has: proxyFail, ownKeys: proxyFail, getOwnPropertyDescriptor: proxyFail },
    );

    assert.throws(() => actor.onEmit(loose(null)), FlowError);
    assert.throws(() => actor.onEmit(loose(badProxy)), FlowError);
    assert.throws(() => actor.onEmit(loose({ sub: new Map() })), FlowError);
    assert.throws(
      () => emitRt.ensureActor(loose(null)),
      (err) => err instanceof FlowError && err.diagnostics[0].code === "InvalidConfiguration",
    );

    let fakeMachineReads = 0;

    const fakeRef = {
      get machine() {
        fakeMachineReads += 1;

        return EmitM;
      },
      value: "e",
      context: {},
    };

    assert.throws(() => emitRt.ensureActor(loose(fakeRef)), FlowError);
    assert.equal(fakeMachineReads, 0);

    actor.send(EmitDef.E.Fire());
    assert.equal(inspect(emitRt).lifecycle, "Open");
    await Effect.runPromise(emitRt.dispose());

    const stepDefect = new Error("the store's records cannot be read");
    const broken = new Map([["actor/x", "{}"]]);
    broken[Symbol.iterator] = () => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- triggers step() defect in boot
      throw stepDefect;
    };

    const brokenPlatform = Context.add(
      Context.make(
        Host,
        Host.of({
          hidden: () => false,
          onHidden: () => () => undefined,
          sessionSeed: "0".repeat(32),
          freezeValues: true,
          workClock: Option.none(),
          report: () => undefined,
        }),
      ),
      Store,
      Store.of({ load: Effect.succeed(broken), write: () => Effect.void, clear: Effect.void }),
    );

    const { runtime: stepDefectRt } = buildRuntime(
      {
        app: app({ id: "step-defect", machines: { door: DoorMachine } }),
        scope: "step-defect",
        persistence: {},
        services: Layer.succeed(Bell, { ring: () => Effect.succeed("ding") }),
      },
      brokenPlatform,
      () => undefined,
      Option.none(),
    );

    const stepBoot = await Effect.runPromiseExit(stepDefectRt.ready());
    assert.ok(Exit.isFailure(stepBoot) && Cause.hasDies(stepBoot.cause));
    const stepErr = Cause.findErrorOption(stepBoot.cause);
    assert.ok(Option.isSome(stepErr) && stepErr.value instanceof FlowError);

    const clearedRef = Ref.makeUnsafe(0);

    const clearPlatform = Context.add(
      Context.make(
        Host,
        Host.of({
          hidden: () => false,
          onHidden: () => () => undefined,
          sessionSeed: "0".repeat(32),
          freezeValues: true,
          workClock: Option.none(),
          report: () => undefined,
        }),
      ),
      Store,
      Store.of({
        load: Effect.succeed(new Map()),
        write: () => Effect.void,
        clear: Ref.update(clearedRef, (n) => n + 1),
      }),
    );

    const { runtime: disposeAdmitRt } = buildRuntime(
      {
        app: app({ id: "dispose-admit", machines: { door: DoorMachine } }),
        scope: "dispose-admit",
        persistence: {},
        services: Layer.succeed(Bell, { ring: () => Effect.succeed("ding") }),
      },
      clearPlatform,
      (ev) => {
        if (ev.some((e) => e._tag === "RuntimeDisposed"))
          // oxlint-disable-next-line lint-bomb/no-throw-in-core -- simulates admit throw on DisposeRuntime
          throw new Error("dispose admit boom");
      },
      Option.none(),
    );

    await Effect.runPromise(disposeAdmitRt.ready());
    const disposedExit = await Effect.runPromiseExit(disposeAdmitRt.dispose({ forget: true }));
    assert.ok(Exit.isFailure(disposedExit));
    assert.equal(Ref.getUnsafe(clearedRef), 1);
  });
});
