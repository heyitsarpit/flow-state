import { Option } from "effect";
import { Suspense, useEffect } from "react";
import type { LocalActor } from "../../../src/index.ts";
import { useActor, useView } from "../../../src/react/index.ts";
import { QuantityPicker } from "../line-stepper.tsx";
import { Stepper, StepperMachine } from "../machines/stepper.ts";

// React Suspense sentinel that stays pending until the subsequent urgent render overtakes the transition.
// oxlint-disable-next-line unicorn/no-thenable -- React Suspense requires a thenable to suspend rendering
const pendingGate: PromiseLike<never> = { then: () => pendingGate };

function Suspender({ suspended }: { readonly suspended: boolean }) {
  if (suspended) {
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- React transition suspends cleanly until superseded by an urgent render
    throw pendingGate;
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
 * renders are discarded without queuing `PropsChanged` (`React O2`).
 *
 * **When to use**
 *
 * In Story `render` steps exercising discarded transition renders versus urgent commits.
 */
export function TransitionPicker({
  stock,
  suspended,
}: {
  readonly stock: number;
  readonly suspended: boolean;
}) {
  return (
    <Suspense fallback={<span data-picker="suspended" />}>
      <QuantityPicker stock={Option.some(stock)} />
      <Suspender suspended={suspended} />
    </Suspense>
  );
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
