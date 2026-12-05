// @effect-diagnostics unstableApiUsage:off -- the production adapter's port is Effect's HttpClient, as the app's real Layer would be
import { Effect, Layer, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";
import { AssistantApi, Busy, NoResponse } from "../services.ts";

const noResponse = () => Effect.fail(new NoResponse());

const clientOf = (origin: string) =>
  Effect.map(HttpClient.HttpClient, (http) =>
    HttpClient.mapRequest(http, HttpClientRequest.prependUrl(origin)),
  );

/**
 * The chat server's assistant over HTTP: a 2xx is the answer, a 409 is `Busy`, and anything else,
 * or no answer, is `NoResponse`.
 */
export const ChatHttp = (origin: string) =>
  Layer.effect(
    AssistantApi,
    Effect.map(clientOf(origin), (client) =>
      AssistantApi.of({
        ask: ({ thread, question }) =>
          HttpClientRequest.post(`/threads/${encodeURIComponent(thread)}/questions`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ question }),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) =>
                  HttpIncomingMessage.schemaBodyJson(Schema.Struct({ answer: Schema.String }))(r),
                409: () => Effect.fail(new Busy()),
                orElse: noResponse,
              }),
            ),
            Effect.catchTags({ HttpClientError: noResponse, SchemaError: noResponse }),
          ),
      }),
    ),
  );

/**
 * `ChatHttp` over the browser's fetch: what the app's setup provides.
 */
export const ChatLive = (origin: string) =>
  ChatHttp(origin).pipe(Layer.provide(FetchHttpClient.layer));
