import { Effect, Schema } from "effect";
import { Outcome, transaction } from "../../../src/index.ts";
import { BoardsApi, WorkspaceApi } from "../services.ts";

/**
 * Moves a card to a column; a newer move of the same card replaces one still queued. A lost
 * answer is unknown.
 */
export const moveCard = transaction({
  id: "Kanban/moveCard",
  input: { board: Schema.String, card: Schema.String, to: Schema.String },
  key: ["board", "card"],
  concurrency: "latest",
  services: [BoardsApi],
  commit: (input, { attempt }) =>
    BoardsApi.use((api) => api.move(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

/**
 * Posts a comment on a card; a card's comments go one at a time, in order. A lost answer is
 * unknown.
 */
export const addComment = transaction({
  id: "Kanban/addComment",
  input: { card: Schema.String, text: Schema.String },
  key: ["card"],
  concurrency: "serialize",
  services: [BoardsApi],
  commit: (input, { attempt }) =>
    BoardsApi.use((api) => api.comment(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

/**
 * Archives a card; a newer archive of the same card replaces one still queued. A lost answer is
 * unknown.
 */
export const archiveCard = transaction({
  id: "Kanban/archiveCard",
  input: { card: Schema.String },
  key: ["card"],
  concurrency: "latest",
  services: [WorkspaceApi],
  commit: (input, { attempt }) =>
    WorkspaceApi.use((api) => api.archive(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

/**
 * Brings an archived card back; a card's restores go one at a time. A lost answer is unknown.
 */
export const restoreCard = transaction({
  id: "Kanban/restoreCard",
  input: { card: Schema.String },
  key: ["card"],
  concurrency: "serialize",
  services: [WorkspaceApi],
  commit: (input, { attempt }) =>
    WorkspaceApi.use((api) => api.restore(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});
