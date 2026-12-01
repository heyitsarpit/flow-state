import { Deferred, Effect, Layer, Option } from "effect";
import * as React from "react";
import { act, startTransition, Suspense, useEffect } from "react";
import { describe, expect, it } from "vite-plus/test";
import { switchedOn } from "../switches.ts";
import { CommandMenu } from "../../fixtures/command-palette/menu-view.tsx";
import { MenuMachine } from "../../fixtures/command-palette/machines/menu.ts";
import { menuCommands } from "../../fixtures/command-palette/stories/told.ts";
import { CardMenuButton } from "../../fixtures/kanban/card-menu-view.tsx";
import { OrderLines, QuantityPicker } from "../../fixtures/number-input/line-stepper.tsx";
import { OrderForm } from "../../fixtures/number-input/machines/order-form.ts";
import { Stepper, StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { basket, orderApp } from "../../fixtures/number-input/order-app.ts";
import { OrdersApi } from "../../fixtures/number-input/services.ts";
import { ResultsPager } from "../../fixtures/search/pager-view.tsx";
import { PagerMachine } from "../../fixtures/search/machines/pager.ts";
import { Evidence } from "../../src/host/internals.ts";
import {
  type App,
  app,
  type LocalActor,
  type RuntimeSetup,
  runtimeSetup,
} from "../../src/index.ts";
import { useActor } from "../../src/react/index.ts";
import { renderInDom } from "./dom.ts";
import { attributeNow, click, tap, the, withText } from "./events.ts";
import { Caught, codeOf, provided, recorded } from "./harness.ts";
import { cardMenuRuntime } from "./kanban.ts";

// Props from a render (React O2; Changes R20, I16; Host R18: props before attach are one
// replaceable patch its attach carries as creation's). Each app passes its props the way its view owns them: the quantity picker's
// quantity and stock, the editor's command list, the results list's total, the board's priority.

const readied = async <A extends App>(setup: RuntimeSetup<never, A>) => {
  const runtime = setup.construct();
  await Effect.runPromise(runtime.ready());

  return runtime;
};

const stepperApp = app({ id: "number-input", machines: { stepper: StepperMachine } });

const propsOf = (all: ReadonlyArray<Evidence>, machine: string) =>
  all.filter(Evidence.$is("PropsChanged")).filter((e) => e.actor.machine === machine);

const suite = describe.skipIf(!switchedOn("FLOW_REACT_DOM_TESTS"));

suite("the first frame shows this render's props (React O2; Changes R20)", () => {
  it("React O2: before attach the picker shows the stock passed as max and the quantity as value, the rest at their Schema defaults", async () => {
    const runtime = runtimeSetup({ app: stepperApp }).construct();

    const view = await renderInDom(
      provided(runtime, React.createElement(QuantityPicker, { stock: Option.some(3) })),
    );

    try {
      const shown = view.container.querySelector("[data-qty]");

      expect(shown?.getAttribute("data-max")).toBe("3");
      expect(shown?.getAttribute("data-value")).toBe("1");
    } finally {
      await view.unmount();
    }
  });

  it("React O2; Strict Mode: the editor's menu highlights the first command of the list it passes from its first frame, and one menu is made", async () => {
    const runtime = await readied(
      runtimeSetup({ app: app({ id: "palette", machines: { menu: MenuMachine } }) }),
    );

    const log = recorded(runtime);

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(CommandMenu, {
          commands: menuCommands,
          open: true,
          onRun: () => undefined,
        }),
        true,
      ),
    );

    try {
      expect(view.container.querySelector("[role=listbox]")?.getAttribute("data-highlighted")).toBe(
        "cut",
      );
      expect(log.all.filter(Evidence.$is("Incarnated"))).toHaveLength(1);
      expect(propsOf(log.all, "Palette/Menu")).toEqual([]);
    } finally {
      log.stop();
      await view.unmount();
    }
  });
});

suite(
  "a changed prop is one props update, queued from a layout effect (React O2; Changes R20, I16)",
  () => {
    it("React O2; Changes R20: stock 3 then 5 then an equal 5 is one props update, max 5; the equal render queues nothing", async () => {
      const runtime = await readied(runtimeSetup({ app: stepperApp }));
      const log = recorded(runtime);

      const view = await renderInDom(
        provided(runtime, React.createElement(QuantityPicker, { stock: Option.some(3) })),
      );

      try {
        await view.rerender(
          provided(runtime, React.createElement(QuantityPicker, { stock: Option.some(5) })),
        );
        await view.rerender(
          provided(runtime, React.createElement(QuantityPicker, { stock: Option.some(5) })),
        );

        const updates = propsOf(log.all, "Number/Stepper");

        expect(updates).toHaveLength(1);
        expect(updates[0]?.props).toMatchObject({ max: 5 });
        expect(view.container.querySelector("[data-qty]")?.getAttribute("data-max")).toBe("5");
      } finally {
        log.stop();
        await view.unmount();
      }
    });

    it("React O2: a prop left out of a later render returns to its default (no ceiling)", async () => {
      const runtime = await readied(runtimeSetup({ app: stepperApp }));

      const view = await renderInDom(
        provided(runtime, React.createElement(QuantityPicker, { stock: Option.some(3) })),
      );

      try {
        const shown = () => view.container.querySelector("[data-qty]")?.getAttribute("data-max");

        expect(shown()).toBe("3");
        await view.rerender(
          provided(runtime, React.createElement(QuantityPicker, { stock: Option.none() })),
        );
        expect(shown()).toBe("none");
      } finally {
        await view.unmount();
      }
    });

    it("React O2 (Story of the wrong ending): a child's effect that presses + in the commit that lowered max to the value is refused AtBound, so the new props were served first", async () => {
      const runtime = await readied(runtimeSetup({ app: stepperApp }));
      const log = recorded(runtime);

      const Nudge = ({
        stepper,
        max,
      }: {
        readonly stepper: LocalActor<typeof Stepper>;
        readonly max: number;
      }) => {
        useEffect(() => {
          if (max === 1) stepper.send(Stepper.E.Press({ direction: 1, size: "step" }));
        }, [stepper, max]);

        return null;
      };

      const Field = ({ max }: { readonly max: number }) => {
        const stepper = useActor(StepperMachine, { props: { value: 1, max } });

        return React.createElement(Nudge, { stepper, max });
      };

      const view = await renderInDom(provided(runtime, React.createElement(Field, { max: 5 })));

      try {
        await view.rerender(provided(runtime, React.createElement(Field, { max: 1 })));

        expect(log.all.filter(Evidence.$is("Emitted"))).toEqual([]);
        expect(log.all.filter(Evidence.$is("Denied")).map((d) => [d.event, d.reasons])).toEqual([
          ["Press", ["AtBound"]],
        ]);
      } finally {
        log.stop();
        await view.unmount();
      }
    });

    it("React O2 (Story of the wrong ending): a render that lowers the stock but is discarded, its sibling suspended in a transition, queues no props update; its commit queues one", async () => {
      const runtime = await readied(runtimeSetup({ app: stepperApp }));
      const log = recorded(runtime);
      const gate = Effect.runSync(Deferred.make<void>());
      const control = { set: (_next: { readonly stock: number; readonly blocked: boolean }) => {} };

      const Gate = ({ blocked }: { readonly blocked: boolean }) => {
        if (blocked && !Effect.runSync(Deferred.isDone(gate)))
          throw Effect.runPromise(Deferred.await(gate));

        return null;
      };

      const Page = () => {
        const [state, setState] = React.useState({ stock: 5, blocked: false });
        control.set = setState;

        return React.createElement(
          Suspense,
          { fallback: React.createElement("p", { "data-waiting": "yes" }) },
          React.createElement(QuantityPicker, { stock: Option.some(state.stock) }),
          React.createElement(Gate, { blocked: state.blocked }),
        );
      };

      const view = await renderInDom(provided(runtime, React.createElement(Page)));

      try {
        const shownMax = () => the(view.container, "[data-qty]").getAttribute("data-max");

        await act(async () => {
          startTransition(() => control.set({ stock: 2, blocked: true }));
        });

        expect(propsOf(log.all, "Number/Stepper")).toEqual([]);
        expect(shownMax()).toBe("5");

        await act(async () => {
          Effect.runSync(Deferred.succeed(gate, undefined));
          await Effect.runPromise(Deferred.await(gate));
        });

        expect(propsOf(log.all, "Number/Stepper").map((e) => e.props["max"])).toEqual([2]);
        expect(shownMax()).toBe("2");
      } finally {
        log.stop();
        await view.unmount();
      }
    });

    it("React O2 (Story of the wrong ending): a transition lowering the stock to 2, abandoned while suspended and overtaken by an urgent stock of 4, queues only the urgent value", async () => {
      const runtime = await readied(runtimeSetup({ app: stepperApp }));
      const log = recorded(runtime);
      const gate = Effect.runSync(Deferred.make<void>());
      const control = { set: (_next: { readonly stock: number; readonly blocked: boolean }) => {} };

      const Gate = ({ blocked }: { readonly blocked: boolean }) => {
        if (blocked && !Effect.runSync(Deferred.isDone(gate)))
          throw Effect.runPromise(Deferred.await(gate));

        return null;
      };

      const Page = () => {
        const [state, setState] = React.useState({ stock: 5, blocked: false });
        control.set = setState;

        return React.createElement(
          Suspense,
          { fallback: React.createElement("p", { "data-waiting": "yes" }) },
          React.createElement(QuantityPicker, { stock: Option.some(state.stock) }),
          React.createElement(Gate, { blocked: state.blocked }),
        );
      };

      const view = await renderInDom(provided(runtime, React.createElement(Page)));

      try {
        await act(async () => {
          startTransition(() => control.set({ stock: 2, blocked: true }));
        });
        await act(async () => {
          control.set({ stock: 4, blocked: false });
        });
        await act(async () => {
          Effect.runSync(Deferred.succeed(gate, undefined));
          await Effect.runPromise(Deferred.await(gate));
        });

        expect(propsOf(log.all, "Number/Stepper").map((e) => e.props["max"])).toEqual([4]);
        expect(the(view.container, "[data-qty]").getAttribute("data-max")).toBe("4");
      } finally {
        log.stop();
        await view.unmount();
      }
    });

    it("React O2, O3 (Story of the wrong ending): the board's priority is the view's: High asks once, the view sets it, and a second High is refused AlreadySet", async () => {
      const runtime = await cardMenuRuntime();
      const asked: Array<string> = [];

      const Card = () => {
        const [priority, setPriority] = React.useState<"low" | "medium" | "high">("medium");

        return React.createElement(CardMenuButton, {
          card: "c1",
          board: "roadmap",
          workspace: "w1",
          priority,
          readOnly: false,
          onChose: () => undefined,
          onPriority: (level) => {
            asked.push(level);
            setPriority(level);
          },
          onFocus: () => undefined,
        });
      };

      const view = await renderInDom(provided(runtime, React.createElement(Card)));

      try {
        await click(the(view.container, "#menu-c1"));

        const high = () => withText(view.container, "[role=menu] button", "High priority");

        await click(high());
        await click(high());

        expect(asked).toEqual(["high"]);
        expect(view.container.querySelector("[data-card]")?.getAttribute("data-priority")).toBe(
          "high",
        );
      } finally {
        await view.unmount();
      }
    });

    it("React O2, O3: results shrinking below the page shown move the pager to the last page, and the list hears that page once, after the commit that shows three pages", async () => {
      const runtime = await readied(
        runtimeSetup({ app: app({ id: "search", machines: { pager: PagerMachine } }) }),
      );

      const pages: Array<[number, number]> = [];
      const shownPages: Array<string> = [];

      const pager = (total: number) =>
        provided(
          runtime,
          React.createElement(ResultsPager, {
            total,
            size: 10,
            onPage: (page, offset) => {
              pages.push([page, offset]);
              shownPages.push(Option.getOrElse(attributeNow("nav", "data-pages"), () => "none"));
            },
          }),
        );

      const view = await renderInDom(pager(100));

      try {
        const next = withText(view.container, "button", "Next");

        for (let n = 0; n < 5; n++) await click(next);

        await view.rerender(pager(30));

        expect(pages).toEqual([
          [1, 10],
          [2, 20],
          [3, 30],
          [4, 40],
          [5, 50],
          [2, 20],
        ]);
        expect(shownPages.at(-1)).toBe("3");
      } finally {
        await view.unmount();
      }
    });

    it("React O2; Diagnostics: a page size its Schema refuses throws SchemaValidation (PropsRefused) in that render, to the boundary, and makes no pager", async () => {
      const runtime = await readied(
        runtimeSetup({ app: app({ id: "search", machines: { pager: PagerMachine } }) }),
      );

      const log = recorded(runtime);
      const caught: Array<unknown> = [];
      const committed: Array<string> = [];

      // A sibling under the same boundary commits only if the pager's render did not throw.
      const Sibling = () => {
        React.useLayoutEffect(() => void committed.push("sibling"), []);

        return null;
      };

      const view = await renderInDom(
        provided(
          runtime,
          React.createElement(
            Caught,
            { onError: (e: unknown) => void caught.push(e) },
            React.createElement(ResultsPager, { total: 10, size: 0, onPage: () => undefined }),
            React.createElement(Sibling),
          ),
        ),
      );

      try {
        expect(caught.map(codeOf)[0]).toEqual({
          code: "SchemaValidation",
          reasons: ["PropsRefused"],
        });
        expect(committed).toEqual([]);
        expect(log.all.filter(Evidence.$is("Incarnated"))).toEqual([]);
      } finally {
        log.stop();
        await view.unmount();
      }
    });
  },
);

suite("Strict Mode and the relay (React O2, O3)", () => {
  it("React O2, O3; Strict Mode: one stepper, made with the render's props, and no props update at mount", async () => {
    const runtime = await readied(runtimeSetup({ app: stepperApp }));
    const log = recorded(runtime);

    const view = await renderInDom(
      provided(runtime, React.createElement(QuantityPicker, { stock: Option.some(3) }), true),
    );

    try {
      expect(log.all.filter(Evidence.$is("Incarnated"))).toHaveLength(1);
      expect(propsOf(log.all, "Number/Stepper")).toEqual([]);
      expect(view.container.querySelector("[data-qty]")?.getAttribute("data-max")).toBe("3");
    } finally {
      log.stop();
      await view.unmount();
    }
  });

  it("React O2, O3: each line's stepper shows the form's quantity, and its + is relayed to the form as Quantity", async () => {
    const services = Layer.succeed(
      OrdersApi,
      OrdersApi.of({ stock: () => Effect.succeed({ left: 5 }), save: () => Effect.void }),
    );

    const runtime = runtimeSetup({ app: orderApp, services }).construct();
    await Effect.runPromise(runtime.ready());
    runtime.ensureActor(basket).send(OrderForm.E.Add({ product: "tea" }));
    const view = await renderInDom(provided(runtime, React.createElement(OrderLines)));

    try {
      await tap(the(view.container, "[aria-label='more tea']"));

      expect(view.container.querySelector("ul")?.getAttribute("data-lines")).toBe("tea:1");
      expect(view.container.querySelector("[data-product=tea]")?.getAttribute("data-shown")).toBe(
        "1",
      );
    } finally {
      await view.unmount();
    }
  });
});
