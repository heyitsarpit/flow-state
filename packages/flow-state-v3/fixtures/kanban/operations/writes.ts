import { Effect, Schema } from "effect";
import { Outcome, transaction } from "../../../src/index.ts";
import { BoardsApi, WorkspaceApi } from "../services.ts";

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
