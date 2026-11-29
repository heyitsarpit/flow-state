/* oxlint-disable lint-bomb/no-nullish-function-contracts -- a `.from` map returns null to send nothing (Presentation R2) */
import { useState } from "react";
import { handle, useActor, useActorByRef } from "../../src/react/index.ts";
import { basket } from "./order-app.ts";
import { OrderForm } from "./machines/order-form.ts";
import { Stepper, StepperMachine } from "./machines/stepper.ts";

// The order's stepper, written with the bridge (Presentation O8 cases 3 to 5).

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
            send: Stepper.E.Typed.from((e) => ({ text: e.currentTarget.value })),
            also: (e) => setDraft(e.currentTarget.value),
          },
          onKeyDown: Stepper.E.Key.from((e) =>
            e.key === "Home" || e.key === "End" ? { key: e.key } : null,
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
