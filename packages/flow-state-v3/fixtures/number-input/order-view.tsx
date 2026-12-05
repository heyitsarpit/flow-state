import { Option, Predicate } from "effect";
import { useEffect, useState } from "react";
import type { Actor, App, RuntimeSetup } from "../../src/index.ts";
import { FlowProvider, handle, useActor, useActorByRef, useView } from "../../src/react/index.ts";
import { rowStatus } from "../services/shared/row-status.ts";
import { OrderForm } from "./machines/order-form.ts";
import { Stepper, StepperMachine } from "./machines/stepper.ts";
import { atBound } from "./machines/stepping.ts";
import { basket } from "./order-app.ts";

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
      <input
        type="text"
        aria-label={`quantity ${product}`}
        value={draft ?? String(quantity)}
        {...handle(stepper, {
          onFocus: { also: () => setDraft(String(quantity)) },
          onChange: {
            send: Stepper.E.Typed.from((e) => ({ text: e.currentTarget.value })),
            also: (e) => setDraft(e.currentTarget.value),
          },
          onBlur: {
            send: Stepper.E.Blur.from((e) => ({
              text: e.currentTarget instanceof HTMLInputElement ? e.currentTarget.value : "",
            })),
            also: () => setDraft(null),
          },
          onWheel: Stepper.E.Wheel.from((e) => ({ direction: e.deltaY < 0 ? 1 : -1 })),
          onKeyDown: Stepper.E.Key.from((e) =>
            e.key === "Home" || e.key === "End" ? { key: e.key } : null,
          ),
        })}
      />
      <output>{quantity}</output>
      <span data-stock={product}>{max === null ? "" : String(max)}</span>
      <button
        type="button"
        disabled={disabled || atMax}
        aria-label={`more ${product}`}
        {...handle(stepper, {
          onPointerDown: Stepper.E.Press.from((e) => ({
            direction: 1,
            size: e.shiftKey ? "large" : "step",
          })),
          onPointerUp: Stepper.E.Release(),
          onPointerCancel: Stepper.E.Cancel(),
          onPointerLeave: Stepper.E.Cancel(),
        })}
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

  // The stepper's Change emits relay to the order: a callback, so the player knows this view sends
  // Quantity.
  const handleQuantity = handle.callback(
    form,
    (product: string, by: number) => OrderForm.E.Quantity({ product, by }),
    { sends: [OrderForm.E.Quantity], name: "onChange" },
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
      {...handle(
        form,
        {
          onSubmit: OrderForm.E.Add.from((e) => {
            const product = new FormData(e.currentTarget).get("product");

            return Predicate.isString(product) && product !== "" ? { product } : null;
          }),
        },
        { onSubmit: (e) => e.preventDefault() },
      )}
    >
      <input name="product" aria-label="product" />
      <button type="submit">Add</button>
      <button type="button" {...handle(form, { onClick: OrderForm.E.Recheck() })}>
        Recheck
      </button>
      <button type="button" {...handle(form, { onClick: OrderForm.E.Save() })}>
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
