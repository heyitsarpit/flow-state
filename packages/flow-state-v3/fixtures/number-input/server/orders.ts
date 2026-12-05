import { Effect, Exit, Layer, Schema } from "effect";
import { Fake } from "../../../src/host/testing/index.ts";
import { NoResponse, OrdersApi } from "../services.ts";

const OrdersTruth = Schema.Struct({
  stock: Schema.Record(Schema.String, Schema.Number),
  saved: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Number)),
});

type Truth = typeof OrdersTruth.Type;

/**
 * The orders server: what is left of each product, and each order's lines as last saved.
 */
export const Orders = Fake.server("Orders", {
  truth: OrdersTruth,
  initial: { stock: { apples: 12, pears: 3 }, saved: {} },
  endpoints: {
    stock: Fake.call({
      request: { product: Schema.String },
      success: Schema.Struct({ left: Schema.Number }),
      failure: Schema.Never,
      handle: (truth: Truth, { product }) => ({
        truth,
        exit: Exit.succeed({ left: truth.stock[product] ?? 0 }),
      }),
    }),
    save: Fake.call({
      idempotencyKey: "key",
      request: {
        order: Schema.String,
        lines: Schema.Record(Schema.String, Schema.Number),
        key: Schema.String,
      },
      success: Schema.Struct({}),
      failure: Schema.Never,
      handle: (truth: Truth, { order, lines }) => ({
        truth: { ...truth, saved: { ...truth.saved, [order]: lines } },
        exit: Exit.succeed({}),
      }),
    }),
  },
  controls: {
    restock: Fake.control({ product: Schema.String, left: Schema.Number }, (truth: Truth, w) => ({
      ...truth,
      stock: { ...truth.stock, [w.product]: w.left },
    })),
  },
  lost: () => new NoResponse(),
});

/**
 * The orders port over its fake, each save carrying its idempotency key.
 */
export const OrdersFake = Layer.effect(
  OrdersApi,
  Effect.map(Orders, (server) =>
    OrdersApi.of({
      stock: (input) => server.stock(input),
      save: (input, { idempotencyKey }) =>
        server.save({ ...input, key: idempotencyKey }).pipe(Effect.asVoid),
    }),
  ),
);
