import type { Duration } from "effect";
import type { InspectorRecord } from "./inspect-sinks.ts";
import { captureRequest } from "./platform/server.ts";
import type { Runtime, RuntimeSetup } from "./runtime.ts";
import type { App, DefsOf } from "./setup.ts";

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
export type Hydration<A extends App = App> = {
  // A phantom: the app's definitions, so a payload of one app is not a payload of another.
  readonly "~hydration": DefsOf<A>;
};

/**
 * What `dehydrate` takes beside the setup and the preparation: how long settling may take, and
 * an inspector sink attached before the Runtime is ready.
 */
export type DehydrateOptions = {
  readonly within: Duration.Input;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: no sink unless given
  readonly inspector?: (record: InspectorRecord) => void;
};

/**
 * Captures one request's data from a fresh Runtime of `setup`: it readies the Runtime, calls
 * `prepare` once, settles within `within`, captures, disposes, and resolves the payload.
 *
 * **When to use**
 *
 * In a server render, with a setup built from the request's authentication and no persistence.
 *
 * **Details**
 *
 * `prepare` is synchronous: it may ensure and create actors and send to them; a promise it returns
 * is rejected, never awaited. The Runtime is never returned or shared. Its request token is React's
 * request cache's in a server component render, so a layout and a page of one request share it;
 * elsewhere each call is its own request.
 *
 * **Gotchas**
 *
 * - A setup with persistence is a type error, and rejects with `DehydratePersistentSetup` when
 *   untyped. Settling past `within` resolves the data present and reports `DehydrateUnsettled`
 *   where the payload is applied.
 * - A host with no request cache that captures several segments of one first load must give them
 *   one request: capture them in one `dehydrate`, or a client before ready refuses the second
 *   with `HydrationCrossRequest`.
 */
// RETURN_TYPE: the Plan's public contract, a payload of the setup's app.
// RETURN_TYPE: the Plan's public contract, a payload of the setup's app.
export const dehydrate = <R, A extends App>(
  setup: RuntimeSetup<R, A, false>,
  prepare: (runtime: Runtime<R, A>) => void,
  options: DehydrateOptions,
): Promise<Hydration<A>> =>
  captureRequest(setup, prepare, options).then(
    // SAFETY: a captured envelope of the setup's app is the payload its type names.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Hydration is the envelope's opaque face
    (envelope) => envelope as Hydration<A> & typeof envelope,
  );
