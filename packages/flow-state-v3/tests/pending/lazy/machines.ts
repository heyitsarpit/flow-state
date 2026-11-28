import { Context, Effect, Schema } from "effect";
import { definition, Flow, machine, transaction } from "../../../src/index.ts";

/**
 * A plan page: the tier a workspace is on, which other features read.
 */
export const Plan = definition({
  id: "Lazy/Plan",
  states: ["SHOWN"],
  events: { Set: { tier: Schema.String } },
  memory: { tier: Flow.initial(Schema.String, "free") },
});

/**
 * The plan page: a set tier is the tier.
 */
export const PlanMachine = machine(Plan, ({ S }) => ({
  default: S.SHOWN,
  on: { Set: { updateMemory: ({ event }) => ({ tier: event.tier }) } },
}));

/**
 * The same plan page built a second time, as a second copy of its module would build it: one id,
 * another machine.
 */
export const PlanCopy = machine(Plan, ({ S }) => ({
  default: S.SHOWN,
  on: { Set: { updateMemory: ({ event }) => ({ tier: event.tier }) } },
}));

/**
 * An invoice list, a feature of its own, showing the plan's tier.
 */
export const Invoices = definition({
  id: "Lazy/Invoices",
  states: ["SHOWN"],
  events: {},
  context: { tier: Flow.context(Plan.M.tier) },
});

/**
 * The invoice list: it only reads.
 */
export const InvoicesMachine = machine(Invoices, ({ S }) => ({ default: S.SHOWN }));

/**
 * A banner on every page, eager, showing the plan's tier.
 */
export const Banner = definition({
  id: "Lazy/Banner",
  states: ["SHOWN"],
  events: {},
  context: { tier: Flow.context(Plan.M.tier) },
});

/**
 * The banner: it only reads.
 */
export const BannerMachine = machine(Banner, ({ S }) => ({ default: S.SHOWN }));

/**
 * A notes page, a feature unrelated to the plan.
 */
export const Notes = definition({
  id: "Lazy/Notes",
  states: ["SHOWN"],
  events: { Write: { text: Schema.String } },
  memory: { text: Flow.initial(Schema.String, "") },
});

/**
 * The notes page: written text is the text.
 */
export const NotesMachine = machine(Notes, ({ S }) => ({
  default: S.SHOWN,
  on: { Write: { updateMemory: ({ event }) => ({ text: event.text }) } },
}));

/**
 * An eager editor that saves through the contract `Lazy/save`.
 */
export const Editor = definition({
  id: "Lazy/Editor",
  states: ["OPEN"],
  events: {},
  internalEvents: { Saved: {}, Unsure: Flow.uncertain({}) },
  operations: ({ E }) => ({
    save: transaction({
      id: "Lazy/save",
      input: { text: Schema.String },
      key: [],
      concurrency: "reject",
      services: [],
      commit: () => Effect.void,
    }).outcomes({
      success: E.Saved,
      failure: {},
      unknown: E.Unsure,
    }),
  }),
});

/**
 * The editor: it holds its save.
 */
export const EditorMachine = machine(Editor, ({ S }) => ({ default: S.OPEN }));

/**
 * A lazy invoice export, reading the plan, whose own contract is also named `Lazy/save` but takes
 * other input: adopting it collides with the editor's contract.
 */
export const Export = definition({
  id: "Lazy/Export",
  states: ["OPEN"],
  events: {},
  internalEvents: { Saved: {}, Unsure: Flow.uncertain({}) },
  context: { tier: Flow.context(Plan.M.tier) },
  operations: ({ E }) => ({
    save: transaction({
      id: "Lazy/save",
      input: { rows: Schema.Number },
      key: [],
      concurrency: "reject",
      services: [],
      commit: () => Effect.void,
    }).outcomes({
      success: E.Saved,
      failure: {},
      unknown: E.Unsure,
    }),
  }),
});

/**
 * The export: it holds its save.
 */
export const ExportMachine = machine(Export, ({ S }) => ({ default: S.OPEN }));

/**
 * A ticker on every page, eager: each tick is one publication, which a listener can hear.
 */
export const Ticker = definition({
  id: "Lazy/Ticker",
  states: ["ON"],
  events: { Tick: {} },
  memory: { ticks: Flow.initial(Schema.Number, 0) },
});

/**
 * The ticker: each tick counts.
 */
export const TickerMachine = machine(Ticker, ({ S }) => ({
  default: S.ON,
  on: { Tick: { updateMemory: ({ memory }) => ({ ticks: memory.ticks + 1 }) } },
}));

/**
 * A plan page kept across reloads, which an eager banner reads.
 */
export const SavedPlan = definition({
  id: "Lazy/SavedPlan",
  persist: true,
  states: ["SHOWN"],
  events: { Set: { tier: Schema.String } },
  memory: { tier: Flow.initial(Schema.String, "free") },
});

/**
 * The saved plan page: a set tier is the tier.
 */
export const SavedPlanMachine = machine(SavedPlan, ({ S }) => ({
  default: S.SHOWN,
  on: { Set: { updateMemory: ({ event }) => ({ tier: event.tier }) } },
}));

/**
 * A banner on every page, eager, showing the saved plan's tier.
 */
export const SavedBanner = definition({
  id: "Lazy/SavedBanner",
  states: ["SHOWN"],
  events: {},
  context: { tier: Flow.context(SavedPlan.M.tier) },
});

/**
 * The saved banner: it only reads.
 */
export const SavedBannerMachine = machine(SavedBanner, ({ S }) => ({ default: S.SHOWN }));

/**
 * The ledger's posting port: where a post goes.
 */
export class Poster extends Context.Service<
  Poster,
  { readonly post: (input: { readonly amount: number }) => Effect.Effect<void> }
>()("flow-state-v3/tests/pending/lazy/Poster") {}

/**
 * A ledger page kept across reloads, a lazy feature: its post is a write whose lost answer is
 * unknown, and it counts the unknown answers it is told.
 */
export const Ledger = definition({
  id: "Lazy/Ledger",
  persist: true,
  states: ["OPEN"],
  events: { Post: { amount: Schema.Number } },
  internalEvents: { Posted: {}, Unsure: Flow.uncertain({}) },
  memory: { unsure: Flow.initial(Schema.Number, 0) },
  operations: ({ E }) => ({
    post: transaction({
      id: "Lazy/post",
      input: { amount: Schema.Number },
      key: [],
      concurrency: "reject",
      services: [Poster],
      commit: (input) => Poster.use((poster) => poster.post(input)),
    }).outcomes({ success: E.Posted, failure: {}, unknown: E.Unsure }),
  }),
});

/**
 * The ledger: a post commits; an unknown answer is one more unsure.
 */
export const LedgerMachine = machine(Ledger, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Post: { actions: [O.post.commit(({ event }) => ({ amount: event.amount }))] },
    Unsure: { updateMemory: ({ memory }) => ({ unsure: memory.unsure + 1 }) },
  },
}));

/**
 * A lazy audit view reading the ledger, whose own contract is also named `Lazy/save` but takes
 * other input: adopting it collides with the editor's contract, with the ledger in its closure.
 */
export const Audit = definition({
  id: "Lazy/Audit",
  states: ["OPEN"],
  events: {},
  internalEvents: { Saved: {}, Unsure: Flow.uncertain({}) },
  context: { unsure: Flow.context(Ledger.M.unsure) },
  operations: ({ E }) => ({
    save: transaction({
      id: "Lazy/save",
      input: { rows: Schema.Number },
      key: [],
      concurrency: "reject",
      services: [],
      commit: () => Effect.void,
    }).outcomes({ success: E.Saved, failure: {}, unknown: E.Unsure }),
  }),
});

/**
 * The audit view: it holds its save.
 */
export const AuditMachine = machine(Audit, ({ S }) => ({ default: S.OPEN }));
