import { Context, type Effect, type Exit, type Schema } from "effect";
import type { Fields, StructType } from "../contract.ts";
import type { StorageReason } from "../core/catalog.ts";
import type { Values } from "../core/compiled.ts";

/**
 * Where a call, write, load or trace event came from: its tab's name and which open of that tab it
 * is, counted from 1. A reload is the same tab's next open.
 */
export type TabOpen = { readonly name: string; readonly open: number };

/**
 * Why a fake broke: no route, an input its fields reject, a throw, a stream no placement opened, or
 * a handler answering with a connection error.
 */
export type FakeErrorReason =
  | "NoRoute"
  | "InvalidInput"
  | "Crashed"
  | "UnplacedStream"
  | "InvalidRefusal";

/**
 * Status of a store write batch recorded in traces and batches.
 */
export type WriteBatchStatus =
  | { readonly status: "held" | "aborted" }
  | { readonly status: "landed"; readonly landing: number }
  | { readonly status: "refused"; readonly reason: StorageReason };

/**
 * What happened to one call of an endpoint.
 *
 * **Details**
 *
 * `answered`: the handler ran and its Exit was delivered. `held at request`: waiting for
 * `release`, the handler not run. `held at response`: the handler ran, its answer waits for
 * `release`. `dropped at request`: failed `Fake.Lost`, the handler never ran. `dropped at
 * response`: the handler ran and its answer was lost. `refused at request`: the connection was
 * refused before the server, the handler never ran. `closed at response`: the handler ran and the
 * connection closed before its answer. `late`: waiting out its delay on the caller's clock, its
 * handler not run yet. `never`: never answered. `handled`: released after its waiter was gone (its
 * tab dead, or its commit's deadline passed), so the handler ran and nothing was delivered.
 */
export type CallStatus =
  | "answered"
  | "held at request"
  | "held at response"
  | "dropped at request"
  | "dropped at response"
  | "refused at request"
  | "closed at response"
  | "late"
  | "never"
  | "handled";

/**
 * One call an endpoint received: its request, the tab it came from, the index of the step during
 * which it arrived (-1 at the tab's first open) and its status.
 */
export type CallEntry<I = Values> = {
  readonly input: I;
  readonly tab: TabOpen;
  readonly step: number;
  readonly status: CallStatus;
};

/**
 * Which endpoint of which server a logged call reached, by name: the run's call log mixes every
 * server of the run, so it names them as text; a typed read is `read(endpoint)`.
 */
export type CallName = { readonly server: string; readonly endpoint: string };

/**
 * One endpoint of a fake server: its request fields, its answer's Schemas and its handler.
 */
export type Endpoint<T, F extends Fields, S extends Schema.Top, X extends Schema.Top> = {
  readonly request: F;
  readonly success: S;
  readonly failure: X;
  // The request field whose value the server answers once: a repeated value hears the first answer.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an endpoint names its idempotency key only when it has one
  readonly idempotencyKey?: keyof F & string;
  // A property, not a method: a handler reading a truth the server lacks fails to compile.
  readonly handle: (
    truth: T,
    request: StructType<F>,
  ) => { readonly truth: T; readonly exit: Exit.Exit<S["Type"], X["Type"]> };
};

/**
 * One control of a fake server: its input fields and how it changes truth.
 */
export type Control<T, F extends Fields> = {
  readonly fields: F;
  // A property, not a method: as an endpoint's handle.
  readonly apply: (truth: T, input: StructType<F>) => T;
};

// FLOW_STATE_ALLOW_UNKNOWN: a server's endpoints each have their own truth and types; the run reads them erased.
export type AnyEndpoint = Endpoint<unknown, Fields, Schema.Top, Schema.Top>;

// FLOW_STATE_ALLOW_UNKNOWN: a server's controls each have their own truth and input; the run reads them erased.
export type AnyControl = Control<unknown, Fields>;

/**
 * A fake server as the run reads it: its name, its truth's Schema and start, its endpoints and
 * its controls. Its identity is the server's.
 */
export type AnyServer = {
  readonly name: string;
  readonly truth: Schema.Top;
  // FLOW_STATE_ALLOW_UNKNOWN: a value of the server's own truth Schema.
  readonly initial: unknown;
  readonly endpoints: Readonly<Record<string, AnyEndpoint>>;
  readonly controls: Readonly<Record<string, AnyControl>>;
  // FLOW_STATE_ALLOW_UNKNOWN: the server's own lost error, typed where it is declared.
  readonly lost: () => unknown;
};

// FLOW_STATE_ALLOW_UNKNOWN: an endpoint answers with its own types; the world passes them through.
type Erased = (request: Values) => Effect.Effect<unknown, unknown>;

/**
 * The run's fake servers, as a service: every port fake reaches its server through it.
 */
export class FakeWorld extends Context.Service<
  FakeWorld,
  {
    readonly serve: (server: AnyServer) => Readonly<Record<string, Erased>>;
    // A broken fake, such as a request no route serves: it ends the step with StoryFakeError.
    readonly fault: (reason: FakeErrorReason, problem: string) => void;
    readonly registerStream: (contractId: string, keyFields: ReadonlyArray<string>) => void;
  }
>()("flow-state/testing/FakeWorld") {}
