import { Context, Effect, Exit, Layer, Schema } from "effect";
import { Outcome, definition, Flow, machine, transaction } from "../../../src/index.ts";
import { Fake } from "../../../src/host/testing/index.ts";

/**
 * Transport loss error for {@link SaveApi}, mapped into an unknown transaction outcome.
 */
export class SaveNoResponse extends Schema.TaggedError<SaveNoResponse>()("NoResponse", {}) {}

/**
 * Port contract for saving one local item idempotently.
 */
export class SaveApi extends Context.Service<
  SaveApi,
  {
    readonly save: (
      input: { readonly card: string },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<void, SaveNoResponse>;
  }
>()("react-browser/SaveApi") {}

const SaveTruth = Schema.Struct({
  saved: Schema.Array(Schema.String),
});

type SaveTruthValue = typeof SaveTruth.Type;

/**
 * Fake server backing {@link SaveApi} in Story runs of local-identity lane adoption.
 */
export const SaveServer = Fake.server("SaveServer", {
  truth: SaveTruth,
  initial: { saved: [] },
  endpoints: {
    save: Fake.call({
      idempotencyKey: "key",
      request: { card: Schema.String, key: Schema.String },
      success: Schema.Void,
      failure: Schema.Never,
      handle: (truth: SaveTruthValue, { card }) => ({
        truth: { ...truth, saved: [...truth.saved, card] },
        exit: Exit.succeed(undefined),
      }),
    }),
  },
  controls: {},
  lost: () => new SaveNoResponse(),
});

/**
 * Fake Layer implementing {@link SaveApi} over {@link SaveServer}.
 */
export const SaveFake = Layer.effect(
  SaveApi,
  Effect.map(SaveServer, (server) =>
    SaveApi.of({
      save: (input, { idempotencyKey }) => server.save({ ...input, key: idempotencyKey }),
    }),
  ),
);

const saveOp = transaction({
  id: "ReactBrowser/CardSaveOp",
  input: { card: Schema.String },
  key: ["card"],
  concurrency: "reject",
  services: [SaveApi],
  commit: (input, { attempt }) =>
    SaveApi.use((api) => api.save(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

/**
 * Non-persisted local actor definition with key-indexed unknown-retaining write lane `save`.
 */
export const CardSave = definition({
  id: "ReactBrowser/CardSave",
  states: ["IDLE", "SAVING", "UNSURE", "SAVED"],
  events: { Save: {}, Retry: {} },
  internalEvents: { Done: {}, NotSent: {}, Unsure: Flow.uncertain({}) },
  emits: { Saved: { card: Schema.String }, Unsure: { card: Schema.String } },
  memory: { card: Flow.input(Schema.String) },
  operations: ({ E }) => ({
    save: saveOp.outcomes({
      success: E.Done,
      failure: {},
      notSent: E.NotSent,
      unknown: E.Unsure,
    }),
  }),
});

/**
 * Local actor machine testing oldest-first adoption of `Held` lanes under `(machine, input)`.
 */
export const CardSaveMachine = machine(CardSave, ({ S, O, emits }) => ({
  default: S.IDLE,
  on: {
    Save: { target: S.SAVING, actions: [O.save.commit(({ memory }) => ({ card: memory.card }))] },
    Retry: { target: S.SAVING, actions: [O.save.retry(({ memory }) => ({ card: memory.card }))] },
    NotSent: { target: S.IDLE },
  },
  states: {
    IDLE: {},
    SAVING: {
      on: {
        Done: {
          target: S.SAVED,
          emit: [emits.Saved.from(({ memory }) => ({ card: memory.card }))],
        },
        Unsure: {
          target: S.UNSURE,
          emit: [emits.Unsure.from(({ memory }) => ({ card: memory.card }))],
        },
      },
    },
    UNSURE: {},
    SAVED: {},
  },
}));
