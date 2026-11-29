// @effect-diagnostics unstableApiUsage:off -- Fake.http gives the HttpClient a real adapter takes
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Effectable,
  Exit,
  Formatter,
  Inspectable,
  Layer,
  Option,
  Pipeable,
  Predicate,
  Record,
  Result,
  Schema,
  Stream,
} from "effect";
import {
  HttpClient,
  HttpClientError,
  type HttpClientRequest,
  HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";
import type { Fields, StructType } from "../../contract.ts";
import type { Values } from "../../core/compiled.ts";
import { intakeWithCause } from "../../core/intake.ts";
import { sameValue } from "../../core/same.ts";
import { StorageReason } from "../../core/catalog.ts";
import { layerMemory } from "../platform/memory.ts";
import type { MutationKind } from "./mutations.ts";
import { makeFakeStream } from "./stream-fake.ts";
import {
  type At,
  type Cleanup,
  type ControlWord,
  DEFAULT_TAB,
  type FakeErrorReason,
  fakeFault,
  invalidCommand,
  invalidDuration,
  scriptFault,
  subjectAbsent,
  type Tab,
  type TabOpen,
  WorldWord,
} from "./steps.ts";
import { builder, entry } from "../../entry.ts";
import { flowError, invalid, raise, refuseWithCause } from "../../error.ts";

/**
 * A fake call's answer was lost: the lost error of a server that stands behind no port, such as one
 * that only holds truth for its controls. A server behind a port names the port's own error instead.
 */
export class FakeLost extends Schema.TaggedError<FakeLost>()("FakeLost", {}) {}

/**
 * A fake call's connection was refused before it reached its server: the error `refuse()` gives a
 * server that stands behind no port. A transport binding such as `Fake.http` maps it.
 */
export class FakeRefused extends Schema.TaggedError<FakeRefused>()("FakeRefused", {}) {}

/**
 * A fake call's connection closed after its server handled it, so the answer was lost: the error
 * `close()` gives a server that stands behind no port. A transport binding such as `Fake.http` maps it.
 */
export class FakeClosed extends Schema.TaggedError<FakeClosed>()("FakeClosed", {}) {}

// FLOW_STATE_ALLOW_UNKNOWN: a handler's failure, of its endpoint's own Schema.
const isConnectionError = (error: unknown) =>
  error instanceof FakeLost || error instanceof FakeRefused || error instanceof FakeClosed;

// What a refused or closed call fails with: Fake.Refused or Fake.Closed for a server behind no
// port, whose lost answer is Fake.Lost; a port's own lost error otherwise.
const connectionLost = (server: AnyServer, how: "refused" | "closed") => {
  const lost = server.lost();

  if (!(lost instanceof FakeLost)) return lost;

  return how === "refused" ? new FakeRefused() : new FakeClosed();
};

/**
 * A fake call's cleanup failed as the call was interrupted: the typed error of `cleanup("fails")`.
 */
export class FakeCleanupFailed extends Schema.TaggedError<FakeCleanupFailed>()(
  "FakeCleanupFailed",
  { endpoint: Schema.String },
) {}

/**
 * A fake call's cleanup died as the call was interrupted: the defect of `cleanup("dies")`.
 */
export class FakeCleanupDied extends Schema.TaggedError<FakeCleanupDied>()("FakeCleanupDied", {
  endpoint: Schema.String,
}) {}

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
type AnyEndpoint = Endpoint<unknown, Fields, Schema.Top, Schema.Top>;

// FLOW_STATE_ALLOW_UNKNOWN: a server's controls each have their own truth and input; the run reads them erased.
type AnyControl = Control<unknown, Fields>;

// What a server's types read of an endpoint: its request and its answer's Schemas.
type Described = Omit<AnyEndpoint, "handle">;

// FLOW_STATE_ALLOW_UNKNOWN: an endpoint of a server whose truth is `T`, its request and answer its own.
type EndpointOf<T> = Described & {
  readonly handle: (
    truth: T,
    request: never,
  ) => { readonly truth: T; readonly exit: Exit.Exit<unknown, unknown> };
};

// A control of a server whose truth is `T`, its input its own.
type ControlOf<T> = {
  readonly fields: Fields;
  readonly apply: (truth: T, input: never) => T;
};

// The run reads a server's endpoints and controls erased: it calls each only with its own server's
// truth and a request or input decoded by that endpoint's or control's own fields.
const erasedParts = <E, C>(endpoints: E, controls: C) =>
  // SAFETY: as above; `server` takes only endpoints and controls of its own truth.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each part's truth and request types are erased in the run and restored by its own handler
  ({ endpoints, controls }) as Pick<AnyServer, "endpoints" | "controls">;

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

/**
 * What a port fake gets from a server: each endpoint as a function from its request to an Effect
 * of its success, failing with its failure or the server's lost error `L`.
 */
export type ServiceOf<E extends Readonly<Record<string, Described>>, L> = {
  readonly [K in keyof E]: (
    request: StructType<E[K]["request"]>,
  ) => Effect.Effect<E[K]["success"]["Type"], E[K]["failure"]["Type"] | L>;
};

/**
 * An endpoint's wire words, and what `read(endpoint)` reads.
 */
export type EndpointHandle<I = Values> = {
  readonly "~endpoint": { readonly server: AnyServer; readonly name: string };
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom type: it carries the type for reads and holds no value
  readonly "~input"?: I;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public word: an omitted option takes its default
  readonly hold: (options?: { readonly at?: At; readonly times?: number }) => WorldWord;
  readonly release: () => WorldWord;
  readonly lose: () => WorldWord;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public word: an omitted option takes its default
  readonly drop: (options?: { readonly at?: At; readonly times?: number }) => WorldWord;
  // The next call's answer comes `after` later, on its caller's clock.
  readonly late: (after: Duration.Input) => WorldWord;
  // The next call is never answered.
  readonly never: () => WorldWord;
  // The next request reaches the server twice; its caller hears the first answer.
  readonly duplicate: () => WorldWord;
  // The next call's connection is refused before the server: its handler never runs.
  readonly refuse: () => WorldWord;
  // The next call's connection closes after its handler ran: its answer is lost.
  readonly close: () => WorldWord;
  // How the endpoint's next held call cleans up once interrupted.
  readonly cleanup: (outcome: Cleanup) => WorldWord;
};

/**
 * A declared fake server: an Effect of its endpoints for a port fake, with each endpoint's wire
 * words and each control's word as its properties.
 */
export type Server<
  T,
  E extends Readonly<Record<string, Described>>,
  C extends Readonly<Record<string, { readonly fields: Fields }>>,
  L = FakeLost,
> = Effect.Effect<ServiceOf<E, L>, never, FakeWorld> & {
  readonly "~server": AnyServer;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom type: it carries the type for reads and holds no value
  readonly "~truth"?: T;
} & { readonly [K in keyof E]: EndpointHandle<StructType<E[K]["request"]>> } & {
  readonly [K in keyof C]: (input: StructType<C[K]["fields"]>) => ControlWord;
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

const EndpointWireOptions = Schema.Struct({
  at: Schema.optionalKey(Schema.UndefinedOr(Schema.Literals(["request", "response"]))),
  times: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
});

const RefuseOptionsSchema = Schema.Struct({
  reason: StorageReason,
});

// FLOW_STATE_ALLOW_UNKNOWN: endpoint wire options checked at entry.
type WireOptionsInput = unknown;

const wireOptionsOf = (options: WireOptionsInput) => {
  if (options === undefined) return { at: "request" as const, times: undefined };

  const parsed = intakeWithCause(EndpointWireOptions, options, [], "configuration");

  if (Result.isFailure(parsed))
    return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

  return { at: parsed.success.value.at ?? ("request" as const), times: parsed.success.value.times };
};

/**
 * An endpoint's handle, the one constructor of its wire words: the sweep and the generator build
 * theirs with it, so every printed Story is one a person writes.
 */
// RETURN_TYPE: the EndpointHandle contract the Server type names for each endpoint.
export const endpointOf = (server: AnyServer, name: string): EndpointHandle => {
  const wire = (word: Extract<WorldWord, { readonly _tag: "wire" }>["word"], at: At, times = 1) =>
    WorldWord.wire({ server, endpoint: name, word, at, times });

  const handle: EndpointHandle = {
    "~endpoint": { server, name },
    hold: entry("Fake.endpoint.hold", (options) => {
      const { at, times } = wireOptionsOf(options);

      return wire("hold", at, times);
    }),
    release: builder("Fake.endpoint.release", () => wire("release", "request")),
    lose: builder("Fake.endpoint.lose", () => wire("lose", "response")),
    drop: entry("Fake.endpoint.drop", (options) => {
      const { at, times } = wireOptionsOf(options);

      return wire("drop", at, times);
    }),
    late: builder("Fake.endpoint.late", (after) =>
      WorldWord.late({ server, endpoint: name, after }),
    ),
    never: builder("Fake.endpoint.never", () => wire("never", "request")),
    duplicate: builder("Fake.endpoint.duplicate", () => wire("duplicate", "request")),
    refuse: builder("Fake.endpoint.refuse", () => wire("refuse", "request")),
    close: builder("Fake.endpoint.close", () => wire("close", "response")),
    cleanup: builder("Fake.endpoint.cleanup", (outcome) =>
      WorldWord.cleanup({ server, endpoint: name, outcome }),
    ),
  };

  Object.defineProperty(handle, "~endpoint", { enumerable: false });

  return handle;
};

type Held = {
  readonly server: AnyServer;
  readonly endpoint: string;
  readonly index: number;
  readonly tab: TabOpen;
  // FLOW_STATE_ALLOW_UNKNOWN: a handler's Exit, of its endpoint's own types.
  readonly exit: Option.Option<Exit.Exit<unknown, unknown>>;
  // FLOW_STATE_ALLOW_UNKNOWN: the held call's answer, of its endpoint's own types.
  readonly answer: Deferred.Deferred<unknown, unknown>;
};

type Logged = { readonly server: AnyServer; readonly endpoint: string; readonly entry: CallEntry };

// A wire word waiting for the endpoint's next call.
type Pending =
  | {
      readonly word: "hold" | "drop" | "never" | "duplicate" | "refuse" | "close";
      readonly at: At;
      readonly step: number;
    }
  | { readonly word: "late"; readonly after: Duration.Duration; readonly step: number };

type Armed = { readonly outcome: Cleanup; readonly step: number };

// The first answer an endpoint gave one value of its idempotency key.
type Answered = {
  readonly slot: string;
  // FLOW_STATE_ALLOW_UNKNOWN: a request field's value, of its endpoint's own Schema.
  readonly value: unknown;
  // FLOW_STATE_ALLOW_UNKNOWN: an answer of its endpoint's own types.
  readonly exit: Exit.Exit<unknown, unknown>;
};

/**
 * A broken fake a step found: why, and what broke.
 */
export type FakeFault = { readonly reason: FakeErrorReason; readonly problem: string };

/**
 * The fake servers between two steps, as `save` copies them: each server's truth, every call, each
 * endpoint's call count, the wire words still waiting, the cleanups armed for the next held calls,
 * the held calls, the handler faults, the answers whose waiter is gone, each idempotency key's
 * answer, each server's slot number and the network.
 */
export type ServersSaved = {
  // FLOW_STATE_ALLOW_UNKNOWN: each server's truth, of its own Schema.
  readonly truths: ReadonlyMap<AnyServer, unknown>;
  readonly log: ReadonlyArray<Logged>;
  readonly counts: ReadonlyMap<string, number>;
  readonly pending: ReadonlyMap<string, ReadonlyArray<Pending>>;
  readonly cleanups: ReadonlyMap<string, ReadonlyArray<Armed>>;
  readonly held: ReadonlyArray<Held>;
  readonly faults: ReadonlyArray<FakeFault>;
  // FLOW_STATE_ALLOW_UNKNOWN: held answers whose waiter was interrupted, of their endpoints' own types.
  readonly gone: ReadonlySet<Deferred.Deferred<unknown, unknown>>;
  readonly answers: ReadonlyArray<Answered>;
  readonly ids: ReadonlyMap<AnyServer, number>;
  readonly offline: boolean;
};

/**
 * The fake servers before anything reaches them: every server at its `initial`, online.
 */
export const noServers: ServersSaved = {
  truths: new Map(),
  log: [],
  counts: new Map(),
  pending: new Map(),
  cleanups: new Map(),
  held: [],
  faults: [],
  gone: new Set(),
  answers: [],
  ids: new Map(),
  offline: false,
};

// A copy that shares nothing a later step changes: log entries and truths are replaced, never
// changed, and a held call's answer is completed only while its open is alive, which a saved open no
// longer is once its fork has reloaded; so only the collections and the waiting words' queues are copied.
const serversOf = (saved: ServersSaved) => ({
  truths: new Map(saved.truths),
  log: [...saved.log],
  counts: new Map(saved.counts),
  pending: new Map(Array.from(saved.pending, ([slot, left]) => [slot, Array.from(left)])),
  cleanups: new Map(Array.from(saved.cleanups, ([slot, left]) => [slot, Array.from(left)])),
  held: [...saved.held],
  faults: [...saved.faults],
  gone: new Set(saved.gone),
  answers: [...saved.answers],
  ids: new Map(saved.ids),
  offline: saved.offline,
});

/**
 * A run's fake servers: their truth, every call each endpoint received, and the wire words.
 * `alive` says whether a tab's open may still be answered; `step` is the index of the step
 * running; `arrived` hears each call's log index as it arrives; `from` is where they start.
 */
export const makeWorld = (
  alive: (tab: TabOpen) => boolean,
  step: () => number,
  arrived: (index: number) => void,
  from: ServersSaved = noServers,
) => {
  const { truths, log, counts, pending, cleanups, held, faults, gone, answers, ids } =
    serversOf(from);

  let { offline } = from;

  const slot = (server: AnyServer, endpoint: string) => {
    if (!ids.has(server)) ids.set(server, ids.size);

    return `${ids.get(server)}.${endpoint}`;
  };

  const truthOf = (server: AnyServer) => (truths.has(server) ? truths.get(server) : server.initial);

  const mark = (index: number, status: CallStatus) => {
    const at = log[index];

    if (at !== undefined) log[index] = { ...at, entry: { ...at.entry, status } };
  };

  // The handler's answer to a request, or the first answer of its idempotency key, which runs the
  // handler once per key.
  const handled = (server: AnyServer, endpoint: string, input: Values) =>
    Option.flatMap(Option.fromUndefinedOr(server.endpoints[endpoint]), (it) => {
      const key = Option.map(Option.fromUndefinedOr(it.idempotencyKey), (field) => ({
        slot: slot(server, endpoint),
        value: input[field],
      }));

      const known = Option.flatMap(key, (k) =>
        Option.fromUndefinedOr(
          answers.find((a) => a.slot === k.slot && sameValue(a.value, k.value))?.exit,
        ),
      );

      if (Option.isSome(known)) return known;

      return Result.match(
        Result.try(() => it.handle(truthOf(server), input)),
        {
          onFailure: () => {
            faults.push({
              reason: "Crashed",
              problem: `${server.name}.${endpoint}'s handler threw`,
            });

            return Option.none();
          },
          onSuccess: (out) => {
            if (Option.exists(Exit.findErrorOption(out.exit), isConnectionError)) {
              faults.push({
                reason: "InvalidRefusal",
                problem: `${server.name}.${endpoint}'s handler answered a connection error`,
              });

              return Option.none();
            }

            truths.set(server, out.truth);

            if (Option.isSome(key)) answers.push({ ...key.value, exit: out.exit });

            return Option.some(out.exit);
          },
        },
      );
    });

  // A held call waits for its answer; interrupted, its waiter is gone, and the cleanup armed for it
  // dies or fails.
  const wait = (entry: Held) => {
    held.push(entry);
    const key = slot(entry.server, entry.endpoint);
    const armed = Option.fromUndefinedOr(cleanups.get(key)?.shift());
    const endpoint = `${entry.server.name}.${entry.endpoint}`;

    const cleanup = Option.match(armed, {
      onNone: () => Effect.void,
      onSome: ({ outcome }) =>
        outcome === "fails"
          ? Effect.fail(new FakeCleanupFailed({ endpoint }))
          : Effect.die(new FakeCleanupDied({ endpoint })),
    });

    return Deferred.await(entry.answer).pipe(
      Effect.onInterrupt(() =>
        Effect.sync(() => void gone.add(entry.answer)).pipe(Effect.andThen(cleanup)),
      ),
    );
  };

  const logged = (tab: TabOpen, server: AnyServer, endpoint: string, input: Values) => {
    const index =
      log.push({
        server,
        endpoint,
        entry: { input, tab, step: step(), status: "answered" },
      }) - 1;

    const key = slot(server, endpoint);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    arrived(index);

    return index;
  };

  const answered = (server: AnyServer, endpoint: string, input: Values) =>
    Option.getOrElse(handled(server, endpoint, input), () => Effect.never);

  // A call as it arrived: its tab, endpoint, request and log index.
  type Arrived = {
    readonly tab: TabOpen;
    readonly server: AnyServer;
    readonly endpoint: string;
    readonly input: Values;
    readonly index: number;
  };

  const hold = (call: Arrived, exit: Held["exit"]) =>
    wait({ ...call, exit, answer: Deferred.makeUnsafe() });

  // The answer comes `after` later, on the caller's clock; a dead open's clock never moves.
  const late = (call: Arrived, after: Duration.Duration) => {
    if (Duration.isZero(after)) return answered(call.server, call.endpoint, call.input);
    mark(call.index, "late");

    // The answer's wait is armed after the calling slice's own deadlines, so at one due time the
    // commit's deadline, armed when the commit started, comes first.
    return Effect.yieldNow.pipe(
      // oxlint-disable-next-line no-restricted-properties -- a late answer waits on the calling open's TestClock, which only the Story's advance moves
      Effect.andThen(Effect.sleep(after)),
      Effect.andThen(
        Effect.suspend(() => {
          if (!alive(call.tab)) return Effect.never;
          mark(call.index, "answered");

          return answered(call.server, call.endpoint, call.input);
        }),
      ),
    );
  };

  // What each wire word does to the call it waits for.
  const WORDS: Record<
    Exclude<Pending["word"], "late">,
    (call: Arrived, at: At) => Effect.Effect<unknown, unknown>
  > = {
    never: (call) => {
      mark(call.index, "never");

      return Effect.never;
    },
    // The request reaches the server twice; its caller hears the first answer.
    duplicate: (call) => {
      const twice = logged(call.tab, call.server, call.endpoint, call.input);
      const first = handled(call.server, call.endpoint, call.input);
      handled(call.server, call.endpoint, call.input);
      mark(twice, "answered");

      return Option.getOrElse(first, () => Effect.never);
    },
    refuse: (call) => {
      mark(call.index, "refused at request");

      return Effect.fail(connectionLost(call.server, "refused"));
    },
    close: (call) => {
      handled(call.server, call.endpoint, call.input);
      mark(call.index, "closed at response");

      return Effect.fail(connectionLost(call.server, "closed"));
    },
    hold: (call, at) => {
      mark(call.index, at === "request" ? "held at request" : "held at response");

      return hold(
        call,
        at === "request" ? Option.none() : handled(call.server, call.endpoint, call.input),
      );
    },
    drop: (call, at) => {
      if (at === "response") handled(call.server, call.endpoint, call.input);
      mark(call.index, at === "response" ? "dropped at response" : "dropped at request");

      return Effect.fail(call.server.lost());
    },
  };

  const call =
    // RETURN_TYPE: the erased endpoint the world serves; the Server type restores its own types.
    (tab: TabOpen, server: AnyServer, endpoint: string): Erased =>
      (input) =>
        Effect.suspend(() => {
          // A dead tab's fibers never run again, so this is unreachable; it reaches no server.
          if (!alive(tab)) return Effect.never;
          const next = offline ? undefined : pending.get(slot(server, endpoint))?.shift();
          const index = logged(tab, server, endpoint, input);

          // Offline, a call never reaches its server: it is lost at request, words untouched.
          if (offline) {
            mark(index, "dropped at request");

            return Effect.fail(server.lost());
          }

          if (next === undefined) return answered(server, endpoint, input);

          return next.word === "late"
            ? late({ tab, server, endpoint, input, index }, next.after)
            : WORDS[next.word]({ tab, server, endpoint, input, index }, next.at);
        });

  const release = (server: AnyServer, endpoint: string, lost: boolean) => {
    const at = held.findIndex((h) => h.server === server && h.endpoint === endpoint);

    const entry =
      held[at] ?? invalidCommand("NothingHeld", `nothing held at ${server.name}.${endpoint}`);

    held.splice(at, 1);
    const exit = Option.isSome(entry.exit) ? entry.exit : handled(server, endpoint, input(entry));

    if (Option.isSome(exit) && alive(entry.tab) && !gone.has(entry.answer)) {
      mark(entry.index, lost ? "dropped at response" : "answered");
      Deferred.doneUnsafe(entry.answer, lost ? Exit.fail(server.lost()) : exit.value);
    } else mark(entry.index, "handled");
  };

  const input = (entry: Held) => log[entry.index]?.entry.input ?? {};

  const control = (server: AnyServer, name: string, value: Values) =>
    Option.match(Option.fromUndefinedOr(server.controls[name]), {
      onNone: () => subjectAbsent(`${server.name} has no control ${name}`),
      onSome: (it) =>
        Result.match(
          Result.try(() => it.apply(truthOf(server), value)),
          {
            onFailure: () => fakeFault("Crashed", `${server.name}.${name} threw`),
            onSuccess: (truth) => void truths.set(server, truth),
          },
        ),
    });

  const waits = (server: AnyServer, endpoint: string, word: Pending, times: number) => {
    const key = slot(server, endpoint);
    pending.set(key, [...(pending.get(key) ?? []), ...Array.from({ length: times }, () => word)]);
  };

  return {
    save: () =>
      serversOf({
        truths,
        log,
        counts,
        pending,
        cleanups,
        held,
        faults,
        gone,
        answers,
        ids,
        offline,
      }),
    service: (tab: TabOpen) =>
      FakeWorld.of({
        serve: (server) =>
          Object.fromEntries(
            Object.keys(server.endpoints).map((endpoint) => [
              endpoint,
              call(tab, server, endpoint),
            ]),
          ),
        fault: (reason, problem) => void faults.push({ reason, problem }),
        registerStream: () => undefined,
      }),
    word: (word: WorldWord) =>
      WorldWord.$match(word, {
        control: ({ server, control: name, input: value }) => control(server, name, value),
        wire: ({ server, endpoint, word: kind, at, times }) => {
          if (kind === "release" || kind === "lose")
            return release(server, endpoint, kind === "lose");

          if (!Number.isInteger(times) || times < 1)
            scriptFault(
              `InvalidCount: ${kind} on ${server.name}.${endpoint} takes times of 1 or more`,
            );
          waits(server, endpoint, { word: kind, at, step: step() }, times);
        },
        late: ({ server, endpoint, after }) =>
          Option.match(
            Option.filter(
              Duration.fromInput(after),
              (d) => Duration.isFinite(d) && Duration.toMillis(d) >= 0,
            ),
            {
              onNone: () =>
                invalidDuration(
                  `InvalidDuration: late on ${server.name}.${endpoint} takes a duration of 0 or more`,
                ),
              onSome: (d) => waits(server, endpoint, { word: "late", after: d, step: step() }, 1),
            },
          ),
        cleanup: ({ server, endpoint, outcome }) => {
          const key = slot(server, endpoint);
          cleanups.set(key, [...(cleanups.get(key) ?? []), { outcome, step: step() }]);
        },
        storage: () => scriptFault("a storage word reached the fake servers"),
        stored: () => scriptFault("a storage word reached the fake servers"),
        mutated: () => scriptFault("a storage word reached the fake servers"),
        lockLost: () => scriptFault("a lock word reached the fake servers"),
        locksAbsent: () => scriptFault("a lock word reached the fake servers"),
        network: ({ word: kind }) => {
          offline = kind === "offline";
        },
      }),
    truthOf,
    calls: (server: AnyServer, endpoint: string) => counts.get(slot(server, endpoint)) ?? 0,
    log: () => [...log],
    // How many calls the log holds, read without copying it.
    logged: () => log.length,
    truths: () => new Map(truths),
    faults: () => [...faults],
    unused: () => [
      ...[...pending].flatMap(([key, left]) =>
        left.map((p) => `${p.word}${"at" in p ? ` at ${p.at}` : ""} on ${key} never used`),
      ),
      ...[...cleanups].flatMap(([key, left]) =>
        left.map((c) => `cleanup ${c.outcome} on ${key} never used`),
      ),
    ],
    unusedAt: () => [
      ...[...pending.values()].flatMap((left) => left.map((p) => p.step)),
      ...[...cleanups.values()].flatMap((left) => left.map((c) => c.step)),
    ],
    held: () =>
      held.map((h) => ({
        server: h.server,
        endpoint: h.endpoint,
        input: log[h.index]?.entry.input ?? {},
      })),
  };
};

/**
 * One endpoint's route over HTTP: the method and path a request comes on, how its request is read
 * from the request's JSON body and its headers (lower-cased), and the status a failure answers
 * with.
 *
 * **Details**
 *
 * `body` is the request's JSON body as the endpoint's request reads it; what `request` returns is
 * decoded by the endpoint's request fields before the server sees it, and a request they refuse is
 * the script fault `BadRequest`.
 */
export type Route<I> = {
  readonly method: string;
  readonly path: string;
  readonly request: (http: {
    readonly body: I;
    readonly headers: Readonly<Record<string, string>>;
  }) => I;
  readonly failure: number;
};

// A request's JSON body as the route reads it: an object, or no fields.
// RETURN_TYPE: the route's body, which the decoder alone would type as a record of unknowns.
const bodyOf = (request: HttpClientRequest.HttpClientRequest): Values =>
  Predicate.isTagged(request.body, "Uint8Array")
    ? Option.getOrElse(
        Option.filter(
          Schema.decodeUnknownOption(
            Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
          )(new TextDecoder().decode(request.body.body)),
          Predicate.isObject,
        ),
        () => ({}),
      )
    : {};

// An endpoint's Schema as the run reads it: a fake server's Schemas are plain data, which need no
// service to encode or decode.
// SAFETY: a fake server's request, success and failure Schemas need no service.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an endpoint's Schemas are erased in the run
const plain = (schema: Schema.Top) => schema as Schema.Codec<unknown, unknown>;

const syncHttpResponse = (
  request: HttpClientRequest.HttpClientRequest,
  text: string,
  status: number,
) => {
  const base = HttpClientResponse.fromWeb(
    request,
    new Response(text, { status, headers: { "content-type": "application/json" } }),
  );

  const bytes = new TextEncoder().encode(text);

  class FakeHttpClientResponse
    extends Inspectable.Class
    implements HttpClientResponse.HttpClientResponse
  {
    readonly [HttpIncomingMessage.TypeId] = HttpIncomingMessage.TypeId;
    readonly [HttpClientResponse.TypeId] = HttpClientResponse.TypeId;
    readonly request = request;
    readonly status = base.status;
    readonly url = base.url;
    readonly headers = base.headers;
    readonly cookies = base.cookies;
    readonly remoteAddress = base.remoteAddress;
    readonly text = Effect.succeed(text);
    readonly arrayBuffer = Effect.sync(() => bytes.slice().buffer);
    readonly json: Effect.Effect<Schema.Json, HttpClientError.HttpClientError> =
      text === ""
        ? Effect.succeed(null)
        : Schema.decodeEffect(Schema.fromJsonString(Schema.Json))(text).pipe(
            Effect.mapError(
              (cause) =>
                new HttpClientError.HttpClientError({
                  reason: new HttpClientError.DecodeError({ request, response: this, cause }),
                }),
            ),
          );
    readonly stream = Stream.succeed(bytes);
    readonly urlParamsBody = base.urlParamsBody;
    readonly formData = base.formData;
    readonly upgrade = base.upgrade;

    override toJSON() {
      return base.toJSON();
    }

    pipe() {
      return Pipeable.pipeArguments(this, arguments);
    }
  }

  return new FakeHttpClientResponse();
};

// An answer's JSON response, by its endpoint's own Schema.
// FLOW_STATE_ALLOW_UNKNOWN: a value of the endpoint's own success or failure Schema.
const answerOf = (
  request: HttpClientRequest.HttpClientRequest,
  schema: Schema.Top,
  value: unknown,
  status: number,
) =>
  Effect.map(
    Effect.orDie(
      Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.toCodecJson(plain(schema))))(value),
    ),
    (text) => syncHttpResponse(request, text, status),
  );

// The app's own HTTP adapter over one fake server: each route's request reaches its endpoint
// through the run's world, so every wire word acts on it as on a port fake's call.
const fakeHttp = <
  T,
  E extends Readonly<Record<string, Described>>,
  C extends Readonly<Record<string, { readonly fields: Fields }>>,
  L,
>(
  server: Server<T, E, C, L>,
  routes: { readonly [K in keyof E]?: Route<StructType<E[K]["request"]>> },
) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.map(FakeWorld, (world) => {
      const any = server["~server"];
      const served = world.serve(any);

      const routed: ReadonlyArray<readonly [string, Route<Values>]> = Object.entries(
        routes,
      ).flatMap(([name, route]) =>
        route === undefined
          ? []
          : // SAFETY: each route reads its own endpoint's request, which the run serves erased.
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the routes' request types are erased in the run
            [[name, route as Route<Values>] as const],
      );

      return HttpClient.make((request, url) =>
        Option.match(
          Option.fromUndefinedOr(
            routed.find(([, r]) => r.method === request.method && r.path === url.pathname),
          ),
          {
            onNone: () => {
              world.fault(
                "NoRoute",
                `NoRoute: ${server["~server"].name} has no route for ${request.method} ${url.pathname}`,
              );

              return Effect.never;
            },
            onSome: ([name, route]) => {
              const endpoint = any.endpoints[name];
              const call = served[name];

              if (endpoint === undefined || call === undefined) return Effect.never;

              const given = route.request({
                body: bodyOf(request),
                headers: { ...request.headers },
              });

              // The server reads only a request its endpoint's fields accept, as its handler would.
              if (!Schema.is(plain(Schema.Struct(endpoint.request)))(given)) {
                world.fault(
                  "InvalidInput",
                  `BadRequest: ${any.name}.${name} cannot read ${Formatter.formatJson(given)}`,
                );

                return Effect.never;
              }

              return Effect.matchEffect(call(given), {
                onSuccess: (value) => answerOf(request, endpoint.success, value, 200),
                onFailure: (error) =>
                  !isConnectionError(error) && Schema.is(endpoint.failure)(error)
                    ? answerOf(request, endpoint.failure, error, route.failure)
                    : Effect.fail(
                        new HttpClientError.HttpClientError({
                          reason: new HttpClientError.TransportError({ request, cause: error }),
                        }),
                      ),
              });
            },
          },
        ),
      );
    }),
  );

/**
 * A declared fake server as a value: an Effectable of its served endpoints, carrying its
 * declaration for the run.
 */
class FakeServer<A> extends Effectable.Class<A, never, FakeWorld> {
  readonly "~server": AnyServer;
  readonly #served: Effect.Effect<A, never, FakeWorld>;

  constructor(server: AnyServer, served: Effect.Effect<A, never, FakeWorld>) {
    super();
    this["~server"] = server;
    void Object.defineProperty(this, "~server", { enumerable: false });
    this.#served = served;
  }

  asEffect() {
    return this.#served;
  }
}

/**
 * Stands in for the world outside the app in a Story.
 *
 * **When to use**
 *
 * `Fake.server` once per outside system, with its truth, endpoints (`Fake.call`) and controls
 * (`Fake.control`); a port fake is a plain `Layer.effect` of the app's own service over it, given
 * to `Story.app` as a fixture. `Fake.storage` holds or refuses the run's store writes. `Fake.world`
 * runs a port fake outside a Story, as a contract test does.
 *
 * **Details**
 *
 * A handler is pure and synchronous: `handle(truth, request)` returns the next truth and an Exit of
 * the endpoint's own Schemas (`failure: Schema.Never` for none). Truth lives in the run and lasts across reloads. Wire words act on
 * an endpoint's next call (`hold`, `drop`) or its oldest held call (`release`, or `lose`, which
 * runs the handler as release does and loses its answer); they decide
 * delivery, never the answer, which is always a handler's. A call no word acts on is answered at
 * once. `cleanup("dies" | "fails")` arms the endpoint's next held call: interrupted, its cleanup
 * dies with `FakeCleanupDied` or fails with `FakeCleanupFailed`, as a request whose abort handler
 * throws does.
 *
 * `lost` names the error a lost answer fails with, once per server: the port's own (`() => new
 * NoResponse()`), so a port fake passes every call through with no mapping. An endpoint's failure
 * Schema may be the port's error class, so the server answers with it directly. A server behind no
 * port names `Fake.Lost`.
 *
 * ```ts
 * const Bank = Fake.server("Bank", { truth, initial, endpoints, lost: () => new NoResponse() })
 * const BankFake = Layer.effect(BankApi, Effect.map(Bank, (bank) => BankApi.of({ transfer: bank.transfer })))
 * ```
 *
 * **Gotchas**
 *
 * - A held call never released is never answered; only the commit's own deadline ends it.
 * - An endpoint or control named like a member of an Effectable (`pipe`, `asEffect`, `toJSON`,
 *   `toString`) shadows it.
 */
export const Fake = {
  server: entry(
    "Fake.server",
    // RETURN_TYPE: the Server contract keeps its truth, endpoints and controls.
    <
      T,
      const E extends Readonly<Record<string, EndpointOf<T>>>,
      const C extends Readonly<Record<string, ControlOf<T>>> = Record<never, never>,
      L = never,
    >(
      name: string,
      config: {
        readonly truth: Schema.Codec<T, unknown>;
        readonly initial: NoInfer<T>;
        readonly endpoints: E;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an omitted option takes its default
        readonly controls?: C & { readonly [K in keyof C & keyof E]: never };
        readonly lost: () => L;
      },
    ): Server<T, E, C, L> => {
      // A control named like an endpoint would shadow its handle, even where a cast passed it.
      const [clash, ...clashes] = Object.keys(config.controls ?? {})
        .filter((c) => c in config.endpoints)
        .map((c) =>
          invalid([name, "controls", c], "ControlNamedLikeEndpoint", { name: c, other: name }),
        );

      if (clash !== undefined) raise(flowError([clash, ...clashes]));

      const server: AnyServer = {
        name,
        truth: config.truth,
        initial: config.initial,
        ...erasedParts(config.endpoints, config.controls ?? {}),
        lost: config.lost,
      };

      const endpoints = Record.map(config.endpoints, (_, it) => endpointOf(server, it));

      const controls = Record.map(server.controls, (_, it) =>
        builder(`${name}.${it}`, (input: Values) =>
          WorldWord.control({ server, control: it, input }),
        ),
      );

      // SAFETY: the world serves each endpoint by its name, through that endpoint's own handler, whose Exit has its own Schemas' types.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a service built key by key from the server's endpoints
      const served = Effect.map(FakeWorld, (world) => world.serve(server) as ServiceOf<E, L>);

      // SAFETY: each endpoint's handle carries its own request type only as a phantom, and each control's word takes that control's own input.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the handles and words built from the declaration, under their own names
      return Object.assign(new FakeServer(server, served), endpoints, controls) as Server<
        T,
        E,
        C,
        L
      >;
    },
  ),
  call: builder(
    "Fake.call",
    // RETURN_TYPE: the Endpoint contract keeps its request, success and failure types.
    <T, const F extends Fields, S extends Schema.Top, X extends Schema.Top>(config: {
      readonly request: F;
      readonly success: S;
      readonly failure: X;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an endpoint names its idempotency key only when it has one
      readonly idempotencyKey?: keyof F & string;
      readonly handle: (
        truth: T,
        request: StructType<F>,
      ) => { readonly truth: T; readonly exit: Exit.Exit<S["Type"], X["Type"]> };
    }): Endpoint<T, F, S, X> => config,
  ),
  control: builder(
    "Fake.control",
    // RETURN_TYPE: the Control contract keeps its input type.
    <T, const F extends Fields>(
      fields: F,
      apply: (truth: T, input: StructType<F>) => T,
    ): Control<T, F> => ({ fields, apply }),
  ),
  /**
   * The run's fake servers as a Layer, each server at its `initial`: for a port fake outside a
   * Story.
   */
  world: Layer.sync(FakeWorld, () =>
    makeWorld(
      () => true,
      () => 0,
      () => undefined,
    ).service({ name: "main", open: 1 }),
  ),
  Lost: FakeLost,
  Refused: FakeRefused,
  Closed: FakeClosed,
  http: entry("Fake.http", fakeHttp),
  storage: {
    /**
     * A fresh fake store as a `Store` Layer, outside a Story: each app and scope keeps its own
     * records, which every later build of the same Layer loads, as a durable store's would. A
     * build's load claims its scope and fences every earlier build; its connection closes with its
     * scope. For `storeContract`, and for a setup's services in a test that builds the setup itself.
     */
    layer: entry("Fake.storage.layer", layerMemory),
    hold: builder("Fake.storage.hold", () => WorldWord.storage({ word: "hold", reason: "failed" })),
    /**
     * The next batch is refused with the store's own reason, `failed` when none is given, and
     * lands nothing.
     */
    refuse: entry(
      "Fake.storage.refuse",
      // RETURN_TYPE: a world word, as every storage word is.
      (options: { reason: StorageReason } = { reason: "failed" }): WorldWord => {
        const parsed = intakeWithCause(RefuseOptionsSchema, options, [], "configuration");

        if (Result.isFailure(parsed))
          return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

        return WorldWord.storage({ word: "refuse", reason: parsed.success.value.reason });
      },
    ),
    release: builder("Fake.storage.release", () =>
      WorldWord.storage({ word: "release", reason: "failed" }),
    ),
    /**
     * The oldest held write fails StorageFailure and lands nothing, as a store that took a write
     * and then refused it does (a transaction aborted on quota).
     */
    refuseHeld: builder("Fake.storage.refuseHeld", () =>
      WorldWord.storage({ word: "refuseHeld", reason: "aborted" }),
    ),
    /**
     * The next open's load fails, as a store that cannot be read does.
     */
    refuseLoad: builder("Fake.storage.refuseLoad", () =>
      WorldWord.storage({ word: "refuseLoad", reason: "failed" }),
    ),
    /**
     * Closes every live connection, as a version change does: each open's next call is refused
     * `closed`, for good; a batch already held still takes its own answer. The next open has its
     * own connection.
     */
    close: builder(
      "Fake.storage.close",
      // RETURN_TYPE: a world word, as every storage word is.
      (): WorldWord => WorldWord.storage({ word: "close", reason: "closed" }),
    ),
    /**
     * Evicts the scope: every record is removed and every live connection closed, as a browser
     * that clears an origin's storage does. A dishonest word: what the app saved is gone.
     */
    wipe: builder(
      "Fake.storage.wipe",
      // RETURN_TYPE: a world word, as every storage word is.
      (): WorldWord => WorldWord.storage({ word: "wipe", reason: "closed" }),
    ),
    /**
     * Applies one mutation of the records' alphabet to the stored records at once, as another
     * release or a damaged disk would leave them; the next open loads them. A kind that finds no
     * record to change is a script fault.
     */
    mutate: builder("Fake.storage.mutate", (kind: MutationKind) => WorldWord.mutated({ kind })),
    /**
     * Writes text under a key of the store at once, as another release or a damaged disk would
     * leave it; the next open loads it.
     */
    put: builder("Fake.storage.put", (key: string, text: string) =>
      WorldWord.stored({ key, text }),
    ),
  },
  /**
   * The platform's lock on the app's scope. `lose(tab)` takes the lock from the tab's live open
   * without telling it, as Safari does to a frozen page; `absent()`, before the first open, is a
   * platform with no lock, where every open owns and the last opener's load fences the others.
   */
  locks: {
    lose: builder(
      "Fake.locks.lose",
      // RETURN_TYPE: a world word, as every lock word is.
      (tab: Tab = DEFAULT_TAB): WorldWord => WorldWord.lockLost({ tab }),
    ),
    absent: builder(
      "Fake.locks.absent",
      // RETURN_TYPE: a world word, as every lock word is.
      (): WorldWord => WorldWord.locksAbsent(),
    ),
  },
  /**
   * The network as a whole: offline, every call is lost at request and reaches no server, and
   * waiting wire words wait for the network to come back online.
   */
  network: {
    offline: builder("Fake.network.offline", () => WorldWord.network({ word: "offline" })),
    online: builder("Fake.network.online", () => WorldWord.network({ word: "online" })),
  },
  stream: makeFakeStream(FakeWorld),
};
