import { Schema } from "effect";
import { resource } from "../../../src/index.ts";
import { CartViewApi, Lines } from "../services.ts";

/**
 * A whole cart, read fresh for ten seconds; its output Schema lets a server render hand it over.
 */
export const cart = resource({
  id: "Shop/cart",
  input: { cartId: Schema.String },
  output: Schema.Struct({ lines: Lines }),
  key: ["cartId"],
  services: [CartViewApi],
  staleTime: "10 seconds",
  gcTime: "1 minute",
  lookup: (input) => CartViewApi.use((api) => api.cart(input)),
});
