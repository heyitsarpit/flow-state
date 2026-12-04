import { Effect, Layer, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "flow-state";
import { deposit } from "../../bank/parts/api.ts";
import { BankLive, Declined } from "../../bank/parts/api.ts";
import { AccountApi, AccountLive } from "./account.ts";

// [!region lane-latest]
export const saveSettings = transaction({
  id: "Cards/saveSettings",
  input: { account: Schema.String, theme: Schema.String },
  key: ["account"],
  concurrency: "latest",
  services: [AccountApi],
  commit: (input) =>
    AccountApi.use((api) => api.saveSettings({ theme: input.theme })).pipe(
      Effect.flatMap((done) => Outcome.success(done)),
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});
// [!endregion lane-latest]

// [!region lane-serialize]
export const transfer = transaction({
  id: "Cards/transfer",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "serialize",
  services: [AccountApi],
  commit: (input) =>
    AccountApi.use((api) => api.transfer({ cents: input.cents })).pipe(
      Effect.flatMap((done) => Outcome.success(done)),
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});
// [!endregion lane-serialize]

// [!region lane-cancel]
export const rename = transaction({
  id: "Cards/rename",
  input: { account: Schema.String, label: Schema.String },
  key: ["account"],
  concurrency: "cancel",
  services: [AccountApi],
  commit: (input) =>
    AccountApi.use((api) => api.rename({ label: input.label })).pipe(
      Effect.flatMap((done) => Outcome.success(done)),
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});
// [!endregion lane-cancel]

const ACCOUNT = { account: "main" } as const;

// One actor owns all four writes; each write's lane decides what an overlapping click becomes.
export const Lanes = definition({
  id: "Cards/Lanes",
  states: ["OPEN"],
  events: {
    Send: { cents: Schema.Number },
    Save: { theme: Schema.String },
    Move: { cents: Schema.Number },
    Rename: { label: Schema.String },
  },
  internalEvents: {
    Done: {},
    Refused: { code: Schema.String },
    Saved: {},
    Moved: {},
    Renamed: {},
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: {},
  operations: ({ E }) => ({
    deposit: deposit.outcomes({
      success: E.Done,
      failure: { Declined: E.Refused.from((error: Declined) => ({ code: error.code })) },
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })),
      unknown: E.Unsure,
    }),
    save: saveSettings.outcomes({
      success: E.Saved,
      failure: {},
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })),
      unknown: E.Unsure,
    }),
    transfer: transfer.outcomes({
      success: E.Moved,
      failure: {},
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })),
      unknown: E.Unsure,
    }),
    rename: rename.outcomes({
      success: E.Renamed,
      failure: {},
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })),
      unknown: E.Unsure,
    }),
  }),
});

export const LanesMachine = machine(Lanes, ({ S, O }) => ({
  default: S.OPEN,
  on: { Done: {}, Refused: {}, Saved: {}, Moved: {}, Renamed: {}, NotSent: {}, Unsure: {} },
  states: {
    OPEN: {
      on: {
        Send: { actions: [O.deposit.commit(({ event }) => ({ ...ACCOUNT, cents: event.cents }))] },
        Save: { actions: [O.save.commit(({ event }) => ({ ...ACCOUNT, theme: event.theme }))] },
        Move: { actions: [O.transfer.commit(({ event }) => ({ ...ACCOUNT, cents: event.cents }))] },
        Rename: {
          actions: [O.rename.commit(({ event }) => ({ ...ACCOUNT, label: event.label }))],
        },
      },
    },
  },
}));

export const lanes = actorRef(LanesMachine, "main");

export const lanesApp = app({ id: "lanes", machines: { lanes: LanesMachine } });

export const lanesSetup = runtimeSetup({
  app: lanesApp,
  services: Layer.mergeAll(BankLive, AccountLive),
});
