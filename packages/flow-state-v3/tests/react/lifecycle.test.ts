import { Effect, Layer } from "effect";
import * as React from "react";
import { act, useEffect, useLayoutEffect } from "react";
import { describe, expect, it } from "vite-plus/test";
import { OrderLines } from "../../fixtures/number-input/line-stepper.tsx";
import { OrderForm } from "../../fixtures/number-input/machines/order-form.ts";
import { Stepper, StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { basket, orderApp } from "../../fixtures/number-input/order-app.ts";
import { OrdersApi } from "../../fixtures/number-input/services.ts";
import { Evidence } from "../../src/host/internals.ts";
import { type LocalActor, runtimeSetup } from "../../src/index.ts";
import { loose } from "../../src/test/loose.ts";
import { useActor, useActorByRef, useView } from "../../src/react/index.ts";
import { pauseMs, renderInDom } from "./dom.ts";
import { fire, the } from "./events.ts";
import { Caught, codeOf, provided, recorded } from "./harness.ts";

// Parents ended under live children (fixtures.md S6; React O3, O4; Host R15): the order form
// disposed while a line's stepper holds, and a stepper disposed while its form lives.

const ordersRuntime = async () => {
  const services = Layer.succeed(
    OrdersApi,
    OrdersApi.of({ stock: () => Effect.succeed({ left: 9 }), save: () => Effect.void }),
  );

  const runtime = runtimeSetup({ app: orderApp, services }).construct();
  await Effect.runPromise(runtime.ready());

  return runtime;
};

describe("S6 during a hold (React O3; fixtures.md S6)", () => {
  it("React O3, S6 form first: tea held at +, the form disposed: the page's ensure re-ensures a fresh form, the line and its stepper go, and nothing more reaches the form", async () => {
    const runtime = await ordersRuntime();
    runtime.ensureActor(basket).send(OrderForm.E.Add({ product: "tea" }));
    const caught: Array<unknown> = [];
    const log = recorded(runtime);

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(
          Caught,
          { onError: (e: unknown) => void caught.push(e) },
          React.createElement(OrderLines),
        ),
      ),
    );

    try {
      const lines = () => the(view.container, "ul").getAttribute("data-lines");

      await fire(the(view.container, "[aria-label='more tea']"), "pointerdown");
      expect(lines()).toBe("tea:1");
      const disposedAt = log.all.length;

      await act(async () => {
        runtime.disposeActor(basket);
      });
      await act(async () => {
        await pauseMs(600);
      });

      // A relayed Quantity would be refused by the fresh form (it has no line) or dropped on the
      // disposed one: neither is heard after the disposal.
      const toForm = log.all
        .slice(disposedAt)
        .filter(
          (e) =>
            Evidence.$is("Denied")(e) ||
            Evidence.$is("SendTargetAbsent")(e) ||
            Evidence.$is("Unhandled")(e),
        )
        .map((e) => e._tag);

      expect(lines()).toBe("");
      expect(caught.map(codeOf)).toEqual([]);
      expect(toForm).toEqual([]);
    } finally {
      log.stop();
      await view.unmount();
    }
  });

  it("React O4, S6 stepper first (Story of the wrong ending): a held stepper disposed while its form lives shows its last props, disposed, never its initial snapshot, and its hold asks nothing more", async () => {
    const runtime = await ordersRuntime();
    const log = recorded(runtime);
    const frames: Array<readonly [string, string]> = [];
    const handles: Array<LocalActor<typeof Stepper>> = [];

    // Props through setProps, which exists today, so this fails on the disposal, not the props option.
    const Held = () => {
      const stepper = useActor(StepperMachine);

      useEffect(() => stepper.setProps({ value: 2, max: 5 }), [stepper]);
      const lifecycle = useView(stepper, (s) => s.lifecycle);
      const value = useView(stepper, (s) => String(s.props.value));

      handles.splice(0, handles.length, stepper);
      frames.push([lifecycle, value]);

      return null;
    };

    const FormLife = () => {
      const form = useActorByRef(basket, {});

      return React.createElement("p", { "data-form": useView(form, (s) => s.lifecycle) });
    };

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(
          React.Fragment,
          null,
          React.createElement(FormLife),
          React.createElement(Held),
        ),
      ),
    );

    try {
      await act(async () => {
        handles[0]?.send(Stepper.E.Press({ direction: 1, size: "step" }));
      });
      expect(frames.at(-1)).toEqual(["active", "2"]);
      const before = frames.length;

      await act(async () => {
        const [stepper] = handles;

        if (stepper !== undefined) runtime.disposeActor(stepper);
      });
      await act(async () => {
        await pauseMs(500);
      });

      const after = frames.slice(before);

      expect(after.find(([lifecycle]) => lifecycle !== "active")).toEqual(["disposed", "2"]);
      expect(after).not.toContainEqual(["active", "null"]);
      expect(log.all.filter(Evidence.$is("Emitted"))).toHaveLength(1);
      expect(the(view.container, "[data-form]").getAttribute("data-form")).toBe("active");
    } finally {
      log.stop();
      await view.unmount();
    }
  });
});

describe("a disposed Runtime tells a hook's handle once (Host R4)", () => {
  it("Host R4 (Story of the wrong ending): a reader of a mounted stepper's handle is told once when the Runtime is disposed", async () => {
    const runtime = await ordersRuntime();
    const handles: Array<LocalActor<typeof Stepper>> = [];

    const Held = () => {
      const stepper = useActor(StepperMachine, { props: { value: 1, max: 5 } });

      handles.splice(0, handles.length, stepper);

      return null;
    };

    const view = await renderInDom(provided(runtime, React.createElement(Held)));

    try {
      const told = { count: 0 };
      const stop = handles[0]?.subscribe(() => void (told.count += 1));

      await act(async () => {
        await Effect.runPromise(runtime.dispose());
      });

      stop?.();
      expect(told.count).toBe(1);
    } finally {
      await view.unmount();
    }
  });
});

describe("a local's buffered emit listeners come before its creation (React O3)", () => {
  it("React O3 (Story of the wrong ending): a record a stepper's handle took before attach is added before the stepper is made, so one its listeners refuse fails the attach and makes no stepper", async () => {
    const runtime = await ordersRuntime();
    const log = recorded(runtime);
    const caught: Array<unknown> = [];

    const Listening = () => {
      const stepper = useActor(StepperMachine);

      useLayoutEffect(() => stepper.onEmit(loose({ Change: 5 })), [stepper]);

      return null;
    };

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(
          Caught,
          { onError: (e: unknown) => void caught.push(e) },
          React.createElement(Listening),
        ),
      ),
    );

    try {
      expect(caught.map(codeOf)).toEqual([
        { code: "InvalidConfiguration", reasons: ["WrongKind"] },
      ]);
      expect(log.all.filter(Evidence.$is("Incarnated"))).toEqual([]);
    } finally {
      log.stop();
      await view.unmount();
    }
  });
});
