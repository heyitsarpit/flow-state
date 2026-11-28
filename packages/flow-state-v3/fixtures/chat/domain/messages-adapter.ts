// @effect-diagnostics unstableApiUsage:off -- the production adapter's port is Effect's HttpClient, as the app's real Layer would be
import { Effect, Layer, Option, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";
import { Gone, NoResponse, Removed } from "../services.ts";
import { ChatMessage, HistoryPage, Stale, ThreadMessagesApi, ThreadSummary } from "./messages.ts";

const lost = () => Effect.fail(new NoResponse());

const Version = Schema.Struct({ version: Schema.Number });

/**
 * The chat service's message side over HTTP: history pages, one message (410 is `Gone`) and the
 * inbox by GET; a post and a delete (404 is `Gone`) carrying their idempotency keys; `PATCH
 * /messages/:id` with `If-Match`, a 412 being `Stale`; `POST /threads/:thread/read`; anything else
 * but a 2xx, or no answer, is `NoResponse`.
 */
export const MessagesHttp = (origin: string) =>
  Layer.effect(
    ThreadMessagesApi,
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

      return ThreadMessagesApi.of({
        page: ({ thread, before }) =>
          getJson(
            `/threads/${encodeURIComponent(thread)}/messages?before=${encodeURIComponent(before ?? "")}`,
            HistoryPage,
          ),
        message: ({ id }) =>
          HttpClientRequest.get(`/messages/${encodeURIComponent(id)}`).pipe(
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(ChatMessage.Record)(r),
                410: () => Effect.fail(new Gone()),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        inbox: ({ account }) =>
          getJson(
            `/accounts/${encodeURIComponent(account)}/inbox`,
            Schema.Array(ThreadSummary.Record),
          ),
        edit: (input, options) =>
          HttpClientRequest.patch(`/messages/${encodeURIComponent(input.messageId)}`).pipe(
            HttpClientRequest.setHeader("Idempotency-Key", options.idempotencyKey),
            Option.match(options.ifMatch, {
              onNone: () => HttpClientRequest.setHeaders({}),
              onSome: (v) => HttpClientRequest.setHeader("If-Match", String(v)),
            }),
            HttpClientRequest.bodyJsonUnsafe({ text: input.text }),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(ChatMessage.Record)(r),
                412: (r) =>
                  Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Version)(r), (body) =>
                    Effect.fail(new Stale(body)),
                  ),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        send: (input, { idempotencyKey }) =>
          HttpClientRequest.post(`/threads/${encodeURIComponent(input.thread)}/messages`).pipe(
            HttpClientRequest.setHeader("Idempotency-Key", idempotencyKey),
            HttpClientRequest.bodyJsonUnsafe({ clientId: input.clientId, text: input.text }),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(ChatMessage.Record)(r),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        remove: ({ thread, messageId }, { idempotencyKey }) =>
          HttpClientRequest.delete(
            `/threads/${encodeURIComponent(thread)}/messages/${encodeURIComponent(messageId)}`,
          ).pipe(
            HttpClientRequest.setHeader("Idempotency-Key", idempotencyKey),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(Removed)(r),
                404: () => Effect.fail(new Gone()),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        markRead: ({ thread }) =>
          HttpClientRequest.post(`/threads/${encodeURIComponent(thread)}/read`).pipe(
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(ThreadSummary.Record)(r),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
      });
    }),
  );

/**
 * `MessagesHttp` over the browser's fetch: what the app's setup provides.
 */
export const MessagesLive = (origin: string) =>
  MessagesHttp(origin).pipe(Layer.provide(FetchHttpClient.layer));
