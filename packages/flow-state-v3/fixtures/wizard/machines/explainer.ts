import { Schema } from "effect";
import { actorRef, definition, Flow, machine } from "../../../src/index.ts";

/**
 * The cover explainer a quote opens on demand: which page of its topic the reader is on, kept
 * across reloads.
 */
export const Explainer = definition({
  id: "Wizard/Explainer",
  persist: true,
  states: ["READING", "DONE"],
  events: { Next: {}, Close: {} },
  memory: { topic: Flow.input(Schema.String), page: Flow.initial(Schema.Number, 0) },
});

/**
 * The explainer: each Next turns a page; Close finishes it.
 */
export const ExplainerMachine = machine(Explainer, ({ S }) => ({
  default: S.READING,
  states: {
    READING: {
      on: {
        Next: { updateMemory: ({ memory }) => ({ page: memory.page + 1 }) },
        Close: S.DONE,
      },
    },
    DONE: {},
  },
}));

/**
 * The explainer of the cover a quote offers, as the explainer feature's own module names it.
 */
export const coverExplainer = actorRef(ExplainerMachine, { topic: "cover" });
