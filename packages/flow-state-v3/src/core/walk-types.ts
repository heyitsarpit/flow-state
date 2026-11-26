import { Data, type Option, Result } from "effect";
import type { Compiled, Denial, Series, Values } from "./compiled.ts";
import type { Part } from "./evidence.ts";
import type { AddressKey, InstanceStep, Instances, Repair } from "./instances.ts";
import type { Move } from "./tree.ts";
import type { Arming, LaneView, Resolved } from "./turn.ts";
import type { RefusedCode } from "./vocabulary.ts";
import type { ActivationId } from "./world.ts";

/**
 * Why a part ran: the turn's source; a raise, a notify or an exit of an earlier part (by its
 * index); or the `whenAbandoned` of an instance the turn ended.
 */
export type PartCause = Data.TaggedEnum<{
  Source: {};
  Raise: { from: number };
  Notify: { from: number };
  Exit: { from: number };
  Abandoned: { of: AddressKey };
}>;

/**
 * Constructors and matchers for {@link PartCause}.
 */
export const PartCause = Data.taggedEnum<PartCause>();

/**
 * One emit a part told: the address of the scope that told it, held by value, its name and its
 * payload, checked by its codec.
 */
export type Emit = {
  readonly address: AddressKey;
  readonly name: string;
  readonly payload: Values;
};

/**
 * One alternative a turn ran in one scope: where it was written, the scope's address, why it ran,
 * the event it heard, its patch (none when it wrote nothing), its emits and its actions resolved
 * on the after view.
 */
export type PartRun = {
  readonly part: Part;
  readonly handler: string;
  readonly address: AddressKey;
  readonly cause: PartCause;
  readonly event: { readonly tag: string; readonly payload: Values };
  readonly patch: Option.Option<Values>;
  readonly emits: ReadonlyArray<Emit>;
  readonly actions: ReadonlyArray<Resolved>;
};

/**
 * The schedule work of one scope a turn touched: the scope (the root or an instance), the state it
 * names (none for the scope's root level), the schedules its event disarms, and those it arms with
 * their first steps.
 */
export type ScopeWork = {
  readonly scope: AddressKey;
  readonly path: Option.Option<string>;
  readonly disarmed: ReadonlyArray<string>;
  readonly started: ReadonlyArray<Arming>;
};

/**
 * What one accepted turn decided, the one record of it: the parts in walk order (the source
 * first), the root's move and each subroutine instance's own, the root's memory after every patch
 * and each written or started instance's, the instance steps in the order applied, the lists it
 * repaired, the copies a raise found no handler in, and the schedule work per scope. It holds no
 * id: `apply` mints them.
 */
export type Turn = {
  readonly parts: ReadonlyArray<PartRun>;
  readonly move: Option.Option<Move>;
  readonly moves: ReadonlyMap<AddressKey, Move>;
  readonly memory: Values;
  readonly memories: ReadonlyMap<AddressKey, Values>;
  readonly steps: ReadonlyArray<InstanceStep>;
  readonly repairs: ReadonlyArray<Repair>;
  readonly skipped: ReadonlyArray<AddressKey>;
  readonly work: ReadonlyArray<ScopeWork>;
  readonly touched: ReadonlySet<AddressKey>;
};

/**
 * What a turn decided.
 *
 * **Details**
 *
 * - `Accepted`: the walk's one {@link Turn}.
 * - `Denied`: handlers existed and all declined, with each decline's code.
 * - `Unhandled`: no handler.
 * - `Refused`: the turn is invalid or a callback failed before commit; nothing of it applies.
 */
export type TurnResult = Data.TaggedEnum<{
  Accepted: { turn: Turn };
  Denied: {
    reasons: ReadonlyArray<string>;
    // FLOW_STATE_ALLOW_UNKNOWN: guard refusal context payload varies per machine denial
    denials: ReadonlyArray<{ readonly code: string; readonly context: unknown }>;
  };
  Unhandled: {};
  Refused: { code: RefusedCode; slot: string };
}>;

/**
 * Constructors and matchers for {@link TurnResult}.
 */
export const TurnResult = Data.taggedEnum<TurnResult>();

/**
 * Everything a turn reads: the pre-turn state and memory, the instances, the scope the event is
 * for, the event, the route, the turn's time and the lanes with its own ending admitted.
 *
 * **Details**
 *
 * - `state`: the active leaf's path; `activations` numbers each state on its chain, outermost
 *   first; `history` holds each compound's last active child; `context` its slots' values.
 * - `instances`: every fragment instance before the turn; `at` the scope the trigger is for, the
 *   root for a public event.
 * - `late`: the event is a late ending, routed from `from`, the depth of the owner's nearest
 *   surviving ancestor (0 for the root); a current event is routed from the leaf.
 * - `lane(scope, operation, key)`: the view of a lane of the scope's own operation, an instance's
 *   under its subject; a `None` key names the ending's own lane.
 * - `owns(activation)`: that activation owns an InFlight head, so a late turn may not exit it.
 */
export type TurnInput = {
  readonly compiled: Compiled;
  readonly state: string;
  readonly activations: ReadonlyArray<ActivationId>;
  readonly history: ReadonlyMap<string, string>;
  readonly memory: Values;
  readonly context: Values;
  readonly props: Values;
  readonly asks: Asks;
  readonly instances: Instances;
  readonly at: AddressKey;
  readonly tag: string;
  readonly payload: Values;
  readonly late: boolean;
  // Whether the turn's source cannot send it again (an operation's outcome, an actor's send, a
  // context reaction): it commits whatever its own arms do.
  readonly unrepeatable: boolean;
  readonly from: number;
  readonly now: number;
  readonly lane: (scope: AddressKey, operation: string, key: Option.Option<Values>) => LaneView;
  readonly owns: (activation: ActivationId) => boolean;
  readonly step: (
    name: string,
    series: Series,
    attempt: number,
  ) => Option.Option<{
    readonly ms: number;
    // FLOW_STATE_ALLOW_UNKNOWN: an Effect Schedule step's output, whatever its type.
    readonly output: unknown;
  }>;
};

/**
 * How a scope's guard ports are answered: a fragment's by its host's filling on the payload,
 * true or a denial, an unfilled optional one true; a filling that throws, or a payload its port's
 * Schema refuses, fails with its slot.
 */
export type Asks = (
  port: string,
  payload: Values,
) => Result.Result<true | Denial, { readonly slot: string }>;

/**
 * The root's answers: it asks no port, since only a fragment declares them.
 */
export const NO_ASKS: Asks = () => Result.succeed(true);
