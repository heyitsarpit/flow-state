import { Effect, Schema } from "effect";
import { Outcome, transaction } from "../../../src/index.ts";
import { OrdersApi } from "../services.ts";

/**
 * Saves an order's lines; a newer save of the same order replaces one still queued. A lost answer
 * is unknown.
 */
export const saveOrder = transaction({
  id: "Number/saveOrder",
  input: { order: Schema.String, lines: Schema.Record(Schema.String, Schema.Number) },
  key: ["order"],
  concurrency: "latest",
  services: [OrdersApi],
  commit: (input, { attempt }) =>
    OrdersApi.use((api) => api.save(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});
