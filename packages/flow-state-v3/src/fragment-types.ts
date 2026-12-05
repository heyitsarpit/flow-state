import type { Values } from "./core/compiled.ts";
import type { Bound, RequirementsOf } from "./contract.ts";
import type {
  AnyDefinition,
  Definition,
  EventFields,
  MemoryConfig,
  StateTree,
} from "./definition.ts";
import type { Empty, Exactly, Parts, PayloadOf } from "./derive.ts";
import type { SharedDefinitionKey } from "./definition.ts";
import type { NamesOf } from "./state-tree.ts";
import type {
  Callback,
  Exit,
  GuardPort,
  OptionalCallback,
  OptionalGuard,
  Plain,
  PlacedState,
} from "./flow.ts";
import type { Denial } from "./core/compiled.ts";
import type { EmitsConfig } from "./declaration-of.ts";
import type { Branded } from "./made.ts";
import type {
  FragmentRulesResult,
  RuleToken,
  SubroutineRuleTokens,
  TraitRuleTokens,
} from "./rules.ts";
import type { ActionToken, GuardToken, Handler, Port, ScheduleDecls } from "./tokens.ts";

type Events = Readonly<Record<string, EventFields>>;

/**
 * What a fragment's declaration states beside its own definition: its kind, the events a host may
 * raise into it, its exits and its callback ports.
 */
export type FragmentDecl = {
  readonly kind: "trait" | "subroutine";
  readonly definition: AnyDefinition;
  readonly hosted: Events;
  readonly exits: Readonly<Record<string, Exit>>;
  readonly callbacks: Readonly<Record<string, Callback | OptionalCallback>>;
  readonly guards: Readonly<Record<string, GuardPort | OptionalGuard>>;
};

/**
 * What a port's mapper reads (`exits.X.from(f)`, `callbacks.x.from(f)`, `E.slot.X.from(f)`): the
 * part's memory and its event, also read as `payload`.
 */
export type PortArg<M, P> = { readonly memory: M; readonly event: P; readonly payload: P };

/**
 * One port of a fragment as its body names it: bare for an empty payload, `.from(f)` to compute
 * the payload `T` from the part's memory `M` and event.
 */
export type PortToken<
  K extends "exitTo" | "notify",
  T,
  M,
  Id extends string,
  N extends string = string,
> = (Empty extends T ? Port<K, Id> : Empty) & {
  // A phantom type: the kind of port, so a selector reads its records.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom key no value holds: it types the token only
  readonly "~port"?: K;
  readonly name: N;
  readonly fragment: Id;
  readonly from: <P = unknown, R extends T = T>(
    map: (input: PortArg<M, NoInfer<P>>) => Exactly<R, T>,
  ) => Port<K, Id, P>;
};

type PayloadOfPort<X> =
  X extends OptionalCallback<infer F>
    ? PayloadOf<F>
    : X extends Callback<infer F>
      ? PayloadOf<F>
      : X extends Exit<infer F>
        ? PayloadOf<F>
        : X extends OptionalGuard<infer F>
          ? PayloadOf<F>
          : X extends GuardPort<infer F>
            ? PayloadOf<F>
            : never;

// FLOW_STATE_ALLOW_UNKNOWN: a bare guard port reads no event, so it fits a handler of any.
type BareGuard<Id extends string> = GuardToken<unknown, Id>;

/**
 * A fragment's guard ports as its body names them: bare in a `guard` list for an empty payload,
 * `.from(f)` to map the payload `T` from the part's memory `M` and event; its host answers.
 */
export type GuardTokens<Ports, M, Id extends string> = {
  readonly [N in keyof Ports & string]: (Empty extends PayloadOfPort<Ports[N]>
    ? BareGuard<Id>
    : Empty) & {
    readonly from: <P = unknown, R extends PayloadOfPort<Ports[N]> = PayloadOfPort<Ports[N]>>(
      map: (input: PortArg<M, NoInfer<P>>) => Exactly<R, PayloadOfPort<Ports[N]>>,
    ) => GuardToken<P, Id>;
  };
};

/**
 * A fragment's ports of one kind, by name.
 */
export type PortTokens<K extends "exitTo" | "notify", Ports, M, Id extends string> = {
  readonly [N in keyof Ports & string]: PortToken<K, PayloadOfPort<Ports[N]>, M, Id, N>;
};

/**
 * One event a host raises into a slot (`E.slot.X`): bare or called for a constant payload,
 * `.from(f)` to compute it from the host part's memory `M` and event.
 */
export type RaiseToken<T, M, Id extends string> = (Empty extends T ? Port<"raise", Id> : Empty) &
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: a payload-free raise takes no argument
  ((...payload: Empty extends T ? [payload?: T] : [payload: T]) => Port<"raise", Id>) & {
    readonly from: <P = unknown, R extends T = T>(
      map: (input: PortArg<M, NoInfer<P>>) => Exactly<R, T>,
    ) => Port<"raise", Id, P>;
  };

/**
 * How copies of a fragment are placed, as its `.each` names them: the host's memory field `Of`
 * and the entry's key field `By`.
 */
export type EachOf<Of extends string = string, By extends string = string> = {
  readonly of: Of;
  readonly by: By;
};

/**
 * A fragment placed with options (`F.each(spec)`, `F.resumable()`, `F.resetOn(Schema)`): `Each` its
 * copies' spec (`never` for one instance) and `R` the value its reset is selected as (`never` for
 * none).
 */
export type Placement<F, Each = never, R = never> = Branded<"placement"> & {
  // A phantom type: the placed fragment and its options.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom key no value holds: it types the placement only
  readonly "~placed"?: { readonly fragment: F; readonly each: Each; readonly reset: R };
  readonly resumable: () => Placement<F, Each, R>;
} & ([Each] extends [never]
    ? { readonly resetOn: <S extends Plain>(schema: S) => Placement<F, never, S["Type"]> }
    : Empty);

/**
 * A fragment's typed face: its own definition's `M`, `S`, `E`, `O` tokens and `Event`, `State`,
 * `Input` and `Memory` Schemas, its `exits` and `callbacks` tokens, and the options it is placed by.
 */
export type Fragment<
  X extends FragmentDecl,
  N extends string = never,
  Bare extends boolean = false,
> = Branded<"fragment"> &
  Pick<X["definition"], Extract<SharedDefinitionKey, keyof X["definition"]>> & {
    // A phantom type: what the declaration states beside its definition.
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom key no value holds: it types the fragment only
    readonly "~fragment"?: X;
    readonly exits: PortTokens<"exitTo", X["exits"], MemoryOfDefinition<X["definition"]>, IdOf<X>>;
    readonly callbacks: PortTokens<
      "notify",
      X["callbacks"],
      MemoryOfDefinition<X["definition"]>,
      IdOf<X>
    >;
    readonly guards: GuardTokens<X["guards"], MemoryOfDefinition<X["definition"]>, IdOf<X>>;
    readonly each: <const Of extends string, const By extends string = never>(spec: {
      readonly of: Of;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a record's copies are keyed by the record's key
      readonly by?: By;
      readonly max: number;
    }) => Placement<Fragment<X, N, Bare>, EachOf<Of, By>>;
    readonly resumable: () => Placement<Fragment<X, N, Bare>>;
    readonly resetOn: <S extends Plain>(
      schema: S,
    ) => Placement<Fragment<X, N, Bare>, never, S["Type"]>;
    readonly rules: [Bare] extends [true]
      ? <const I extends string = never, const T extends string = never>(
          build: (
            tokens: X["kind"] extends "trait"
              ? TraitRuleTokens<X["definition"]>
              : SubroutineRuleTokens<X["definition"]>,
          ) => FragmentRulesResult<X, I, T>,
        ) => Fragment<X, I | T>
      : { readonly [K in N]: RuleToken<`${IdOf<X>}.${K}`> };
  };

type IdOf<X extends FragmentDecl> = X["definition"]["id"];

type MemoryOfDefinition<D> = D extends AnyDefinition ? Parts<D>["Memory"] : Values;

/**
 * A trait (`trait(config, body)`): a fragment of memory and handlers placed on a root or a state.
 */
export type Trait<
  Hosted extends Events = Events,
  In extends Events = Events,
  M extends MemoryConfig = MemoryConfig,
  O extends Readonly<Record<string, Bound>> = Readonly<Record<string, Bound>>,
  Id extends string = string,
  Sch extends ScheduleDecls = ScheduleDecls,
  Cb extends Readonly<Record<string, Callback | OptionalCallback>> = Empty,
  Tr extends Readonly<Record<string, Placed>> = Empty,
  Em extends EmitsConfig = Empty,
  G extends Readonly<Record<string, GuardPort | OptionalGuard>> = Empty,
  N extends string = never,
  Bare extends boolean = false,
> = Fragment<
  {
    readonly kind: "trait";
    readonly definition: Definition<readonly [], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
    readonly hosted: Hosted;
    readonly exits: Empty;
    readonly callbacks: Cb;
    readonly guards: G;
  },
  N,
  Bare
>;

/**
 * A subroutine (`subroutine(config, body)`): a fragment that is a state, with its own states, left
 * by its exits.
 */
export type Subroutine<
  States extends StateTree = StateTree,
  Hosted extends Events = Events,
  In extends Events = Events,
  M extends MemoryConfig = MemoryConfig,
  O extends Readonly<Record<string, Bound>> = Readonly<Record<string, Bound>>,
  Id extends string = string,
  Sch extends ScheduleDecls = ScheduleDecls,
  Ex extends Readonly<Record<string, Exit>> = Empty,
  Cb extends Readonly<Record<string, Callback | OptionalCallback>> = Empty,
  Tr extends Readonly<Record<string, Placed>> = Empty,
  Em extends EmitsConfig = Empty,
  G extends Readonly<Record<string, GuardPort | OptionalGuard>> = Empty,
  N extends string = never,
  Bare extends boolean = false,
> = Fragment<
  {
    readonly kind: "subroutine";
    readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
    readonly hosted: Hosted;
    readonly exits: Ex;
    readonly callbacks: Cb;
    readonly guards: G;
  },
  N,
  Bare
>;

/**
 * What a slot holds: a fragment, or a fragment placed with options.
 */
export type Placed = Branded<"fragment"> | Branded<"placement">;

/**
 * What a slot's value places: its fragment's declaration, its copies' spec and its reset value.
 */
export type SlotOf<Pl> =
  Pl extends Branded<"placement">
    ? PlacedOf<Exclude<Pl[Extract<"~placed", keyof Pl>], undefined>>
    : { readonly decl: DeclOf<Pl>; readonly each: never; readonly reset: never };

type PlacedOf<X> = X extends {
  readonly fragment: infer F;
  readonly each: infer Each;
  readonly reset: infer R;
}
  ? { readonly decl: DeclOf<F>; readonly each: Each; readonly reset: R }
  : never;

type DeclOf<F> =
  F extends Branded<"fragment"> ? Extract<F[Extract<"~fragment", keyof F>], FragmentDecl> : never;

type SlotPairs<L> =
  L extends ReadonlyArray<infer X>
    ? X extends string
      ? never
      : { readonly [N in keyof X & string]: ChildPairs<N, X[N]> }[keyof X & string]
    : never;

type ChildPairs<N extends string, C> =
  C extends PlacedState<infer K, infer T>
    ? { readonly [S in keyof T & string]: [S, T[S]] }[keyof T & string] | SlotPairs<K>
    : C extends Branded<"fragment">
      ? [N, C]
      : SlotPairs<C>;

/**
 * Every slot of a definition by name: its root traits `Tr`, each `Flow.state`'s traits and each
 * subroutine state of its tree `States`.
 */
export type SlotsOf<States, Tr> = Tr & {
  readonly [P in SlotPairs<States> as P[0]]: P[1];
};

/**
 * The raise tokens a host's `E` gains: one family per slot, one token per event the slot's
 * fragment hears from its host.
 */
export type RaiseFamilies<Slots, M, Id extends string> = {
  readonly [S in keyof Slots & string]: {
    readonly [Ev in keyof SlotOf<Slots[S]>["decl"]["hosted"] & string]: RaiseToken<
      PayloadOf<SlotOf<Slots[S]>["decl"]["hosted"][Ev]>,
      M,
      Id
    >;
  };
};

type ItemOf<HM, Each> =
  Each extends EachOf<infer Of>
    ? Of extends keyof HM
      ? HM[Of] extends ReadonlyArray<infer I>
        ? I
        : HM[Of] extends Readonly<Record<string, infer I>>
          ? I
          : never
      : never
    : never;

/**
 * What a slot's `input` and `resetOn` fillers read: the host's memory, and a copy's entry of the
 * host's list with its key.
 */
export type FillArg<HM, Each> = [Each] extends [never]
  ? { readonly memory: HM }
  : { readonly memory: HM; readonly item: ItemOf<HM, Each>; readonly key: string };

type InputOfDecl<X> = X extends { readonly definition: infer D extends AnyDefinition }
  ? Parts<D>["Input"]
  : never;

/**
 * What a host part reads of the definition `D` in a filling's handler, by its `Parts`.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a constraint every definition's Parts meet, whatever its memory.
export type HostView = {
  // FLOW_STATE_ALLOW_UNKNOWN: as above.
  readonly Memory: unknown;
  // FLOW_STATE_ALLOW_UNKNOWN: as above.
  readonly Writable: unknown;
  readonly S: string;
  readonly Id: string;
  readonly Leaves: string;
  // FLOW_STATE_ALLOW_UNKNOWN: as above.
  readonly Context: unknown;
};

type FillHandler<H extends HostView, P> = Handler<
  H["Memory"],
  P,
  H["S"],
  H["Writable"],
  H["Id"],
  H["Leaves"],
  H["Context"],
  { readonly payload: P }
>;

type RequiredKeys<R> = {
  readonly [K in keyof R]: R[K] extends OptionalCallback | OptionalGuard ? never : K;
}[keyof R];

// A host's answer to one guard port: on the port's payload and the host's own view, true or a
// denial, never false.
type GuardFilling<H extends HostView, P> = (input: {
  readonly payload: P;
  readonly memory: H["Memory"];
  readonly context: H["Context"];
}) => true | Denial;

type GuardFillings<H extends HostView, Ports> = {
  readonly [N in RequiredKeys<Ports> & string]: GuardFilling<H, PayloadOfPort<Ports[N]>>;
} & {
  readonly [N in Exclude<keyof Ports, RequiredKeys<Ports>> & string]?: GuardFilling<
    H,
    PayloadOfPort<Ports[N]>
  >;
};

type PortFillings<H extends HostView, Ports> = {
  readonly [N in RequiredKeys<Ports> & string]: FillHandler<H, PayloadOfPort<Ports[N]>>;
} & {
  readonly [N in Exclude<keyof Ports, RequiredKeys<Ports>> & string]?: FillHandler<
    H,
    PayloadOfPort<Ports[N]>
  >;
};

type Needed<K extends string, V, Required extends boolean> = Required extends true
  ? { readonly [Q in K]: V }
  : { readonly [Q in K]?: V };

type Some<R> = [keyof R] extends [never] ? false : true;

type SomeRequired<R> = [RequiredKeys<R>] extends [never] ? false : true;

/**
 * What a host writes for one slot: the fragment's input from the host's memory (and a copy's
 * entry), its callbacks' and exits' handlers, and its reset value's selector.
 */
export type SlotFilling<H extends HostView, Pl> = Needed<
  "input",
  (arg: FillArg<H["Memory"], SlotOf<Pl>["each"]>) => InputOfDecl<SlotOf<Pl>["decl"]>,
  Some<InputOfDecl<SlotOf<Pl>["decl"]>>
> &
  Needed<
    "callbacks",
    PortFillings<H, SlotOf<Pl>["decl"]["callbacks"]>,
    SomeRequired<SlotOf<Pl>["decl"]["callbacks"]>
  > &
  Needed<"exits", PortFillings<H, SlotOf<Pl>["decl"]["exits"]>, Some<SlotOf<Pl>["decl"]["exits"]>> &
  Needed<
    "guards",
    GuardFillings<H, SlotOf<Pl>["decl"]["guards"]>,
    SomeRequired<SlotOf<Pl>["decl"]["guards"]>
  > &
  ([SlotOf<Pl>["reset"]] extends [never]
    ? Empty
    : {
        readonly resetOn: (arg: FillArg<H["Memory"], SlotOf<Pl>["each"]>) => SlotOf<Pl>["reset"];
      });

type MustFill<H extends HostView, Pl> = Empty extends SlotFilling<H, Pl> ? false : true;

/**
 * A host's fillings of the slots `Slots`, by slot: a slot with anything to fill is required.
 */
export type Fillings<H extends HostView, Slots> = {
  readonly [
    S in keyof Slots & string as MustFill<H, Slots[S]> extends true ? S : never
  ]: SlotFilling<H, Slots[S]>;
} & {
  readonly [
    S in keyof Slots & string as MustFill<H, Slots[S]> extends true ? never : S
  ]?: SlotFilling<H, Slots[S]>;
};

/**
 * What `whenAbandoned` lists: a callback notified or an operation's lanes cancelled, in order.
 */
// FLOW_STATE_ALLOW_UNKNOWN: an abandoned instance has no event.
export type Abandoned<Id extends string> = ReadonlyArray<
  Port<"notify", Id> | ActionToken<unknown, Id>
>;

type SlotsOfDefinition<D> = D extends AnyDefinition
  ? SlotsOf<Parts<D>["Tree"], Parts<D>["Traits"]>
  : Empty;

type Shown<X> = X extends FragmentDecl
  ? ShownMemory<X["definition"], MemoryOfDefinition<X["definition"]>>
  : never;

type ShownSlots<Slots> = {
  readonly [
    S in keyof Slots & string as [SlotOf<Slots[S]>["each"]] extends [never] ? S : never
  ]?: Shown<SlotOf<Slots[S]>["decl"]>;
} & {
  readonly [
    S in keyof Slots & string as [SlotOf<Slots[S]>["each"]] extends [never] ? never : S
  ]: ReadonlyArray<{ readonly key: string } & Shown<SlotOf<Slots[S]>["decl"]>>;
};

/**
 * A definition's memory as a snapshot shows it: its own fields `Memory`, and each slot under its
 * name: a plain slot's instance as its shown memory (absent while it is), an `.each` slot's copies
 * as a list, each its shown memory beside its `key`.
 */
export type ShownMemory<D, Memory> = [keyof SlotsOfDefinition<D>] extends [never]
  ? Memory
  : Memory & ShownSlots<SlotsOfDefinition<D>>;

// An `.each` slot whose `of` names no list or record of the host's memory, a list's whose `by` is
// missing (each copy is keyed by it), or whose `by` names no field of its entries.
type EachFault<Each, HM> =
  Each extends EachOf<infer Of, infer By>
    ? Of extends keyof HM
      ? HM[Of] extends ReadonlyArray<infer I>
        ? [By] extends [never]
          ? "an .each over a list names its entries' key field with `by`"
          : By extends keyof I
            ? never
            : "an .each `by` that names no field of the list's entries"
        : HM[Of] extends Readonly<Record<string, unknown>>
          ? never
          : "an .each `of` that names no list or record of the host's memory"
      : "an .each `of` that names no list or record of the host's memory"
    : never;

// A slot named like a memory field: one name for two values, so a snapshot would show one.
type NameFault<S, HM> = S extends keyof HM ? "a trait slot named like a memory field" : never;

type SlotFaults<Slots, HM> = {
  readonly [S in keyof Slots]: EachFault<SlotOf<Slots[S]>["each"], HM> | NameFault<S, HM>;
}[keyof Slots];

// A definition's slot checks: no slot is named like a memory field, and each `.each` placement's
// `of` and `by` read the host's memory.
export type SlotCheck<Slots, HM> = [SlotFaults<Slots, HM>] extends [never]
  ? Empty
  : { readonly traits: SlotFaults<Slots, HM> };

type RequiredBy<D> = D extends AnyDefinition
  ? string extends keyof Parts<D>["Operations"]
    ? never
    : | RequirementsOf<Parts<D>["Operations"]>
      | (Erased<Parts<D>["Tree"], Parts<D>["Traits"]> extends true
          ? never
          : SlotRequirements<SlotsOf<Parts<D>["Tree"], Parts<D>["Traits"]>>)
  : never;

// A definition whose types are erased, as a host Flow writes itself: its slots are not known.
type Erased<States, Tr> =
  string extends NamesOf<States> ? true : string extends keyof Tr ? true : false;

type SlotRequirements<Slots> = {
  readonly [S in keyof Slots]: RequiredBy<SlotOf<Slots[S]>["decl"]["definition"]>;
}[keyof Slots];

/**
 * The services a definition's operations require, with those of every fragment it places, at
 * every depth: what an app's setup or a Story's fixtures must provide.
 */
export type RequirementsOfDefinition<D> = RequiredBy<D>;
