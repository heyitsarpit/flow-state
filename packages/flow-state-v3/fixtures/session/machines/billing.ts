import { Schema } from "effect";
import { actorRef, definition, Flow, machine } from "../../../src/index.ts";
import { updatePlan } from "../operations/writes.ts";
import { Org } from "./org.ts";

/**
 * An org's billing page, a feature loaded on demand: its plan as the billing service last
 * answered, how many times it has seen the org's name change, and how many answers it was unsure of.
 */
export const Billing = definition({
  id: "Workspace/Billing",
  persist: true,
  states: ["SHOWN", "CHANGING"],
  events: { ChangePlan: { plan: Schema.String } },
  internalEvents: {
    Changed: { plan: Schema.String },
    Refused: { reason: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
    OrgSeen: {},
  },
  memory: {
    org: Flow.input(Schema.String),
    plan: Flow.initial(Schema.String, "free"),
    notice: Flow.initial(Schema.String, ""),
    orgsSeen: Flow.initial(Schema.Number, 0),
    unsure: Flow.initial(Schema.Number, 0),
  },
  context: { orgName: Flow.context(Org.M.name) },
  operations: ({ E }) => ({
    updatePlan: updatePlan.outcomes({
      success: E.Changed.from((p) => ({ plan: p.plan })),
      failure: { PlanRefused: E.Refused.from((e) => ({ reason: e.reason })) },
      notSent: E.NotSent.from((e) => ({ why: e._tag })),
      unknown: E.Unsure,
    }),
  }),
});

/**
 * The billing page: a plan change is committed for its org; the answer sets the plan, a refusal
 * or a change never sent leaves it with a notice, and an unsure one asks the user to look again.
 * Each change of the org's name it reads is one more name seen.
 */
export const BillingMachine = machine(Billing, ({ S, E, O, C }) => ({
  default: S.SHOWN,
  onContext: [C.orgName.change({ event: E.OrgSeen })],
  on: {
    ChangePlan: {
      target: S.CHANGING,
      actions: [
        O.updatePlan.commit(({ memory, event }) => ({ org: memory.org, plan: event.plan })),
      ],
    },
    Changed: { target: S.SHOWN, updateMemory: ({ event }) => ({ plan: event.plan, notice: "" }) },
    Refused: { target: S.SHOWN, updateMemory: ({ event }) => ({ notice: event.reason }) },
    NotSent: { target: S.SHOWN, updateMemory: ({ event }) => ({ notice: event.why }) },
    Unsure: {
      target: S.SHOWN,
      updateMemory: ({ memory }) => ({ notice: "check your plan", unsure: memory.unsure + 1 }),
      actions: [O.updatePlan.cancel],
    },
    OrgSeen: { updateMemory: ({ memory }) => ({ orgsSeen: memory.orgsSeen + 1 }) },
  },
}));

/**
 * The billing page of the default organisation, as the billing feature's own module names it.
 */
export const acmeBilling = actorRef(BillingMachine, { org: "acme" });
