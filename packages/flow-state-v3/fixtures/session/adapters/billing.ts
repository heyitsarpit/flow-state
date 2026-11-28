// @effect-diagnostics unstableApiUsage:off -- the production adapter's port is Effect's HttpClient, as the app's real Layer would be
import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpIncomingMessage } from "effect/http";
import { BillingApi, NoAnswer, Plan, PlanRefused } from "../services.ts";

const Refusal = Schema.Struct({ refused: Schema.String });

/**
 * The billing service over HTTP: the production Layer of `BillingApi`. A 422 answer is the
 * service's refusal; a lost or broken answer is `NoAnswer`.
 */
export const BillingHttp = (origin: string) =>
  Layer.effect(
    BillingApi,
    Effect.map(HttpClient.HttpClient, (http) => {
      const client = HttpClient.mapRequest(http, HttpClientRequest.prependUrl(origin));
      const lost = () => Effect.fail(new NoAnswer());

      return BillingApi.of({
        updatePlan: ({ org, plan }, { idempotencyKey }) =>
          HttpClientRequest.put(`/orgs/${encodeURIComponent(org)}/plan`).pipe(
            HttpClientRequest.setHeader("Idempotency-Key", idempotencyKey),
            HttpClientRequest.bodyJsonUnsafe({ plan }),
            client.execute,
            Effect.flatMap((r) =>
              r.status === 422
                ? Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Refusal)(r), ({ refused }) =>
                    Effect.fail(new PlanRefused({ reason: refused })),
                  )
                : HttpIncomingMessage.schemaBodyJson(Plan)(r),
            ),
            Effect.catchTags({ HttpClientError: lost, SchemaError: lost }),
          ),
      });
    }),
  );

/**
 * `BillingHttp` over the browser's fetch: what the app's setup provides.
 */
export const BillingLive = (origin: string) =>
  BillingHttp(origin).pipe(Layer.provide(FetchHttpClient.layer));
