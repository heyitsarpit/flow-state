# Fakes & Faults

`25 exports` · `import { ... } from "flow-state/testing"`

In-memory fake servers, streams, storage controls, fake errors, and mutation alphabets. See the [Stories & Fakes](/testing/stories-and-fakes) guide or [API overview](/reference).

---

## Fake Servers & Worlds

### Fake

`const`

Stands in for the world outside the app in a Story.

**When to use**

`Fake.server` once per outside system, with its truth, endpoints (`Fake.call`) and controls
(`Fake.control`); a port fake is a plain `Layer.effect` of the app's own service over it, given
to `Story.app` as a fixture. `Fake.storage` holds or refuses the run's store writes. `Fake.world`
runs a port fake outside a Story, as a contract test does.

**Details**

A handler is pure and synchronous: `handle(truth, request)` returns the next truth and an Exit of
the endpoint's own Schemas (`failure: Schema.Never` for none). Truth lives in the run and lasts across reloads. Wire words act on
an endpoint's next call (`hold`, `drop`) or its oldest held call (`release`, or `lose`, which
runs the handler as release does and loses its answer); they decide
delivery, never the answer, which is always a handler's. A call no word acts on is answered at
once. `cleanup("dies" | "fails")` arms the endpoint's next held call: interrupted, its cleanup
dies with `FakeCleanupDied` or fails with `FakeCleanupFailed`, as a request whose abort handler
throws does.

`lost` names the error a lost answer fails with, once per server: the port's own (`() => new
NoResponse()`), so a port fake passes every call through with no mapping. An endpoint's failure
Schema may be the port's error class, so the server answers with it directly. A server behind no
port names `Fake.Lost`.

```ts
const Bank = Fake.server("Bank", { truth, initial, endpoints, lost: () => new NoResponse() })
const BankFake = Layer.effect(BankApi, Effect.map(Bank, (bank) => BankApi.of({ transfer: bank.transfer })))
```

**Gotchas**

- A held call never released is never answered; only the commit's own deadline ends it.
- An endpoint or control named like a member of an Effectable (`pipe`, `asEffect`, `toJSON`,
  `toString`) shadows it.

**Signature**

```ts
declare const Fake: {
  readonly server: <T, E, C = Record<never, never>, L = never>(
    name: string,
    config: {
      readonly truth: Schema.Codec<T, unknown>;
      readonly initial: T;
      readonly endpoints: E;
      readonly controls?: C;
      readonly lost: () => L;
    },
  ) => Server<T, E, C, L>;

  readonly call: <T, F extends Fields, S extends Schema.Top, X extends Schema.Top>(config: {
    readonly request: F;
    readonly success: S;
    readonly failure: X;
    readonly idempotencyKey?: keyof F & string;
    readonly handle: (truth: T, request: StructType<F>) => {
      readonly truth: T;
      readonly exit: Exit.Exit<S["Type"], X["Type"]>;
    };
  }) => Endpoint<T, F, S, X>;

  readonly control: <T, F extends Fields>(
    fields: F,
    apply: (truth: T, input: StructType<F>) => T,
  ) => Control<T, F>;

  readonly stream: <I, A, K, E, R>(
    contract: StreamContract<I, A, K, E, R>,
  ) => FakeStreamHandle<A, K, E, R>;

  readonly http: (
    server: AnyServer,
    routes: Record<string, Route>,
  ) => Layer.Layer<HttpClient.HttpClient, never, FakeWorld>;
  readonly storage: { layer: () => Layer.Layer<Store, never, StoreScope>; /* ... */ };
  readonly locks: { lose: (tab?: Tab) => WorldWord; absent: () => WorldWord };
  readonly network: { offline: () => WorldWord; online: () => WorldWord };
  readonly world: Layer.Layer<FakeWorld, never, never>;
  readonly Lost: typeof FakeLost;
  readonly Refused: typeof FakeRefused;
  readonly Closed: typeof FakeClosed;
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare const Fake: {
  readonly server: <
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
    readonly controls?: C & {
      readonly [K in keyof C & keyof E]: never;
    };
    readonly lost: () => L;
  }) => Server<T, E, C, L>
  readonly call: <
    T,
    const F extends Fields,
    S extends Schema.Top,
    X extends Schema.Top,
  >(
    config: {
    readonly request: F;
    readonly success: S;
    readonly failure: X;
    readonly idempotencyKey?: keyof F & string;
    readonly handle: (truth: T, request: StructType<F>) => {
      readonly truth: T;
      readonly exit: Exit.Exit<S["Type"], X["Type"]>;
    };
  }) => Endpoint<T, F, S, X>
  readonly control: <T, const F extends Fields>(
    fields: F,
    apply: (truth: T, input: StructType<F>) => T,
  ) => Control<T, F>
  readonly world: Layer.Layer<FakeWorld, never, never>
  readonly Lost: typeof FakeLost
  readonly Refused: typeof FakeRefused
  readonly Closed: typeof FakeClosed
  readonly http: <T, E extends Readonly<Record<string, Described>>, C extends Readonly<Record<string, {
    readonly fields: Fields;
  }>>, L>(server: Server<T, E, C, L>, routes: {
    readonly [K in keyof E]?: Route<StructType<E[K]["request"]>>;
  }) => Layer.Layer<HttpClient.HttpClient, never, FakeWorld>
  readonly storage: {
    layer: () => Layer.Layer<Store, never, StoreScope>;
    hold: () => {
      readonly _tag: "storage";
      readonly word: StorageWord;
      readonly reason: StorageReason;
    };
    refuse: (options?: {
      reason: StorageReason;
    }) => WorldWord;
    release: () => {
      readonly _tag: "storage";
      readonly word: StorageWord;
      readonly reason: StorageReason;
    };
    refuseHeld: () => {
      readonly _tag: "storage";
      readonly word: StorageWord;
      readonly reason: StorageReason;
    };
    refuseLoad: () => {
      readonly _tag: "storage";
      readonly word: StorageWord;
      readonly reason: StorageReason;
    };
    close: () => WorldWord;
    wipe: () => WorldWord;
    mutate: (kind: MutationKind) => {
      readonly _tag: "mutated";
      readonly kind: MutationKind;
    };
    put: (key: string, text: string) => {
      readonly _tag: "stored";
      readonly key: string;
      readonly text: string;
    };
  }
  readonly locks: {
    lose: (tab?: Tab) => WorldWord;
    absent: () => WorldWord;
  }
  readonly network: {
    offline: () => {
      readonly _tag: "network";
      readonly word: "offline" | "online";
    };
    online: () => {
      readonly _tag: "network";
      readonly word: "offline" | "online";
    };
  }
  readonly stream: <
    I,
    A,
    K,
    E,
    R,
    Del extends "every" | "latest",
    Pos extends string,
    HasCatchUp extends boolean,
  >(
    contract: StreamContract<I, A, K, E, R, Del, Pos, HasCatchUp>,
    config?: Record<never, never>,
  ) => FakeStreamHandle<A, K, E, R, Pos, HasCatchUp>
}
```

</details>

---

### FakeWorld

`type`

The run's fake servers, as a service: every port fake reaches its server through it.

**Signature**

```ts
declare class FakeWorld extends Context.Service<FakeWorld, {
  readonly serve: (server: AnyServer) => Readonly<Record<string, Erased>>;
  readonly fault: (reason: FakeErrorReason, problem: string) => void;
  readonly registerStream: (
    contractId: string,
    keyFields: ReadonlyArray<string>,
  ) => void;
}>()("flow-state/testing/FakeWorld") {}
```

---

### Server

`type`

A declared fake server: an Effect of its endpoints for a port fake, with each endpoint's wire
words and each control's word as its properties.

**Signature**

```ts
export type Server<T, E extends Readonly<Record<string, Described>>, C extends Readonly<Record<string, {
  readonly fields: Fields;
}>>, L = FakeLost> = Effect.Effect<ServiceOf<E, L>, never, FakeWorld> & {
  readonly "~server": AnyServer;
  readonly "~truth"?: T;
} & {
  readonly [K in keyof E]: EndpointHandle<StructType<E[K]["request"]>>;
} & {
  readonly [K in keyof C]: (input: StructType<C[K]["fields"]>) => ControlWord;
};
```

---

### AnyServer

`type`

A fake server as the run reads it: its name, its truth's Schema and start, its endpoints and
its controls. Its identity is the server's.

**Signature**

```ts
export type AnyServer = {
  readonly name: string;
  readonly truth: Schema.Top;
  readonly initial: unknown;
  readonly endpoints: Readonly<Record<string, AnyEndpoint>>;
  readonly controls: Readonly<Record<string, AnyControl>>;
  readonly lost: () => unknown;
};
```

---

### ServiceOf

`type`

What a port fake gets from a server: each endpoint as a function from its request to an Effect
of its success, failing with its failure or the server's lost error `L`.

**Signature**

```ts
export type ServiceOf<E extends Readonly<Record<string, Described>>, L> = {
  readonly [K in keyof E]: (request: StructType<E[K]["request"]>) => Effect.Effect<E[K]["success"]["Type"], E[K]["failure"]["Type"] | L>;
};
```

---

### Endpoint

`type`

One endpoint of a fake server: its request fields, its answer's Schemas and its handler.

**Signature**

```ts
export type Endpoint<
  T,
  F extends Fields,
  S extends Schema.Top,
  X extends Schema.Top,
> = {
  readonly request: F;
  readonly success: S;
  readonly failure: X;
  readonly idempotencyKey?: keyof F & string;
  readonly handle: (truth: T, request: StructType<F>) => {
    readonly truth: T;
    readonly exit: Exit.Exit<S["Type"], X["Type"]>;
  };
};
```

---

### EndpointHandle

`type`

An endpoint's wire words, and what `read(endpoint)` reads.

**Signature**

```ts
export type EndpointHandle<I = Values> = {
  readonly "~endpoint": {
    readonly server: AnyServer;
    readonly name: string;
  };
  readonly "~input"?: I;
  readonly hold: (options?: {
    readonly at?: At;
    readonly times?: number;
  }) => WorldWord;
  readonly release: () => WorldWord;
  readonly lose: () => WorldWord;
  readonly drop: (options?: {
    readonly at?: At;
    readonly times?: number;
  }) => WorldWord;
  readonly late: (after: Duration.Input) => WorldWord;
  readonly never: () => WorldWord;
  readonly duplicate: () => WorldWord;
  readonly refuse: () => WorldWord;
  readonly close: () => WorldWord;
  readonly cleanup: (outcome: Cleanup) => WorldWord;
};
```

---

### Control

`type`

One control of a fake server: its input fields and how it changes truth.

**Signature**

```ts
export type Control<T, F extends Fields> = {
  readonly fields: F;
  readonly apply: (truth: T, input: StructType<F>) => T;
};
```

---

### CallEntry

`type`

One call an endpoint received: its request, the tab it came from, the index of the step during
which it arrived (-1 at the tab's first open) and its status.

**Signature**

```ts
export type CallEntry<I = Values> = {
  readonly input: I;
  readonly tab: TabOpen;
  readonly step: number;
  readonly status: CallStatus;
};
```

---

### CallStatus

`type`

What happened to one call of an endpoint.

**Details**

`answered`: the handler ran and its Exit was delivered. `held at request`: waiting for
`release`, the handler not run. `held at response`: the handler ran, its answer waits for
`release`. `dropped at request`: failed `Fake.Lost`, the handler never ran. `dropped at
response`: the handler ran and its answer was lost. `refused at request`: the connection was
refused before the server, the handler never ran. `closed at response`: the handler ran and the
connection closed before its answer. `late`: waiting out its delay on the caller's clock, its
handler not run yet. `never`: never answered. `handled`: released after its waiter was gone (its
tab dead, or its commit's deadline passed), so the handler ran and nothing was delivered.

**Signature**

```ts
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
```

---

## Fake Errors

### FakeLost

`class`

A fake call's answer was lost: the lost error of a server that stands behind no port, such as one
that only holds truth for its controls. A server behind a port names the port's own error instead.

**Signature**

```ts
declare class FakeLost extends Schema.TaggedError<FakeLost>()("FakeLost", {}) {}
```

---

### FakeRefused

`class`

A fake call's connection was refused before it reached its server: the error `refuse()` gives a
server that stands behind no port. A transport binding such as `Fake.http` maps it.

**Signature**

```ts
declare class FakeRefused extends Schema.TaggedError<FakeRefused>()("FakeRefused", {}) {}
```

---

### FakeClosed

`class`

A fake call's connection closed after its server handled it, so the answer was lost: the error
`close()` gives a server that stands behind no port. A transport binding such as `Fake.http` maps it.

**Signature**

```ts
declare class FakeClosed extends Schema.TaggedError<FakeClosed>()("FakeClosed", {}) {}
```

---

### FakeCleanupFailed

`class`

A fake call's cleanup failed as the call was interrupted: the typed error of `cleanup("fails")`.

**Signature**

```ts
declare class FakeCleanupFailed extends Schema.TaggedError<FakeCleanupFailed>()("FakeCleanupFailed", { endpoint: Schema.String }) {}
```

---

### FakeCleanupDied

`class`

A fake call's cleanup died as the call was interrupted: the defect of `cleanup("dies")`.

**Signature**

```ts
declare class FakeCleanupDied extends Schema.TaggedError<FakeCleanupDied>()("FakeCleanupDied", {
  endpoint: Schema.String
}) {}
```

---

## Store Records & Alphabet

### MUTATION_KINDS

`const`

The mutations of a stored text, one per item of the records' alphabet: per key, per envelope,
per shape node, per relation and per reference row. `Fake.storage.mutate(kind)` applies one to
the run's store.

**Signature**

```ts
declare const MUTATION_KINDS: readonly [
  "deleteKey",
  "copyToOwner",
  "swapKindPrefix",
  "changeName",
  "localName",
  "formatPlusOne",
  "formatZero",
  "formatNull",
  "formatString",
  "formatFraction",
  "formatAbsent",
  "shapeChanged",
  "shapeAbsent",
  "extraField",
  "deleteField",
  "addField",
  "nullField",
  "swapType",
  "emptyCollection",
  "attemptTwice",
  "workBesideLegacy",
  "emptyLaneEntry",
  "restHoldsKey",
  "nameAbsent",
  "leafUnreadable",
  "machineUndeclared",
  "machineLazy"
]
```

---

### HOST_EVENTS

`const`

The one host-event alphabet: every event of a Story's world as data.

**Details**

The store words are each batch's answer (`land`, `refuse`, `release`), a held batch (`hold`), a
closed connection (`close`), a refused load, a dying open's fate (`fateAbort`, `fateLand`), and
the two dishonest words, `lostAcked` and `wipe`, under which what the store acknowledged is gone.
The page words are `hide`, `show`, the death's `pagehide` or `crash`, and `freeze` and `resume`,
which the host never hears: the hide has already run on the way to a freeze, and a frozen page
runs no task. Generated runs draw every honest word.

**Signature**

```ts
declare const HOST_EVENTS: ReadonlyArray<HostEvent>
```

---

### recordLiterals

`const`

Every string literal the record codecs name (channels, holds, tags, statuses): the other valid
values a literal slot of a saved record may be swapped for.

**Signature**

```ts
declare const recordLiterals: ReadonlySet<string>
```

---

### writerDecodes

`function`

Whether a saved record's JSON decodes, strictly, by the one Shape codec of its kind that the
writer encodes with and the boot decodes with: an actor key's position, a work key's work, an
entry key's saved read entry, an entity key's saved record.

**When to use**

As a test's oracle of what the writer can emit: it is the codec itself, so it cannot accept more.

**Signature**

```ts
declare function writerDecodes(
  kind: keyof typeof CODEC_OF_KIND,
  json: unknown,
): boolean
```

---

### Batch

`type`

One write batch the run's store received.

**Details**

`keys` names every key the batch writes, `removes` those among them it deletes. `status`: `held`
waits for `Fake.storage.release()` or its open's death; `landed` is in the store; `refused`
failed `StorageFailure` with its `reason`; `aborted` ended with its open's death under the fate
`abort`, so it never landed. `step` is the index of the step that issued it; `answered` is the
index of the step whose end first saw it landed, refused or aborted, and `None` while it is held
or when its open died first, so its page never heard it. A landed batch's `landing` is its place
in the order the store applied batches, a death's fate included.

**Signature**

```ts
export type Batch = {
  readonly tab: TabOpen;
  readonly purpose: Purpose;
  readonly keys: ReadonlyArray<string>;
  readonly removes: ReadonlyArray<string>;
  readonly acknowledges: ReadonlyArray<string>;
  readonly step: number;
  readonly answered: Option.Option<number>;
} & ({
  readonly status: "held" | "aborted";
} | {
  readonly status: "landed";
  readonly landing: number;
} | {
  readonly status: "refused";
  readonly reason: StorageReason;
});
```

---

### Clear

`type`

One clear of the store's records, a forget: its tab, the step it was asked in, and the step its
answer was heard, done.

**Signature**

```ts
export type Clear = {
  readonly tab: TabOpen;
  readonly step: number;
  readonly answered: Option.Option<number>;
};
```

---

### Load

`type`

One load an open asked of the run's store: its tab, the step it was asked in, and whether it
still waits behind a held batch, loaded, or was refused.

**Signature**

```ts
export type Load = {
  readonly tab: TabOpen;
  readonly step: number;
  readonly status: "waiting" | "loaded" | "refused";
};
```

---

### MutationKind

`type`

One kind of [`MUTATION_KINDS`](#mutation_kinds).

**Signature**

```ts
export type MutationKind = (typeof MUTATION_KINDS)[number];
```

---

### HostEvent

`type`

One environmental event a Story can script: its word, the resource it acts on, whether the
Runtime hears it as an Input through its host, and whether the store stays honest under it.

**Signature**

```ts
export type HostEvent = {
  readonly word: string;
  readonly resource: Resource;
  readonly heard: boolean;
  readonly honest: boolean;
};
```

---

### Resource

`type`

What a host event acts on: the store, the page, the lock, a fake server, or the clock.

**Signature**

```ts
export type Resource = "store" | "page" | "lock" | "server" | "clock";
```
