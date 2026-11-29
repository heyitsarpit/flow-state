// @vitest-environment happy-dom -- Base UI reads the DOM globals when it loads
/* oxlint-disable flow-state/no-host-apis, lint-bomb/no-tag-literal-comparison, lint-bomb/no-hand-tagged-literal -- happy-dom renders the views; Connection records are the Plan's plain tagged data */
import type * as React from "react";
import { act, createElement, Fragment } from "react";
import { describe, expect, it } from "vite-plus/test";
import { basket } from "../../fixtures/number-input/order-app.ts";
import { orderUsual } from "../../fixtures/number-input/stories/orders.ts";
import { acme } from "../../fixtures/session/app.ts";
import { headerPresented } from "../../fixtures/session/stories/presented.ts";
import { mainCart } from "../../fixtures/shop/app.ts";
import { checkoutSteps } from "../../fixtures/shop/stories/usual.ts";
import type { Frame, StoryRun } from "../../src/host/testing/index.ts";
import { renderInDom } from "../react/dom.ts";
import { WorkspaceHeader } from "../../fixtures/session/workspace-view.tsx";
import { CheckoutStep } from "../../fixtures/shop/checkout-view.tsx";
import { OrderEditor, OrderSteppers } from "../../fixtures/number-input/order-view.tsx";
import { PresentedStepper } from "../../fixtures/number-input/presented-stepper.tsx";
import { MaybeBadge, OrgRename } from "../../fixtures/session/header-view.tsx";
import { headerTour } from "../../fixtures/session/presentations/header.ts";
import { QuantityBox } from "../../fixtures/shop/quantity-box.tsx";
import { frameWhere, playMail, typeInto, underSurface } from "./harness.tsx";
import { Cart } from "../../fixtures/shop/machines/cart.ts";
import { type Fired, frameSurface, observe } from "../../src/host/testing/index.ts";

// The fixture views' sends under the bridge (Presentation O8 cases 1-6; R1-R3, R6, R11).

const mounted = async <Names extends string>(
  run: StoryRun<Names>,
  holds: (frame: Frame) => boolean,
  view: React.ReactElement,
) => {
  const surface = frameSurface(frameWhere(run, holds));
  const observed = observe(surface);
  const fired: Array<Fired> = [];
  observed.subscribe((r) => {
    if ("origin" in r) fired.push(r);
  });
  const dom = await renderInDom(underSurface(surface, view));

  return { observed, fired, dom };
};

describe("Presentation over the fixture views", () => {
  it("O8, Presentation R1, R3: the apps' real views declare their sends through the bridge (wrong ending: a real view a player cannot see)", async () => {
    const header = await mounted(
      await headerPresented.run(),
      (f) => f.read(acme) !== undefined,
      createElement(WorkspaceHeader, { showBadge: true, ensureGuest: false }),
    );

    try {
      expect(header.observed.connections().map((c) => [c.name, c.sends])).toEqual(
        expect.arrayContaining([["onClick", { _tag: "Built", tag: "Rename" }]]),
      );
    } finally {
      await header.dom.unmount();
    }

    const checkout = await mounted(
      await checkoutSteps.run(),
      (f) => f.read(mainCart) !== undefined,
      createElement(CheckoutStep, { startPayment: false }),
    );

    try {
      expect(checkout.observed.connections().map((c) => c.sends)).toEqual(
        expect.arrayContaining([{ _tag: "Built", tag: "SetQuantity" }]),
      );
    } finally {
      await checkout.dom.unmount();
    }

    const order = await mounted(
      await orderUsual.run(),
      (f) => f.read(basket) !== undefined,
      createElement(
        Fragment,
        null,
        createElement(OrderEditor),
        createElement(OrderSteppers, { step: 1, disabled: false }),
      ),
    );

    try {
      const sends = order.observed.connections().map((c) => c.sends);
      expect(sends).toEqual(expect.arrayContaining([{ _tag: "Callback", tags: ["Quantity"] }]));
      expect(sends).toEqual(expect.arrayContaining([{ _tag: "Built", tag: "Add" }]));
    } finally {
      await order.dom.unmount();
    }
  });

  it("O8 case 1, Presentation R2: a draft sent by a button registers a built Rename, matched by tag (wrong ending: a fixed event that never matches the Story's payload)", async () => {
    const run = await headerPresented.run();

    const { observed, dom } = await mounted(
      run,
      (f) => f.read(acme) !== undefined,
      createElement(OrgRename),
    );

    try {
      expect(observed.connections().map((c) => c.sends)).toEqual([
        { _tag: "Built", tag: "Rename" },
      ]);
    } finally {
      await dom.unmount();
    }

    const played = await playMail(headerTour, "react", { view: createElement(OrgRename) });

    try {
      await played.playing.seek({ scene: "header" });
      const report = played.playing.reports().findLast((r) => r.expected._tag === "Rename");
      expect(report?.codes).toContain("ControlFound");
      expect(report?.codes).not.toContain("PayloadDiffers");
      expect(report?.control?.name).toBe("onClick");
    } finally {
      played.stop();
    }
  });

  it("O8 case 2, Presentation R2: a guarded send with a bad number fires null and sends nothing (wrong ending: SetQuantity with NaN)", async () => {
    const run = await checkoutSteps.run();

    const { fired, dom } = await mounted(
      run,
      (f) => f.read(mainCart) !== undefined,
      createElement(QuantityBox, { lineId: "l1" }),
    );

    const press = async () => {
      await act(async () => {
        dom.container
          .querySelector("button")
          ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    };

    try {
      await press();
      await typeInto(dom.container.querySelector("input"), "abc");
      await press();
      await typeInto(dom.container.querySelector("input"), "3");
      await press();
      expect(fired.map((f) => f.event)).toEqual([
        null,
        null,
        Cart.E.SetQuantity({ lineId: "l1", quantity: 3 }),
      ]);
    } finally {
      await dom.unmount();
    }
  });

  it("O8 cases 3-5, Presentation R1, R3: `also` alone registers nothing; four props on one button are four Connections on one element; the declared '+' is the order's Quantity beside the stepper's rows (wrong ending: a Connection for focus, or the declare lost under the nested spread)", async () => {
    const run = await orderUsual.run();

    const { observed, dom } = await mounted(
      run,
      (f) => f.read(basket) !== undefined,
      createElement(PresentedStepper, { product: "apples" }),
    );

    try {
      const all = observed.connections();
      const fewer = dom.container.querySelector('[aria-label="fewer apples"]');
      const more = dom.container.querySelector('[aria-label="more apples"]');
      expect(all.map((c) => c.name)).not.toContain("onFocus");
      expect(
        all
          .filter((c) => c.target === fewer)
          .map((c) => c.name)
          .toSorted(),
      ).toEqual(["onPointerCancel", "onPointerDown", "onPointerLeave", "onPointerUp"]);
      const declared = all.filter((c) => c.target === more && c.name === "declare");
      expect(declared.map((c) => c.sends)).toEqual([
        { _tag: "Fixed", event: { _tag: "Quantity", product: "apples", by: 1 } },
      ]);
      expect(all.filter((c) => c.target === more)).toHaveLength(5);
      const field = dom.container.querySelector('[aria-label="apples quantity"]');
      expect(all.filter((c) => c.target === field).map((c) => [c.name, c.sends])).toEqual([
        ["onChange", { _tag: "Built", tag: "Typed" }],
        ["onKeyDown", { _tag: "Built", tag: "Key" }],
      ]);
    } finally {
      await dom.unmount();
    }
  });

  it("O8 case 6, Presentation R11: a ping whose badge is hidden is a gap with cause NotRendered (wrong ending: a silent player, or a highlight)", async () => {
    const played = await playMail(headerTour, "react", {
      view: createElement(MaybeBadge, { show: false }),
    });

    try {
      await played.playing.seek({ scene: "named" });
      const report = played.playing.reports().findLast((r) => r.expected._tag === "Ping");
      expect(report?.codes).toContain("Gap");
      expect(report?.cause).toBe("NotRendered");
    } finally {
      played.stop();
    }

    const shown = await playMail(headerTour, "react", {
      view: createElement(MaybeBadge, { show: true }),
    });

    try {
      await shown.playing.seek({ scene: "named" });
      const report = shown.playing.reports().findLast((r) => r.expected._tag === "Ping");
      expect(report?.codes).toContain("ControlFound");
    } finally {
      shown.stop();
    }
  });
});
