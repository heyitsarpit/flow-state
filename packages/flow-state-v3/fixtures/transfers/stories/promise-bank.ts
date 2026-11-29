// @effect-diagnostics unstableApiUsage:off -- the transport under the SDK is Effect's HttpClient, as Fake.http gives it
import { type Context, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { Fake } from "../../../src/host/testing/index.ts";
import { Bank } from "../server/bank.ts";
import { BankApi, Declined, NoResponse, Receipt } from "../services.ts";

// The bank reached through a Promise SDK, as a vendor's JavaScript client is: each call awaits a
// fetch the app hands it (Stories R5, R26). Here the fetch is built over the fake bank's HTTP
// binding, so the call is the fake's and its answer resolves a Promise inside the step.

type Answer = { readonly status: number; readonly text: () => Promise<string> };

type FetchLike = (
  path: string,
  init: { readonly body: string; readonly key: string },
) => Promise<Answer>;

const decodeReceipt = Schema.decodeUnknownPromise(Schema.fromJsonString(Receipt));

// How an SDK reads an answer's body: whole, or chunk by chunk as a streaming client does.
type BodyReader = (answer: Answer) => Promise<string>;

const whole: BodyReader = (answer) => answer.text();

// The body as a streaming client yields it: `count` chunks through an async iterator, each chunk a
// few microtask hops of the SDK's own, with no call of the app's between them.
async function* chunksOf(text: string, count: number) {
  const size = Math.max(1, Math.ceil(text.length / count));

  for (let n = 0; n < count; n += 1) yield text.slice(n * size, (n + 1) * size);
}

const chunked: BodyReader = async (answer) => {
  let text = "";

  for await (const chunk of chunksOf(await answer.text(), 100)) text += chunk;

  return text;
};

// A vendor SDK: plain async functions over a fetch it is given.
const bankSdk = (send: FetchLike, read: BodyReader) => ({
  transfer: async (input: { readonly transferId: string; readonly cents: number }, key: string) => {
    const answer = await send("/transfers", {
      body: Schema.encodeSync(Schema.fromJsonString(Schema.Any))(input),
      key,
    });

    if (answer.status === 402) throw new Declined({ code: "limit" });

    if (answer.status !== 200) throw new NoResponse();

    return decodeReceipt(await read(answer));
  },
});

// A fetch over an HttpClient: what an app's adapter gives an SDK in place of the browser's. It runs
// each request with the services the adapter was built with, so the request runs where the app
// runs (in a Story, on the tab's own scheduler) and the SDK still gets a Promise.
// RETURN_TYPE: the SDK's own fetch contract, which the request's Effect is run to.
const fetchOver =
  (client: HttpClient.HttpClient, services: Context.Context<never>): FetchLike =>
  (path, { body, key }) =>
    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the SDK awaits a Promise, so its fetch runs the request to one
    Effect.runPromiseWith(services)(
      HttpClientRequest.post(path).pipe(
        HttpClientRequest.setHeader("Idempotency-Key", key),
        HttpClientRequest.bodyText(body, "application/json"),
        client.execute,
        Effect.flatMap((response) =>
          Effect.map(response.text, (text) => ({
            status: response.status,
            // oxlint-disable-next-line lint-bomb/no-unwrapped-promise-in-effect-core -- the SDK's fetch answer is a Promise API, built here for it
            text: () => Promise.resolve(text),
          })),
        ),
      ),
    );

// The bank port over the Promise SDK, reading its answers as `read` does, over the fake bank's
// HTTP binding.
const promiseBankOf = (read: BodyReader) =>
  Layer.effect(
    BankApi,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      const services = yield* Effect.context();

      const sdk = bankSdk(
        fetchOver(
          HttpClient.mapRequest(http, HttpClientRequest.prependUrl("https://bank.example")),
          services,
        ),
        read,
      );

      return BankApi.of({
        transfer: (input, { idempotencyKey }) =>
          // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the vendor SDK answers with a Promise
          Effect.tryPromise({
            try: () => sdk.transfer(input, idempotencyKey),
            catch: (error) => (error instanceof Declined ? error : new NoResponse()),
          }),
      });
    }),
  ).pipe(
    Layer.provide(
      Fake.http(Bank, {
        transfer: {
          method: "POST",
          path: "/transfers",
          request: ({ body, headers }) => ({ ...body, key: headers["idempotency-key"] ?? "" }),
          failure: 402,
        },
      }),
    ),
  );

/**
 * The bank port over the Promise SDK over the fake bank's HTTP binding: a fixture whose call
 * resumes from a Promise.
 */
export const PromiseBank = promiseBankOf(whole);

/**
 * The same SDK reading each answer in 100 chunks through an async iterator: its call resumes from
 * a Promise chain longer than one step's drain.
 */
export const ChunkedPromiseBank = promiseBankOf(chunked);
