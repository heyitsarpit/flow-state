import { Option } from "effect";
import { useCallback, useState } from "react";
import type { Actor } from "../../../src/index.ts";
import { useActor, useActorByRef, useOnEmit, useView } from "../../../src/react/index.ts";
import { OrderForm } from "../machines/order-form.ts";
import { Stepper, StepperMachine } from "../machines/stepper.ts";
import { atBound } from "../machines/stepping.ts";
import { basket } from "../order-app.ts";

/**
 * A quantity picker whose quantity is the component's own React state: the stepper gets it and
 * the stock as props on every render, and its `Change` moves the state.
 *
 * **When to use**
 *
 * On a product page, where the quantity lives in the page until the shopper adds to the cart.
 *
 * **Details**
 *
 * The first frame already shows both props. Leaving `max` out of the props returns it to its
 * default, so a product with no known stock steps without a ceiling.
 */
export function QuantityPicker({ stock }: { readonly stock: Option.Option<number> }) {
  const [qty, setQty] = useState(1);
  const max = Option.getOrNull(stock);

  const stepper = useActor(StepperMachine, {
    props: max === null ? { value: qty, min: 1 } : { value: qty, min: 1, max },
  });

  useOnEmit(stepper, {
    Change: ({ by }) =>
      setQty((q) => Math.min(Math.max(q + by, 1), max ?? Number.MAX_SAFE_INTEGER)),
  });

  const shownValue = useView(stepper, (s) => s.props.value);
  const shownMax = useView(stepper, (s) => s.props.max);
  const atMax = useView(stepper, (s) => atBound(s.props, s.props.value, 1, "step"));

  return (
    <div
      data-qty={qty}
      data-value={shownValue === null ? "none" : String(shownValue)}
      data-max={shownMax === null ? "none" : String(shownMax)}
    >
      <output>{qty}</output>
      <button
        type="button"
        aria-label="more"
        disabled={atMax}
        onPointerDown={() => stepper.send(Stepper.E.Press({ direction: 1, size: "step" }))}
        onPointerUp={() => stepper.send(Stepper.E.Release())}
      >
        +
      </button>
    </div>
  );
}

/**
 * One order line's stepper: the form's quantity and the line's stock as props, each `Change`
 * relayed to the form as `Quantity`, since a machine does not hear another's emits.
 *
 * **When to use**
 *
 * Rendered once per line by {@link OrderLines}.
 */
export function OrderLine({
  form,
  product,
  quantity,
  left,
}: {
  readonly form: Actor<typeof OrderForm>;
  readonly product: string;
  readonly quantity: number;
  readonly left: Option.Option<number>;
}) {
  const max = Option.getOrNull(left);
  const stepper = useActor(StepperMachine, { props: { value: quantity, min: 0, max } });

  const relay = useCallback(
    (by: number) => form.send(OrderForm.E.Quantity({ product, by })),
    [form, product],
  );

  useOnEmit(stepper, { Change: ({ by }) => relay(by) });

  const shown = useView(stepper, (s) => s.props.value);

  return (
    <li data-product={product} data-shown={String(shown)}>
      <button
        type="button"
        aria-label={`more ${product}`}
        onPointerDown={() => stepper.send(Stepper.E.Press({ direction: 1, size: "step" }))}
        onPointerUp={() => stepper.send(Stepper.E.Release())}
      >
        +
      </button>
    </li>
  );
}

/**
 * The order form's lines, each with its own stepper, over the shared, saved form.
 *
 * **When to use**
 *
 * Inside a FlowProvider whose app holds the order form and the stepper.
 */
export function OrderLines() {
  const form = useActorByRef(basket, {});
  const lines = useView(form, (s) => s.memory.lines);
  const left = useView(form, (s) => s.memory.left);

  return (
    <ul data-lines={lines.map((l) => `${l.product}:${String(l.quantity)}`).join(",")}>
      {lines.map((line) => (
        <OrderLine
          key={line.product}
          form={form}
          product={line.product}
          quantity={line.quantity}
          left={Option.fromUndefinedOr(left[line.product])}
        />
      ))}
    </ul>
  );
}
