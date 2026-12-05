import { Schema } from "effect";
import { resource } from "../../../src/index.ts";
import { OrdersApi } from "../services.ts";

/**
 * How many of a product are left, fresh for thirty seconds and dropped once no form shows it.
 */
export const stock = resource({
  id: "Number/stock",
  input: { product: Schema.String },
  key: ["product"],
  services: [OrdersApi],
  staleTime: "30 seconds",
  gcTime: 0,
  lookup: (input) => OrdersApi.use((api) => api.stock(input)),
});
