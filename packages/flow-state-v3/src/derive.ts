import type { Schema } from "effect";
import type { Fields } from "./contract.ts";
import type { Declaration } from "./declaration-of.ts";
import type {
  AnyDefinition,
  ContextOf,
  Envelope,
  LeavesOf,
  NamesOf,
  PathsOf,
  WrittenOf,
} from "./definition.ts";
import type { Abandoned, Fillings, SlotFilling } from "./fragment-types.ts";
import type { Input, Plain, PlacedState, Private, Uncertain } from "./flow.ts";
import type { Branded, Kind } from "./made.ts";
import type {
  Change,
  ContextTokens,
  EmitTokens,
  On,
  PropTokens,
  StateConfig,
  StateToken,
} from "./tokens.ts";

type FieldsOf<X> =
  X extends Uncertain<infer F>
    ? F
    : X extends Readonly<Record<string, Plain | Private<Plain>>>
      ? {
          readonly [K in keyof X]: X[K] extends Private<infer S extends Plain> ? S : X[K];
        } extends infer U extends Fields
        ? U
        : never
      : never;

/**
 * The payload an event declares: the decoded record of its fields.
 */
export type PayloadOf<X> = Schema.Struct<FieldsOf<X>>["Type"];

/**
 * The payload an event declares: its encoded fields record.
 */
export type PayloadEncodedOf<X> = Schema.Struct<FieldsOf<X>>["Encoded"];

/**
 * The empty record type shared across derivations.
 */
export type Empty = Record<never, never>;

/**
 * A record `K` with no property beyond `T`'s keys: any excess key is rejected as `never`.
 */
export type Exactly<K, T> = K & { readonly [P in Exclude<keyof K, keyof T>]: never };

type Unwrapped<F> = F extends Private<infer G> ? G : F;

type TypeOf<F> =
  Unwrapped<F> extends Branded<Kind> & { readonly schema: infer S extends Plain }
    ? S["Type"]
    : Unwrapped<F> extends Plain
      ? Unwrapped<F>["Type"]
      : never;

type EncodedOf<F> =
  Unwrapped<F> extends Branded<Kind> & { readonly schema: infer S extends Plain }
    ? S["Encoded"]
    : Unwrapped<F> extends Plain
      ? Unwrapped<F>["Encoded"]
      : never;

type OptionalKeys<M> = {
  readonly [K in keyof M]: Unwrapped<M[K]> extends Branded<Kind> ? never : K;
}[keyof M];

type InputKeys<M> = { readonly [K in keyof M]: M[K] extends Input ? K : never }[keyof M];

type Flat<T> = { readonly [K in keyof T]: T[K] };

/**
 * A definition's memory: each field's decoded value; an optional key may be absent.
 */
export type MemoryOf<M> = Flat<
  { readonly [K in Exclude<keyof M, OptionalKeys<M>>]: TypeOf<M[K]> } & {
    readonly [K in OptionalKeys<M>]?: TypeOf<M[K]>;
  }
>;

/**
 * A definition's memory as encoded: each field's Schema `Encoded` shape.
 */
export type MemoryEncodedOf<M> = Flat<
  { readonly [K in Exclude<keyof M, OptionalKeys<M>>]: EncodedOf<M[K]> } & {
    readonly [K in OptionalKeys<M>]?: EncodedOf<M[K]>;
  }
>;

type PrivateKeys<M> = { readonly [K in keyof M]: M[K] extends Private ? K : never }[keyof M];

/**
 * The memory an outside snapshot shows: every field but the `Flow.private` ones.
 */
export type OutsideOf<M> = Omit<MemoryOf<M>, PrivateKeys<M>>;

/**
 * The memory an outside snapshot's Schema encodes to: every non-private field's `Encoded` shape.
 */
export type OutsideEncodedOf<M> = Omit<MemoryEncodedOf<M>, PrivateKeys<M>>;

/**
 * The memory a handler may write: every field but the input fields, which name the actor.
 */
export type WritableOf<M> = Omit<MemoryOf<M>, InputKeys<M>>;

/**
 * What a creator supplies: the definition's `Flow.input` fields.
 */
export type InputOf<M> = Flat<{ readonly [K in InputKeys<M>]: TypeOf<M[K]> }>;

/**
 * What a creator supplies, as its Schema encodes it.
 */
export type InputEncodedOf<M> = Flat<{ readonly [K in InputKeys<M>]: EncodedOf<M[K]> }>;

/**
 * Every external event envelope of `Ev` in its encoded form.
 */
export type EventEncodedOf<Ev> = {
  readonly [K in keyof Ev & string]: Flat<Envelope<K, PayloadEncodedOf<Ev[K]>>>;
}[keyof Ev & string];

/**
 * A definition's declaration, as its type states it: a phantom key no value holds at run time.
 * Flow keeps the declaration itself off the definition's face.
 */
export declare const Declared: unique symbol;

/**
 * The parts of a definition every derived type reads: one field per declared part, and the
 * types computed from them.
 */
export type Parts<D extends AnyDefinition> = D extends {
  readonly [Declared]: infer X extends Declaration;
  readonly id: infer Id extends string;
}
  ? PartsOf<X, Id>
  : never;

type PartsOf<X extends Declaration, Id extends string> = {
  readonly Traits: X extends { readonly traits: infer T } ? T : Record<never, never>;
  readonly Id: Id;
  readonly Tree: X["states"];
  readonly S: PathsOf<X["states"]>;
  readonly Leaves: LeavesOf<X["states"]>;
  readonly Public: X["events"];
  readonly Events: X["events"] & X["internalEvents"];
  readonly Memory: MemoryOf<X["memory"]>;
  readonly Writable: X extends { readonly fragment: true }
    ? MemoryOf<X["memory"]>
    : WritableOf<X["memory"]>;
  readonly Outside: OutsideOf<X["memory"]>;
  readonly Input: InputOf<X["memory"]>;
  readonly Slots: X["context"];
  readonly Context: Partial<ContextOf<X["context"]>>;
  readonly Operations: X["operations"];
  readonly Schedules: X["schedules"];
  readonly Emits: X["emits"];
  readonly Props: Schema.Struct<X["props"]>["Type"];
  readonly Reads: { readonly props: Schema.Struct<X["props"]>["Type"] };
};

/**
 * A public event of an actor's definition, as `send` takes it.
 */
export type EventOf<D extends AnyDefinition> = {
  readonly [K in keyof Parts<D>["Public"] & string]: Envelope<K, PayloadOf<Parts<D>["Public"][K]>>;
}[keyof Parts<D>["Public"] & string];

type Handlers<D extends AnyDefinition> = On<
  Parts<D>["Memory"],
  Parts<D>["Events"],
  Parts<D>["S"],
  Parts<D>["Writable"],
  Parts<D>["Id"],
  Parts<D>["Leaves"],
  Parts<D>["Context"],
  Parts<D>["Reads"]
>;

type LeafBody<D extends AnyDefinition> = StateConfig<
  Parts<D>["Memory"],
  Parts<D>["Events"],
  Parts<D>["S"],
  Parts<D>["Writable"],
  Parts<D>["Id"],
  Parts<D>["Leaves"],
  Parts<D>["Context"],
  Parts<D>["Schedules"],
  Parts<D>["Reads"]
>;

// Whether a state body must be written: it fills a slot that must be filled.
type Must<X> = Empty extends Omit<X, "default"> ? false : true;

type StatesBody<D extends AnyDefinition, L, P extends string> =
  string extends NamesOf<L>
    ? { readonly [N in NamesOf<L>]?: NodeBody<D, WrittenOf<L, N>, `${P}${N}.`> }
    : LiteralStatesBody<D, L, P>;

type LiteralStatesBody<D extends AnyDefinition, L, P extends string> = {
  readonly [
    N in NamesOf<L> as Must<NodeBody<D, WrittenOf<L, N>, `${P}${N}.`>> extends true ? N : never
  ]: NodeBody<D, WrittenOf<L, N>, `${P}${N}.`>;
} & {
  readonly [
    N in NamesOf<L> as Must<NodeBody<D, WrittenOf<L, N>, `${P}${N}.`>> extends true ? never : N
  ]?: NodeBody<D, WrittenOf<L, N>, `${P}${N}.`>;
};

type StatesKey<D extends AnyDefinition, L, P extends string> =
  string extends NamesOf<L>
    ? { readonly states?: StatesBody<D, L, P> }
    : Must<StatesBody<D, L, P>> extends true
      ? { readonly states: StatesBody<D, L, P> }
      : { readonly states?: StatesBody<D, L, P> };

type NodeBody<D extends AnyDefinition, W, P extends string> = [W] extends [never]
  ? LeafBody<D>
  : [W] extends [PlacedState<infer C, infer T>]
    ? NodeBody<D, C, P> & SlotFillings<D, T>
    : [W] extends [Branded<"fragment">]
      ? LeafBody<D> & SlotFilling<Parts<D>, W>
      : [W] extends [ReadonlyArray<unknown>]
        ? CompoundBody<D, W, P>
        : LeafBody<D>;

type SlotFillings<D extends AnyDefinition, T> = [keyof T] extends [never]
  ? Empty
  : Empty extends Fillings<Parts<D>, T>
    ? { readonly traits?: Fillings<Parts<D>, T> }
    : { readonly traits: Fillings<Parts<D>, T> };

type CompoundBody<D extends AnyDefinition, L, P extends string> = {
  readonly on?: Handlers<D>;
  readonly schedules?: LeafBody<D>["schedules"];
  readonly activities?: LeafBody<D>["activities"];
  readonly default: StateToken<`${P}${NamesOf<L>}`, Parts<D>["Id"]>;
} & StatesKey<D, L, P>;

/**
 * What a machine body returns: the root's default child, handlers and reactions, and each state's
 * body, mirroring the definition's tree: a compound has a default direct child and its children's
 * bodies; a leaf has neither. `onContext` holds the `C.slot.change` reactions, live in every state.
 * A slot is filled where it is placed: a root trait under the root's `traits`, a state's under its
 * own, and a subroutine state's `input`, `callbacks` and `exits` in that state's body.
 */
export type MachineBody<D extends AnyDefinition> = {
  readonly on?: Handlers<D>;
  readonly onContext?: ReadonlyArray<Change>;
  readonly onProps?: ReadonlyArray<Change>;
  readonly default: StateToken<`${NamesOf<Parts<D>["Tree"]>}`, Parts<D>["Id"]>;
} & StatesKey<D, Parts<D>["Tree"], ""> &
  SlotFillings<D, Parts<D>["Traits"]>;

/**
 * What a fragment's body returns: a machine body's parts with its default optional (a trait has
 * none, a subroutine may declare it), its root's schedules and activities, and what an abandoned
 * instance does, in order (`whenAbandoned`).
 */
export type FragmentBody<D extends AnyDefinition> = {
  readonly on?: Handlers<D>;
  readonly default?: StateToken<`${NamesOf<Parts<D>["Tree"]>}`, Parts<D>["Id"]>;
  readonly schedules?: LeafBody<D>["schedules"];
  readonly activities?: LeafBody<D>["activities"];
  readonly whenAbandoned?: Abandoned<Parts<D>["Id"]>;
} & StatesKey<D, Parts<D>["Tree"], ""> &
  SlotFillings<D, Parts<D>["Traits"]>;

/**
 * The tokens a machine body receives: the definition's `S`, `E` and `O`; `C` and `P`, its context
 * slots' and props' change reactions; and `emits`, its emit tokens.
 *
 * **When to use**
 *
 * To type a helper written apart from its `machine(definition, body)` call that takes the body's
 * tokens, such as one that builds an action several handlers share.
 *
 * ```ts
 * const releaseHold = ({ O }: Flow.BodyTokens<typeof Pay>) =>
 *   O.void.commit(({ memory }) => ({ intentId: memory.intentId }))
 * ```
 */
export type BodyTokens<D extends AnyDefinition> = {
  readonly S: D["S"];
  readonly E: D["E"];
  readonly O: D["O"];
  readonly C: ContextTokens<Parts<D>["Slots"], Parts<D>["Memory"], Parts<D>["Id"]>;
  readonly P: PropTokens<Parts<D>["Props"], Parts<D>["Memory"], Parts<D>["Id"]>;
  readonly emits: EmitTokens<
    Parts<D>["Emits"],
    Parts<D>["Memory"],
    Parts<D>["Reads"],
    Parts<D>["Id"]
  >;
};
