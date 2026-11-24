import {
  Context,
  Deferred,
  Effect,
  Effectable,
  Exit,
  Layer,
  Option,
  Random,
  Record,
  Result,
  Schema,
} from "effect";
import type { Fields, StructType } from "../../contract.ts";
import type { Values } from "../../core/compiled.ts";
import { BatchFacts, type Purpose } from "../host.ts";
import { Store, StorageFailure, StoreScope, type StoreWrite } from "../store.ts";
import {
  type At,
  type Cleanup,
  type ControlWord,
  mainTab,
  scriptFault,
  type Tab,
  WorldWord,
} from "./steps.ts";
import { builder, entry } from "../../entry.ts";

/**
 * A fake call's answer was lost: the lost error of a server that stands behind no port, such as one
 * that only holds truth for its controls. A server behind a port names the port's own error instead.
 */
export class FakeLost extends Schema.TaggedError<FakeLost>()("FakeLost", {}) {}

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
 * response`: the handler ran and its answer was lost. `handled`: released after its waiter was
 * gone (its tab dead, or its commit's deadline passed), so the handler ran and nothing was
 * delivered.
 */
export type CallStatus =
  | "answered"
  | "held at request"
  | "held at response"
  | "dropped at request"
  | "dropped at response"
  | "handled";

/**
 * One call an endpoint received: its request, the tab it came from, the index of the step during
 * which it arrived (-1 at the tab's first open) and its status.
 */
export type CallEntry<I = Values> = {
  readonly input: I;
  readonly tab: Tab;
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
  readonly hold: (options?: { readonly at?: At }) => WorldWord;
  readonly release: () => WorldWord;
  readonly lose: () => WorldWord;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public word: an omitted option takes its default
  readonly drop: (options?: { readonly at?: At }) => WorldWord;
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
  { readonly serve: (server: AnyServer) => Readonly<Record<string, Erased>> }
>()("flow-state/testing/FakeWorld") {}

// RETURN_TYPE: the EndpointHandle contract the Server type names for each endpoint.
const endpointOf = (server: AnyServer, name: string): EndpointHandle => ({
  "~endpoint": { server, name },
  hold: (options) =>
    WorldWord.wire({ server, endpoint: name, word: "hold", at: options?.at ?? "request" }),
  release: () => WorldWord.wire({ server, endpoint: name, word: "release", at: "request" }),
  lose: () => WorldWord.wire({ server, endpoint: name, word: "lose", at: "response" }),
  drop: (options) =>
    WorldWord.wire({ server, endpoint: name, word: "drop", at: options?.at ?? "request" }),
  cleanup: (outcome) => WorldWord.cleanup({ server, endpoint: name, outcome }),
});

type Held = {
  readonly server: AnyServer;
  readonly endpoint: string;
  readonly index: number;
  readonly open: number;
  // FLOW_STATE_ALLOW_UNKNOWN: a handler's Exit, of its endpoint's own types.
  readonly exit: Option.Option<Exit.Exit<unknown, unknown>>;
  // FLOW_STATE_ALLOW_UNKNOWN: the held call's answer, of its endpoint's own types.
  readonly answer: Deferred.Deferred<unknown, unknown>;
};

type Logged = { readonly server: AnyServer; readonly endpoint: string; readonly entry: CallEntry };

type Pending = { readonly word: "hold" | "drop"; readonly at: At; readonly step: number };

type Armed = { readonly outcome: Cleanup; readonly step: number };

/**
 * The fake servers between two steps, as `save` copies them: each server's truth, every call, the
 * wire words still waiting, the cleanups armed for the next held calls, the held calls, the
 * handler faults, the answers whose waiter is gone, each server's slot number and the network.
 */
export type ServersSaved = {
  // FLOW_STATE_ALLOW_UNKNOWN: each server's truth, of its own Schema.
  readonly truths: ReadonlyMap<AnyServer, unknown>;
  readonly log: ReadonlyArray<Logged>;
  readonly pending: ReadonlyMap<string, ReadonlyArray<Pending>>;
  readonly cleanups: ReadonlyMap<string, ReadonlyArray<Armed>>;
  readonly held: ReadonlyArray<Held>;
  readonly faults: ReadonlyArray<string>;
  // FLOW_STATE_ALLOW_UNKNOWN: held answers whose waiter was interrupted, of their endpoints' own types.
  readonly gone: ReadonlySet<Deferred.Deferred<unknown, unknown>>;
  readonly ids: ReadonlyMap<AnyServer, number>;
  readonly offline: boolean;
};

/**
 * The fake servers before anything reaches them: every server at its `initial`, online.
 */
export const noServers: ServersSaved = {
  truths: new Map(),
  log: [],
  pending: new Map(),
  cleanups: new Map(),
  held: [],
  faults: [],
  gone: new Set(),
  ids: new Map(),
  offline: false,
};

// A copy that shares nothing a later step changes: log entries and truths are replaced, never
// changed, and a held call's answer is completed only while its open is alive, which a saved open no
// longer is once its fork has reloaded; so only the collections and the waiting words' queues are copied.
const serversOf = (saved: ServersSaved) => ({
  truths: new Map(saved.truths),
  log: [...saved.log],
  pending: new Map(Array.from(saved.pending, ([slot, left]) => [slot, Array.from(left)])),
  cleanups: new Map(Array.from(saved.cleanups, ([slot, left]) => [slot, Array.from(left)])),
  held: [...saved.held],
  faults: [...saved.faults],
  gone: new Set(saved.gone),
  ids: new Map(saved.ids),
  offline: saved.offline,
});

/**
 * A run's fake servers: their truth, every call each endpoint received, and the wire words.
 * `alive` says whether a tab's open may still be answered; `step` is the index of the step
 * running; `arrived` hears each call's log index as it arrives; `from` is where they start.
 */
export const makeWorld = (
  alive: (open: number) => boolean,
  step: () => number,
  arrived: (index: number) => void,
  from: ServersSaved = noServers,
) => {
  const { truths, log, pending, cleanups, held, faults, gone, ids } = serversOf(from);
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

  const handled = (server: AnyServer, endpoint: string, input: Values) =>
    Option.flatMap(Option.fromUndefinedOr(server.endpoints[endpoint]), (it) =>
      Result.match(
        Result.try(() => it.handle(truthOf(server), input)),
        {
          onFailure: () => {
            faults.push(`${server.name}.${endpoint}'s handler threw`);

            return Option.none();
          },
          onSuccess: (out) => {
            truths.set(server, out.truth);

            return Option.some(out.exit);
          },
        },
      ),
    );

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

  const call =
    // RETURN_TYPE: the erased endpoint the world serves; the Server type restores its own types.
    (open: number, server: AnyServer, endpoint: string): Erased =>
      (input) =>
        Effect.suspend(() => {
          // A dead tab's fibers never run again, so this is unreachable; it reaches no server.
          if (!alive(open)) return Effect.never;
          const next = offline ? undefined : pending.get(slot(server, endpoint))?.shift();

          const index =
            log.push({
              server,
              endpoint,
              entry: { input, tab: mainTab(open), step: step(), status: "answered" },
            }) - 1;

          arrived(index);

          // Offline, a call never reaches its server: it is lost at request, words untouched.
          if (offline) {
            mark(index, "dropped at request");

            return Effect.fail(server.lost());
          }

          const hold = (exit: Held["exit"]) =>
            wait({
              server,
              endpoint,
              index,
              open,
              exit,
              answer: Deferred.makeUnsafe(),
            });

          if (next === undefined)
            return Option.getOrElse(handled(server, endpoint, input), () => Effect.never);

          if (next.word === "hold" && next.at === "request") {
            mark(index, "held at request");

            return hold(Option.none());
          }

          if (next.word === "hold") {
            mark(index, "held at response");

            return hold(handled(server, endpoint, input));
          }

          if (next.at === "response") {
            handled(server, endpoint, input);
            mark(index, "dropped at response");
          } else mark(index, "dropped at request");

          return Effect.fail(server.lost());
        });

  const release = (server: AnyServer, endpoint: string, lost: boolean) => {
    const at = held.findIndex((h) => h.server === server && h.endpoint === endpoint);
    const entry = held[at] ?? scriptFault(`nothing held at ${server.name}.${endpoint}`);
    held.splice(at, 1);
    const exit = Option.isSome(entry.exit) ? entry.exit : handled(server, endpoint, input(entry));

    if (Option.isSome(exit) && alive(entry.open) && !gone.has(entry.answer)) {
      mark(entry.index, lost ? "dropped at response" : "answered");
      Deferred.doneUnsafe(entry.answer, lost ? Exit.fail(server.lost()) : exit.value);
    } else mark(entry.index, "handled");
  };

  const input = (entry: Held) => log[entry.index]?.entry.input ?? {};

  const control = (server: AnyServer, name: string, value: Values) =>
    Option.match(Option.fromUndefinedOr(server.controls[name]), {
      onNone: () => scriptFault(`${server.name} has no control ${name}`),
      onSome: (it) =>
        Result.match(
          Result.try(() => it.apply(truthOf(server), value)),
          {
            onFailure: () => scriptFault(`${server.name}.${name} threw`),
            onSuccess: (truth) => void truths.set(server, truth),
          },
        ),
    });

  return {
    save: () => serversOf({ truths, log, pending, cleanups, held, faults, gone, ids, offline }),
    service: (open: number) =>
      FakeWorld.of({
        serve: (server) =>
          Object.fromEntries(
            Object.keys(server.endpoints).map((endpoint) => [
              endpoint,
              call(open, server, endpoint),
            ]),
          ),
      }),
    word: (word: WorldWord) =>
      WorldWord.$match(word, {
        control: ({ server, control: name, input: value }) => control(server, name, value),
        wire: ({ server, endpoint, word: kind, at }) => {
          if (kind === "release" || kind === "lose")
            return release(server, endpoint, kind === "lose");
          const key = slot(server, endpoint);
          pending.set(key, [...(pending.get(key) ?? []), { word: kind, at, step: step() }]);
        },
        cleanup: ({ server, endpoint, outcome }) => {
          const key = slot(server, endpoint);
          cleanups.set(key, [...(cleanups.get(key) ?? []), { outcome, step: step() }]);
        },
        storage: () => scriptFault("a storage word reached the fake servers"),
        stored: () => scriptFault("a storage word reached the fake servers"),
        network: ({ word: kind }) => {
          offline = kind === "offline";
        },
      }),
    truthOf,
    calls: (server: AnyServer, endpoint: string) =>
      log.filter((l) => l.server === server && l.endpoint === endpoint).map((l) => l.entry),
    log: () => [...log],
    truths: () => new Map(truths),
    faults: () => [...faults],
    unused: () => [
      ...[...pending].flatMap(([key, left]) =>
        left.map((p) => `${p.word} at ${p.at} on ${key} never used`),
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
 * One write batch the run's store received.
 *
 * **Details**
 *
 * `keys` names every key the batch writes, `removes` those among them it deletes. `status`: `held`
 * waits for `Fake.storage.release()`; `landed` is in the store; `refused` failed
 * `StorageFailure`; `aborted` was released after its tab died, so it never landed. `step` is the
 * index of the step that issued it; `answered` is the index of the step whose end first saw it
 * landed, refused or aborted, and `None` while it is held.
 */
export type Batch = {
  readonly tab: Tab;
  readonly purpose: Purpose;
  readonly keys: ReadonlyArray<string>;
  readonly removes: ReadonlyArray<string>;
  readonly acknowledges: ReadonlyArray<string>;
  readonly status: "held" | "landed" | "refused" | "aborted";
  readonly step: number;
  readonly answered: Option.Option<number>;
};

const issuedAs = { hold: "held", refuse: "refused" } as const;

type Out = {
  readonly batch: Batch;
  readonly writes: ReadonlyArray<StoreWrite>;
  readonly answer: Deferred.Deferred<void, StorageFailure>;
};

/**
 * The store between two steps, as `save` copies it: its records, the storage words still armed,
 * the refused loads still waiting, and every batch it received with its writes.
 */
export type StoreSaved = {
  readonly data: ReadonlyMap<string, string>;
  readonly next: ReadonlyArray<{ readonly word: "hold" | "refuse"; readonly step: number }>;
  readonly loads: ReadonlyArray<{ readonly step: number }>;
  readonly batches: ReadonlyArray<Out>;
};

/**
 * The store before anything is written: no records, words or batches.
 */
export const noStore: StoreSaved = { data: new Map(), next: [], loads: [], batches: [] };

// Batches are replaced, never changed, and a fork's reload ends every held one of the saved open
// before its waiter could be completed; so only the collections are copied.
const storeOf = (saved: StoreSaved) => ({
  data: new Map(saved.data),
  next: [...saved.next],
  loads: [...saved.loads],
  batches: [...saved.batches],
});

/**
 * The run's durable store: its records, the batches it received, and the storage words. `issued`
 * hears each batch's index as it is issued; `step` is the index of the step running; a `seed`
 * shuffles the order each open loads the records in; `from` is where it starts.
 */
export const makeStore = (
  alive: (open: number) => boolean,
  issued: (index: number) => void,
  step: () => number,
  seed: Option.Option<number>,
  from: StoreSaved = noStore,
) => {
  const { data, next, loads, batches } = storeOf(from);

  const apply = (writes: ReadonlyArray<StoreWrite>) => {
    for (const w of writes)
      Option.match(w.value, {
        onNone: () => data.delete(w.key),
        onSome: (value) => data.set(w.key, value),
      });
  };

  const mark = (out: Out, status: Batch["status"]) => {
    batches[batches.indexOf(out)] = {
      ...out,
      batch: { ...out.batch, status, answered: Option.some(step()) },
    };
  };

  return {
    save: () => storeOf({ data, next, loads, batches }),
    data: () => new Map(data),
    batches: () => batches.map((b) => b.batch),
    // RETURN_TYPE: the Store a tab's open writes to.
    at: (open: number): Store["Service"] => ({
      load: Effect.suspend(() =>
        loads.shift() === undefined
          ? Option.match(seed, {
              onNone: () => Effect.sync(() => new Map(data)),
              onSome: (given) =>
                Effect.suspend(() => Random.shuffle([...data])).pipe(
                  Effect.map((entries) => new Map(entries)),
                  Random.withSeed(`${given}:${open}`),
                ),
            })
          : Effect.fail(new StorageFailure({ reason: "failed" })),
      ),
      write: (writes) =>
        Effect.flatMap(Effect.service(BatchFacts), ({ purpose, acknowledges }) => {
          // A dead tab's fibers never run again, so this is unreachable; it writes nothing.
          if (!alive(open)) return Effect.never;
          const word = next.shift()?.word;
          const answer = Deferred.makeUnsafe<void, StorageFailure>();

          const status = word === undefined ? "landed" : issuedAs[word];
          const at = step();

          const batch: Batch = {
            tab: mainTab(open),
            purpose,
            keys: writes.map((w) => w.key),
            removes: writes.flatMap((w) => (Option.isNone(w.value) ? [w.key] : [])),
            acknowledges,
            status,
            step: at,
            answered: status === "held" ? Option.none() : Option.some(at),
          };

          if (status === "landed") apply(writes);
          issued(batches.push({ batch, writes, answer }) - 1);

          if (status === "held") return Deferred.await(answer);

          return status === "refused"
            ? Effect.fail(new StorageFailure({ reason: "failed" }))
            : Effect.void;
        }),
    }),
    put: (key: string, text: string) => void data.set(key, text),
    word: (word: "hold" | "refuse" | "release" | "refuseHeld" | "refuseLoad") => {
      if (word === "refuseLoad") return void loads.push({ step: step() });

      if (word === "hold" || word === "refuse") return void next.push({ word, step: step() });

      const out =
        batches.find((b) => b.batch.status === "held") ?? scriptFault("nothing held at the store");

      if (word === "refuseHeld") {
        mark(out, "refused");
        Deferred.doneUnsafe(out.answer, Exit.fail(new StorageFailure({ reason: "aborted" })));

        return;
      }

      apply(out.writes);
      mark(out, "landed");
      Deferred.doneUnsafe(out.answer, Exit.void);
    },
    abortHeld: (open: number) => {
      for (const out of batches.filter(
        (b) => b.batch.status === "held" && b.batch.tab.open === open,
      ))
        mark(out, "aborted");
    },
    landHeld: (open: number) => {
      for (const out of batches.filter(
        (b) => b.batch.status === "held" && b.batch.tab.open === open,
      )) {
        apply(out.writes);
        mark(out, "landed");
      }
    },
    unused: () => [
      ...next.map(({ word }) => `storage ${word} never used`),
      ...loads.map(() => "storage refuseLoad never used"),
    ],
    unusedAt: () => [...next.map((p) => p.step), ...loads.map((p) => p.step)],
    heldWrites: () =>
      batches.flatMap((b) => (b.batch.status === "held" ? [b.batch.acknowledges] : [])),
  };
};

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
      const server: AnyServer = {
        name,
        truth: config.truth,
        initial: config.initial,
        ...erasedParts(config.endpoints, config.controls ?? {}),
        lost: config.lost,
      };

      const endpoints = Record.map(config.endpoints, (_, it) => endpointOf(server, it));

      const controls = Record.map(
        server.controls,
        (_, it) => (input: Values) => WorldWord.control({ server, control: it, input }),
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
    ).service(0),
  ),
  Lost: FakeLost,
  storage: {
    /**
     * A fresh fake store as a `Store` Layer, outside a Story: each app and scope keeps its own
     * records, which every later build of the same Layer loads, as a durable store's would. For
     * `storeContract`, and for a setup's services in a test that builds the setup itself.
     */
    layer: entry("Fake.storage.layer", () => {
      const scopes = new Map<string, Map<string, Map<string, string>>>();

      return Layer.effect(
        Store,
        Effect.map(Effect.service(StoreScope), ({ app, scope }) => {
          const byScope = scopes.get(app) ?? new Map<string, Map<string, string>>();
          const records = byScope.get(scope) ?? new Map<string, string>();
          byScope.set(scope, records);
          scopes.set(app, byScope);

          return Store.of({
            load: Effect.sync(() => new Map(records)),
            write: (batch) =>
              Effect.sync(() => {
                for (const w of batch)
                  Option.match(w.value, {
                    onNone: () => records.delete(w.key),
                    onSome: (value) => records.set(w.key, value),
                  });
              }),
          });
        }),
      );
    }),
    hold: builder("Fake.storage.hold", () => WorldWord.storage({ word: "hold" })),
    refuse: builder("Fake.storage.refuse", () => WorldWord.storage({ word: "refuse" })),
    release: builder("Fake.storage.release", () => WorldWord.storage({ word: "release" })),
    /**
     * The oldest held write fails StorageFailure and lands nothing, as a store that took a write
     * and then refused it does (a transaction aborted on quota).
     */
    refuseHeld: builder("Fake.storage.refuseHeld", () => WorldWord.storage({ word: "refuseHeld" })),
    /**
     * The next open's load fails, as a store that cannot be read does.
     */
    refuseLoad: builder("Fake.storage.refuseLoad", () => WorldWord.storage({ word: "refuseLoad" })),
    /**
     * Writes text under a key of the store at once, as another release or a damaged disk would
     * leave it; the next open loads it.
     */
    put: builder("Fake.storage.put", (key: string, text: string) =>
      WorldWord.stored({ key, text }),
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
};
