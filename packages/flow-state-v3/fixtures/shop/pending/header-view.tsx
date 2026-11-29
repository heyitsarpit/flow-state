import { type ReactNode, useState } from "react";
import {
  Hydrate,
  type HydrateProps,
  useActorByRef,
  useNow,
  useView,
} from "../../../src/react/index.ts";
import { miniCart } from "../app.ts";
import { MiniCart } from "../machines/mini-cart.ts";

/**
 * The storefront header as a server component hands it to the browser: the payload the server
 * captured for the mini cart, around the header's own controls.
 *
 * **When to use**
 *
 * At the top of every storefront page, inside the shop's FlowProvider.
 */
export function StoreHeader({
  payload,
  children,
}: {
  readonly payload: HydrateProps["payload"];
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- React passes children as the element's third argument
  readonly children?: ReactNode;
}) {
  return (
    <Hydrate payload={payload}>
      <header>{children}</header>
    </Hydrate>
  );
}

/**
 * The mini cart's button: open or closed, and how many lines it holds. It holds the mini cart while
 * mounted.
 */
export function CartButton() {
  const cart = useActorByRef(miniCart, {});
  const state = useView(cart, (s) => s.state);
  const lines = useView(cart, (s) => Object.keys(s.memory.lines).length);

  return (
    <button
      type="button"
      data-cart={state}
      data-lines={lines}
      onClick={() => cart.send(state === "CLOSED" ? MiniCart.E.Open() : MiniCart.E.Close())}
    >
      Cart ({lines})
    </button>
  );
}

/**
 * A compact header whose cart button appears only once the shopper asks for it.
 */
export function LaterCart() {
  const [shown, setShown] = useState(false);

  return shown ? (
    <CartButton />
  ) : (
    <button type="button" data-show-cart onClick={() => setShown(true)}>
      Show cart
    </button>
  );
}

/**
 * Whether the page holds a mini cart, looked up without holding it.
 */
export function CartPeek() {
  const cart = useActorByRef(miniCart);

  return <span data-peek={cart === null ? "none" : "held"} />;
}

/**
 * The time the header's prices are quoted at, on the Runtime clock; "today" before the first view
 * knows the time.
 */
export function PricesAsOf() {
  const now = useNow("1 minute");

  return now === null ? (
    <small data-as-of="none">Prices as of today</small>
  ) : (
    <small data-as-of={now}>Prices as of {now}</small>
  );
}
