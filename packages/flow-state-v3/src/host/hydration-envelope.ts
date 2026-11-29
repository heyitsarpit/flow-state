import { Result, Schema } from "effect";
import { encodeCanonical, writeCanonical } from "../core/codec.ts";
import { codecSig, signatureOf } from "../core/stamp.ts";
import { byCodeUnits } from "../core/world.ts";
import { compiledOf } from "../compiled-of.ts";
import { catalogOf } from "./entries.ts";
import { sha256 } from "./platform/hmac.ts";
import { type App, type DefsOf, lazyEntriesOf } from "./setup.ts";

/**
 * A payload as it travels: its app, the app's shape digest, its scope (empty with none), its
 * request token, the server's capture instant, its pieces and what it left out.
 *
 * **Details**
 *
 * `actors` holds each shared actor's position record text by its record key, its instants on the
 * server's clock; `entries` each resource entry's data as canonical text with its age at capture,
 * by its saved-entry key. `inFlight` names each commit in flight at capture, `unsettled` each read
 * missing at the bound and `dropped` the queued events capture left. `omitted` lists each value
 * left out, with where and why, never the value.
 */
export const Envelope = Schema.Struct({
  app: Schema.String,
  digest: Schema.String,
  scope: Schema.String,
  token: Schema.String,
  capturedAt: Schema.Finite,
  pieces: Schema.Struct({
    actors: Schema.Record(Schema.String, Schema.String),
    entries: Schema.Record(
      Schema.String,
      Schema.Struct({ text: Schema.String, age: Schema.Finite }),
    ),
    inFlight: Schema.Array(Schema.Struct({ record: Schema.String, reason: Schema.String })),
    unsettled: Schema.Array(Schema.String),
    dropped: Schema.Finite,
  }),
  omitted: Schema.Array(Schema.Struct({ place: Schema.String, reason: Schema.String })),
});

/**
 * One request's captured data for an app: opaque and JSON-safe, so a server component passes it
 * as a prop. Only `dehydrate` makes one.
 *
 * **When to use**
 *
 * Hand it from the server render to the client's hydration; never build or edit one.
 *
 * **Gotchas**
 *
 * It carries the setup's scope and its request: a Runtime of another scope, or a never-readied
 * Runtime that took another request's payload, refuses it.
 */
export type Hydration<A extends App = App> = Envelope & {
  // A phantom: the app's definitions, so a payload of one app is not a payload of another.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom type: it carries the app's type and holds no value
  readonly "~hydration"?: DefsOf<A>;
};

/**
 * The decoded {@link Envelope}.
 */
export type Envelope = typeof Envelope.Type;

/**
 * The SHA-256 digest of a canonical text, as hex: a payload's id and an app's shape digest.
 */
export const digestOf = (text: string) =>
  [...sha256(new TextEncoder().encode(text))].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The id a Runtime keeps for a payload it applied: the digest of its canonical text; none when it
 * has no canonical text.
 */
export const payloadIdOf = (envelope: Envelope) => Result.map(encodeCanonical(envelope), digestOf);

const sorted = <A>(entries: Iterable<readonly [string, A]>) =>
  Object.fromEntries([...entries].toSorted(([a], [b]) => byCodeUnits(a, b)));

// Each app's digest, computed once: an app is immutable.
const digests = new WeakMap<App, string>();

/**
 * The shape digest of an app, the same on a server and a client of one build: each eager machine's
 * saved signature and event Schemas, and the lazy entry ids. Props, emits and lazy code are left
 * out, so a build that changes only those accepts the other's payloads.
 */
export const appDigest = (app: App) => {
  const known = digests.get(app);

  if (known !== undefined) return known;

  const machines = [...catalogOf(app).machines.values()].map(compiledOf);

  const signed = {
    machines: sorted(
      machines.map((compiled) => [
        compiled.id,
        {
          signature: signatureOf(compiled),
          events: sorted([...compiled.events].map(([tag, e]) => [tag, codecSig(e.payload)])),
        },
      ]),
    ),
    lazy: lazyEntriesOf(app)
      .map(({ entry }) => entry.id)
      .toSorted(byCodeUnits),
  };

  const digest = Result.match(writeCanonical(signed), {
    onFailure: () => "",
    onSuccess: digestOf,
  });

  digests.set(app, digest);

  return digest;
};
