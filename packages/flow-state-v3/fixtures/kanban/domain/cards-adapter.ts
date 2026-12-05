// @effect-diagnostics unstableApiUsage:off -- the production adapter's port is Effect's HttpClient, as the app's real Layer would be
import { Effect, Layer, Option, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";
import { Locked, NoResponse } from "../services.ts";
import { Card, CardPage } from "./card.ts";
import { CardGone, CardsApi, Conflict } from "./cards-services.ts";

const lost = () => Effect.fail(new NoResponse());

const Revision = Schema.Struct({ revision: Schema.Number });

const Count = Schema.Struct({ count: Schema.Number });

// The revision a change expects, as `If-Match`; none for a card the store has not seen.
const ifMatch = (revision: Option.Option<number>) =>
  Option.match(revision, {
    onNone: () => HttpClientRequest.setHeaders({}),
    onSome: (r) => HttpClientRequest.setHeader("If-Match", String(r)),
  });

/**
 * The cards service over HTTP: pages, one card (404 is `NotFound`), a count and a search by GET;
 * `POST /cards/:card/move` and `DELETE /cards/:card` with `If-Match`, a 412 being `Conflict` and a
 * 423 `Locked`; anything else but a 2xx, or no answer, is `NoResponse`.
 */
export const CardsHttp = (origin: string) =>
  Layer.effect(
    CardsApi,
    Effect.map(HttpClient.HttpClient, (http) => {
      const client = HttpClient.mapRequest(http, HttpClientRequest.prependUrl(origin));

      const getJson = <S extends Schema.Top>(path: string, schema: S) =>
        HttpClientRequest.get(path).pipe(
          client.execute,
          Effect.flatMap(
            HttpClientResponse.matchStatus({
              "2xx": (r) => HttpIncomingMessage.schemaBodyJson(schema)(r),
              orElse: lost,
            }),
          ),
          Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
        );

      return CardsApi.of({
        list: ({ board, column, cursor }) =>
          getJson(
            `/boards/${encodeURIComponent(board)}/columns/${encodeURIComponent(column)}/cards?cursor=${encodeURIComponent(cursor ?? "")}`,
            CardPage,
          ),
        get: ({ id }) =>
          HttpClientRequest.get(`/cards/${encodeURIComponent(id)}`).pipe(
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(Card.Record)(r),
                404: () => Effect.fail(new CardGone({ id })),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        count: ({ board, column }) =>
          getJson(
            `/boards/${encodeURIComponent(board)}/columns/${encodeURIComponent(column)}/count`,
            Count,
          ),
        search: ({ board, text }) =>
          getJson(
            `/boards/${encodeURIComponent(board)}/search?q=${encodeURIComponent(text)}`,
            Schema.Array(Card.Record),
          ),
        move: (input, options) =>
          HttpClientRequest.post(`/cards/${encodeURIComponent(input.card)}/move`).pipe(
            HttpClientRequest.setHeader("Idempotency-Key", options.idempotencyKey),
            ifMatch(options.ifMatch),
            HttpClientRequest.bodyJsonUnsafe(input),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(Card.Record)(r),
                412: (r) =>
                  Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Revision)(r), (body) =>
                    Effect.fail(new Conflict(body)),
                  ),
                423: () => Effect.fail(new Locked({ column: input.to })),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        remove: (input, options) =>
          HttpClientRequest.delete(`/cards/${encodeURIComponent(input.card)}`).pipe(
            HttpClientRequest.setHeader("Idempotency-Key", options.idempotencyKey),
            ifMatch(options.ifMatch),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(Revision)(r),
                412: (r) =>
                  Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Revision)(r), (body) =>
                    Effect.fail(new Conflict(body)),
                  ),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
      });
    }),
  );

/**
 * `CardsHttp` over the browser's fetch: what the app's setup provides.
 */
export const CardsLive = (origin: string) =>
  CardsHttp(origin).pipe(Layer.provide(FetchHttpClient.layer));
