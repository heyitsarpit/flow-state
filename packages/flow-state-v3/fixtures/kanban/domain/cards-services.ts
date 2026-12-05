import { Context, type Effect, type Option, Schema } from "effect";
import type { Locked, NoResponse } from "../services.ts";
import type { Card, CardPage, PageAt } from "./card.ts";

/**
 * The cards service has no card by that id: another member deleted it.
 */
export class CardGone extends Schema.TaggedError<CardGone>()("NotFound", { id: Schema.String }) {}

/**
 * The card changed since the revision the move or delete was sent with.
 */
export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", {
  revision: Schema.Number,
}) {}

/**
 * The cards service: a column's cards page by page, one card, a column's count, a ranked search, and
 * a card moved or deleted, each change carrying its idempotency key and the revision it expects,
 * none for a card the store has not seen.
 */
export class CardsApi extends Context.Service<
  CardsApi,
  {
    readonly list: (input: typeof PageAt.Type) => Effect.Effect<typeof CardPage.Type, NoResponse>;
    readonly get: (input: {
      readonly id: string;
    }) => Effect.Effect<typeof Card.Record.Type, CardGone | NoResponse>;
    readonly count: (input: {
      readonly board: string;
      readonly column: string;
    }) => Effect.Effect<{ readonly count: number }, NoResponse>;
    readonly search: (input: {
      readonly board: string;
      readonly text: string;
    }) => Effect.Effect<ReadonlyArray<typeof Card.Record.Type>, NoResponse>;
    readonly move: (
      input: {
        readonly board: string;
        readonly card: string;
        readonly to: string;
        readonly position: number;
      },
      options: { readonly idempotencyKey: string; readonly ifMatch: Option.Option<number> },
    ) => Effect.Effect<typeof Card.Record.Type, Locked | Conflict | NoResponse>;
    readonly remove: (
      input: { readonly card: string },
      options: { readonly idempotencyKey: string; readonly ifMatch: Option.Option<number> },
    ) => Effect.Effect<{ readonly revision: number }, Conflict | NoResponse>;
  }
>()("flow-state-v3/fixtures/kanban/CardsApi") {}
