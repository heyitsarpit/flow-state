import { Option, Predicate } from "effect";
import { useEffect, useState } from "react";
import type { App, RuntimeSetup } from "../../../src/index.ts";
import { FlowProvider, useActor, useActorByRef, useView } from "../../../src/react/index.ts";
import { OrderForm } from "../machines/order-form.ts";
import { Stepper, StepperMachine } from "../machines/stepper.ts";
import { atBound } from "../machines/stepping.ts";
import { basket } from "../order-app.ts";

const rowStatus = (
  row: Option.Option<{
    readonly pending: boolean;
    readonly uncertain: boolean;
    readonly waiting: boolean;
  }>,
) =>
  Option.match(row, {
    onNone: () => "Idle",
    onSome: (r) =>
      r.pending ? "Pending" : r.uncertain ? "Uncertain" : r.waiting ? "Waiting" : "Done",
  });

/**
 * Renders one product line's numeric stepper and synchronizes quantity changes back to the order form.
 *
 * **When to use**
 *
 * Rendered once per line item inside {@link OrderEditor}.
 *
 * **Details**
 *
 * Passes the parent form's committed `quantity`, stock `left` ceiling, `step`, and `disabled` flags
 * as props, relays emitted `Change` deltas to {@link OrderForm}, and tracks local draft input while
 * focused so external step updates never show stale text.
 */
export function LineStepper({
  product,
  quantity,
  left,
  step,
  disabled,
}: {
  readonly product: string;
  readonly quantity: number;
  readonly left: Option.Option<number>;
  readonly step: number;
  readonly disabled: boolean;
}) {
  const form = useActorByRef(basket, {});
  const stepper = useActor(StepperMachine);
  const [draft, setDraft] = useState<string | null>(null);

  const max = Option.getOrNull(left);

  useEffect(() => {
    stepper.setProps({ value: quantity, min: 0, max, step, disabled, wheel: true });
  }, [stepper, quantity, max, step, disabled]);

  useEffect(
    () =>
      stepper.onEmit({
        Change: ({ by }) => form.send(OrderForm.E.Quantity({ product, by })),
      }),
    [stepper, form, product],
  );

  const atMin = useView(stepper, (s) => atBound(s.props, s.props.value, -1, "step"));
  const atMax = useView(stepper, (s) => atBound(s.props, s.props.value, 1, "step"));
  const stepperIssues = useView(stepper, (s) => s.issues.map((i) => i.code).join(","));
  const cancelHold = () => stepper.send(Stepper.E.Cancel());

  return (
    <li
      data-product={product}
      data-left={max === null ? "unknown" : String(max)}
      data-stepper-issues={stepperIssues}
    >
      <span>{product}</span>
      <button
        type="button"
        disabled={disabled || atMin}
        aria-label={`fewer ${product}`}
        onPointerDown={(event) =>
          stepper.send(Stepper.E.Press({ direction: -1, size: event.shiftKey ? "large" : "step" }))
        }
        onPointerUp={() => stepper.send(Stepper.E.Release())}
        onPointerCancel={cancelHold}
        onPointerLeave={cancelHold}
      >
        −
      </button>
      <input
        type="text"
        aria-label={`quantity ${product}`}
        value={draft ?? String(quantity)}
        onFocus={() => setDraft(String(quantity))}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          stepper.send(Stepper.E.Typed({ text: event.currentTarget.value }));
        }}
        onBlur={(event) => {
          stepper.send(Stepper.E.Blur({ text: event.currentTarget.value }));
          setDraft(null);
        }}
        onWheel={(event) => stepper.send(Stepper.E.Wheel({ direction: event.deltaY < 0 ? 1 : -1 }))}
        onKeyDown={(event) => {
          if (event.key === "Home" || event.key === "End")
            stepper.send(Stepper.E.Key({ key: event.key }));
        }}
      />
      <output>{quantity}</output>
      <span data-stock={product}>{max === null ? "" : String(max)}</span>
      <button
        type="button"
        disabled={disabled || atMax}
        aria-label={`more ${product}`}
        onPointerDown={(event) =>
          stepper.send(Stepper.E.Press({ direction: 1, size: event.shiftKey ? "large" : "step" }))
        }
        onPointerUp={() => stepper.send(Stepper.E.Release())}
        onPointerCancel={cancelHold}
        onPointerLeave={cancelHold}
      >
        +
      </button>
    </li>
  );
}

/**
 * Renders the persisted order form, live product stock ceilings, write status, and line steppers.
 *
 * **When to use**
 *
 * Mount inside {@link FlowProvider} with the `orderApp` setup.
 *
 * **Details**
 *
 * Reads order lines and stock readings through {@link useView}, inspects `saveOrder` write-lane
 * progress through `OrderForm.O.saveOrder.get`, and allows toggling steppers while saves are held.
 */
export function OrderEditor({
  showSteppers,
  step,
  disabled,
}: {
  readonly showSteppers: boolean;
  readonly step: number;
  readonly disabled: boolean;
}) {
  const form = useActorByRef(basket, {});
  const lines = useView(form, (s) => s.memory.lines);
  const left = useView(form, (s) => s.memory.left);
  const saveStatus = useView(form, (s) =>
    rowStatus(OrderForm.O.saveOrder.get(s.operations, { order: s.memory.order })),
  );
  const issues = useView(form, (s) => s.issues.map((i) => i.code).join(","));

  return (
    <form
      data-save={saveStatus}
      data-issues={issues}
      onSubmit={(event) => {
        event.preventDefault();
        const product = new FormData(event.currentTarget).get("product");
        if (Predicate.isString(product) && product !== "") form.send(OrderForm.E.Add({ product }));
      }}
    >
      {showSteppers && (
        <ul>
          {lines.map((line) => (
            <LineStepper
              key={line.product}
              product={line.product}
              quantity={line.quantity}
              left={Option.fromUndefinedOr(left[line.product])}
              step={step}
              disabled={disabled}
            />
          ))}
        </ul>
      )}
      <input name="product" aria-label="product" />
      <button type="submit">Add</button>
      <button type="button" onClick={() => form.send(OrderForm.E.Recheck())}>
        Recheck
      </button>
      <button type="button" onClick={() => form.send(OrderForm.E.Save())}>
        Save
      </button>
    </form>
  );
}

/**
 * Mounts the order form page under one {@link FlowProvider} so toggling visibility exercises form
 * and stepper lifecycle transitions cleanly.
 *
 * **When to use**
 *
 * Top-level page wrapper in number-input browser tests and demos.
 */
export function OrderPage<R, A extends App>({
  setup,
  showForm,
  showSteppers,
}: {
  readonly setup: RuntimeSetup<R, A>;
  readonly showForm: boolean;
  readonly showSteppers: boolean;
}) {
  return (
    <FlowProvider setup={setup}>
      {showForm ? <OrderEditor showSteppers={showSteppers} step={1} disabled={false} /> : null}
    </FlowProvider>
  );
}
