import { Option } from "effect";
import { memo, startTransition, StrictMode, Suspense, useEffect, useRef, useState } from "react";
import type { LocalActor } from "../../../src/index.ts";
import { useActor, useActorByRef, useView } from "../../../src/react/index.ts";
import { OrderLines, QuantityPicker } from "../line-stepper.tsx";
import { Stepper, StepperMachine } from "../machines/stepper.ts";
import { basket } from "../order-app.ts";

// React Suspense sentinel that stays pending until superseded or resolved explicitly by test control.
// oxlint-disable-next-line unicorn/no-thenable -- React Suspense requires a thenable to suspend rendering
const pendingGate: PromiseLike<never> = { then: () => pendingGate };

function Suspender({
  suspended,
  wakeable,
}: {
  readonly suspended: boolean;
  readonly wakeable: Option.Option<PromiseLike<void>>;
}) {
  if (suspended) {
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- React transition suspends until resolved or superseded
    throw Option.isSome(wakeable) ? wakeable.value : pendingGate;
  }

  return null;
}

function Nudge({
  stepper,
  max,
}: {
  readonly stepper: LocalActor<typeof Stepper>;
  readonly max: number;
}) {
  useEffect(() => {
    if (max === 1) {
      stepper.send(Stepper.E.Press({ direction: 1, size: "step" }));
    }
  }, [stepper, max]);

  return null;
}

/**
 * Captures pre-attach snapshot values shown during the very first render before layout commit
 * (`React O2`).
 *
 * **When to use**
 *
 * In Story `render` steps checking pre-attach render props and Schema defaults.
 */
export function PreAttachPicker({
  stock,
  onRenderRead,
}: {
  readonly stock: Option.Option<number>;
  readonly onRenderRead: (seen: {
    readonly value: Option.Option<number>;
    readonly max: Option.Option<number>;
    readonly min: Option.Option<number>;
    readonly step: Option.Option<number>;
  }) => void;
}) {
  const max = Option.getOrNull(stock);
  const stepper = useActor(StepperMachine, { props: { value: 1, max } });
  const props = useView(stepper, (s) => s.props);

  onRenderRead({
    value: Option.fromNullishOr(props.value),
    max: Option.fromNullishOr(props.max),
    min: Option.fromNullishOr(props.min),
    step: Option.fromNullishOr(props.step),
  });

  return <span data-max={props.max === null ? "none" : String(props.max)} />;
}

/**
 * Mounts {@link QuantityPicker} inside React `StrictMode` so Story renders prove one stepper is
 * created with zero spurious `PropsChanged` at mount (`React O2, O3`).
 *
 * **When to use**
 *
 * In Story `render` steps verifying `StrictMode` attach idempotence.
 */
export function StrictQuantityPicker({ stock }: { readonly stock: Option.Option<number> }) {
  return (
    <StrictMode>
      <QuantityPicker stock={stock} />
    </StrictMode>
  );
}

/**
 * Mounts a local stepper whose child passive effect presses `+` in the same commit that lowers
 * `max` to `1`, proving layout `PropsChanged` runs before passive `useEffect` sends (`React O2`).
 *
 * **When to use**
 *
 * In Story `render` steps proving props layout effects overtake passive child sends.
 */
export function NudgeStepper({ max }: { readonly max: number }) {
  const stepper = useActor(StepperMachine, { props: { value: 1, max } });
  const maxShown = useView(stepper, (s) => s.props.max);

  return (
    <div data-max={String(maxShown)}>
      <Nudge stepper={stepper} max={max} />
    </div>
  );
}

/**
 * Mounts {@link QuantityPicker} beside a suspendable sibling under `Suspense` so `{ transition: true }`
 * renders are discarded while suspended, and queue once when resumed or superseded (`React O2`).
 *
 * **When to use**
 *
 * In Story `render` steps exercising discarded and committed transition renders.
 */
export function TransitionPicker({
  stock,
  suspended,
  wakeable = Option.none(),
}: {
  readonly stock: number;
  readonly suspended: boolean;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- test gate helper omits wakeable when remaining suspended
  readonly wakeable?: Option.Option<PromiseLike<void>>;
}) {
  return (
    <Suspense fallback={<span data-picker="suspended" />}>
      <QuantityPicker stock={Option.some(stock)} />
      <Suspender suspended={suspended} wakeable={wakeable} />
    </Suspense>
  );
}

/**
 * Test control gate passed to {@link ResumableTransitionPicker} so one `Story.render` step suspends
 * a `startTransition` render and a later step resolves the same promise to resume it.
 */
export type TransitionGate = {
  readonly isDone: () => boolean;
  readonly wakeable: PromiseLike<void>;
  readonly resume: () => Promise<void>;
};

const StableTransitionBody = memo(function StableTransitionBody({
  suspendNow,
  gate,
}: {
  readonly suspendNow: boolean;
  readonly gate: TransitionGate;
}) {
  const [target, setTarget] = useState({ stock: 3, suspended: false });

  useEffect(() => {
    if (suspendNow) {
      startTransition(() => {
        setTarget({ stock: 1, suspended: true });
      });
    }
  }, [suspendNow]);

  return (
    <Suspense fallback={<span data-picker="suspended" />}>
      <QuantityPicker stock={Option.some(target.stock)} />
      {target.suspended && !gate.isDone() ? (
        <Suspender suspended={true} wakeable={Option.some(gate.wakeable)} />
      ) : null}
    </Suspense>
  );
});

/**
 * Mounts {@link QuantityPicker} inside a memoized transition boundary so `phase: "suspend"` parks
 * on `gate.wakeable` with zero queued props, and `phase: "resume"` resolves that same promise to
 * commit `stock: 1` without triggering an urgent re-render (`React O2`).
 *
 * **When to use**
 *
 * In Story `render` steps verifying suspended transition resumption (`propsChanged` queued once on resume).
 */
export function ResumableTransitionPicker({
  phase,
  gate,
}: {
  readonly phase: "mount" | "suspend" | "resume";
  readonly gate: TransitionGate;
}) {
  useEffect(() => {
    if (phase === "resume") {
      void gate.resume();
    }
  }, [phase, gate]);

  return <StableTransitionBody suspendNow={phase !== "mount"} gate={gate} />;
}

/**
 * Mounts a stepper whose optional `max` ceiling is passed or omitted (`null` = unset to default)
 * across successive `render` steps.
 *
 * **When to use**
 *
 * In Story `render` steps checking omitted props revert to Schema defaults.
 */
export function DefaultPropsStepper({ max }: { readonly max: Option.Option<number> }) {
  const props = Option.isSome(max) ? { value: 1, max: max.value } : { value: 1 };
  const stepper = useActor(StepperMachine, { props });
  const bound = useView(stepper, (s) => s.props.max);

  return <span data-bound={bound === null ? "none" : String(bound)} />;
}

/**
 * Mounts {@link OrderLines} and clicks `"more tea"` via DOM `"pointerdown"`/`"pointerup"` when
 * `stepUp` increments, proving `OrderLine`'s real `useOnEmit` relays `Change` to `basket` as
 * `Quantity` (`React O2, O3`).
 *
 * **When to use**
 *
 * In Story `render` steps verifying `OrderLines` relay end-to-end.
 */
export function OrderLinesRelayHarness({
  stepUp,
  onRelayed,
}: {
  readonly stepUp: number;
  readonly onRelayed: (linesAttr: string, quantity: number) => void;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const form = useActorByRef(basket, {});

  const qty = useView(
    form,
    (s) => s.memory.lines.find((line) => line.product === "tea")?.quantity ?? -1,
  );

  useEffect(() => {
    if (stepUp > 0) {
      const btn = boxRef.current?.querySelector('button[aria-label="more tea"]');

      if (btn !== null && btn !== undefined) {
        const win = btn.ownerDocument.defaultView;

        if (win !== null) {
          btn.dispatchEvent(new win.Event("pointerdown", { bubbles: true, cancelable: true }));
          btn.dispatchEvent(new win.Event("pointerup", { bubbles: true, cancelable: true }));
        }
      }
    }
  }, [stepUp]);

  useEffect(() => {
    const linesAttr =
      boxRef.current?.querySelector("ul[data-lines]")?.getAttribute("data-lines") ?? "";

    onRelayed(linesAttr, qty);
  }, [qty, onRelayed]);

  return (
    <div ref={boxRef}>
      <OrderLines />
    </div>
  );
}
