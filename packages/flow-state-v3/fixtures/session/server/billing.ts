import { Exit, Schema } from "effect";
import { Fake } from "../../../src/host/testing/index.ts";
import { NoAnswer, Plan, PlanRefused } from "../services.ts";

const BillingTruth = Schema.Struct({
  plans: Schema.Record(Schema.String, Schema.String),
  offered: Schema.Array(Schema.String),
});

type Truth = typeof BillingTruth.Type;

/**
 * The billing server's truth: each org's plan and the plans on offer. A change to a plan not on
 * offer is refused.
 */
export const BillingServer = Fake.server("Billing", {
  truth: BillingTruth,
  initial: { plans: { acme: "free" }, offered: ["free", "team", "enterprise"] },
  endpoints: {
    updatePlan: Fake.call({
      idempotencyKey: "key",
      request: { org: Schema.String, plan: Schema.String, key: Schema.String },
      success: Plan,
      failure: PlanRefused,
      handle: (truth: Truth, { org, plan }) =>
        truth.offered.includes(plan)
          ? {
              truth: { ...truth, plans: { ...truth.plans, [org]: plan } },
              exit: Exit.succeed({ org, plan }),
            }
          : { truth, exit: Exit.fail(new PlanRefused({ reason: `${plan} is not offered` })) },
    }),
  },
  controls: {},
  lost: () => new NoAnswer(),
});
