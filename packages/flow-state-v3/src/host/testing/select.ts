import { Option, type Schema } from "effect";
import { Evidence, type EvidenceOf, type Member, type Part } from "../../core/evidence.ts";
import type { BoundKey, Ending, ErasedEnding } from "../../contract.ts";
import type { AnyDefinition, ActorRef, KeyOfDecl, ReasonOfDecl } from "../../definition.ts";
import type { Parts } from "../../derive.ts";
import type { SlotOf, SlotsOf } from "../../fragment-types.ts";
import { definitionOfToken } from "../../events.ts";
import { actorIdOf } from "../runtime.ts";
import { scriptFault } from "./steps.ts";
import { door, entry } from "../../entry.ts";
import { isMade } from "../../made.ts";

/**
 * What the selectors read: a run's evidence, in order.
 */
export type Recorded<Ds extends AnyDefinition = AnyDefinition> = {
  // A phantom method: the app's definitions, so a selector takes only their tokens and refs.
  "~app"?(app: Ds): void;
  readonly evidence: ReadonlyArray<EvidenceIn<Ds>>;
};

type ScheduleKeyOf<Dc> = [KeyOfDecl<Dc>] extends [undefined] ? never : KeyOfDecl<Dc>;

type ScheduleEntriesOf<Sch> = {
  readonly [N in keyof Sch & string]: Omit<
    EvidenceOf<"Schedule">,
    "schedule" | "reasons" | "key"
  > & {
    readonly schedule: N;
    readonly key: Option.Option<ScheduleKeyOf<Sch[N]>>;
    readonly reasons: ReadonlyArray<ReasonOfDecl<Sch[N]>>;
  };
}[keyof Sch & string];

type SlotSchedulesOf<S, Depth extends ReadonlyArray<0>> = Depth extends readonly [
  0,
  ...infer Next extends ReadonlyArray<0>,
]
  ? {
      readonly [N in keyof S & string]: SlotOf<S[N]> extends infer Sl extends {
        readonly decl: { readonly definition: AnyDefinition };
      }
        ? | ScheduleEntriesOf<Parts<Sl["decl"]["definition"]>["Schedules"]>
          | SlotSchedulesOf<
              SlotsOf<
                Parts<Sl["decl"]["definition"]>["Tree"],
                Parts<Sl["decl"]["definition"]>["Traits"]
              >,
              Next
            >
        : never;
    }[keyof S & string]
  : never;

// A schedule's record of one definition and its placed slots: its schedule a declared name, its
// key that schedule's declared key, and its reasons that schedule's declared reasons.
type ScheduleRecordsOf<D extends AnyDefinition> =
  | ScheduleEntriesOf<Parts<D>["Schedules"]>
  | SlotSchedulesOf<SlotsOf<Parts<D>["Tree"], Parts<D>["Traits"]>, [0, 0, 0]>;

type EmittedRecordsOf<D extends AnyDefinition> = {
  readonly [K in keyof Parts<D>["Emits"] & string]: Omit<
    EvidenceOf<"Emitted">,
    "actor" | "name" | "payload"
  > & {
    readonly actor: { readonly machine: D["id"]; readonly name: string };
    readonly name: K;
    readonly payload: Schema.Struct<Parts<D>["Emits"][K]>["Type"];
  };
}[keyof Parts<D>["Emits"] & string];

type HeardRecordsOf<D extends AnyDefinition> = {
  readonly [K in keyof Parts<D>["Emits"] & string]: Omit<
    EvidenceOf<"Heard">,
    "actor" | "name" | "payload"
  > & {
    readonly actor: { readonly machine: D["id"]; readonly name: string };
    readonly name: K;
    readonly payload: Schema.Struct<Parts<D>["Emits"][K]>["Type"];
  };
}[keyof Parts<D>["Emits"] & string];

type PropsChangedRecordOf<D extends AnyDefinition> = Omit<
  EvidenceOf<"PropsChanged">,
  "actor" | "props"
> & {
  readonly actor: { readonly machine: D["id"]; readonly name: string };
  readonly props: Parts<D>["Props"];
};

type WriteOperationsOf<O> = {
  readonly [K in keyof O & string]: O[K] extends { readonly kind: "write" } ? K : never;
}[keyof O & string];

type SlotWritePairs<
  S,
  Depth extends ReadonlyArray<0>,
  Prefix extends string = "",
> = Depth extends readonly [0, ...infer Next extends ReadonlyArray<0>]
  ? {
      readonly [N in keyof S & string]: SlotOf<S[N]> extends infer Sl extends {
        readonly decl: { readonly definition: AnyDefinition };
        readonly each: unknown;
      }
        ? [Sl["each"]] extends [never]
          ? | {
                readonly [K in WriteOperationsOf<Parts<Sl["decl"]["definition"]>["Operations"]>]: {
                  readonly name: `${Prefix}${N}.${K}`;
                  readonly bound: Parts<Sl["decl"]["definition"]>["Operations"][K];
                };
              }[WriteOperationsOf<Parts<Sl["decl"]["definition"]>["Operations"]>]
            | SlotWritePairs<
                SlotsOf<
                  Parts<Sl["decl"]["definition"]>["Tree"],
                  Parts<Sl["decl"]["definition"]>["Traits"]
                >,
                Next,
                `${Prefix}${N}.`
              >
          : | {
                readonly [K in WriteOperationsOf<Parts<Sl["decl"]["definition"]>["Operations"]>]: {
                  readonly name: `${Prefix}${N}.${string}.${K}`;
                  readonly bound: Parts<Sl["decl"]["definition"]>["Operations"][K];
                };
              }[WriteOperationsOf<Parts<Sl["decl"]["definition"]>["Operations"]>]
            | SlotWritePairs<
                SlotsOf<
                  Parts<Sl["decl"]["definition"]>["Tree"],
                  Parts<Sl["decl"]["definition"]>["Traits"]
                >,
                Next,
                `${Prefix}${N}.${string}.`
              >
        : never;
    }[keyof S & string]
  : never;

type AllWritePairs<D extends AnyDefinition> =
  | {
      readonly [K in WriteOperationsOf<Parts<D>["Operations"]>]: {
        readonly name: K;
        readonly bound: Parts<D>["Operations"][K];
      };
    }[WriteOperationsOf<Parts<D>["Operations"]>]
  | SlotWritePairs<SlotsOf<Parts<D>["Tree"], Parts<D>["Traits"]>, [0, 0, 0]>;

type MintedFrom<D extends AnyDefinition, Pair> = Pair extends {
  readonly name: infer N extends string;
  readonly bound: infer B;
}
  ? Omit<EvidenceOf<"Minted">, "actor" | "operation" | "key"> & {
      readonly actor: { readonly machine: D["id"]; readonly name: string };
      readonly operation: N;
      readonly key: BoundKey<B>;
    }
  : never;

type MintedRecordsOf<D extends AnyDefinition> = MintedFrom<D, AllWritePairs<D>>;

type NarrowedEvidenceOf<D extends AnyDefinition> =
  | Exclude<
      Evidence,
      { readonly _tag: "Schedule" | "Published" | "Emitted" | "Heard" | "PropsChanged" | "Minted" }
    >
  | PublishedOf<D>
  | EmittedRecordsOf<D>
  | HeardRecordsOf<D>
  | PropsChangedRecordOf<D>
  | MintedRecordsOf<D>
  | ScheduleRecordsOf<D>;

/**
 * Every evidence record of a run of the definitions `Ds`: a schedule's records,
 * plus Published, Emitted, PropsChanged and Minted typed by each definition's declaration, the
 * rest as the Runtime records them.
 */
export type EvidenceIn<Ds extends AnyDefinition> = Parts<Ds>["Tree"] extends
  | readonly []
  | readonly [unknown, ...ReadonlyArray<unknown>]
  ? Ds extends AnyDefinition
    ? NarrowedEvidenceOf<Ds>
    : never
  : Evidence;

/**
 * An evidence record that names an event: a turn, a delivery, an event nothing handled, a denial
 * or a send whose target was absent.
 */
export type EventRecord = Extract<Evidence, { readonly event: string }>;

/**
 * A Published record of one definition's actor, its state and memory typed by the definition.
 */
export type PublishedOf<D extends AnyDefinition> = Omit<
  EvidenceOf<"Published">,
  "actor" | "state" | "memory"
> & {
  readonly actor: { readonly machine: D["id"]; readonly name: string };
  readonly state: Parts<D>["Leaves"];
  readonly memory: Parts<D>["Memory"];
};

type TokenOf<D extends AnyDefinition> = D["E"][keyof D["E"]];

type Named<D extends AnyDefinition, Id extends string = D["id"]> = {
  readonly machine: Id;
  readonly states: Parts<D>["Leaves"];
  readonly events: keyof Parts<D>["Events"] & string;
  readonly operations: keyof Parts<D>["Operations"] & string;
};

type NamedMember<N extends Named<AnyDefinition>> = {
  readonly [K in keyof Member]: K extends "operation" ? N["operations"] : Member[K];
};

// Every path on the way to the given leaves, the leaves included (`ON`, `ON.PLAYING`).
type PathsTo<L extends string> = L extends `${infer Head}.${infer Rest}`
  ? Head | `${Head}.${PathsTo<Rest>}`
  : L;

// An alternative a turn ran: the node that held it (`root` for the machine's own) and its target
// (`self` for none), named by the definition; `at` is the alternative's place in the body.
type NamedPart<P extends string> = {
  readonly [K in keyof Part]: K extends "node"
    ? P | "root"
    : K extends "target"
      ? P | "self"
      : Part[K];
};

type NamedBy<R, N extends Named<AnyDefinition>, App extends string> = R extends unknown
  ? {
      readonly [K in keyof R]: K extends "actor"
        ? { readonly machine: N["machine"]; readonly name: string }
        : K extends "sender"
          ? Option.Option<{ readonly machine: App; readonly name: string }>
          : K extends "parts"
            ? ReadonlyArray<NamedPart<PathsTo<N["states"]>>>
            : K extends "from" | "to"
              ? N["states"]
              : K extends "event"
                ? N["events"]
                : K extends "operation"
                  ? N["operations"]
                  : K extends "members"
                    ? ReadonlyArray<NamedMember<N>>
                    : R[K];
    }
  : never;

/**
 * An evidence record of one definition's actor, its states, events and operations named by the
 * definition: what a selector returns.
 */
export type NamedEvidence<
  R,
  D extends AnyDefinition,
  Ds extends AnyDefinition = AnyDefinition,
  Id extends string = D["id"],
> = NamedBy<R, Named<D, Id>, Ds["id"]>;

type TokenId<T> = T extends Ending<never, infer I> ? I : string;

// The definition of a run's app that made a token; any definition when the run's app is erased.
type DefinitionOf<Ds extends AnyDefinition, T> = AnyDefinition extends Ds
  ? AnyDefinition
  : Extract<Ds, { readonly id: TokenId<T> }>;

// Any definition's event token, whatever its payload: what a name string is not.
type AnyToken = ErasedEnding & { readonly tag: string };

/**
 * A selector of the evidence records one event of one definition names, by its token; with
 * `{ actor }`, of that actor only, whose definition the token must then be one of.
 */
export type Selector<R> = {
  <Ds extends AnyDefinition, T extends AppToken<Ds> & { readonly tag: string }>(
    run: Recorded<Ds>,
    token: T,
  ): ReadonlyArray<
    NamedEvidence<
      R,
      DefinitionOf<Ds, T>,
      Ds,
      AnyDefinition extends Ds ? TokenId<T> : DefinitionOf<Ds, T>["id"]
    >
  >;
  <Ds extends AnyDefinition, D extends Ds>(
    run: Recorded<Ds>,
    token: NoInfer<TokenOf<D>>,
    options: { readonly actor: ActorRef<D> },
  ): ReadonlyArray<NamedEvidence<R, D, Ds>>;
};

// A token of one of a run's app's definitions; any token when the run's app is erased.
type AppToken<Ds extends AnyDefinition> = AnyDefinition extends Ds
  ? AnyToken
  : Ds extends AnyDefinition
    ? TokenOf<Ds>
    : never;

// RETURN_TYPE: a type guard narrows a record to the kinds that name an event.
const isEventRecord = (e: Evidence): e is EventRecord => NAMES_EVENT[e._tag];

// The kinds of record that name an event: exactly those with an `event` field.
const NAMES_EVENT = {
  Turn: true,
  Minted: false,
  Sent: false,
  Ended: false,
  Delivered: true,
  Parked: false,
  Unparked: false,
  Recorded: false,
  Unhandled: true,
  InvalidInput: false,
  RefetchDropped: false,
  InvalidUpdate: false,
  InvalidKey: false,
  SendTargetAbsent: true,
  Denied: true,
  Schedule: false,
  Lane: false,
  Issue: false,
  Incarnated: false,
  Finished: false,
  RuntimeDisposed: false,
  Published: false,
  Reported: false,
  HoldForgotten: false,
  SlowWork: false,
  TurnStorm: false,
  EndedWithWork: false,
  ListRepair: false,
  Exited: false,
  Called: false,
  Emitted: false,
  Heard: false,
  PropsChanged: false,
  DiscardedOnRelease: false,
  DeliveryDenied: true,
  Stale: false,
  ContestedField: false,
  HiddenOrder: false,
  VersionRequiredOnDelta: false,
  PredictionFault: false,
  RecordHeld: false,
  RepairOverdue: false,
  GuardContradicted: false,
  StreamDown: false,
  StreamFlagged: false,
} as const satisfies {
  readonly [K in Evidence["_tag"]]: K extends EventRecord["_tag"] ? true : false;
};

const isTurn = Evidence.$is("Turn");

// RETURN_TYPE: the Selector contract, overloaded by whether an actor is named.
const selector = <R extends EventRecord>(kept: (e: Evidence) => e is R): Selector<R> => {
  // RETURN_TYPE: the records named by the definition of the run's app that made the token.
  function select<Ds extends AnyDefinition, T extends AppToken<Ds> & { readonly tag: string }>(
    run: Recorded<Ds>,
    token: T,
  ): ReadonlyArray<NamedEvidence<R, DefinitionOf<Ds, T>, Ds>>;
  // RETURN_TYPE: the records named by the actor's definition.
  function select<Ds extends AnyDefinition, D extends Ds>(
    run: Recorded<Ds>,
    token: NoInfer<TokenOf<D>>,
    options: { readonly actor: ActorRef<D> },
  ): ReadonlyArray<NamedEvidence<R, D, Ds>>;
  // FLOW_STATE_ALLOW_UNKNOWN: the implementation of both overloads: each names the records' states,
  // events and operations by the token's definition, which the filter below keeps to.
  // RETURN_TYPE: as above; each overload's own return is what its caller reads.
  function select(
    run: Recorded,
    token: { readonly tag: string },
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public word: an omitted actor matches every actor of the definition
    options?: { readonly actor?: ActorRef },
  ): ReadonlyArray<unknown> {
    const machine = Option.getOrElse(definitionOfToken(token), () =>
      scriptFault(`${String(token.tag)} is not an event token a definition made`),
    );

    const actor = Option.map(Option.fromUndefinedOr(options?.actor), actorIdOf);

    return run.evidence
      .filter(kept)
      .filter(
        (e) =>
          e.event === token.tag &&
          e.actor.machine === machine &&
          Option.match(actor, { onNone: () => true, onSome: (id) => id.name === e.actor.name }),
      );
  }

  return select;
};

/**
 * Every evidence record that names one event of one definition, in order: its turns, deliveries,
 * unhandled arrivals, denials and dropped sends.
 *
 * **When to use**
 *
 * To assert on what happened to an event in a run, selected by its token so a renamed or
 * misspelt event fails to compile instead of selecting nothing. Narrow the result by `_tag`.
 * `{ actor }` keeps one actor's records; its token must then be one of that actor's definition.
 *
 * **Details**
 *
 * A record matches when its event is the token's and its actor is of the token's definition, so
 * a same-named event of another machine never matches.
 *
 * ```ts
 * const unheard = evidenceOf(run, Stepper.E.WheelDue).filter((e) => e._tag === "Unhandled")
 * ```
 */
export const evidenceOf = door<EvidenceSelector>(
  "evidenceOf",
  (
    run: Recorded,
    token: AnyToken | PortSelected,
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public word: an omitted actor matches every actor of the definition
    options?: { readonly actor: ActorRef },
  ) => {
    if ("fragment" in token) return portRecords(run, token);

    return options === undefined ? events(run, token) : events(run, token, options);
  },
);

const events = selector(isEventRecord);

// A fragment's exit or callback token, as `evidenceOf` selects its records.
type PortSelected = { readonly name: string; readonly fragment: string };

// The Exited records of an exit token, or the Called records of a callback token.
const portRecords = (run: Recorded, port: PortSelected) =>
  run.evidence.filter((e) =>
    isMade("exitTo")(port)
      ? Evidence.$is("Exited")(e) && e.fragment === port.fragment && e.exit === port.name
      : Evidence.$is("Called")(e) && e.fragment === port.fragment && e.callback === port.name,
  );

/**
 * One exit's or callback's record of a run, named by its fragment's id `Id` and the port's name
 * `N`.
 */
export type PortRecord<
  K extends "exitTo" | "notify",
  Id extends string,
  N extends string,
> = K extends "exitTo"
  ? Omit<EvidenceOf<"Exited">, "fragment" | "exit"> & {
      readonly fragment: Id;
      readonly exit: N;
    }
  : Omit<EvidenceOf<"Called">, "fragment" | "callback"> & {
      readonly fragment: Id;
      readonly callback: N;
    };

/**
 * `evidenceOf`'s contract: an event's records by its token, or a fragment port's records by its
 * exit or callback token.
 */
export type EvidenceSelector = Selector<EventRecord> & {
  <K extends "exitTo" | "notify", Id extends string, N extends string>(
    run: Recorded,
    port: {
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom key no value holds: it reads the token's kind
      readonly "~port"?: K;
      readonly name: N;
      readonly fragment: Id;
    },
  ): ReadonlyArray<PortRecord<K, Id, N>>;
};

/**
 * Every turn one event of one definition ran, in order.
 *
 * **When to use**
 *
 * To assert which turns an event ran, selected by its token so a renamed or misspelt event fails
 * to compile instead of selecting nothing. `{ actor }` keeps one actor's turns; its token must then
 * be one of that actor's definition.
 *
 * **Details**
 *
 * A turn matches when its event is the token's and its actor is of the token's definition, so a
 * same-named event of another machine never matches.
 *
 * ```ts
 * expect(turnsOf(run, Accounts.E.Unsure).map((t) => t.actor.name)).toEqual(["acct-1", "acct-2"])
 * ```
 */
export const turnsOf = entry("turnsOf", selector(isTurn));

/**
 * Every snapshot one actor published in a run, in order, its state and memory typed by its
 * definition.
 *
 * **When to use**
 *
 * To assert on each memory an actor published between two steps, which a checkpoint, a single
 * cut, cannot show.
 */
export const publishedOf = entry(
  "publishedOf",
  <D extends Ds, Ds extends AnyDefinition = AnyDefinition>(run: Recorded<Ds>, ref: ActorRef<D>) => {
    const id = actorIdOf(ref);
    const records: ReadonlyArray<Evidence> = run.evidence;

    return records.filter(
      // SAFETY: a Published record of this actor holds a leaf of its definition and the memory it declares, each field its decoded value.
      // RETURN_TYPE: a type guard types the actor's records by its definition.
      (e): e is PublishedOf<D> =>
        Evidence.$is("Published")(e) && e.actor.machine === id.machine && e.actor.name === id.name,
    );
  },
);
