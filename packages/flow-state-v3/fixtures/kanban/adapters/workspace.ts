// @effect-diagnostics unstableApiUsage:off -- the production adapter's port is Effect's HttpClient, as the app's real Layer would be
import { Effect, Layer, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";
import { BoardEntry, NoResponse, Refused, WorkspaceApi } from "../services.ts";

const lost = () => Effect.fail(new NoResponse());

const refusedBy = (r: HttpClientResponse.HttpClientResponse) =>
  HttpIncomingMessage.schemaBodyJson(Schema.Struct({ reason: Schema.String }))(r).pipe(
    Effect.flatMap(({ reason }) => Effect.fail(new Refused({ reason }))),
  );

/**
 * The workspace service over HTTP: `GET /workspaces/:workspace/boards`, and
 * `POST /cards/:card/archive` and `/restore`, a 409 being `Refused` with its reason; anything else
 * but a 2xx, or no answer, is `NoResponse`.
 */
export const WorkspaceHttp = (origin: string) =>
  Layer.effect(
    WorkspaceApi,
    Effect.map(HttpClient.HttpClient, (http) => {
      const client = HttpClient.mapRequest(http, HttpClientRequest.prependUrl(origin));

      const change = (path: string, card: string, idempotencyKey: string) =>
        HttpClientRequest.post(`/cards/${encodeURIComponent(card)}/${path}`).pipe(
          HttpClientRequest.setHeader("Idempotency-Key", idempotencyKey),
          client.execute,
          Effect.flatMap(
            HttpClientResponse.matchStatus({
              "2xx": () => Effect.void,
              409: refusedBy,
              orElse: lost,
            }),
          ),
          Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
        );

      return WorkspaceApi.of({
        boards: ({ workspace }) =>
          HttpClientRequest.get(`/workspaces/${encodeURIComponent(workspace)}/boards`).pipe(
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({
                "2xx": (r) => HttpIncomingMessage.schemaBodyJson(Schema.Array(BoardEntry))(r),
                orElse: lost,
              }),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
        archive: ({ card }, { idempotencyKey }) => change("archive", card, idempotencyKey),
        restore: ({ card }, { idempotencyKey }) => change("restore", card, idempotencyKey),
      });
    }),
  );

/**
 * `WorkspaceHttp` over the browser's fetch: what the app's setup provides.
 */
export const WorkspaceLive = (origin: string) =>
  WorkspaceHttp(origin).pipe(Layer.provide(FetchHttpClient.layer));
