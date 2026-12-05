# Operations & Feeds

Reads, writes, live streams, commit outcomes, multiplex hubs, and operation contract types. See the [Writes](/network/writes) guide or [API overview](/reference).

---

## Reads, Writes & Streams

### resource

`function`

Declares a resource: a server read that every machine shares, named by its input and key. Flow
caches one answer per key, runs at most one request per key at a time, and serves the cached
answer while it is fresh.

**When to use**

For data you fetch and show, such as a balance or search results. Use `stream` when the server
pushes changes, and `transaction` when the call changes something on the server.

**Example — A balance every screen shares**

```ts
import { Schema } from "effect";
import { resource } from "flow-state";
import { BankApi } from "./bank-api";

export const accountBalance = resource({
  id: "Bank/balance",
  input: { account: Schema.String },
  key: ["account"],
  staleTime: "1 minute",
  gcTime: "5 minutes",
  services: [BankApi],
  lookup: (input) => BankApi.use((bank) => bank.balance(input.account)),
});
```

#### `id`

Names the read in traces, Stories, `flow check` and error messages; unique in an app.

#### `input`

The fields a read is asked with, as Schema fields: `{ account: Schema.String }`.

#### `key`

The input fields that name one cached answer. Readers asking with the same key share it
and its request; a different key is a separate answer.

#### `services`

The Effect services `lookup` uses, such as an API client: `[BankApi]`. The runtime setup
provides them, so a Story can swap in a fake.

#### `staleTime`

How long an answer counts as fresh, such as `"1 minute"`. A read inside it returns the
cached answer without a request; a read after it asks the server again.

#### `gcTime`

How long an answer is kept once no machine reads it, such as `"5 minutes"`, so a screen
that comes back finds it.

#### `lookup`

Runs the read for one input. Its success is the answer; its typed failures become the
failure endings the definition maps.

#### `persist` _optional_

Saves the answer on the device, so a reload shows it before the server answers. Needs
`output`; `false` by default.

#### `output` _optional_

The Schema of the answer, which a saved answer is written and read back by. Required with
`persist: true`.

**Details**

A resource is inert until a machine reads it through the operation its definition binds with
`.outcomes(...)`. Inside `staleTime` a read returns the cached answer; after it, the read asks
the server again. Once no machine reads a key, its answer stays for `gcTime`, then is dropped.

**Gotchas**

- `persist: true` needs `output`: a saved answer is written and read back through it.
- Key fields must be required input fields.

---

### transaction

`function`

Declares a transaction: a server write, named by its input and key. Flow sends it as the key's
lane allows, keeps one Attempt id across retries, and reports how it ended: success, failure,
not sent, or unknown when the reply never came back.

**When to use**

For a call that changes something on the server, such as a deposit or a rename. Use `resource`
to read data, and `stream` when the server pushes changes.

**Example — A deposit the server dedupes by attempt**

```ts
import { Effect, Schema } from "effect";
import { Outcome, transaction } from "flow-state";
import { BankApi } from "./bank-api";

export const deposit = transaction({
  id: "Bank/deposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject",
  services: [BankApi],
  commit: (input, { attempt }) =>
    BankApi.use((bank) => bank.deposit({ ...input, key: attempt.id })).pipe(
      Effect.flatMap((done) => Outcome.success(done)),
      Effect.catchTag("Declined", (error) => Outcome.failure(error)),
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});
```

#### `id`

Names the write in traces, Stories, `flow check` and error messages; unique in an app.

#### `input`

The fields the write sends, as Schema fields: `{ account: Schema.String }`. A commit's
input is decoded once, when the machine commits it.

#### `key`

The input fields that name what the write changes. Writes with the same key share one lane,
where `concurrency` decides what a second one does; writes with different keys run side by
side.

#### `concurrency`

What a second write does while one is in flight on the same key.

```ts
concurrency: "reject"    // refused with NotSent { Rejected }; the first one stands
concurrency: "latest"    // waits behind the first; a newer one replaces it (Superseded)
concurrency: "serialize" // waits behind the first, every one sent in order
concurrency: "cancel"    // the first is interrupted, and the new one is sent
```

#### `services`

The Effect services `commit` uses, such as an API client: `[BankApi]`. The runtime setup
provides them, so a Story can swap in a fake.

#### `commit`

Runs the write. It gets the decoded input and `{ attempt, progress, basedOn }`, and ends in
`Outcome.success`, `Outcome.failure` or `Outcome.unknown`: sent, but no answer came back.
Put `attempt.id` on the wire as the idempotency key; it is the same on every retry.

#### `idempotency` _optional_

What the server dedupes retries by. The default, `"attempt"`, is the Attempt's id, the same
on every send of one write; naming input fields instead dedupes by their values.

#### `progress` _optional_

The Schema of what `commit` reports through `progress(p)` while it runs, such as bytes
uploaded. Without it, `progress` is not callable.

#### `output` _optional_

The Schema of the server's answer; a domain write reads its records from it.

#### `guarded` _optional_

The server applies the write only to the record version it was predicted over (sent as
`basedOn`, for an `If-Match`), so its success proves that version. Needs a domain write that
predicts a record of a versioned entity; `false` by default.

**Details**

A transaction is inert until a machine's handler commits it through the operation its
definition binds with `.outcomes(...)`. Each commit is an Attempt whose id and input stay the
same on every send, so the server can dedupe a retry. Its endings are `success`, `failure` (the
server said no), `notSent` (Flow refused before sending, such as `Rejected` on a busy key) and
`unknown` (sent, no answer); after `unknown` the lane stays held until the machine retries or
cancels.

**Gotchas**

- An error `commit` does not classify counts as a failure. Map timeouts and dropped connections
  to `Outcome.unknown`, since the server may have applied the write.
- `guarded: true` needs a domain write on a versioned entity; `flow check` reports
  `GuardedWithoutVersion` otherwise.

---

### stream

`function`

Declares a stream: a live server feed, such as a socket or server-sent events, named by its
input and key. Flow opens it while a machine is in a state that subscribes, decodes each value
with `output`, and closes it when the state is left.

**When to use**

For data the server pushes, such as a live balance, chat messages or trade fills. Use
`resource` to fetch on demand, and `transaction` to change something on the server. Pick
`delivers: "latest"` when only the current value matters, `"every"` when each event counts.

**Example — A balance that updates live**

```ts
import { Schema, Stream } from "effect";
import { stream } from "flow-state";
import { BankApi } from "./bank-api";

export const balanceFeed = stream({
  id: "Bank/balanceFeed",
  input: { account: Schema.String },
  output: Schema.Struct({ cents: Schema.Number }),
  key: ["account"],
  delivers: "latest",
  services: [BankApi],
  subscribe: ({ account }) =>
    Stream.service(BankApi).pipe(Stream.flatMap((bank) => bank.feed(account))),
});
```

#### `id`

Names the stream in traces, Stories, `flow check` and error messages; unique in an app.

#### `input`

The fields a subscription is opened with, as Schema fields: `{ account: Schema.String }`.

#### `output`

The Schema of one value the feed delivers; every value is decoded by it.

#### `key`

The input fields that name one feed. A machine holds one subscription per key; to share one
socket between machines, use `Feed.multiplex`.

#### `services`

The Effect services `subscribe` uses, such as a socket client: `[BankApi]`. The runtime
setup provides them, so a Story can swap in a fake.

#### `delivers`

What a subscriber gets: `"latest"` delivers the current value, so values that arrive together
coalesce to the newest; `"every"` delivers each value in order, and with `position` and
`catchUp` none is lost across a reconnect.

#### `subscribe`

Opens the feed: an Effect `Stream` of `output` values, or `Feed` signals (`Feed.live`,
`Feed.ping`, `Feed.down`). It gets the input and `{ from, attempt }`: the last position seen,
to resume after, and which connection attempt this is.

#### `position` _optional_

The `output` field that orders the feed, such as a sequence number. Flow keeps the last one
seen, and a reconnect resumes after it. `"every"` only.

#### `catchUp` _optional_

Fetches what was missed after a reconnect, one page at a time from the last `position`,
before live values resume. Returns `Feed.more`, `Feed.done` or `Feed.gone`. Needs
`position`.

#### `reconnect` _optional_

Reopens a dropped feed: `while` says which failures to retry, `schedule` the backoff. Without
it a drop is final. Comes with `idleTime`.

#### `idleTime` _optional_

How long a feed may stay silent before it counts as dropped, such as `"30 seconds"`; a server
keeps it alive with `Feed.ping`. Comes with `reconnect`.

**Details**

A stream is inert until a machine subscribes in a state, through the operation its definition
binds with `.outcomes(...)`. Without `reconnect`, a drop is final and the failure ending says
why. With `reconnect` and `idleTime`, Flow reopens it on the schedule; an `"every"` stream with
`position` and `catchUp` first fetches what was missed, then resumes live values.

**Gotchas**

- `reconnect` and `idleTime` come together, or the config does not type-check.
- `catchUp` needs `position`, and both need `delivers: "every"`.
- A feed quiet for longer than `idleTime` counts as dropped (`Silent`); a server keeps it alive
  with `Feed.ping`.

---

### Outcome

`const`

How a commit classifies its ending.

**When to use**

Inside a commit, `Outcome.success(value)` turns an answer into a success, `Outcome.failure(e)`
says this send definitely did not do it, and `Outcome.unknown(e)` says it may have happened. A
plain error is a failure; a defect is unknown `Defect`.

**Signature**

```ts
declare const Outcome: {
  success: <A>(value: A) => Effect.Effect<A, never, never>;
  failure: <E>(error: E) => Effect.Effect<never, OutcomeFailure<E>, never>;
  unknown: <E>(error: E) => Effect.Effect<never, OutcomeUnknown<E>, never>;
}
```

---

### Feed

`namespace`

Signal constructors, catch-up helpers, `Feed.callback`, and scoped `Feed.multiplex` adapters
for Flow streams.

**Signature**

```ts
declare namespace Feed {
  export const live: <Pos = never>(
    options?: LiveOptions<Pos>,
  ) => FeedSignal<Pos>
  export const ping: FeedSignal<never>
  export const down: (reason?: string) => FeedSignal
  export const more: <A, Pos = never>(result: {
    readonly items: ReadonlyArray<A>;
    readonly next: string;
    readonly through?: Pos;
  }) => CatchUpResult<A, Pos>
  export const done: <A, Pos = never>(result: {
    readonly items: ReadonlyArray<A>;
    readonly proof?: string;
    readonly through?: Pos;
  }) => CatchUpResult<A, Pos>
  export const gone: <A, Pos = never>(result: {
    readonly reason: string;
    readonly items?: ReadonlyArray<A>;
    readonly through?: Pos;
  }) => CatchUpResult<A, Pos>
  export const callback: <A, E = never, R = never>(
    f: (queue: Queue<A, E | Done>) => Effect.Effect<unknown, E, R | Scope>,
    options?: CallbackOptions,
  ) => Stream.Stream<A, E, Exclude<R, Scope>>
  export const multiplex: <K, A, E = never, Pos = never, R = never>(
    config: MultiplexConfig<K, A, E, Pos, R>,
  ) => Effect.Effect<MultiplexHub<K, A, E, Pos>, never, Scope | Exclude<R, Scope>>
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare namespace Feed {
  export type Signal<Pos = never> = FeedSignalBody<Pos> & {
    readonly [FeedSignalId]?: true;
  };
  export type CatchUpResult<A, Pos = never> = CatchUpResultBody<A, Pos> & {
    readonly [CatchUpResultId]?: true;
  };
  export type MultiplexHub<K, A, E = never, Pos = never> = {
    readonly stream: (key: K) => Stream.Stream<A | FeedSignal<Pos>, E>;
  };
  export const live: <Pos = never>(
    options?: LiveOptions<Pos>,
  ) => FeedSignal<Pos>
  export const ping: FeedSignal<never>
  export const down: () => FeedSignal
  export const down: (reason: string) => FeedSignal
  export const more: <A = never, Pos = never>(result: {
    readonly items: ReadonlyArray<A>;
    readonly next: string;
    readonly through?: Pos | undefined;
  }) => CatchUpResult<A, Pos>
  export const done: <A = never, Pos = never>(result: {
    readonly items: ReadonlyArray<A>;
    readonly proof?: string | undefined;
    readonly through?: Pos | undefined;
  }) => CatchUpResult<A, Pos>
  export const gone: <A = never, Pos = never>(result: {
    readonly reason: string;
    readonly items?: ReadonlyArray<A> | undefined;
    readonly through?: Pos | undefined;
  }) => CatchUpResult<A, Pos>
  export const callback: <
    A,
    E = never,
    R = never,
  >(f: (queue: Queue<A, E | Done>) => Effect.Effect<unknown, E, R | Scope>, options?: {
    readonly bufferSize?: number | undefined;
    readonly strategy?: "sliding" | "dropping" | "suspend" | undefined;
  }) => Stream.Stream<A, E, Exclude<R, Scope>>
  export const multiplex: <
    K = never,
    A = never,
    E = never,
    Pos = never,
    R = never,
  >(
    config: MultiplexConfig<K, A, E, Pos, R>,
  ) => Effect.Effect<MultiplexHub<K, A, E, Pos>, never, Scope | Exclude<R, Scope>>
}
```

</details>

#### Feed.Signal

`type`

Lifecycle signal union emitted by a stream `subscribe` source.

**Signature**

```ts
export type Signal<Pos = never> = FeedSignalBody<Pos> & {
  readonly [FeedSignalId]?: true;
};
```

#### Feed.CatchUpResult

`type`

Return union of a stream `catchUp` handler.

**Signature**

```ts
export type CatchUpResult<A, Pos = never> = CatchUpResultBody<A, Pos> & {
  readonly [CatchUpResultId]?: true;
};
```

#### Feed.MultiplexHub

`type`

Scoped hub handle returned by [`Feed.multiplex`](#feed).

**Signature**

```ts
export type MultiplexHub<K, A, E = never, Pos = never> = {
  readonly stream: (key: K) => Stream.Stream<A | FeedSignal<Pos>, E>;
};
```

---

### OutcomeFailure

`type`

A commit's definite failure, as `Outcome.failure` marks it.

**Signature**

```ts
declare class OutcomeFailure<E> extends Data.TaggedError("Flow/Failure")<{
  readonly error: E;
}> {}
```

---

### OutcomeUnknown

`type`

A commit's unknown ending, as `Outcome.unknown` marks it: the write may have happened.

**Signature**

```ts
declare class OutcomeUnknown<E> extends Data.TaggedError("Flow/Unknown")<{
  readonly error: E;
}> {}
```

---

## Contract & Outcome Types

### Resource

`type`

A server read, declared once: inert until a machine looks it up.

**Signature**

```ts
export type Resource<F extends Fields, A, E, R, Key> = {
  readonly kind: "resource";
  readonly id: string;
  readonly input: Schema.Struct<F>;
  readonly key: Key;
  readonly services: Services;
  readonly staleTime: Duration.Input;
  readonly gcTime: Duration.Input;
  readonly lookup: (input: StructType<F>) => Effect.Effect<A, E, R>;
  readonly get: (snapshot: Snapshot, input: StructType<F>) => ReadRow<A, E> | undefined;
  readonly outcomes: (endings: ReadEndings<E, A>) => Bound;
  readonly set: (key: KeyRecord<F, Key>, value: A) => ReadWrite;
  readonly update: (
    key: KeyRecord<F, Key>,
    update: (current: Readonly<A>) => A,
  ) => ReadWrite;
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type Resource<
  F extends Fields = Fields,
  A = never,
  E = never,
  R = never,
  Key extends ReadonlyArray<string> = ReadonlyArray<keyof F & string>,
> = {
  readonly kind: "resource";
  readonly id: string;
  readonly input: Schema.Struct<F>;
  readonly key: Key;
  readonly services: Services;
  readonly staleTime: Duration.Input;
  readonly gcTime: Duration.Input;
  readonly lookup: (input: StructType<F>) => Effect.Effect<A, E, R>;
  readonly get: (
    snapshot: SnapshotOfAny,
    input: StructType<F>,
  ) => ReadRow<A, E, KeyRecord<F, Key>> | undefined;
  readonly outcomes: <
    Id extends string = string,
    const X extends ReadEndings<E, A, Id, MapperContext<StructType<F>, KeyRecord<F, Key>, undefined>> = ReadEndings<E, A, Id, MapperContext<StructType<F>, KeyRecord<F, Key>, undefined>>,
  >(
    endings: X) => Bound<"read", R, StructType<F>, KeyRecord<F, Key>, Id, never, Concurrency, A, E> & (X extends {
    readonly value: unknown;
  } ? Placed<A> : LookedUp);
  readonly set: <const K extends KeyRecord<F, Key>>(
    key: K & Exactly<K, KeyRecord<F, Key>>,
    value: A,
  ) => ReadWrite;
  readonly update: <const K extends KeyRecord<F, Key>>(
    key: K & Exactly<K, KeyRecord<F, Key>>,
    update: (current: Readonly<A>) => A,
  ) => ReadWrite;
};
```

</details>

---

### Transaction

`type`

A server write, declared once: inert until a machine commits it.

**Signature**

```ts
export type Transaction<F extends Fields, A, E, R, Key, P = never> = {
  readonly kind: "transaction";
  readonly id: string;
  readonly guarded: boolean;
  readonly input: Schema.Struct<F>;
  readonly key: Key;
  readonly concurrency: Concurrency;
  readonly services: Services;
  readonly idempotency: Idempotency<F>;
  readonly Attempt: AttemptSchema<F, Key>;
  readonly commit: (
    input: StructType<F>,
    context: CommitContextOf<F, Key, P>,
  ) => Effect.Effect<A, E, R>;
  readonly outcomes: (
    endings: WriteEndings<E, A>,
    options?: WriteOptions<A, StructType<F>>,
  ) => Bound;
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type Transaction<
  F extends Fields = Fields,
  A = never,
  E = never,
  R = never,
  Key extends ReadonlyArray<string> = ReadonlyArray<keyof F & string>,
  P = never,
  C extends Concurrency = Concurrency,
  Idem extends Idempotency<F> = "attempt",
> = {
  readonly kind: "transaction";
  readonly id: string;
  readonly guarded: boolean;
  readonly input: Schema.Struct<F>;
  readonly key: Key;
  readonly concurrency: C;
  readonly services: Services;
  readonly idempotency: Idempotency<F>;
  readonly Attempt: AttemptSchema<F, Key>;
  readonly commit: (
    input: StructType<F>,
    context: CommitContextOf<F, Key, P>,
  ) => Effect.Effect<A, E, R>;
  readonly outcomes: {
    <Id extends string = string>(endings: WriteEndings<E, A, Id, MapperContext<StructType<F>, KeyRecord<F, Key>, Attempt<StructType<F>, KeyRecord<F, Key>>, P>>): Bound<"write", R, StructType<F>, KeyRecord<F, Key>, Id, P, C, never, never, KeyedByOf<F, Idem>>;
    <Id extends string = string>(endings: WriteEndings<E, A, Id, MapperContext<StructType<F>, KeyRecord<F, Key>, Attempt<StructType<F>, KeyRecord<F, Key>>, P>>, options: WriteOptions<A, StructType<F>>): Bound<"write", R, StructType<F>, KeyRecord<F, Key>, Id, P, C, never, never, KeyedByOf<F, Idem>>;
  };
};
```

</details>

---

### StreamContract

`type`

Stream contract returned by [`stream`](#stream). Bind it inside a definition's `operations` via
`.outcomes(...)`.

**Signature**

```ts
export type StreamContract<I, A, K, E, R, Del, Pos, HasCatchUp> = {
  readonly kind: "stream";
  readonly id: string;
  readonly input: Schema.Codec<I, Values>;
  readonly output: Schema.Codec<A, unknown>;
  readonly key: ReadonlyArray<string>;
  readonly services: Services;
  readonly delivers: Del;
  readonly position: Option.Option<Pos>;
  readonly outcomes: (endings: StreamEndings<I, A, K, E, Pos, HasCatchUp>) => Bound;
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type StreamContract<
  I,
  A,
  K,
  E,
  R,
  Del extends "every" | "latest",
  Pos extends string,
  HasCatchUp extends boolean,
> = {
  readonly kind: "stream";
  readonly id: string;
  readonly input: Schema.Codec<I, Values>;
  readonly output: Schema.Codec<A, unknown>;
  readonly key: ReadonlyArray<string>;
  readonly services: Services;
  readonly delivers: Del;
  readonly position: Option.Option<Pos>;
  readonly outcomes: Del extends "every" ? <
    Id extends string = string,
    VF extends string = string,
    F extends NoInfer<VF> | false = false,
  >(endings: {
    readonly fills: F;
    readonly value: Ending<A, Id, StreamContext<I, K>, VF>;
    readonly missed: {
      readonly Unproven: Ending<Record<never, never>, Id, StreamContext<I, K>, VF>;
      readonly Lost: Ending<Record<never, never>, Id, StreamContext<I, K>, VF>;
      readonly Reset: Ending<Record<never, never>, Id, StreamContext<I, K>, VF>;
    };
    readonly failure: {
      readonly [T in FailureTag<E> | FeedFailure["_tag"]]: Ending<FailureEventType<E, T>, Id, StreamContext<I, K>, VF>;
    };
  } & (HasCatchUp extends true ? {
    readonly pages?: Ending<ReadonlyArray<A>, Id, StreamContext<I, K>, VF>;
  } : {
    readonly pages?: never;
  })) => Bound<"stream", R, I, K, Id, never, "reject", A, E, never, Del, Pos, F> : <Id extends string = string>(endings: {
    readonly value?: Ending<A, Id, StreamContext<I, K>>;
    readonly failure?: {
      readonly [T in FailureTag<E> | FeedFailure["_tag"]]?: Ending<FailureEventType<E, T>, Id, StreamContext<I, K>> | Ignore;
    };
    readonly fills?: never;
    readonly missed?: never;
    readonly pages?: never;
  }) => Bound<"stream", R, I, K, Id, never, "reject", A, E, never, "latest", never, false>;
};
```

</details>

---

### Ending

`type`

Where one ending goes: an event token (`E.Voided`) or one with a payload mapper
(`E.Declined.from(f)`).

**Signature**

```ts
export type Ending<
  V = unknown,
  Id extends string = string,
  C = unknown,
  VF extends string = string,
> = Branded<"event" | "mapping"> & {
  readonly ending: {
    readonly event: string;
  };
  readonly "~maps"?: (value: V, context: C) => Values;
  readonly "~definition"?: Id;
} & ValidFillsMark<VF>;
```

---

### UnknownEnding

`type`

An unknown ending's target: an uncertain event, taking Flow's [`Flow.Unknown`](/reference/core-machines#flowunknown) by default.

**Signature**

```ts
export type UnknownEnding<
  Id extends string = string,
  C = unknown,
  V = Flow.Unknown,
> = Ending<V, Id, C> & {
  readonly "~uncertain": true;
};
```

---

### WriteEndings

`type`

A write's endings mapped onto the declarer's events, by origin: `success` takes the commit's
value, `failure` is exhaustive over the commit's own failure tags and nothing else (or
`Flow.ignore`), each taking its error; `notSent`, optional, takes Flow's `NotSent` for a commit
never sent (or `Flow.ignore`); `unknown` takes a single uncertain target, `Flow.ignore`, or a
tag record with required `otherwise`. Every mapper also takes `C`, the call's [`MapperContext`](#mappercontext).

**Signature**

```ts
export type WriteEndings<E, A, Id extends string = string, C = unknown> = {
  readonly success: Ending<A, Id, C>;
  readonly failure: {
    readonly [T in FailureTag<E>]: Ending<FailureOf<E, T>, Id, C> | Ignore;
  };
  readonly notSent?: Ending<Flow.NotSent, Id, NotSentContext<C>> | Ignore;
  readonly unknown: UnknownMapping<Id, C>;
};
```

---

### WriteOptions

`type`

A write operation's options: `writes`, the read changes its success makes, from its answer and
input, each named by `resource.set(key, value)` or `resource.update(key, update)`.

**Signature**

```ts
export type WriteOptions<A, I> = {
  readonly writes?: (success: {
    readonly value: A;
    readonly input: I;
  }) => ReadonlyArray<ReadWrite>;
};
```

---

### MapperContext

`type`

What an ending's mapper reads beside the value: the call's input `I`, its Attempt `A` (absent for
a read or declined commit), its commit's progress `P | undefined` (or `undefined` when undeclared),
and its picked key record `K`, each typed from the contract.

**Details**

For a bound contract `B`, `MapperContext<BoundInput<B>, BoundKey<B>>`.

**Signature**

```ts
export type MapperContext<I, K, A = Attempt<I, K>, P = never> = {
  readonly input: I;
  readonly attempt: A;
  readonly progress: [
    P
  ] extends [
    never
  ] ? undefined : P | undefined;
  readonly key: K;
};
```

---

### ReadEndings

`type`

A read's endings mapped onto the declarer's events: its data, by the read's one verb, each of its
failure tags with its error, and Flow's `Defect` and `Interrupted`. Every mapper also takes `C`,
the call's `MapperContext`.

**Details**

`success` maps a lookup's answer, so the read is asked with `O.x.lookup`; `value` maps the data a
placement shows, so the read is placed with `O.x.subscribe`, and its mapper's context also says
whether the value is the placement's `placeholder`. A read declares one of the two.

**Signature**

```ts
export type ReadEndings<E, A, Id extends string = string, C = unknown> = (LookupEndings<A, Id, C> | PlacedEndings<A, Id, C>) & ReadFailures<E, Id, C>;
```

---

### ReadFailures

`type`

A read's failure mappings: each of its own failure tags, and Flow's `Defect` and `Interrupted`.

**Signature**

```ts
export type ReadFailures<E, Id extends string = string, C = unknown> = {
  readonly failure: {
    readonly [T in FailureTag<E>]: Ending<FailureOf<E, T>, Id, C> | Ignore;
  } & {
    readonly Defect?: Ending<unknown, Id, C> | Ignore;
    readonly Interrupted?: Ending<unknown, Id, C> | Ignore;
  };
};
```

---

### LookupEndings

`type`

A looked-up read's data mapping: `success`, the lookup's answer.

**Signature**

```ts
export type LookupEndings<A, Id extends string = string, C = unknown> = {
  readonly success: Ending<A, Id, C>;
  readonly value?: never;
};
```

---

### PlacedEndings

`type`

A placed read's data mapping: `value`, each change of the data its placement shows.

**Signature**

```ts
export type PlacedEndings<A, Id extends string = string, C = unknown> = {
  readonly value: Ending<A, Id, C & PlacedContext>;
  readonly success?: never;
};
```

---

### PlacedContext

`type`

What a `value` mapper reads beside the call's input and key: whether the value is the
placement's `placeholder` for a key that has no data yet.

**Signature**

```ts
export type PlacedContext = {
  readonly placeholder: boolean;
};
```

---

### PersistOptions

`type`

Whether a resource is saved on the device: `persist: true` requires `output`, the Schema its
saved data is written and read back by, whose type is the lookup's value.

#### `persist` _optional_

Saves the answer on the device, so a reload shows it before the server answers. Needs
`output`; `false` by default.

#### `output` _optional_

The Schema of the answer, which a saved answer is written and read back by. Required with
`persist: true`.

---

### Attempt

`const` · `type`

The Attempt a write commit runs as: its minted id, operation name, key, input, retry count,
and whether a prior attempt may have applied on the server.

Schema of a write's [`Attempt`](#attempt), carrying its [`AttemptId`](/reference/inspect#attemptid) and encoded input and key so
memory, events or saved data can hold an Attempt across turns and reloads.

**When to use**

When a machine stores or passes an `Attempt` outside one transaction contract, or decodes an
encoded Attempt in an event or memory field.

**Signature**

```ts
export type Attempt<I = Values, K = Values> = {
  readonly id: AttemptId;
  readonly operation: string;
  readonly key: K;
  readonly input: I;
  readonly retryCount: number;
  readonly mayHaveApplied: boolean;
};

declare const Attempt: Schema.Codec<Attempt>
```

---

### ReadWrite

`type`

One change of a read's entry, as `resource.set` or `resource.update` names it: the read's
contract, its key's canonical text (or, when the key has no valid form, the first key field that
has none), the update of its current value, and whether it replaces the data (`set`), so it
needs no current value to apply.

**Signature**

```ts
export type ReadWrite = {
  readonly contract: string;
  readonly key: Values;
  readonly keyText: Result.Result<string, string>;
  readonly update: (current: unknown) => unknown;
  readonly replaces: boolean;
};
```

---

### CommitOptions

`type`

A commit's one option: `optimistic`, the read changes readers see from its start, read from the
starting turn's memory and event, each named by `resource.set(key, value)` or
`resource.update(key, update)`.

**Signature**

```ts
export type CommitOptions<M, P> = {
  readonly optimistic?: (input: SelectArg<M, P>) => ReadonlyArray<ReadWrite>;
};
```

---

## Stream & Multiplex Types

### FeedSignal

`type`

Control signal emitted by a stream `subscribe` feed: live proof/head/restart cursor notification,
keepalive ping, or clean server-initiated shutdown.

**Signature**

```ts
export type FeedSignal<Pos = never> = FeedSignalBody<Pos> & {
  readonly [FeedSignalId]?: true;
};
```

---

### CatchUpResult

`type`

Page result returned by a positioned `"every"` stream's `catchUp` effect.

**Signature**

```ts
export type CatchUpResult<A, Pos = never> = CatchUpResultBody<A, Pos> & {
  readonly [CatchUpResultId]?: true;
};
```

---

### LiveOptions

`type`

Options passed to `Feed.live(...)`.

**Signature**

```ts
export type LiveOptions<Pos = never> = {
  readonly proof?: string;
  readonly head?: Pos;
  readonly restartAt?: Pos;
};
```

---

### StreamContext

`type`

Context passed to stream outcome mappers: resolved actor `input` and picked `key`.

**Signature**

```ts
export type StreamContext<I, K> = {
  readonly input: I;
  readonly key: K;
};
```

---

### ReconnectBackoff

`type`

Exponential backoff descriptor accepted by stream `reconnect.schedule`.

**Signature**

```ts
export type ReconnectBackoff = {
  readonly base: Duration.Input;
  readonly factor?: number;
  readonly max?: Duration.Input;
  readonly attempts?: number;
};
```

---

### ReconnectConfig

`type`

Stream reconnect policy paired with `idleTime`.

**Signature**

```ts
export type ReconnectConfig<E> = {
  readonly while?: (error: E) => boolean;
  readonly schedule?: ReconnectScheduleSpec;
};
```

---

### ReconnectScheduleSpec

`type`

Schedule accepted by stream `reconnect.schedule`: exponential backoff parameters or an Effect
`Schedule`.

**Signature**

```ts
export type ReconnectScheduleSpec =
  | ReconnectBackoff
  | Schedule.Schedule<any>;
```

---

### MultiplexConfig

`type`

Configuration passed to `Feed.multiplex`.

**Signature**

```ts
export type MultiplexConfig<K, A, E = never, Pos = never, R = never> = {
  readonly key: MultiplexKeySchema<K>;
  readonly linger?: number;
  readonly connect: MultiplexConnectFn<K, A, E, Pos, R>;
};
```

---

### MultiplexConnectContext

`type`

Context passed to a `Feed.multiplex` `connect` effect.

**Signature**

```ts
export type MultiplexConnectContext<K, A, E = never, Pos = never> = {
  readonly activeKeys: () => ReadonlyArray<K>;
  readonly add: (listener: (key: K) => void) => void;
  readonly remove: (listener: (key: K) => void) => void;
  readonly emit: MultiplexEmit<K, A, E, Pos>;
  readonly signal: AbortSignal;
};
```

---

### MultiplexEmit

`type`

Emit surface passed to a `Feed.multiplex` connection handler.

**Signature**

```ts
export type MultiplexEmit<K, A, E = never, Pos = never> = {
  readonly to: (key: K, item: A) => void;
  readonly live: {
    (signal: LiveOptions<Pos>): void;
    (signal: LiveOptions<Pos>, key: K): void;
  };
  readonly fail: (error: E) => void;
};
```

---

### MultiplexHub

`type`

Shared multiplexed stream hub produced by `Feed.multiplex`.

**Signature**

```ts
export type MultiplexHub<K, A, E = never, Pos = never> = {
  readonly stream: (key: K) => Stream.Stream<A | FeedSignal<Pos>, E>;
};
```
