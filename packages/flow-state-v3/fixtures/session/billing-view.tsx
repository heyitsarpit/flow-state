import type { Actor } from "../../src/index.ts";
import { useActorByRef, useView } from "../../src/react/index.ts";
import { acmeBilling, Billing } from "./machines/billing.ts";

/**
 * The header's plan badge: it looks billing up without opening it, so the feature's code stays
 * unloaded and unadopted while only the badge is on screen.
 *
 * **When to use**
 *
 * In the workspace header, inside a FlowProvider whose app declares billing as a feature loaded
 * on demand.
 *
 * **Details**
 *
 * Before billing is opened the badge shows the plan and notice the page already holds for it, such
 * as the server's; with nothing held it shows no plan.
 */
export function PlanBadge() {
  const billing = useActorByRef(acmeBilling);

  return billing === null ? <span data-plan="none" /> : <PlanOf billing={billing} />;
}

function PlanOf({ billing }: { readonly billing: Actor<typeof Billing> }) {
  const plan = useView(billing, (s) => s.memory.plan);
  const notice = useView(billing, (s) => s.memory.notice);

  return (
    <span data-plan={plan} data-notice={notice}>
      {plan}
    </span>
  );
}

/**
 * The billing page: it holds billing while mounted, which opens the feature the first time, and
 * changes the plan.
 *
 * **When to use**
 *
 * As the workspace's billing route.
 */
export function BillingPage() {
  const billing = useActorByRef(acmeBilling, {});
  const plan = useView(billing, (s) => s.memory.plan);
  const notice = useView(billing, (s) => s.memory.notice);

  return (
    <section data-plan={plan} data-notice={notice}>
      <button type="button" onClick={() => billing.send(Billing.E.ChangePlan({ plan: "team" }))}>
        Move to the team plan
      </button>
    </section>
  );
}
