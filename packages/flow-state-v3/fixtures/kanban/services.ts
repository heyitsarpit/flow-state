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

/**
 * A board as the workspace lists it: its id and title.
 */
export const BoardEntry = Schema.Struct({ id: Schema.String, title: Schema.String });

/**
 * The workspace service refused to archive or restore a card, with the reason it gives.
 */
export class Refused extends Schema.TaggedError<Refused>()("Refused", { reason: Schema.String }) {}

/**
 * The workspace service: the boards a member can move cards to, and a card archived or brought
 * back, each archive or restore carrying its idempotency key.
 */
export class WorkspaceApi extends Context.Service<
  WorkspaceApi,
  {
    readonly boards: (input: {
      readonly workspace: string;
    }) => Effect.Effect<ReadonlyArray<typeof BoardEntry.Type>, NoResponse>;
    readonly archive: (
      input: { readonly card: string },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<void, Refused | NoResponse>;
    readonly restore: (
      input: { readonly card: string },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<void, Refused | NoResponse>;
  }
>()("flow-state-v3/fixtures/kanban/WorkspaceApi") {}
