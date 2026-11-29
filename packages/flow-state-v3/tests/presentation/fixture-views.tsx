/* oxlint-disable lint-bomb/no-nullish-function-contracts, flow-state/no-hand-typed-callback -- a `.from` map returning null, and the `{ send }` form's event, type only once built (presentation.test-d.ts pins both) */
import type * as React from "react";
import { useEffect, useState } from "react";
import { basket } from "../../fixtures/number-input/order-app.ts";
import { OrderForm } from "../../fixtures/number-input/machines/order-form.ts";
import { Stepper, StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { acme, badge } from "../../fixtures/session/app.ts";
import { Badge } from "../../fixtures/session/machines/badge.ts";
import { Org } from "../../fixtures/session/machines/org.ts";
import { mainCart } from "../../fixtures/shop/app.ts";
import { Cart } from "../../fixtures/shop/machines/cart.ts";
import { rowMenu } from "../../fixtures/session/mail-app.ts";
import { RowMenu } from "../../fixtures/session/machines/row-menu.ts";
import { useActor, useActorByRef, useView } from "../../src/react/index.ts";
import type { Tracked } from "./mail-view.tsx";
import { loose } from "../../src/test/loose.ts";
import { handle } from "../../src/react/index.ts";

// A map that may return null to send nothing, which `.from` types only once the build lands
// (presentation.test-d.ts pins it); until then it passes through untyped.
const orNothing = <A, B>(map: (value: A) => B | null) => loose(map);

// The sends of the three fixture views rewritten with the bridge, one component per case of
// Presentation O8, each as its view writes it today.

/**
 * Case 1: a draft in local state sent by a button (session's workspace header).
 */
export function OrgRename() {
  const org = useActorByRef(acme, {});
  const [draft, setDraft] = useState("");

  return (
    <>
      <input
        aria-label="org name"
        value={draft}
        onChange={(e) => setDraft(e.currentTarget.value)}
      />
      <button
        type="button"
        {...handle(org, { onClick: Org.E.Rename.from(() => ({ name: draft })) })}
      >
        Name org
      </button>
    </>
  );
}

/**
 * Case 2: a guarded send that parses first and sends nothing on a bad number (shop's checkout).
 */
export function QuantityBox({ lineId }: { readonly lineId: string }) {
  const cart = useActorByRef(mainCart, {});
  const [qty, setQty] = useState("");

  return (
    <>
      <input aria-label="quantity" value={qty} onChange={(e) => setQty(e.currentTarget.value)} />
      <button
        type="button"
        {...handle(cart, {
          onClick: Cart.E.SetQuantity.from(
            orNothing(() => {
              const parsed = Number(qty);

              return qty !== "" && Number.isFinite(parsed) ? { lineId, quantity: parsed } : null;
            }),
          ),
        })}
      >
        Set
      </button>
    </>
  );
}

/**
 * Cases 3 to 5: a local stepper whose input keeps a draft and sends, whose buttons send several
 * props from one spread, and whose "+" is declared for the order's own event (number-input).
 */
export function PresentedStepper({ product }: { readonly product: string }) {
  const stepper = useActor(StepperMachine);
  const form = useActorByRef(basket, {});
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <>
      <input
        aria-label={`${product} quantity`}
        value={draft ?? ""}
        {...handle(stepper, {
          onFocus: { also: () => setDraft("") },
          onChange: {
            send: Stepper.E.Typed.from(
              (
                e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
              ) => ({
                text: e.currentTarget.value,
              }),
            ),
            also: (e) => setDraft(e.currentTarget.value),
          },
          onKeyDown: Stepper.E.Key.from(
            orNothing((e: React.KeyboardEvent<HTMLElement>) =>
              e.key === "Home" || e.key === "End" ? { key: e.key } : null,
            ),
          ),
        })}
      />
      <button
        type="button"
        aria-label={`fewer ${product}`}
        {...handle(stepper, {
          onPointerDown: Stepper.E.Press.from((e) => ({
            direction: -1,
            size: e.shiftKey ? "large" : "step",
          })),
          onPointerUp: Stepper.E.Release(),
          onPointerCancel: Stepper.E.Cancel(),
          onPointerLeave: Stepper.E.Cancel(),
        })}
      >
        −
      </button>
      <button
        type="button"
        aria-label={`more ${product}`}
        {...handle.declare(
          form,
          OrderForm.E.Quantity({ product, by: 1 }),
          handle(stepper, {
            onPointerDown: Stepper.E.Press.from((e) => ({
              direction: 1,
              size: e.shiftKey ? "large" : "step",
            })),
            onPointerUp: Stepper.E.Release(),
            onPointerCancel: Stepper.E.Cancel(),
            onPointerLeave: Stepper.E.Cancel(),
          }),
        )}
      >
        +
      </button>
    </>
  );
}

/**
 * Case 6: a control rendered only behind a flag (session's team badge).
 */
export function MaybeBadge({ show }: { readonly show: boolean }) {
  const item = useActorByRef(badge, {});

  return show ? (
    <button type="button" {...handle(item, { onClick: Badge.E.Ping() })}>
      Ping
    </button>
  ) : null;
}

/**
 * A row-menu button whose library-style callback produces an event outside its `sends`.
 */
export function UnlistedButton() {
  const menu = useActorByRef(rowMenu, {});

  const unlisted = handle.callback(
    menu,
    () => RowMenu.E.Archive(),
    loose({ sends: [RowMenu.E.Close] }),
  );

  return (
    <button type="button" onClick={() => unlisted()}>
      Unlisted
    </button>
  );
}

/**
 * A library that reports the row menu closing from an effect, as a focus-out callback does.
 */
export function OpenEcho({ tracked }: { readonly tracked: Tracked }) {
  const menu = useActorByRef(rowMenu, {});
  const open = useView(menu, (s) => s.state === "OPEN");

  const report = handle.callback(
    menu,
    (now: boolean) => {
      tracked.builds.push("echo");

      return now ? null : RowMenu.E.Close({ itemId: "m-7", reason: "focus-out" });
    },
    { sends: [RowMenu.E.Close], name: "onOpenChange" },
  );

  useEffect(() => report(open), [open]);

  return null;
}
