// @effect-diagnostics unstableApiUsage:off -- the production adapter's port is Effect's HttpClient, as the app's real Layer would be
import { Effect, Layer, Option, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";
import { NoAnswer } from "../services.ts";
import {
  CancelFailed,
  Changed,
  StatementApi,
  StatementPage,
  Transfer,
  TransferGone,
} from "./statement.ts";

const lost = () => Effect.fail(new NoAnswer());

const Version = Schema.Struct({ version: Schema.Number });

const Code = Schema.Struct({ code: Schema.String });

const ifMatch = (version: Option.Option<number>) =>
  Option.match(version, {
    onNone: () => HttpClientRequest.setHeaders({}),
    onSome: (v) => HttpClientRequest.setHeader("If-Match", String(v)),
  });

/**
 * The statement service over HTTP: pages and one transfer (410 is `Gone`) by GET; `PATCH
 * /transfers/:id` and `DELETE /transfers/:id` with `If-Match`, a 412 being `Changed` and a 409 on a
 * cancel `CancelFailed` with its code; anything else but a 2xx, or no answer, is `NoAnswer`.
 */
export const StatementHttp = (origin: string) =>
  Layer.effect(
    StatementApi,
    Effect.map(HttpClient.HttpClient, (http) => {
      const client = HttpClient.mapRequest(http, HttpClientRequest.prependUrl(origin));

      const changed = (r: HttpClientResponse.HttpClientResponse) =>
        Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Version)(r), (body) =>
          Effect.fail(new Changed(body)),
        );

      return StatementApi.of({
        page: ({ account, cursor }) =>
          HttpClientRequest.get(
            `/accounts/${encodeURIComponent(account)}/statement?cursor=${encodeURIComponent(cursor ?? "")}`,
          ).pipe(
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(StatementPage)(r),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        byPayee: ({ account, payee }) =>
          HttpClientRequest.get(
            `/accounts/${encodeURIComponent(account)}/payees/${encodeURIComponent(payee)}/transfers`,
          ).pipe(
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(Schema.Array(Transfer.Record))(r),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        search: (filter) =>
          HttpClientRequest.post(`/accounts/${encodeURIComponent(filter.account)}/search`).pipe(
            HttpClientRequest.bodyJsonUnsafe(filter),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(Schema.Array(Transfer.Record))(r),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        transfer: ({ id }) =>
          HttpClientRequest.get(`/transfers/${encodeURIComponent(id)}`).pipe(
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(Transfer.Record)(r),
                410: () => Effect.fail(new TransferGone({ id })),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        edit: ({ id, cents }, options) =>
          HttpClientRequest.patch(`/transfers/${encodeURIComponent(id)}`).pipe(
            HttpClientRequest.setHeader("Idempotency-Key", options.idempotencyKey),
            ifMatch(options.ifMatch),
            HttpClientRequest.bodyJsonUnsafe({ cents }),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(Transfer.Record)(r),
                412: changed,
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        cancel: ({ id }, options) =>
          HttpClientRequest.delete(`/transfers/${encodeURIComponent(id)}`).pipe(
            HttpClientRequest.setHeader("Idempotency-Key", options.idempotencyKey),
            ifMatch(options.ifMatch),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(Version)(r),
                409: (r) =>
                  Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Code)(r), (body) =>
                    Effect.fail(new CancelFailed(body)),
                  ),
                412: changed,
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
      });
    }),
  );

/**
 * `StatementHttp` over the browser's fetch: what the app's setup provides.
 */
export const StatementLive = (origin: string) =>
  StatementHttp(origin).pipe(Layer.provide(FetchHttpClient.layer));
