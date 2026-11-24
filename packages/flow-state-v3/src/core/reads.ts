import { Option } from "effect";
import type { FillInput, PayloadInput, ScheduleInput, Values } from "./compiled.ts";
import type { TimerKey } from "./timers.ts";
import type { Incarnation } from "./world.ts";

/**
 * What a scope is read as: its active leaf, its memory, its context slots' values and its props
 * (a fragment's and an actor's without props, none). The before
 * view of a turn is the pre-turn scope; the after view has the turn's memory; the committed view
 * is the incarnation's.
 */
export type Scope = {
  readonly state: string;
  readonly memory: Values;
  readonly context: Values;
  readonly props: Values;
  readonly copy: Values;
};

/**
 * What each callback reads beyond its scope.
 *
 * **Details**
 *
 * - `Guard`: a guard or a key select inside it reads the before view and the event, no time.
 * - `Patch`: `updateMemory` reads the before view, the event and the turn's time.
 * - `Select`: an action's select, member key or send reads the after view and the event.
 * - `Schedule`: a delay, `keys`, a pause reason or `restartOn` reads the committed view (a turn's
 *   own arm, the after view), its timer's key, the lanes' rows and the time.
 * - `Reaction`: a context reaction's `when` reads the consumer's memory.
 * - `Place`: a placement's select reads the committed view's memory and context.
 */
export type Extras = {
  readonly Guard: { readonly event: Values };
  readonly Patch: { readonly event: Values; readonly now: number };
  readonly Select: { readonly event: Values };
  readonly Schedule: {
    readonly key: Option.Option<TimerKey>;
    readonly operations: ScheduleInput["operations"];
    readonly now: number;
  };
  readonly Reaction: Record<string, never>;
  readonly Place: Record<string, never>;
  // FLOW_STATE_ALLOW_UNKNOWN: a copy's entry of its host's list, of the list's own type.
  readonly Fill: { readonly item: unknown; readonly key: string };
  readonly Payload: { readonly event: Values };
};

// A filling hears its port's payload as its event, named `payload`; a copy's callbacks read its
// `key` and `item` beside its memory.
type Reads = {
  readonly Guard: {
    readonly state: string;
    readonly memory: Values;
    readonly context: Values;
    readonly props: Values;
    readonly event: Values;
    readonly payload: Values;
  };
  readonly Patch: {
    readonly memory: Values;
    readonly context: Values;
    readonly props: Values;
    readonly event: Values;
    readonly payload: Values;
    readonly now: number;
  };
  readonly Select: {
    readonly memory: Values;
    readonly props: Values;
    readonly event: Values;
    readonly payload: Values;
  };
  readonly Schedule: ScheduleInput;
  readonly Reaction: { readonly memory: Values };
  readonly Place: { readonly memory: Values; readonly context: Values; readonly props: Values };
  readonly Fill: FillInput;
  readonly Payload: PayloadInput;
};

const builders: { readonly [K in keyof Extras]: (scope: Scope, extra: Extras[K]) => Reads[K] } = {
  Guard: (scope, { event }) => ({
    ...scope.copy,
    state: scope.state,
    memory: scope.memory,
    context: scope.context,
    props: scope.props,
    event,
    payload: event,
  }),
  Patch: (scope, { event, now }) => ({
    ...scope.copy,
    memory: scope.memory,
    context: scope.context,
    props: scope.props,
    event,
    payload: event,
    now,
  }),
  Select: (scope, { event }) => ({
    ...scope.copy,
    memory: scope.memory,
    props: scope.props,
    event,
    payload: event,
  }),
  Schedule: (scope, { key, operations, now }) => ({
    ...scope.copy,
    key: Option.getOrUndefined(Option.map(key, (k) => k.value)),
    memory: scope.memory,
    context: scope.context,
    props: scope.props,
    operations,
    now,
  }),
  Reaction: (scope) => ({ memory: scope.memory }),
  Fill: (scope, { item, key }) => ({ memory: scope.memory, props: scope.props, item, key }),
  Payload: (scope, { event }) => ({
    ...scope.copy,
    memory: scope.memory,
    props: scope.props,
    event,
    payload: event,
  }),
  Place: (scope) => ({ memory: scope.memory, context: scope.context, props: scope.props }),
};

/**
 * The scope an incarnation's committed view reads.
 */
export const scopeOf = (incarnation: Incarnation) => ({
  state: incarnation.state,
  memory: incarnation.memory,
  context: Object.fromEntries([...incarnation.context].map(([slot, s]) => [slot, s.value])),
  props: incarnation.props,
  copy: {},
});

/**
 * The input of a user callback: the one builder of every record a callback reads, by the
 * callback's kind, so two callbacks of one view never read two shapes of one fact.
 */
export const readsOf = <K extends keyof Extras>(scope: Scope, callback: K, extra: Extras[K]) =>
  builders[callback](scope, extra);
