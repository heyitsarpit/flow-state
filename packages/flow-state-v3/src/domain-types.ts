import type { Concurrency, Values } from "./core/compiled.ts";
import type {
  Bound,
  FailureTag,
  Fields,
  KeyedByOf,
  KeyRecord,
  Resource,
  StructType,
  Transaction,
} from "./contract-types.ts";
import type { Placed } from "./contract-reads.ts";
import type { StreamContract } from "./contract-stream-types.ts";
import type {
  AnyEntity,
  AnyInstruction,
  EntityOrder,
  EntitySnapshot,
  FieldsOf,
  IdOfEntity,
  InputRef,
  KeyOf,
  RecordOf,
  RecordRefs,
} from "./entity-types.ts";
import type { ReadKind } from "./core/entity-meta.ts";
import type { Ignore } from "./flow.ts";
import type { Branded } from "./made.ts";

export type { ReadKind } from "./core/entity-meta.ts";

/**
 * A condition of a list read, as a combinator builds it; `U` names the read's inputs it reads.
 */
export type WhereExpr<U extends string = string> = Branded<"where"> & {
  // A phantom type: the input names the condition reads.
  readonly "~inputs"?: () => U;
};

/**
 * The input names an operand reads.
 */
export type InputsOf<X> = X extends InputRef<infer N, infer _T> ? N : never;

/**
 * The input names a list of conditions reads.
 */
export type InputsOfAll<X> = X extends WhereExpr<infer U> ? U : never;

/**
 * A read's input fields as refs, for conditions.
 */
export type InputRefs<I> = { readonly [K in keyof I & string]: InputRef<K, I[K]> };

/**
 * What a list read's condition reads: the record's fields and the read's input.
 */
export type WhereRefs<F extends Fields, I> = {
  readonly record: RecordRefs<F>;
  readonly input: InputRefs<I>;
};

type Flat<T> = { readonly [K in keyof T]: T[K] };

// The parts of a read contract.
type InputOf<Ct> =
  Ct extends Resource<infer F, infer _A, infer _E, infer _R, infer _K> ? StructType<F> : never;

type OutputOf<Ct> =
  Ct extends Resource<infer _F, infer A, infer _E, infer _R, infer _K> ? A : never;

type ErrorOf<Ct> = Ct extends Resource<infer _F, infer _A, infer E, infer _R, infer _K> ? E : never;

type IdOf<Ct> = Ct extends { readonly id: infer Id extends string } ? Id : string;

// oxlint-disable-next-line lint-bomb/no-explicit-any -- a read contract's parts vary by contract; only its shape is read
type AnyResource = Resource<any, any, any, any, any>;

// oxlint-disable-next-line lint-bomb/no-explicit-any -- a write contract's parts vary by contract; only its shape is read
type AnyTransaction = Transaction<any, any, any, any, any, any, any, any>;

// oxlint-disable-next-line lint-bomb/no-explicit-any -- a stream contract's parts vary by contract; only its shape is read
type AnyStream = StreamContract<any, any, any, any, any, "every", any, any>;

type EntityId<E> = IdOfEntity<E>;

type EntityFields<E> = FieldsOf<E>;

type EntityKey<E> = KeyOf<E>;

/**
 * A finished domain read: a read of contract `C` naming records of entity `E`, of kind `K`.
 */
export type DomainReadEntry<
  C extends string,
  E,
  Ct,
  K extends ReadKind,
  P extends string = never,
> = Branded<"domainEntry"> & {
  readonly verb: "read";
  readonly kind: K;
  // A phantom type: the contract id, the entity and the contract.
  readonly "~read"?: () => readonly [C, E, Ct];
  // A phantom type: the input `pagedBy` names as the cursor, which a lane's key leaves out.
  readonly "~paged"?: () => P;
};

/**
 * A `.one` read being built: one record of the entity, with its loader key and gone tag.
 */
export type ReadOne<Ct, E> = DomainReadEntry<IdOf<Ct>, E, Ct, "one"> & {
  readonly byKey: (
    key: (context: { readonly input: InputOf<Ct> }) => EntityKey<E>,
  ) => ReadOne<Ct, E>;
  readonly gone: (tag: FailureTag<ErrorOf<Ct>>) => ReadOne<Ct, E>;
};

/**
 * A list read being built: its condition, order, pages, the inputs it reads so far (`U`), whether
 * `.unaffectedBy` narrowed its repairs (`N`), and its cursor input (`P`).
 */
export type ReadList<
  Ct,
  E,
  K extends ReadKind,
  U extends string,
  N extends boolean,
  P extends string = never,
> = DomainReadEntry<IdOf<Ct>, E, Ct, K, P> & {
  readonly "~uses"?: () => U;
  readonly where: <X extends WhereExpr>(
    condition: (refs: WhereRefs<EntityFields<E>, InputOf<Ct>>) => X,
  ) => ReadList<Ct, E, K, U | InputsOfAll<X>, N, P>;
  readonly orderBy: K extends "serverRankedList"
    ? N extends false
      ? (order: EntityOrder<EntityId<E>>) => ReadList<Ct, E, "orderedList", U, N, P>
      : never
    : never;
  readonly pagedBy: <C extends keyof InputOf<Ct> & string>(
    cursor: C,
    next: (context: {
      readonly output: OutputOf<Ct>;
      readonly input: InputOf<Ct>;
    }) => InputOf<Ct>[C],
  ) => ReadList<Ct, E, K, U | C, N, C>;
  readonly unordered: K extends "serverRankedList"
    ? N extends false
      ? () => DomainReadEntry<IdOf<Ct>, E, Ct, "unorderedList", P>
      : never
    : never;
  readonly unaffectedBy: K extends "serverRankedList"
    ? (fields: ReadonlyArray<keyof EntityFields<E> & string>) => ReadList<Ct, E, K, U, true, P>
    : never;
  readonly ignoring: <const G extends ReadonlyArray<keyof InputOf<Ct> & string>>(
    inputs: G,
  ) => ReadList<Ct, E, K, U | G[number], N, P>;
};

/**
 * A read declared on a contract, before it names its records.
 */
export type ReadStart<Ct> = {
  readonly one: <E extends AnyEntity>(entity: E) => ReadOne<Ct, E>;
  readonly list: <E extends AnyEntity>(
    entity: E,
    records: (context: {
      readonly output: OutputOf<Ct>;
      readonly input: InputOf<Ct>;
    }) => ReadonlyArray<StructType<EntityFields<E>>>,
  ) => ReadList<Ct, E, "serverRankedList", never, false>;
  readonly derivedFrom: <E extends AnyEntity>(
    entity: E,
    fields: ReadonlyArray<keyof EntityFields<E> & string>,
  ) => ReadList<Ct, E, "derived", never, false>;
};

// The parts of a write contract.
type WriteInputOf<Ct> =
  Ct extends Transaction<
    infer F,
    infer _A,
    infer _E,
    infer _R,
    infer _K,
    infer _P,
    infer _C,
    infer _I
  >
    ? StructType<F>
    : never;

type WriteOutputOf<Ct> =
  Ct extends Transaction<
    infer _F,
    infer A,
    infer _E,
    infer _R,
    infer _K,
    infer _P,
    infer _C,
    infer _I
  >
    ? A
    : never;

/**
 * What a write's `predicts` or `confirms` returns: one instruction, or a list.
 */
export type Instructions<I> = InstructionOf<I> | ReadonlyArray<InstructionOf<I>>;

// One instruction of a write over input `I`: a patch reads `I`, a delete or a pushed change none.
// A plain object type with no brand: TypeScript infers a patch's `I` from the contextual return
// type only when that type is neither an intersection nor keyed by a unique symbol.
type InstructionOf<I> = {
  readonly _tag: "Patch" | "Delete" | "Delta" | "Row";
  readonly entity: string;
  // A phantom type: the input a patch's field function reads.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom type no value holds
  readonly "~input"?: (input: I) => void;
};

/**
 * A domain write: what its success answers with, what it predicts and what it confirms.
 */
export type DomainWriteEntry<Ct> = Branded<"domainEntry"> & {
  readonly verb: "write";
  // A phantom type: the contract.
  readonly "~write"?: () => Ct;
  readonly one: <E extends AnyEntity>(entity: E) => DomainWriteEntry<Ct>;
  readonly list: <E extends AnyEntity>(
    entity: E,
    records: (context: {
      readonly output: WriteOutputOf<Ct>;
      readonly input: WriteInputOf<Ct>;
    }) => ReadonlyArray<StructType<EntityFields<E>>>,
  ) => DomainWriteEntry<Ct>;
  readonly predicts: (
    predict: (context: { readonly input: WriteInputOf<Ct> }) => Instructions<WriteInputOf<Ct>>,
  ) => DomainWriteEntry<Ct>;
  readonly confirms: (
    confirm: (context: {
      readonly input: WriteInputOf<Ct>;
      readonly output: WriteOutputOf<Ct>;
    }) => Instructions<WriteInputOf<Ct>>,
  ) => DomainWriteEntry<Ct>;
};

type StreamItemOf<Ct> =
  Ct extends StreamContract<
    infer _I,
    infer A,
    infer _K,
    infer _E,
    infer _R,
    infer _D,
    infer _P,
    infer _H
  >
    ? A
    : never;

type StreamInputOf<Ct> =
  Ct extends StreamContract<
    infer I,
    infer _A,
    infer _K,
    infer _E,
    infer _R,
    infer _D,
    infer _P,
    infer _H
  >
    ? I
    : never;

// What a listen's `covers` reads of a record: the fields of every entity it lists.
type CoverRefs<E> = UnionToIntersection<E extends unknown ? RecordRefs<FieldsOf<E>> : never>;

/**
 * A domain listen: how a stream's items become record changes for entities `E`, and the answers it
 * covers.
 */
export type DomainListenEntry<Ct, E = never> = Branded<"domainEntry"> & {
  readonly verb: "listen";
  // A phantom type: the contract.
  readonly "~listen"?: () => Ct;
  readonly as: <const Es extends ReadonlyArray<AnyEntity>>(
    entities: Es,
    change: (
      item: StreamItemOf<Ct>,
    ) =>
      | AnyInstruction<IdOfEntity<Es[number]>>
      | ReadonlyArray<AnyInstruction<IdOfEntity<Es[number]>>>,
  ) => DomainListenEntry<Ct, Es[number]>;
  readonly covers: (
    condition: (refs: {
      readonly record: CoverRefs<E>;
      readonly input: InputRefs<StreamInputOf<Ct>>;
    }) => WhereExpr,
  ) => DomainListenEntry<Ct, E>;
};

/**
 * Any domain entry: the constraint `domain` takes. It reads only the brand and the verb, so an
 * entry of any contract fits it.
 */
export type AnyDomainEntry = Branded<"domainEntry"> & {
  readonly verb: "read" | "write" | "listen";
};

/**
 * The read inputs a list read leaves uncovered: those its condition, order, pages and `ignoring`
 * never read.
 */
export type Uncovered<X> = X extends {
  readonly "~uses"?: () => infer U;
  readonly "~read"?: () => readonly [string, unknown, infer Ct];
}
  ? Exclude<keyof InputOf<Ct> & string, U>
  : never;

/**
 * Each list read of a domain with the inputs it leaves uncovered.
 */
export type UncoveredReads<Es> = { readonly [K in keyof Es]: Uncovered<Es[K]> }[keyof Es];

type ContractOfEntry<X> = X extends {
  readonly "~read"?: () => readonly [string, unknown, infer Ct];
}
  ? Ct
  : X extends { readonly "~write"?: () => infer Ct }
    ? Ct
    : X extends { readonly "~listen"?: () => infer Ct }
      ? Ct
      : never;

// A domain entry's data ending may be ignored: the store takes the value whether or not an event
// is raised.
type IgnorableData<Y> = {
  readonly [P in keyof Y]: P extends "success" | "value" ? Y[P] | Ignore : Y[P];
};

/**
 * What `Domain.outcomes` takes: each entry's endings, as its contract's `outcomes` takes them, with
 * `success` or `value` also taking `Flow.ignore`; a write is bound only when named, and a read or
 * listen named or not.
 */
export type DomainEndings<Es, Id extends string> = {
  readonly [K in keyof Es]?: ContractOfEntry<Es[K]> extends {
    readonly outcomes: (endings: infer X, ...rest: infer _R) => unknown;
  }
    ? X extends infer Y
      ? IgnorableData<Y> & { readonly "~id"?: Id }
      : never
    : never;
};

/**
 * A domain read as a definition binds it: a read whose handle looks up, places and pages.
 */
export type DomainReadBound<P extends string = never> = {
  // A phantom type: the handle offers lookup, subscribe and more.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom type no value holds
  readonly "~domain"?: "read";
  // A phantom type: the cursor input `more` leaves out.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom type no value holds
  readonly "~paged"?: () => P;
};

/**
 * A domain write as a definition binds it: a write whose commit takes no `optimistic`, since the
 * domain's `predicts` shows its change.
 */
export type DomainWriteBound = {
  // A phantom type: the handle's commit takes no options.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom type no value holds
  readonly "~domain"?: "write";
};

/**
 * The bound operation of one domain entry.
 */
export type BoundOfEntry<X> = X extends {
  readonly "~read"?: () => readonly [string, unknown, infer Ct];
  readonly "~paged"?: () => infer P extends string;
}
  ? Ct extends Resource<infer F, infer A, infer E, infer R, infer K>
    ? Bound<"read", R, StructType<F>, KeyRecord<F, K>, string, never, Concurrency, A, E> &
        Placed<A> &
        DomainReadBound<P>
    : never
  : X extends { readonly "~write"?: () => infer Ct }
    ? Ct extends Transaction<
        infer F,
        infer _A,
        infer _E,
        infer R,
        infer K,
        infer P,
        infer C,
        infer Idem
      >
      ? Bound<
          "write",
          R,
          StructType<F>,
          KeyRecord<F, K>,
          string,
          P,
          C,
          never,
          never,
          KeyedByOf<F, Idem>
        > &
          DomainWriteBound
      : never
    : X extends { readonly "~listen"?: () => infer Ct }
      ? Ct extends StreamContract<
          infer I,
          infer A,
          infer K,
          infer E,
          infer R,
          "every",
          infer Pos,
          infer _H
        >
        ? Bound<"stream", R, I, K, string, never, "reject", A, E, never, "every", Pos, false> & {
            readonly "~stream"?: () => readonly [A, E, "every", Pos, false];
          }
        : never
      : never;

/**
 * Each entry a domain binding holds: every read and listen, and each write its endings name.
 */
export type BoundEntries<Es, X> = {
  readonly [
    K in keyof Es as Es[K] extends { readonly verb: "write" } ? (K extends keyof X ? K : never) : K
  ]: BoundOfEntry<Es[K]>;
};

/**
 * A domain bound into a definition's `operations`: its entries' bound operations, nested under
 * the domain's name.
 */
export type DomainBinding<B> = Branded<"domainBinding"> & {
  readonly domain: string;
  readonly entries: B;
};

/**
 * A domain's answer as a snapshot reads it: the lane's records page by page, and whether it is
 * stale.
 */
export type AnswerView<R> = {
  readonly pages: ReadonlyArray<ReadonlyArray<R>>;
  readonly stale: boolean;
};

/**
 * A domain: its entries, `outcomes` to bind them into a definition, and each read's `get`.
 */
export type Domain<Id extends string, Es> = Branded<"domain"> & {
  readonly id: Id;
  readonly entries: Es;
} & {
  readonly [K in keyof Es]: Es[K] extends {
    readonly "~read"?: () => readonly [string, unknown, infer Ct];
    readonly "~paged"?: () => infer P extends string;
  }
    ? {
        readonly get: (
          snapshot: EntitySnapshot,
          input: Flat<Omit<InputOf<Ct>, P>>,
          // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's read: undefined for an answer no lane holds
        ) => AnswerView<EntityRecordOfEntry<Es[K]>> | undefined;
      }
    : Record<never, never>;
};

type EntityRecordOfEntry<X> = X extends {
  readonly "~read"?: () => readonly [string, infer E, unknown];
}
  ? RecordOf<E>
  : never;

export type { AnyResource, AnyStream, AnyTransaction };

/**
 * What `read` takes: a resource. It reads only the contract's kind, so a resource of any input,
 * output or error fits.
 */
export type ReadContract = { readonly kind: "resource" };

/**
 * What `write` takes: a transaction, of any input, output or error.
 */
export type WriteContract = { readonly kind: "transaction" };

/**
 * What `listen` takes: a stream that delivers every item (ListenRequiresEvery).
 */
export type ListenContract = { readonly kind: "stream"; readonly delivers: "every" };

// oxlint-disable-next-line lint-bomb/no-explicit-any -- a union's members are read through a contravariant parameter, whatever they are
type UnionToIntersection<U> = (U extends any ? (x: U) => void : never) extends (x: infer I) => void
  ? I
  : never;

/**
 * What a definition's `operations` callback may return: bound operations, and domains bound with
 * `Domain.outcomes`.
 */
export type OperationsEntry<Id extends string = string> =
  // FLOW_STATE_ALLOW_UNKNOWN: a bound operation may require any service.
  | Bound<"write" | "read" | "stream", unknown, Values, Values, Id>
  | DomainBinding<Readonly<Record<string, Bound>>>
  | (Branded<"domain"> & { readonly entries: Readonly<Record<string, AnyDomainEntry>> });

/**
 * A definition's operations with each bound domain's entries flattened to `<name>:<entry>`.
 */
export type FlatOperations<O> = {
  readonly [
    K in keyof O as O[K] extends DomainBinding<infer _B> | Branded<"domain"> ? never : K
  ]: O[K];
} & UnionToIntersection<
  {
    readonly [K in keyof O]: O[K] extends DomainBinding<infer B>
      ? { readonly [E in keyof B as `${K & string}:${E & string}`]: B[E] }
      : O[K] extends Branded<"domain"> & { readonly entries: infer Es }
        ? {
            readonly [
              E in keyof BoundEntries<Es, Record<never, never>> as `${K & string}:${E & string}`
            ]: BoundEntries<Es, Record<never, never>>[E];
          }
        : Record<never, never>;
  }[keyof O]
>;
