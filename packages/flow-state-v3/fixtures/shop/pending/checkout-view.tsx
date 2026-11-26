import type { RuntimeSetup } from "../../../src/index.ts";
import { FlowProvider, useActorByRef, useView } from "../../../src/react/index.ts";
import { mainFlow } from "../app.ts";
import { CheckoutFlow } from "../machines/checkout-flow.ts";

/**
 * The checkout's step, shown as its state, and Back: a stable handle from the ref, read through
 * the published snapshot, so a click shows only a finished turn.
 */
export function CheckoutStep() {
  const flow = useActorByRef(mainFlow, {});
  const step = useView(flow, (s) => s.state);
  const line1 = useView(flow, (s) => s.memory.line1);

  return (
    <section>
      <h2 data-step={step}>{step}</h2>
      <p>{line1}</p>
      <button type="button" onClick={() => flow.send(CheckoutFlow.E.Begin())}>
        Begin
      </button>
      <button
        type="button"
        onClick={() => flow.send(CheckoutFlow.E.AddressEntered({ line1: "1 Main St" }))}
      >
        Use this address
      </button>
      <button type="button" onClick={() => flow.send(CheckoutFlow.E.Back())}>
        Back
      </button>
    </section>
  );
}

/**
 * The checkout page as the shop mounts it: one Provider over the shop's setup.
 */
// FLOW_STATE_ALLOW_UNKNOWN: the page takes the app's own setup, whatever services it requires.
export function CheckoutPage({ setup }: { readonly setup: RuntimeSetup<unknown> }) {
  return (
    <FlowProvider setup={setup}>
      <CheckoutStep />
    </FlowProvider>
  );
}
