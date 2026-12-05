import { Effect, Exit, Layer, Schema } from "effect";
import { Fake } from "../../../src/host/testing/index.ts";
import { BoardEntry, NoResponse, Refused, WorkspaceApi } from "../services.ts";

const WorkspaceTruth = Schema.Struct({
  boards: Schema.Array(BoardEntry),
  archived: Schema.Array(Schema.String),
  refusing: Schema.Record(Schema.String, Schema.String),
});

type Truth = typeof WorkspaceTruth.Type;

const refusal = (truth: Truth, card: string) => truth.refusing[card];

/**
 * The workspace server: its boards, the cards archived, and the cards it refuses to archive or
 * restore, each with its reason.
 */
export const Workspaces = Fake.server("Workspaces", {
  truth: WorkspaceTruth,
  initial: {
    boards: [
      { id: "roadmap", title: "Roadmap" },
      { id: "bugs", title: "Bugs" },
      { id: "launch", title: "Launch" },
    ],
    archived: [],
    refusing: {},
  },
  endpoints: {
    boards: Fake.call({
      request: { workspace: Schema.String },
      success: Schema.Array(BoardEntry),
      failure: Schema.Never,
      handle: (truth: Truth) => ({ truth, exit: Exit.succeed(truth.boards) }),
    }),
    archive: Fake.call({
      idempotencyKey: "key",
      request: { card: Schema.String, key: Schema.String },
      success: Schema.Struct({}),
      failure: Refused,
      handle: (truth: Truth, { card }) => {
        const reason = refusal(truth, card);

        return reason === undefined
          ? {
              truth: { ...truth, archived: [...truth.archived.filter((c) => c !== card), card] },
              exit: Exit.succeed({}),
            }
          : { truth, exit: Exit.fail(new Refused({ reason })) };
      },
    }),
    restore: Fake.call({
      idempotencyKey: "key",
      request: { card: Schema.String, key: Schema.String },
      success: Schema.Struct({}),
      failure: Refused,
      handle: (truth: Truth, { card }) => {
        const reason = refusal(truth, card);

        return reason === undefined
          ? {
              truth: { ...truth, archived: truth.archived.filter((c) => c !== card) },
              exit: Exit.succeed({}),
            }
          : { truth, exit: Exit.fail(new Refused({ reason })) };
      },
    }),
  },
  controls: {
    refuse: Fake.control({ card: Schema.String, reason: Schema.String }, (truth: Truth, w) => ({
      ...truth,
      refusing: { ...truth.refusing, [w.card]: w.reason },
    })),
    allow: Fake.control({ card: Schema.String }, (truth: Truth, { card }) => ({
      ...truth,
      refusing: Object.fromEntries(Object.entries(truth.refusing).filter(([c]) => c !== card)),
    })),
    addBoards: Fake.control({ count: Schema.Number }, (truth: Truth, { count }) => ({
      ...truth,
      boards: [
        ...truth.boards,
        ...Array.from({ length: count }, (_, n) => ({
          id: `board-${String(n)}`,
          title: `Board ${String(n)}`,
        })),
      ],
    })),
  },
  lost: () => new NoResponse(),
});

/**
 * The workspace port over its fake, each archive and restore carrying its idempotency key.
 */
export const WorkspaceFake = Layer.effect(
  WorkspaceApi,
  Effect.map(Workspaces, (server) =>
    WorkspaceApi.of({
      boards: (input) => server.boards(input),
      archive: (input, { idempotencyKey }) =>
        server.archive({ ...input, key: idempotencyKey }).pipe(Effect.asVoid),
      restore: (input, { idempotencyKey }) =>
        server.restore({ ...input, key: idempotencyKey }).pipe(Effect.asVoid),
    }),
  ),
);
