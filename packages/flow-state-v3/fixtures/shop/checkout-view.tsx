import { useState } from "react";
import type { Actor, App, RuntimeSetup } from "../../src/index.ts";
import { FlowProvider, handle, useActorByRef, useView } from "../../src/react/index.ts";
import { rowStatus } from "../services/shared/row-status.ts";
import { Pay } from "../services/shop/machines/pay.ts";
import { checkout, mainBadge, mainCart, mainFlow, mainShopper } from "./app.ts";
import { Cart, itemsIn } from "./machines/cart.ts";
import { CheckoutFlow } from "./machines/checkout-flow.ts";
import { Shopper } from "./machines/shopper.ts";

const nextLineIdOf = (lines: (typeof Cart.Memory.Type)["lines"]) => {
  let n = 1;

  while (`l${String(n)}` in lines) n += 1;

  return `l${String(n)}`;
};

const formatErrors = (errors: (typeof Cart.Memory.Type)["errors"]) =>
  Object.entries(errors)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}:${v}`)
    .join(",");

function PaymentBadge({ payment }: { readonly payment: Actor<typeof Pay> }) {
  const state = useView(payment, (s) => s.state);
  const notice = useView(payment, (s) => s.memory.notice);
  const receipt = useView(payment, (s) => s.memory.receipt?.orderId ?? "");

  const payStatus = useView(payment, (s) =>
    rowStatus(Pay.O.pay.get(s.operations, { intentId: s.memory.intentId })),
  );

  const issues = useView(payment, (s) => s.issues.map((i) => i.code).join(","));

  return (
    <div
      data-payment={state}
      data-pay-op={payStatus}
      data-pay-issues={issues}
      data-receipt={receipt}
    >
      <span>{state}</span>
      {notice !== "" ? <span data-pay-notice={notice}>{notice}</span> : null}
    </div>
  );
}

function PaymentStarter() {
  const payment = useActorByRef(checkout, {});
  const [cardInput, setCardInput] = useState("visa");

  return (
    <div data-payment-controls="">
      <input
        aria-label="payment method"
        value={cardInput}
        onChange={(event) => setCardInput(event.currentTarget.value)}
      />
      <button
        type="button"
        {...handle(payment, {
          onClick: Pay.E.Start.from(() => ({ cartId: "main", intentId: "pi-main" })),
        })}
      >
        Start payment
      </button>
      <button
        type="button"
        {...handle(payment, {
          onClick: Pay.E.CardChosen.from(() => ({ paymentMethodId: cardInput })),
        })}
      >
        Choose card
      </button>
      <button
        type="button"
        {...handle(payment, {
          onClick: Pay.E.PayRequested.from(() => ({ paymentMethodId: cardInput })),
        })}
      >
        Request pay
      </button>
      <button type="button" {...handle(payment, { onClick: Pay.E.CheckAgain() })}>
        Check pay
      </button>
      <button type="button" {...handle(payment, { onClick: Pay.E.Leave() })}>
        Leave pay
      </button>
      <button type="button" {...handle(payment, { onClick: Pay.E.Done() })}>
        Finish pay
      </button>
    </div>
  );
}

/**
 * Renders the checkout flow, shopper identity, cart items, header badge, payment lookup, and step
 * controls over shared shop actors.
 *
 * **When to use**
 *
 * Mount inside a {@link FlowProvider} configured with the `store` app setup.
 *
 * **Details**
 *
 * Reads published snapshots through {@link useView}, inspects write-lane status via `Def.O.*.get`,
 * and derives added cart line IDs from persisted cart memory so page reloads never collide.
 */
export function CheckoutStep({ startPayment }: { readonly startPayment: boolean }) {
  const shopper = useActorByRef(mainShopper, {});
  const cart = useActorByRef(mainCart, {});
  const badge = useActorByRef(mainBadge, {});
  const flow = useActorByRef(mainFlow, {});
  const payment = useActorByRef(checkout);

  const [shopperInput, setShopperInput] = useState("ada");
  const [variantInput, setVariantInput] = useState("v1");
  const [qtyInput, setQtyInput] = useState("2");
  const [addressInput, setAddressInput] = useState("1 Main St");
  const [methodInput, setMethodInput] = useState("express");
  const [slotInput, setSlotInput] = useState("9-12");
  const [cardIdInput, setCardIdInput] = useState("visa");

  const shopperName = useView(shopper, (s) => s.memory.name);
  const shopperIssues = useView(shopper, (s) => s.issues.map((i) => i.code).join(","));
  const lines = useView(cart, (s) => s.memory.lines);
  const itemCount = useView(cart, (s) => itemsIn(s.memory.lines));
  const firstLineId = useView(cart, (s) => Object.keys(s.memory.lines)[0] ?? "");
  const cartNotice = useView(cart, (s) => s.memory.notice);
  const cartErrors = useView(cart, (s) => formatErrors(s.memory.errors));

  const addStatus = useView(cart, (s) =>
    rowStatus(Cart.O.add.get(s.operations, { cartId: s.memory.owner })),
  );

  const setStatus = useView(cart, (s) =>
    firstLineId === ""
      ? "Idle"
      : rowStatus(Cart.O.set.get(s.operations, { cartId: s.memory.owner, lineId: firstLineId })),
  );

  const cartIssues = useView(cart, (s) => s.issues.map((i) => i.code).join(","));
  const badgeBumps = useView(badge, (s) => s.memory.bumps);
  const badgeIssues = useView(badge, (s) => s.issues.map((i) => i.code).join(","));
  const step = useView(flow, (s) => s.state);
  const line1 = useView(flow, (s) => s.memory.line1);
  const flowNotice = useView(flow, (s) => s.memory.notice);
  const flowAuthId = useView(flow, (s) => s.memory.authId);
  const flowIssues = useView(flow, (s) => s.issues.map((i) => i.code).join(","));

  return (
    <section
      data-add-op={addStatus}
      data-set-op={setStatus}
      data-shopper-issues={shopperIssues}
      data-cart-issues={cartIssues}
      data-badge-issues={badgeIssues}
      data-flow-issues={flowIssues}
      data-issues={flowIssues}
    >
      <h2 data-step={step}>{step}</h2>
      <p data-shopper={shopperName}>{shopperName}</p>
      <p data-count={itemCount}>{itemCount}</p>
      <p data-badge-bumps={badgeBumps}>{badgeBumps}</p>
      <p data-line1={line1}>{line1}</p>
      <p data-cart-errors={cartErrors}>{cartErrors}</p>
      {cartNotice !== "" ? <p data-notice={cartNotice}>{cartNotice}</p> : null}
      {flowNotice !== "" ? <p data-flow-notice={flowNotice}>{flowNotice}</p> : null}
      {flowAuthId !== "" ? <p data-auth-id={flowAuthId}>{flowAuthId}</p> : null}
      {payment === null ? (
        <span data-payment="none">none</span>
      ) : (
        <PaymentBadge payment={payment} />
      )}
      {startPayment ? <PaymentStarter /> : null}
      <input
        aria-label="shopper name"
        value={shopperInput}
        onChange={(event) => setShopperInput(event.currentTarget.value)}
      />
      <button
        type="button"
        {...handle(shopper, { onClick: Shopper.E.SignIn.from(() => ({ name: shopperInput })) })}
      >
        Sign in
      </button>
      <button type="button" {...handle(shopper, { onClick: Shopper.E.SignOut() })}>
        Sign out
      </button>
      <input
        aria-label="variant id"
        value={variantInput}
        onChange={(event) => setVariantInput(event.currentTarget.value)}
      />
      <button
        type="button"
        {...handle(cart, {
          onClick: Cart.E.Add.from(() => ({
            lineId: nextLineIdOf(lines),
            variantId: variantInput,
          })),
        })}
      >
        Add item
      </button>
      <input
        aria-label="line quantity"
        value={qtyInput}
        onChange={(event) => setQtyInput(event.currentTarget.value)}
      />
      <button
        type="button"
        {...handle(cart, {
          onClick: Cart.E.SetQuantity.from(() => {
            const parsed = Number(qtyInput);

            return firstLineId !== "" && Number.isFinite(parsed)
              ? { lineId: firstLineId, quantity: parsed }
              : null;
          }),
        })}
      >
        Set quantity
      </button>
      <button type="button" {...handle(cart, { onClick: Cart.E.ClearCart() })}>
        Clear cart
      </button>
      <button type="button" {...handle(flow, { onClick: CheckoutFlow.E.Begin() })}>
        Begin
      </button>
      <input
        aria-label="street line"
        value={addressInput}
        {...handle(flow, {
          onChange: {
            send: CheckoutFlow.E.AddressTyped.from((e) => ({ text: e.currentTarget.value })),
            also: (e) => setAddressInput(e.currentTarget.value),
          },
        })}
      />
      <button
        type="button"
        {...handle(flow, {
          onClick: CheckoutFlow.E.AddressEntered.from(() => ({ line1: addressInput })),
        })}
      >
        Use this address
      </button>
      <select
        aria-label="delivery method"
        value={methodInput}
        onChange={(event) => setMethodInput(event.currentTarget.value)}
      >
        <option value="express">express</option>
        <option value="standard">standard</option>
      </select>
      <button
        type="button"
        {...handle(flow, {
          onClick: CheckoutFlow.E.MethodChosen.from(() => ({ method: methodInput })),
        })}
      >
        Choose method
      </button>
      <input
        aria-label="delivery slot"
        value={slotInput}
        onChange={(event) => setSlotInput(event.currentTarget.value)}
      />
      <button
        type="button"
        {...handle(flow, { onClick: CheckoutFlow.E.SlotChosen.from(() => ({ slot: slotInput })) })}
      >
        Choose slot
      </button>
      <input
        aria-label="card payment method"
        value={cardIdInput}
        onChange={(event) => setCardIdInput(event.currentTarget.value)}
      />
      <button
        type="button"
        {...handle(flow, {
          onClick: CheckoutFlow.E.PayWith.from(() => ({ paymentMethodId: cardIdInput })),
        })}
      >
        Pay
      </button>
      <button
        type="button"
        {...handle(flow, {
          onClick: CheckoutFlow.E.PayByCard.from(() => ({
            intentId: "pi-main",
            paymentMethodId: cardIdInput,
          })),
        })}
      >
        Pay by card
      </button>
      <button
        type="button"
        {...handle(flow, {
          onClick: CheckoutFlow.E.ChallengeRequired.from(() => ({ intentId: "pi-main" })),
        })}
      >
        Require challenge
      </button>
      <button type="button" {...handle(flow, { onClick: CheckoutFlow.E.BankShown() })}>
        Bank shown
      </button>
      <button type="button" {...handle(flow, { onClick: CheckoutFlow.E.BankHelp() })}>
        Bank help
      </button>
      <button type="button" {...handle(flow, { onClick: CheckoutFlow.E.BankHelpClosed() })}>
        Close bank help
      </button>
      <button
        type="button"
        {...handle(flow, {
          onClick: CheckoutFlow.E.BankAnswered.from(() => ({ authId: "auth-1" })),
        })}
      >
        Bank answered
      </button>
      <button
        type="button"
        {...handle(flow, {
          onClick: CheckoutFlow.E.BankFailed.from(() => ({ code: "3ds_failed" })),
        })}
      >
        Bank failed
      </button>
      <button type="button" {...handle(flow, { onClick: CheckoutFlow.E.Back() })}>
        Back
      </button>
    </section>
  );
}

/**
 * Mounts the checkout page under one {@link FlowProvider}.
 *
 * **When to use**
 *
 * Top-level page wrapper in shop browser runs and examples.
 */
export function CheckoutPage<R, A extends App>({
  setup,
  startPayment,
}: {
  readonly setup: RuntimeSetup<R, A>;
  readonly startPayment: boolean;
}) {
  return (
    <FlowProvider setup={setup}>
      <CheckoutStep startPayment={startPayment} />
    </FlowProvider>
  );
}
