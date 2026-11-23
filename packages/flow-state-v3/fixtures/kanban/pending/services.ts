import { Context, type Effect, Schema } from "effect";

/**
 * No answer came back from the boards service.
 */
export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {}) {}

/**
 * The boards service refused a move: the column is locked.
 */
export class Locked extends Schema.TaggedError<Locked>()("Locked", { column: Schema.String }) {}

/**
 * The boards service: a card moved to a column, and a comment posted on a card, each carrying its
 * idempotency key.
 */
export class BoardsApi extends Context.Service<
  BoardsApi,
  {
    readonly move: (
      input: { readonly board: string; readonly card: string; readonly to: string },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<{ readonly column: string }, Locked | NoResponse>;
    readonly comment: (
      input: { readonly card: string; readonly text: string },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<void, NoResponse>;
  }
>()("flow-state-v3/fixtures/kanban/BoardsApi") {}
