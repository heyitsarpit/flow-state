import { Option, Predicate } from "effect";
import { useCallback, useEffect, useState } from "react";
import type { Actor, App, RuntimeSetup } from "../../../src/index.ts";
import { FlowProvider, useActor, useActorByRef, useView } from "../../../src/react/index.ts";
import { rowStatus } from "../../shared/pending/row-status.ts";
import { OrderForm } from "../machines/order-form.ts";
import { Stepper, StepperMachine } from "../machines/stepper.ts";
import { atBound } from "../machines/stepping.ts";
import { basket } from "../order-app.ts";

/**
 * Renders one product line's numeric stepper and synchronizes quantity changes via {@link onChange}.
 *
 * **When to use**
 *
 * Rendered once per line item inside {@link OrderSteppers}, holding only the local stepper actor so
 * {@link OrderEditor} alone governs the shared form's `use` count.
 *
 * **Details**
 *
 * Passes the form's committed `quantity`, stock `left` ceiling, `step`, and `disabled` flags as
 * props, relays emitted `Change` deltas through `onChange`, and tracks local draft input while
 * focused so external step updates never show stale text.
 */
export function LineStepper({
  product,
  quantity,
  left,
  step,
  disabled,
  onChange,
}: {
  readonly product: string;
  readonly quantity: number;
  readonly left: Option.Option<number>;
  readonly step: number;
  readonly disabled: boolean;
  readonly onChange: (product: string, by: number) => void;
}) {
  const stepper = useActor(StepperMachine);
  const [draft, setDraft] = useState<string | null>(null);

  const max = Option.getOrNull(left);

  useEffect(() => {
    stepper.setProps({ value: quantity, min: 0, max, step, disabled, wheel: true });
  }, [stepper, quantity, max, step, disabled]);

  useEffect(
    () =>
      stepper.onEmit({
        Change: ({ by }) => onChange(product, by),
      }),
    [stepper, product, onChange],
  );

  const stepperState = useView(stepper, (s) => s.state);
  const atMin = useView(stepper, (s) => atBound(s.props, s.props.value, -1, "step"));
  const atMax = useView(stepper, (s) => atBound(s.props, s.props.value, 1, "step"));
  const stepperIssues = useView(stepper, (s) => s.issues.map((i) => i.code).join(","));
  const cancelHold = () => stepper.send(Stepper.E.Cancel());

  return (
    <li
      data-product={product}
      data-stepper-state={stepperState}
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

function OrderStepperRows({
  form,
  step,
  disabled,
}: {
  readonly form: Actor<typeof OrderForm>;
  readonly step: number;
  readonly disabled: boolean;
}) {
  const lines = useView(form, (s) => s.memory.lines);
  const left = useView(form, (s) => s.memory.left);
  const handleQuantity = useCallback(
    (product: string, by: number) => form.send(OrderForm.E.Quantity({ product, by })),
    [form],
  );

  return (
    <ul data-steppers="mounted">
      {lines.map((line) => (
        <LineStepper
          key={line.product}
          product={line.product}
          quantity={line.quantity}
          left={Option.fromUndefinedOr(left[line.product])}
          step={step}
          disabled={disabled}
          onChange={handleQuantity}
        />
      ))}
    </ul>
  );
}

/**
 * Looks up the order form without ensuring it so hiding {@link OrderEditor} drops its last `use`.
 *
 * **When to use**
 *
 * Rendered beside {@link OrderEditor} inside {@link OrderPage}.
 */
export function OrderSteppers({
  step,
  disabled,
}: {
  readonly step: number;
  readonly disabled: boolean;
}) {
  const form = useActorByRef(basket);

  if (form === null) return <ul data-steppers="absent" />;

  return <OrderStepperRows form={form} step={step} disabled={disabled} />;
}

/**
 * Renders the persisted order form, live product stock ceilings, write status, and save controls.
 *
 * **When to use**
 *
 * Mount inside {@link FlowProvider} with the `orderApp` setup.
 *
 * **Details**
 *
 * Reads order lines and stock readings through {@link useView}, inspects `saveOrder` write-lane
 * progress through `OrderForm.O.saveOrder.get`, and allows unmounting independently of
 * {@link OrderSteppers} while saves are held.
 */
export function OrderEditor() {
  const form = useActorByRef(basket, {});
  const lines = useView(form, (s) => s.memory.lines);
  const left = useView(form, (s) => s.memory.left);
  const saveStatus = useView(form, (s) =>
    rowStatus(OrderForm.O.saveOrder.get(s.operations, { order: s.memory.order })),
  );
  const issues = useView(form, (s) => s.issues.map((i) => i.code).join(","));
  const linesSummary = lines.map((l) => `${l.product}:${String(l.quantity)}`).join(",");
  const leftSummary = lines
    .map((l) => `${l.product}:${left[l.product] === undefined ? "" : String(left[l.product])}`)
    .join(",");

  return (
    <form
      data-save={saveStatus}
      data-issues={issues}
      data-lines={linesSummary}
      data-left={leftSummary}
      onSubmit={(event) => {
        event.preventDefault();
        const product = new FormData(event.currentTarget).get("product");
        if (Predicate.isString(product) && product !== "") form.send(OrderForm.E.Add({ product }));
      }}
    >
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
 * Mounts the order form and steppers as sibling subtrees under one {@link FlowProvider} so either
 * subtree can unmount independently for lifecycle transitions cleanly.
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
      {showForm ? <OrderEditor /> : null}
      {showSteppers ? <OrderSteppers step={1} disabled={false} /> : null}
    </FlowProvider>
  );
}
