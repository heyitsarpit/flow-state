import { Context, Effect, Schema } from "effect";

/**
 * No answer came back from the orders service.
 */
export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {}) {}

/**
 * The orders service: how many of a product are in stock, and an order's lines saved, each save
 * carrying its idempotency key.
 */
export class OrdersApi extends Context.Service<
  OrdersApi,
  {
    readonly stock: (input: {
      readonly product: string;
    }) => Effect.Effect<{ readonly left: number }, NoResponse>;
    readonly save: (
      input: { readonly order: string; readonly lines: Readonly<Record<string, number>> },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<void, NoResponse>;
  }
>()("flow-state-v3/fixtures/number-input/OrdersApi") {}
