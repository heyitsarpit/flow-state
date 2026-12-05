import { Effect, Exit, Layer, Schema } from "effect";
import { Fake } from "../../../src/host/testing/index.ts";
import { BoardsApi, Locked, NoResponse } from "../services.ts";

const BoardsTruth = Schema.Struct({
  columns: Schema.Record(Schema.String, Schema.String),
  comments: Schema.Array(Schema.String),
  locked: Schema.Array(Schema.String),
});

type Truth = typeof BoardsTruth.Type;

/**
 * The boards server: the column each card is in, the comments posted, and the locked columns.
 */
export const Boards = Fake.server("Boards", {
  truth: BoardsTruth,
  initial: { columns: {}, comments: [], locked: [] },
  endpoints: {
    move: Fake.call({
      idempotencyKey: "key",
      request: { board: Schema.String, card: Schema.String, to: Schema.String, key: Schema.String },
      success: Schema.Struct({ column: Schema.String }),
      failure: Locked,
      handle: (truth: Truth, { card, to }) =>
        truth.locked.includes(to)
          ? { truth, exit: Exit.fail(new Locked({ column: to })) }
          : {
              truth: { ...truth, columns: { ...truth.columns, [card]: to } },
              exit: Exit.succeed({ column: to }),
            },
    }),
    comment: Fake.call({
      idempotencyKey: "key",
      request: { card: Schema.String, text: Schema.String, key: Schema.String },
      success: Schema.Struct({}),
      failure: Schema.Never,
      handle: (truth: Truth, { text }) => ({
        truth: { ...truth, comments: [...truth.comments, text] },
        exit: Exit.succeed({}),
      }),
    }),
  },
  controls: {
    lock: Fake.control({ column: Schema.String }, (truth: Truth, { column }) => ({
      ...truth,
      locked: [...truth.locked, column],
    })),
  },
  lost: () => new NoResponse(),
});

/**
 * The boards port over its fake, each move and comment carrying its idempotency key.
 */
export const BoardsFake = Layer.effect(
  BoardsApi,
  Effect.map(Boards, (boards) =>
    BoardsApi.of({
      move: (input, { idempotencyKey }) => boards.move({ ...input, key: idempotencyKey }),
      comment: (input, { idempotencyKey }) =>
        boards.comment({ ...input, key: idempotencyKey }).pipe(Effect.asVoid),
    }),
  ),
);
