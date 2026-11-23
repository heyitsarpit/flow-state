// @effect-diagnostics unstableApiUsage:off -- the production adapter's port is Effect's HttpClient, as the app's real Layer would be
import { Effect, Layer, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";
import { BoardsApi, Locked, NoResponse } from "../services.ts";

const lost = () => Effect.fail(new NoResponse());

/**
 * The boards service over HTTP: `PUT /boards/:board/cards/:card` with the column, a 423 being
 * `Locked`, and `POST /cards/:card/comments`; anything else but a 2xx, or no answer, is
 * `NoResponse`.
 */
export const BoardsHttp = (origin: string) =>
  Layer.effect(
    BoardsApi,
    Effect.map(HttpClient.HttpClient, (http) => {
      const client = HttpClient.mapRequest(http, HttpClientRequest.prependUrl(origin));

      return BoardsApi.of({
        move: ({ board, card, to }, { idempotencyKey }) =>
          HttpClientRequest.put(
            `/boards/${encodeURIComponent(board)}/cards/${encodeURIComponent(card)}`,
          ).pipe(
            HttpClientRequest.setHeader("Idempotency-Key", idempotencyKey),
            HttpClientRequest.bodyJsonUnsafe({ column: to }),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) =>
                  HttpIncomingMessage.schemaBodyJson(Schema.Struct({ column: Schema.String }))(r),
                423: () => Effect.fail(new Locked({ column: to })),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        comment: ({ card, text }, { idempotencyKey }) =>
          HttpClientRequest.post(`/cards/${encodeURIComponent(card)}/comments`).pipe(
            HttpClientRequest.setHeader("Idempotency-Key", idempotencyKey),
            HttpClientRequest.bodyJsonUnsafe({ text }),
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
 * `BoardsHttp` over the browser's fetch: what the app's setup provides.
 */
export const BoardsLive = (origin: string) =>
  BoardsHttp(origin).pipe(Layer.provide(FetchHttpClient.layer));
