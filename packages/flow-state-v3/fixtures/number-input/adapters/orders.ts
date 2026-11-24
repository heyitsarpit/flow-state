// @effect-diagnostics unstableApiUsage:off -- the production adapter's port is Effect's HttpClient, as the app's real Layer would be
import { Effect, Layer, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";
import { NoResponse, OrdersApi } from "../services.ts";

const lost = () => Effect.fail(new NoResponse());

/**
 * The orders service over HTTP: `GET /products/:product/stock` and `PUT /orders/:order` with the
 * lines; anything but a 2xx, or no answer, is `NoResponse`.
 */
export const OrdersHttp = (origin: string) =>
  Layer.effect(
    OrdersApi,
    Effect.map(HttpClient.HttpClient, (http) => {
      const client = HttpClient.mapRequest(http, HttpClientRequest.prependUrl(origin));

      return OrdersApi.of({
        stock: ({ product }) =>
          HttpClientRequest.get(`/products/${encodeURIComponent(product)}/stock`).pipe(
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) =>
                  HttpIncomingMessage.schemaBodyJson(Schema.Struct({ left: Schema.Number }))(r),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        save: ({ order, lines }, { idempotencyKey }) =>
          HttpClientRequest.put(`/orders/${encodeURIComponent(order)}`).pipe(
            HttpClientRequest.setHeader("Idempotency-Key", idempotencyKey),
            HttpClientRequest.bodyJsonUnsafe({ lines }),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({ "2xx": () => Effect.void, orElse: lost }),
            ),
            Effect.catchTags({ HttpClientError: lost }),
          ),
      });
    }),
  );

/**
 * `OrdersHttp` over the browser's fetch: what the app's setup provides.
 */
export const OrdersLive = (origin: string) =>
  OrdersHttp(origin).pipe(Layer.provide(FetchHttpClient.layer));
