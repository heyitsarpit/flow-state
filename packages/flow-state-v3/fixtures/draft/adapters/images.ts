// @effect-diagnostics unstableApiUsage:off -- the production adapter's port is Effect's HttpClient, as the app's real Layer would be
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { ImagesApi, NoResponse } from "../services.ts";

const noResponse = () => Effect.fail(new NoResponse());

/**
 * The images service over HTTP: `PUT /images/:image` with its size; anything but a 2xx, or no
 * answer, is `NoResponse`.
 */
export const ImagesHttp = (origin: string) =>
  Layer.effect(
    ImagesApi,
    Effect.map(HttpClient.HttpClient, (http) => {
      const client = HttpClient.mapRequest(http, HttpClientRequest.prependUrl(origin));

      return ImagesApi.of({
        put: ({ image, size }) =>
          HttpClientRequest.put(`/images/${encodeURIComponent(image)}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ size }),
            client.execute,
            Effect.flatMap(
              HttpClientResponse.matchStatus({ "2xx": () => Effect.void, orElse: noResponse }),
            ),
            Effect.catchTags({ HttpClientError: noResponse }),
          ),
      });
    }),
  );

/**
 * `ImagesHttp` over the browser's fetch: what the app's setup provides.
 */
export const ImagesLive = (origin: string) =>
  ImagesHttp(origin).pipe(Layer.provide(FetchHttpClient.layer));
