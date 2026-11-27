import type { Schema } from "effect";
import type { Denial, Values } from "./core/compiled.ts";
import type { AnyRow } from "./core/rows.ts";
import type { Ending } from "./contract.ts";
import type { ChildrenOf, ContextOf, ContextSlot, NamesOf } from "./definition.ts";
import type { Empty, Exactly, PayloadOf } from "./derive.ts";
import type { GuardArg } from "./handles.ts";
import type { Branded } from "./made.ts";
import type {
  ErasedPlacement,
  KeyOfDecl,
  ReasonOfDecl,
  ScheduleBodyOf,
  ScheduleDecl,
  ScheduleDecls,
  ScheduleMetadata,
  SchedulesOf,
  SelOfDecl,
} from "./schedule-tokens.ts";
import type { SendToken } from "./send.ts";
import type { ActivityToken } from "./handle-types.ts";

export type {
  ErasedPlacement,
  KeyOfDecl,
  ReasonOfDecl,
  ScheduleBodyOf,
  ScheduleDecl,
  ScheduleDecls,
  ScheduleMetadata,
  SchedulesOf,
  SelOfDecl,
};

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
