import type { RuntimeSetup } from "../../../src/index.ts";
import {
  FlowProvider,
  useActor,
  useActorByRef,
  useOnEmit,
  useView,
} from "../../../src/react/index.ts";
import { OrderForm } from "../machines/order-form.ts";
import { Stepper, StepperMachine } from "../machines/stepper.ts";
import { basket } from "../order-app.ts";

/**
 * One line's stepper: a local actor the line makes, its value and ceiling passed as props every
 * render, and each change it asks for relayed to the form as `Quantity`, since a machine does not
 * hear another's emits.
 */
export function LineStepper({
  product,
  quantity,
  left,
}: {
  readonly product: string;
  readonly quantity: number;
  readonly left: number | undefined;
}) {
  const form = useActorByRef(basket, {});
  const stepper = useActor(StepperMachine, { props: { value: quantity, min: 0, max: left ?? 0 } });
  useOnEmit(stepper, {
    Change: ({ by }) => form.send(OrderForm.E.Quantity({ product, by })),
  });
  const atMax = useView(
    stepper,
    (s) => s.props.value !== null && s.props.value >= (s.props.max ?? 0),
  );

  return (
    <li data-product={product}>
      <span>{product}</span>
      <button
        type="button"
        aria-label={`fewer ${product}`}
        onPointerDown={() => stepper.send(Stepper.E.Press({ direction: -1, size: "step" }))}
        onPointerUp={() => stepper.send(Stepper.E.Release())}
      >
        −
      </button>
      <output>{quantity}</output>
      <button
        type="button"
        aria-label={`more ${product}`}
        disabled={atMax}
        onPointerDown={() => stepper.send(Stepper.E.Press({ direction: 1, size: "step" }))}
        onPointerUp={() => stepper.send(Stepper.E.Release())}
      >
        +
      </button>
    </li>
  );
}

/**
 * The order form: a stepper per line, its ceiling the line's stock as the form last read it, an
 * add field, and Save; Recheck when the page comes back into view.
 */
export function OrderEditor() {
  const form = useActorByRef(basket, {});
  const lines = useView(form, (s) => s.memory.lines);
  const left = useView(form, (s) => s.memory.left);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const product = new FormData(event.currentTarget).get("product");
        if (typeof product === "string" && product !== "") form.send(OrderForm.E.Add({ product }));
      }}
    >
      <ul>
        {lines.map((line) => (
          <LineStepper
            key={line.product}
            product={line.product}
            quantity={line.quantity}
            left={left[line.product]}
          />
        ))}
      </ul>
      <input name="product" aria-label="product" />
      <button type="submit">Add</button>
      <button type="button" onClick={() => form.send(OrderForm.E.Save())}>
        Save
      </button>
    </form>
  );
}

/**
 * The order page as an app mounts it: one Provider over the app's setup, which constructs and owns
 * the Runtime.
 */
// FLOW_STATE_ALLOW_UNKNOWN: the page takes the app's own setup, whatever services it requires.
export function OrderPage({ setup }: { readonly setup: RuntimeSetup<unknown> }) {
  return (
    <FlowProvider setup={setup}>
      <OrderEditor />
    </FlowProvider>
  );
}
