import type { Duration, Option, Schedule, Schema } from "effect";
import type { Concurrency, Denial, ReadWrite, Values } from "./core/compiled.ts";
import type { AnyRow, ReadRow, Row, WriteRow } from "./core/rows.ts";
import type {
  BoundConcurrency,
  BoundInput,
  BoundKey,
  BoundProgress,
  BoundReadError,
  BoundReadValue,
  Ending,
  Fields,
} from "./contract.ts";
import type { ChildrenOf, ContextOf, ContextSlot, NamesOf } from "./definition.ts";
import type { PayloadOf } from "./derive.ts";
import type { Entry, Plain } from "./flow.ts";
import type { GuardArg, SelectArg } from "./handles.ts";
import type { Branded } from "./made.ts";
import type { SendToken } from "./send.ts";

/**
 * What a state read takes: a snapshot or a leaf path of the definition's leaves `L`.
 */
export type StateRead<L extends string = string> = L | { readonly state: L };

/**
 * A state of a definition, as a target, a guard element or a context read: `Path` its path, `Id`
 * its definition's id, `L` the definition's leaves, `C` its direct children's names and `P` what a
 * ref to its definition's actor must have when a slot reads it.
 *
 * **Details**
 *
 * `is(snapshot)` holds at this state or below it; `child(snapshot)` is the active direct child's
 * name, or `undefined`.
 */
export type StateToken<
  Path extends string = string,
  Id extends string = string,
  L extends string = string,
  C extends string = string,
  P = unknown,
> = Branded<"state"> & {
  // A phantom type: the state's path, so a token fits only where its path does.
  readonly "~state"?: Path;
  // A phantom type: the definition that made the token, so it fits only that definition's body.
  readonly "~definition"?: Id;
  // A phantom type: the provider's state tree and memory, which a slot's wiring ref must have.
  readonly "~provider"?: P;
  // A method, so a token reading its own leaves assigns to one reading any.
  is(read: StateRead<L>): boolean;
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: child is the name, otherwise undefined
  child(read: StateRead<L>): C | undefined;
};

/**
 * A compound's history as a target (`S.X.history`): its last active child, else its default.
 */
export type HistoryToken<
  Path extends string = string,
  Id extends string = string,
> = Branded<"history"> & {
  // A phantom type: the compound's path.
  readonly "~state"?: Path;
  // A phantom type: the definition that made the token.
  readonly "~definition"?: Id;
};

/**
 * The state tokens of a tree: each state by name, a compound's children under it with its
 * `history`.
 */
export type StateTokens<
  L,
  P extends string = "",
  Id extends string = string,
  Leaves extends string = string,
  Pr = unknown,
> = string extends NamesOf<L> ? Values : StateTokensLiteral<L, P, Id, Leaves, Pr>;

type StateTokensLiteral<L, P extends string, Id extends string, Leaves extends string, Pr> = {
  readonly [N in NamesOf<L>]: [ChildrenOf<L, N>] extends [never]
    ? StateToken<`${P}${N}`, Id, Leaves, never, Pr>
    : StateToken<`${P}${N}`, Id, Leaves, NamesOf<ChildrenOf<L, N>>, Pr> &
        StateTokensLiteral<ChildrenOf<L, N>, `${P}${N}.`, Id, Leaves, Pr> & {
          readonly history: HistoryToken<`${P}${N}`, Id>;
        };
};

/**
 * A lane member or lookup in an alternative's `actions`.
 */
export type ActionToken<P = unknown, Id extends string = string> = Branded<"action"> & {
  readonly operation: string;
  // A phantom type: the event its select reads, so it fits only a handler of that event.
  readonly "~event"?: (event: P) => void;
  // A phantom type: the definition whose operation it is.
  readonly "~definition"?: Id;
};

/**
 * An operation's guard (`O.x.idle`, `O.x.retryable`) in an alternative's `guard`.
 */
export type GuardToken<P = unknown, Id extends string = string> = Branded<"guard"> & {
  readonly operation: string;
  // A phantom type: the event its key reads, so it fits only a handler of that event.
  readonly "~event"?: (event: P) => void;
  // A phantom type: the definition whose operation it is.
  readonly "~definition"?: Id;
};

/**
 * The rows a snapshot shows: each operation's write lanes or read entry, keyed by the key's
 * canonical text.
 */
export type Operations = ReadonlyMap<string, ReadonlyMap<string, AnyRow>>;

type Simplify<T> = { readonly [K in keyof T]: T[K] };

/**
 * A write operation's members, guards and row read (`O.x.get`); `get` reads a snapshot of its own
 * definition, whose operations are `N`.
 */
export type WriteHandle<
  M,
  I,
  K = Values,
  Id extends string = string,
  L extends string = string,
  N extends string = string,
  P = never,
  C extends Concurrency = Concurrency,
  Cx = Values,
> = {
  readonly commit: {
    <Ev>(select: (input: SelectArg<M, Ev>) => I): ActionToken<Ev, Id>;
    <Ev>(
      select: (input: SelectArg<M, Ev>) => I,
      options: CommitOptions<M, Ev>,
    ): ActionToken<Ev, Id>;
  };
  // FLOW_STATE_ALLOW_UNKNOWN: a keyless member reads no event, so it fits a handler of any.
  readonly retry: ActionToken<unknown, Id> &
    (<Ev>(key: (input: SelectArg<M, Ev>) => K) => ActionToken<Ev, Id>);
  // FLOW_STATE_ALLOW_UNKNOWN: as above.
  readonly cancel: ActionToken<unknown, Id> & {
    <Ev>(key: (input: SelectArg<M, Ev>) => K): ActionToken<Ev, Id>;
    // FLOW_STATE_ALLOW_UNKNOWN: as above.
    (options: { readonly onDispose: false }): ActionToken<unknown, Id>;
  };
  readonly idle: <Ev>(key: (input: GuardArg<M, Ev, L, Cx>) => K) => GuardToken<Ev, Id>;
  readonly retryable: {
    // FLOW_STATE_ALLOW_UNKNOWN: a keyless guard reads no event, so it fits a handler of any.
    (options: { readonly times: number }): GuardToken<unknown, Id>;
    <Ev>(
      key: (input: GuardArg<M, Ev, L, Cx>) => K,
      options: { readonly times: number },
    ): GuardToken<Ev, Id>;
  };
  readonly get: [keyof K] extends [never]
    ? {
        (
          operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
        ): Option.Option<WriteRow<I, K, P, C>>;
        (
          operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
          key: K,
        ): Option.Option<WriteRow<I, K, P, C>>;
      }
    : (
        operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
        key: K,
      ) => Option.Option<WriteRow<I, K, P, C>>;
};

/**
 * A commit's one option: `optimistic`, the read changes readers see from its start, read from the
 * starting turn's memory and event, each named by `resource.set(key, value)` or
 * `resource.update(key, update)`.
 */
export type CommitOptions<M, P> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a commit without optimistic changes no read at start
  readonly optimistic?: (input: SelectArg<M, P>) => ReadonlyArray<ReadWrite>;
};

/**
 * A read operation's members: `lookup` asks its slot's entry, `cancel` drops the slot, `refetch`
 * asks the slot's entry again now, `invalidate` and `clear` make every entry a partial key
 * names stale or empty, and `get` reads its row from a snapshot's operations.
 */
export type ReadHandle<
  M,
  I,
  K = Values,
  A = unknown,
  E = unknown,
  Id extends string = string,
  N extends string = string,
> = {
  readonly lookup: <Ev>(select: (input: SelectArg<M, Ev>) => I) => ActionToken<Ev, Id>;
  // FLOW_STATE_ALLOW_UNKNOWN: a keyless member reads no event, so it fits a handler of any.
  readonly cancel: ActionToken<unknown, Id>;
  // FLOW_STATE_ALLOW_UNKNOWN: as above.
  readonly refetch: ActionToken<unknown, Id>;
  readonly invalidate: <Ev>(key: (input: SelectArg<M, Ev>) => Partial<I>) => ActionToken<Ev, Id>;
  readonly clear: <Ev>(key: (input: SelectArg<M, Ev>) => Partial<I>) => ActionToken<Ev, Id>;
  readonly get: [keyof K] extends [never]
    ? (operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>) => Option.Option<ReadRow<A, E, K>>
    : (
        operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
        key: K,
      ) => Option.Option<ReadRow<A, E, K>>;
};

/**
 * A read a state places while it is active, in its `activities`: `O.x.subscribe(select)`.
 */
export type ActivityToken<Id extends string = string> = Branded<"activity"> & {
  readonly operation: string;
  // A phantom type: the definition whose state may place it.
  readonly "~definition"?: Id;
};

/**
 * What a placement's select reads: the committed memory and the context `Cx`.
 */
export type PlacementArg<M, Cx = Values> = { readonly memory: M; readonly context: Cx };

/**
 * A placement's options: `when`, read on the committed memory, places the read only while it
 * holds; `placeholder`, the data shown while a new key has none, from the placement's last key's
 * input and data (none before its first) and the new key's input.
 */
export type SubscribeOptions<I, A, M = Values, Cx = Values> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a placement without `when` is placed while its state is active
  readonly when?: (input: PlacementArg<M, Cx>) => boolean;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a placement without a placeholder shows nothing while a new key has no data
  readonly placeholder?: (
    input: PlaceholderArg<I, A>,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: a placeholder may give nothing, as `previous?.data` does before a first key
  ) => A | undefined;
};

/**
 * What a placement's `placeholder` reads: the last key's input and data, absent before the
 * placement's first key had data, and the new key's input.
 */
export type PlaceholderArg<I, A> = {
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: `previous` is absent before a first key, read as `previous?.data`
  readonly previous: { readonly input: I; readonly data: A } | undefined;
  readonly input: I;
};

/**
 * A placed read operation's members: `subscribe` places it in a state's `activities`, keyed by its
 * select; `refetch` asks the placement's entry again now; `invalidate` and `clear` make every entry
 * a partial key names stale or empty; `get` reads its row from a snapshot's operations.
 */
export type PlacedReadHandle<
  M,
  I,
  A,
  K = Values,
  E = unknown,
  Id extends string = string,
  Cx = Values,
  N extends string = string,
> = {
  readonly subscribe: {
    (select: (input: PlacementArg<M, Cx>) => I): ActivityToken<Id>;
    (
      select: (input: PlacementArg<M, Cx>) => I,
      options: SubscribeOptions<I, A, M, Cx>,
    ): ActivityToken<Id>;
    readonly each: {
      (select: (input: PlacementArg<M, Cx>) => ReadonlyArray<I>): ActivityToken<Id>;
      (
        select: (input: PlacementArg<M, Cx>) => ReadonlyArray<I>,
        options: SubscribeOptions<I, A, M, Cx>,
      ): ActivityToken<Id>;
    };
  };
  // FLOW_STATE_ALLOW_UNKNOWN: a keyless member reads no event, so it fits a handler of any.
  readonly refetch: ActionToken<unknown, Id>;
  readonly invalidate: <Ev>(key: (input: SelectArg<M, Ev>) => Partial<I>) => ActionToken<Ev, Id>;
  readonly clear: <Ev>(key: (input: SelectArg<M, Ev>) => Partial<I>) => ActionToken<Ev, Id>;
  readonly get: [keyof K] extends [never]
    ? (operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>) => Option.Option<ReadRow<A, E, K>>
    : (
        operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
        key: K,
      ) => Option.Option<ReadRow<A, E, K>>;
};

export type Handles<O, M, Id extends string, L extends string, Cx = Values> = {
  readonly [K in keyof O]: O[K] extends { readonly kind: "write" }
    ? WriteHandle<
        M,
        BoundInput<O[K]>,
        BoundKey<O[K]>,
        Id,
        L,
        keyof O & string,
        BoundProgress<O[K]>,
        BoundConcurrency<O[K]>,
        Cx
      >
    : O[K] extends { readonly "~verb"?: "subscribe"; readonly "~value"?: infer V }
      ? PlacedReadHandle<
          M,
          BoundInput<O[K]>,
          NonNullable<V> extends () => readonly [infer A] ? A : BoundReadValue<O[K]>,
          BoundKey<O[K]>,
          BoundReadError<O[K]>,
          Id,
          Cx,
          keyof O & string
        >
      : ReadHandle<
          M,
          BoundInput<O[K]>,
          BoundKey<O[K]>,
          BoundReadValue<O[K]>,
          BoundReadError<O[K]>,
          Id,
          keyof O & string
        >;
};

type SnapshotOperation<B> = B extends { readonly kind: "write" }
  ? [keyof BoundKey<B>] extends [never]
    ? WriteRow<BoundInput<B>, BoundKey<B>, BoundProgress<B>, BoundConcurrency<B>>
    : ReadonlyArray<
        Simplify<
          WriteRow<BoundInput<B>, BoundKey<B>, BoundProgress<B>, BoundConcurrency<B>> & {
            readonly key: BoundKey<B>;
          }
        >
      >
  : [keyof BoundKey<B>] extends [never]
    ? ReadRow<BoundReadValue<B>, BoundReadError<B>, BoundKey<B>> | undefined
    : ReadonlyArray<ReadRow<BoundReadValue<B>, BoundReadError<B>, BoundKey<B>>>;

/**
 * A typed snapshot's direct operations view (`snapshot.operations.<name>`): keyed operations as
 * row lists, unkeyed writes as their row, and unkeyed reads as their row or `undefined`.
 */
export type SnapshotOperations<O> = {
  readonly [K in keyof O]: SnapshotOperation<O[K]>;
};

export type GuardElement<
  M,
  P,
  S extends string = string,
  Id extends string = string,
  L extends string = string,
  Cx = Values,
  X = Record<never, never>,
> = StateToken<S, Id> | GuardToken<P, Id> | ((input: GuardArg<M, P, L, Cx> & X) => true | Denial);

/**
 * A fragment port an alternative hands on: an exit it leaves by (`exits.X`), a callback it
 * notifies (`callbacks.x`), or an event it raises into a slot (`E.slot.X`), of the definition `Id`.
 * A mapped port (`.from(f)`) reads the handler's event `P`; a bare one reads none.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a bare port reads no event, so it fits a handler of any.
export type Port<
  K extends "exitTo" | "notify" | "raise" | "emit",
  Id extends string = string,
  P = unknown,
> = Branded<K> & {
  // A phantom type: the definition whose port it is, so it fits only that definition's body.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom key no value holds: it types the token only
  readonly "~definition"?: Id;
  // A phantom type: the event its mapper reads, so it fits only a handler of that event.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom key no value holds: it types the token only
  readonly "~reads"?: (input: P) => void;
};

/**
 * One alternative of a handler: its target, guards, memory patch and actions: lane members,
 * lookups and sends, in written order; the events it raises into its slots and the callbacks it
 * notifies its host of. `S` is the definition's paths, `W` its writable memory, `Id` its id, `L` its
 * leaves, `Cx` its context and `X` what a filling's callbacks read besides (`payload`).
 */
export type AlternativeConfig<
  M,
  P,
  S extends string,
  W = M,
  Id extends string = string,
  L extends string = string,
  Cx = Values,
  X = Record<never, never>,
> = {
  readonly target?: StateToken<S, Id> | HistoryToken<S, Id> | Port<"exitTo", Id, P> | "self";
  readonly guard?:
    | GuardElement<M, P, S, Id, L, Cx, X>
    | ReadonlyArray<GuardElement<M, P, S, Id, L, Cx, X>>;
  readonly updateMemory?: (
    input: {
      readonly memory: M;
      readonly event: P;
      readonly context: Cx;
      readonly now: number;
    } & X,
  ) => Partial<W> & { readonly [K in Exclude<keyof M, keyof W>]?: never };
  readonly actions?: ReadonlyArray<ActionToken<P, Id> | SendToken<M, P>>;
  readonly raise?: ReadonlyArray<Port<"raise", Id, P>>;
  readonly notify?: ReadonlyArray<Port<"notify", Id, P>>;
  readonly emit?: ReadonlyArray<Port<"emit", Id, P>>;
};

type OneAlternative<M, P, S extends string, W, Id extends string, L extends string, Cx, X> =
  | AlternativeConfig<M, P, S, W, Id, L, Cx, X>
  | StateToken<S, Id>
  | HistoryToken<S, Id>
  | Port<"exitTo", Id, P>;

export type Handler<
  M,
  P,
  S extends string,
  W = M,
  Id extends string = string,
  L extends string = string,
  Cx = Values,
  X = Record<never, never>,
> =
  | OneAlternative<M, P, S, W, Id, L, Cx, X>
  | ReadonlyArray<OneAlternative<M, P, S, W, Id, L, Cx, X>>;

export type On<
  M,
  Ev,
  S extends string,
  W = M,
  Id extends string = string,
  L extends string = string,
  Cx = Values,
  X = Record<never, never>,
> = {
  readonly [K in keyof Ev]?: Handler<M, PayloadOf<Ev[K]>, S, W, Id, L, Cx, X>;
};

/**
 * One schedule as its definition declares it: the fields of its key when it has a timer per key,
 * the reasons that pause it, and the Schema of its `restartOn` selection. `{}` declares a plain
 * schedule.
 */
export type ScheduleDecl = {
  readonly key?: Fields;
  readonly pausedBy?: ReadonlyArray<string>;
  readonly restartOn?: Plain;
};

/**
 * A definition's schedules, by name.
 */
export type ScheduleDecls = Readonly<Record<string, ScheduleDecl>>;

/**
 * A declared schedule's key: the record of its key fields, or `undefined` for an unkeyed one.
 */
export type KeyOfDecl<Dc> = Dc extends { readonly key: infer F extends Schema.Struct.Fields }
  ? Schema.Struct<F>["Type"]
  : undefined;

// A keyed declaration's key record; `never` for an unkeyed one.
type KeyRecordOf<Dc> = Dc extends { readonly key: infer F extends Schema.Struct.Fields }
  ? Schema.Struct<F>["Type"]
  : never;

/**
 * A declared schedule's pause reasons, as a union of their names.
 */
export type ReasonOfDecl<Dc> = Dc extends {
  readonly pausedBy: ReadonlyArray<infer R extends string>;
}
  ? R
  : never;

/**
 * A declared schedule's `restartOn` selection, or `never` when it declares none.
 */
export type SelOfDecl<Dc> = Dc extends { readonly restartOn: infer S extends Schema.Top }
  ? S["Type"]
  : never;

/**
 * What a schedule's send maps from: the firing's metadata, times in Runtime Clock milliseconds,
 * its name and its key `K` as declared.
 */
export type ScheduleMetadata<K = unknown, Name extends string = string> = {
  readonly name: Name;
  readonly attempt: number;
  readonly armedAt: number;
  readonly dueAt: number;
  readonly firedAt: number;
  // FLOW_STATE_ALLOW_UNKNOWN: an Effect Schedule's output, whatever its type; a Duration has none.
  readonly output: unknown;
  readonly key: K;
};

// What a schedule's functions read: its key `K` (keyed schedules), the after memory, the context
// `Cx` and, for the delay, the arming turn's now.
type ScheduleInput<M, Cx, K> = {
  readonly key: K;
  readonly memory: M;
  readonly context: Cx;
  readonly now: number;
};

// The write lanes a schedule's keys and pause reasons read, by `O.x.get`.
type ScheduleOperations = ReadonlyMap<never, ReadonlyMap<string, Row>>;

// An event of this definition in `armOn` or `disarmOn`: its token.
type ScheduleEvent<Ev, Id extends string> = {
  readonly tag: keyof Ev & string;
  readonly "~definition"?: Id;
};

// FLOW_STATE_ALLOW_UNKNOWN: any Effect Schedule, whatever its output; the host reads only its delays.
type AnySchedule = Schedule.Schedule<unknown>;

type In<M, Cx, Dc, X> = Omit<ScheduleInput<M, Cx, KeyOfDecl<Dc>>, "now"> & X;

/**
 * A placement of a declared schedule in a state: its delay, the event it sends, what arms
 * and disarms it, and, as its declaration `Dc` requires, its `keys`, its `restartOn` selection
 * and a callback for each of its pause reasons. Every callback reads the declared key.
 */
export type ScheduleBodyOf<
  M,
  Ev,
  Id extends string,
  Cx,
  Dc,
  X = Record<never, never>,
  Name extends string = string,
> = {
  readonly schedule:
    | Duration.Input
    | AnySchedule
    | ((input: ScheduleInput<M, Cx, KeyOfDecl<Dc>> & X) => Duration.Input | AnySchedule);
  readonly send: (
    | { readonly tag: keyof Ev & string }
    | { readonly ending: { readonly event: keyof Ev & string } }
  ) &
    Ending<ScheduleMetadata<KeyOfDecl<Dc>, Name>, Id>;
  readonly armOn?: ReadonlyArray<ScheduleEvent<Ev, Id> | Entry>;
  readonly disarmOn?: ReadonlyArray<ScheduleEvent<Ev, Id>>;
} & ([KeyOfDecl<Dc>] extends [undefined]
  ? { readonly keys?: never }
  : {
      readonly keys: (
        input: {
          readonly memory: M;
          readonly operations: ScheduleOperations;
        } & X,
      ) => ReadonlyArray<KeyRecordOf<Dc>>;
    }) &
  ([SelOfDecl<Dc>] extends [never]
    ? { readonly restartOn?: never }
    : { readonly restartOn: (input: In<M, Cx, Dc, X>) => SelOfDecl<Dc> }) &
  ([ReasonOfDecl<Dc>] extends [never]
    ? { readonly paused?: never }
    : {
        readonly paused: {
          readonly [P in ReasonOfDecl<Dc>]: (
            input: In<M, Cx, Dc, X> & { readonly operations: ScheduleOperations },
          ) => boolean;
        };
      });

/**
 * A state's `schedules`: a placement of each declared schedule it arms, by name.
 */
export type SchedulesOf<M, Ev, Id extends string, Cx, Sch, X = Record<never, never>> = {
  readonly [N in keyof Sch & string]?: ScheduleBodyOf<M, Ev, Id, Cx, Sch[N], X, N>;
};

/**
 * A placement as the compiler reads it, its literal types erased: every callback takes `never`, so
 * each placement a body writes assigns to it, and only `slot` hands one to the core.
 */
export type ErasedPlacement = {
  // FLOW_STATE_ALLOW_UNKNOWN: a computed delay's value, checked when it is planned.
  readonly schedule: Duration.Input | AnySchedule | ((input: never) => unknown);
  // FLOW_STATE_ALLOW_UNKNOWN: an ending, read as made when it compiles.
  readonly send: unknown;
  // FLOW_STATE_ALLOW_UNKNOWN: event tokens and Flow.entry, read as made when it compiles.
  readonly armOn?: ReadonlyArray<unknown>;
  // FLOW_STATE_ALLOW_UNKNOWN: event tokens, read as made when it compiles.
  readonly disarmOn?: ReadonlyArray<unknown>;
  readonly keys?: (input: never) => ReadonlyArray<Values>;
  // FLOW_STATE_ALLOW_UNKNOWN: a selection of any type, compared by Equal.equals.
  readonly restartOn?: (input: never) => unknown;
  readonly paused?: Readonly<Record<string, (input: never) => boolean>>;
};

export type StateConfig<
  M,
  Ev,
  S extends string,
  W = M,
  Id extends string = string,
  L extends string = string,
  Cx = Values,
  Sch = ScheduleDecls,
  X = Record<never, never>,
> = {
  readonly on?: On<M, Ev, S, W, Id, L, Cx, X>;
  readonly schedules?: SchedulesOf<M, Ev, Id, Cx, Sch, X>;
  readonly activities?: ReadonlyArray<ActivityToken<Id>>;
};

/**
 * The root's state reads: `S.root.child(snapshot)` is the active top-level state.
 */
export type RootToken<L extends string = string, C extends string = string> = {
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: child is the name, otherwise undefined
  child(read: StateRead<L>): C | undefined;
};

/**
 * A public memory field of a definition, read as context (`X.M.field`): its value's type `V`, its
 * definition's id `Id` and what a ref to its provider must have, `P`. Its Schema stays with the
 * definition; the whole memory's is `X.Memory`.
 */
export type MemoryToken<
  V = unknown,
  Id extends string = string,
  P = unknown,
> = Branded<"memory"> & {
  /**
   * The field's type, for code written apart from a body: `typeof Room.M.sensors.Type`.
   *
   * **Gotchas**
   *
   * - Type only, as a Schema's `Type` is: it holds no value at run time.
   */
  readonly Type: V;
  // A phantom type: the definition that made the token.
  readonly "~definition"?: Id;
  // A phantom type: the provider's state tree and memory, which the wiring's ref must have.
  readonly "~provider"?: P;
};

/**
 * A definition's current state name, read as context (`X.state`): one of its leaf paths `L`.
 */
export type StateNameToken<
  L extends string = string,
  Id extends string = string,
  P = unknown,
> = Branded<"stateName"> & {
  readonly schema: Schema.Codec<L, string>;
  // A phantom type: the definition that made the token.
  readonly "~definition"?: Id;
  // A phantom type: the provider's state tree and memory, which the wiring's ref must have.
  readonly "~provider"?: P;
};

/**
 * What a derived slot may read: a memory field, a state (true while the provider is in it or
 * below it) or the state's name.
 */
export type ReadToken = Branded<"memory" | "stateName" | "state">;

/**
 * The value a read gives a derived slot's select.
 */
export type ValueOfRead<T> =
  T extends MemoryToken<infer V>
    ? V
    : T extends StateNameToken<infer L>
      ? L
      : T extends Branded<"state">
        ? boolean
        : never;

type ProviderOfRead<T> = T extends { readonly "~provider"?: infer P }
  ? Exclude<P, undefined>
  : never;

type IdOfRead<T> = T extends { readonly "~definition"?: infer Id } ? Exclude<Id, undefined> : never;

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never;

// Reads of two definitions, whose ids form a union: a slot binds one provider.
type OneProvider<R> =
  true extends IsUnion<IdOfRead<R[keyof R]>>
    ? {
        readonly "~error": "every read of one slot comes from one provider: use a slot per provider";
      }
    : Record<never, never>;

type ReadValues<R> = { readonly [K in keyof R]: ValueOfRead<R[K]> };

/**
 * `Flow.context`: a context slot read from one provider's tokens.
 */
export type ContextOfTokens = {
  <V, Id extends string, P>(token: MemoryToken<V, Id, P>): ContextSlot<V, P>;
  <L extends string, Id extends string, P>(token: StateNameToken<L, Id, P>): ContextSlot<L, P>;
  <Id extends string, P>(token: StateToken<string, Id, string, string, P>): ContextSlot<boolean, P>;
  <V, I, const R extends Readonly<Record<string, ReadToken>>>(
    schema: Schema.Codec<V, I>,
    spec: {
      readonly reads: R & OneProvider<R>;
      readonly select: (values: ReadValues<R>) => NoInfer<V>;
    },
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- a slot's phantom provider is the optional key ContextSlot declares
  ): ContextSlot<V, ProviderOfRead<R[keyof R]>>;
};

/**
 * A reaction to a slot's change, as `C.slot.change` makes it.
 */
export type Change = Branded<"change"> & { readonly slot: string };

/**
 * What `C.slot.change` takes: when a change of the slot's value `V` counts, and the event it
 * enqueues, mapped from the value.
 *
 * **Gotchas**
 *
 * - `previous` is `undefined` when there is no earlier value: the slot's first good value after
 *   its select failed at admission, which `when` still decides. A slot whose own values include
 *   `undefined` cannot tell that apart from an earlier `undefined`.
 */
export type ChangeSpec<V, Memory, Id extends string> = {
  readonly when?: (
    current: V,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- previous is a plain undefined when no earlier value exists, so a when compares it directly rather than through Option
    previous: V | undefined,
    extra: { readonly memory: Memory },
  ) => boolean;
  readonly event: Ending<V, Id>;
};

/**
 * A machine's context tokens: one per declared slot, each with `.change`.
 */
export type ContextTokens<Cx, Memory, Id extends string> = {
  readonly [K in keyof Cx & string]: {
    readonly change: (spec: ChangeSpec<ContextOf<Cx>[K], Memory, Id>) => Change;
  };
};

/**
 * What `P.prop.change` takes: when a change of the prop's value `V` counts, given its value now
 * and before the update, and the event it enqueues, mapped from the value.
 */
export type PropChangeSpec<V, Memory, Id extends string> = {
  readonly when?: (now: V, before: V, extra: { readonly memory: Memory }) => boolean;
  readonly event: Ending<V, Id>;
};

/**
 * A local machine's prop tokens: one per declared prop, each with `.change`.
 */
export type PropTokens<Pr, Memory, Id extends string> = {
  readonly [K in keyof Pr & string]: {
    readonly change: (spec: PropChangeSpec<Pr[K], Memory, Id>) => Change;
  };
};

type Empty = Record<never, never>;

type Exactly<R, T> = R & { readonly [K in Exclude<keyof R, keyof T>]: never };

/**
 * What an emit's mapper reads (`emits.X.from(f)`): the part's memory before its own patch, its
 * event, also read as `payload`, and `X`, what every reader of the definition reads besides.
 */
export type EmitArg<M, P, X> = {
  readonly memory: M;
  readonly event: P;
  readonly payload: P;
} & X;

/**
 * One emit of a definition (`emits.X`): called with its payload, or with none for an empty one;
 * `.from(f)` to compute it from the part's view.
 */
export type EmitToken<T, M, X, Id extends string> = ((
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: a payload-free emit takes no argument
  ...payload: Empty extends T ? [payload?: T] : [payload: T]
) => Port<"emit", Id>) & {
  readonly from: <P = unknown, R extends T = T>(
    map: (input: EmitArg<M, NoInfer<P>, X>) => Exactly<R, T>,
  ) => Port<"emit", Id, P>;
};

/**
 * A definition's emit tokens, by name.
 */
export type EmitTokens<Em, M, X, Id extends string> = {
  readonly [K in keyof Em & string]: EmitToken<PayloadOf<Em[K]>, M, X, Id>;
};
