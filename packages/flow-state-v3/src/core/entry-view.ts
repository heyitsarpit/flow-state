import { Data, Option, Result } from "effect";
import { Operation, type Previous, type Values } from "./compiled.ts";
import { CallResult } from "./input.ts";
import type { Channel } from "./vocabulary.ts";
import type { AddressKey } from "./instances.ts";
import type { AttemptId, CallId, IncarnationId, OwnedBy, ActorId, World } from "./world.ts";

/**
 * A read entry's name: its contract and its key's canonical text. It still names an entry after
 * the entry is removed.
 */
export type EntryKey = string;

// Between an entry name's contract and its key text: a character neither contains.
const SEPARATOR = "\u0000";

/**
 * An entry's name from its contract and its key's canonical text.
 */
export const entryKeyOf = (contract: string, keyText: string) =>
  `${contract}${SEPARATOR}${keyText}`;

/**
 * Where an entry's one request stands: none, or one call asked at a position, with whether one
 * trailing request is wanted after it.
 */
export type Request = Data.TaggedEnum<{
  Idle: {};
  // `repair`: the store asked this request as a repair, decided when it was asked.
  Running: { call: CallId; asked: number; again: boolean; repair: boolean };
}>;

/**
 * Constructors and matchers for {@link Request}.
 */
export const Request = Data.taggedEnum<Request>();

/**
 * A read's ending: data landed, a failure by the lookup's own tag with its error, or Flow's own
 * `Defect` or `Interrupted`, kept apart from any tag a contract names.
 */
export type ReadEnding = Data.TaggedEnum<{
  // FLOW_STATE_ALLOW_UNKNOWN: a read's value is the lookup's own, mapped when heard.
  Landed: { value: unknown };
  // FLOW_STATE_ALLOW_UNKNOWN: a read's error is the lookup's own, mapped when heard.
  Failed: { reason: string; error: unknown };
  Defect: {};
  Interrupted: {};
}>;

/**
 * Constructors and matchers for {@link ReadEnding}.
 */
export const ReadEnding = Data.taggedEnum<ReadEnding>();

/**
 * A read ending as the row owed for it carries it: its channel, reason and value.
 */
export const rowEnding = (ending: ReadEnding) =>
  ReadEnding.$match(ending, {
    Landed: ({ value }) => ({ channel: "success", reason: "success", value }) as const,
    Failed: ({ reason, error }) => ({ channel: "failure", reason, value: error }) as const,
    Defect: () => ({ channel: "failure", reason: "Defect", value: undefined }) as const,
    Interrupted: () => ({ channel: "failure", reason: "Interrupted", value: undefined }) as const,
  });

/**
 * One commit's optimistic update of an entry: its Attempt, the update readers see applied over
 * confirmed data, and the position its success settled at, after which a landed read confirms it.
 */
export type Layer = {
  readonly attempt: AttemptId;
  readonly update: Update;
  readonly replaces: boolean;
  readonly settled: Option.Option<number>;
};

/**
 * An update of a read's current value, as a commit's optimistic value or a write gives it.
 */
// FLOW_STATE_ALLOW_UNKNOWN: an update takes and returns the read's own value, typed at the commit.
export type Update = (current: unknown) => unknown;

/**
 * One entry per contract and key, per Runtime: its key (the read's whole input), the landed data
 * with when it landed and the position its request was asked at (none when restored), the position
 * of the last Invalidate, Written or Clear, its one request, its last landed ending that was not a
 * success, when it lost its last hold, and each live commit's optimistic update in start order.
 */
export type Entry = {
  readonly contract: string;
  readonly key: Values;
  // The machine and operation whose call reads it: its first holder's, which share the contract.
  readonly read: { readonly machine: string; readonly operation: string };
  // FLOW_STATE_ALLOW_UNKNOWN: landed data is the lookup's own value.
  readonly data: Option.Option<{ value: unknown; at: number; asked: Option.Option<number> }>;
  readonly staleAt: number;
  readonly request: Request;
  readonly last: Option.Option<ReadEnding>;
  readonly unheldSince: Option.Option<number>;
  readonly layers: ReadonlyArray<Layer>;
};

/**
 * One read slot per life and operation: the entry it points at, its identity, the activation that
 * owns its ask, and whether it waits for an answer.
 */
export type ReadSlot = {
  readonly entry: EntryKey;
  readonly actor: ActorId;
  readonly owner: OwnedBy;
  readonly waiting: boolean;
};

/**
 * One placement per life and operation, while a state of the life places the read and after.
 *
 * **Details**
 *
 * - `Placed`: it holds the entry its key names, owned by the placing state's activation, with the
 *   last value it was owed (compared by `Equal.equals`) and its select's slot while that select's
 *   last run threw, keeping the key.
 * - `Unkeyed`: placed, but its select threw before it ever named a key; it holds nothing.
 * - `Left`: no active state places it; it keeps its last key's input and data for the next
 *   placement's `placeholder`.
 */
export type Placement = Data.TaggedEnum<{
  Placed: {
    entry: EntryKey;
    actor: ActorId;
    owner: OwnedBy;
    // FLOW_STATE_ALLOW_UNKNOWN: a read's data is the lookup's own value.
    shown: Option.Option<unknown>;
    failed: Option.Option<string>;
  };
  Unkeyed: { failed: string; previous: Option.Option<Previous> };
  Left: { previous: Option.Option<Previous> };
}>;

/**
 * Constructors and matchers for {@link Placement}.
 */
export const Placement = Data.taggedEnum<Placement>();

/**
 * A call the core told to stop and has not heard end: a read entry's request, or an interrupted
 * stream subscribe or catch-up call.
 */
export type Releasing = Data.TaggedEnum<{
  Read: { entry: EntryKey; operation: string; since: number };
  Stream: {
    session: string;
    actor: Option.Option<ActorId>;
    store: Option.Option<string>;
    operation: string;
    keyText: string;
    since: number;
  };
}>;

/**
 * Constructors and matchers for {@link Releasing}.
 */
export const Releasing = Data.taggedEnum<Releasing>();

/**
 * A slot or a placement as its entry's holders name it: its life, its operation, and the instance
 * whose read it is (none for the life's own).
 */
export type Holder = {
  readonly life: IncarnationId;
  readonly operation: string;
  readonly subject: Option.Option<AddressKey>;
  readonly key: Option.Option<string>;
};

/**
 * A holder's name within its life: its operation, after its instance's address when it has one,
 * followed by its item key when an `.each` placement holds more than one key.
 */
export const holderName = (h: Pick<Holder, "operation" | "subject" | "key">) => {
  const base = Option.match(h.subject, {
    onNone: () => h.operation,
    onSome: (at) => `${at}\u0000${h.operation}`,
  });

  return Option.match(h.key, {
    onNone: () => base,
    onSome: (k) => `${base}\u0000${k}`,
  });
};

/**
 * A slot's or a placement's record with the holder it is.
 */
export type Held<V> = { readonly holder: Holder; readonly value: V };

/**
 * A life's records with one holder's set or dropped.
 */
export const withOne = <V>(
  kept: ReadonlyMap<string, Held<V>>,
  h: Holder,
  value: Option.Option<V>,
) => {
  const next = new Map(kept);

  Option.match(value, {
    onNone: () => next.delete(holderName(h)),
    onSome: (v) => next.set(holderName(h), { holder: h, value: v }),
  });

  return next;
};

/**
 * A holder's text, unique across lives: its life, then its name.
 */
export const holderText = (h: Holder) => `${h.life}\u0000${holderName(h)}`;

/**
 * Whether a holder's other hold still points at an entry: its slot when its placement lets go, or
 * its placement when its slot does. One holder may look up and place the same read.
 */
export const heldElsewhere = (
  world: World,
  key: EntryKey,
  h: Holder,
  from: "slot" | "placement",
) => {
  if (from === "placement") return world.slots.get(h.life)?.get(holderName(h))?.value.entry === key;

  const placed = world.placements.get(h.life)?.get(holderName(h))?.value;

  return placed !== undefined && Placement.$is("Placed")(placed) && placed.entry === key;
};

/**
 * An entry's phase in its table, derived from its request: Idle, or Running with the request
 * current (asked after the last invalidation) or behind.
 */
export type Phase = "Idle" | "Current" | "Behind";

/**
 * An entry's phase.
 */
export const phaseOf = (entry: Entry) =>
  Request.$match(entry.request, {
    Idle: () => PHASE.idle,
    Running: ({ asked }) => (asked > entry.staleAt ? PHASE.current : PHASE.behind),
  });

const PHASE = {
  idle: "Idle",
  current: "Current",
  behind: "Behind",
} as const satisfies Record<string, Phase>;

/**
 * One asking slot with its holder, or nobody: a commit's unknown ending asks by itself.
 */
export type Asker = Option.Option<{ readonly h: Holder; readonly slot: ReadSlot }>;

/**
 * The cues of the entry table: everything that changes an entry.
 */
export type Cue = Data.TaggedEnum<{
  Ask: { asker: Asker; refetch: boolean };
  Invalidate: {};
  // FLOW_STATE_ALLOW_UNKNOWN: written data is the read's own value, given by a commit's `writes`.
  Written: { value: unknown };
  Clear: {};
  Settled: { asked: number; result: CallResult };
  LastHoldLeft: {};
  CollectDue: {};
  RuntimeEnds: {};
}>;

/**
 * Constructors and matchers for {@link Cue}.
 */
export const Cue = Data.taggedEnum<Cue>();

/**
 * One cell of the entry table: the moves an entry makes for a cue in one phase.
 */
export type Cell<T extends Cue["_tag"]> = (
  key: EntryKey,
  entry: Entry,
  cue: Data.TaggedEnum.Value<Cue, T>,
) => void;

/**
 * A row of the entry table: one cell per phase.
 */
export type Row<T extends Cue["_tag"]> = Record<Phase, Cell<T>>;

/**
 * An entry's stale and collect times, from the read whose call reads it; none counts as zero.
 */
export const timesIn = (
  machines: ReadonlyMap<string, { readonly operations: ReadonlyMap<string, Operation> }>,
  entry: Entry,
) =>
  Option.match(
    Option.filter(
      Option.fromUndefinedOr(
        machines.get(entry.read.machine)?.operations.get(entry.read.operation),
      ),
      Operation.$is("Read"),
    ),
    {
      onNone: () => ({ staleTime: 0, gcTime: 0 }),
      onSome: (op) => ({ staleTime: op.staleTime, gcTime: op.gcTime }),
    },
  );

/**
 * Whether an entry is fresh at `now`: its data asked since its last invalidation, and younger
 * than its stale time.
 */
export const freshAt = (entry: Entry, staleTime: number, now: number) =>
  Option.exists(
    entry.data,
    (d) =>
      Option.exists(d.asked, (asked) => asked >= entry.staleAt) &&
      now - d.at >= 0 &&
      now - d.at < staleTime,
  );

/**
 * Whether one trailing request is wanted: only while Running.
 */
export const againOf = (entry: Entry) =>
  Request.$match(entry.request, { Idle: () => false, Running: ({ again }) => again });

/**
 * An entry with one trailing request wanted, or not; Idle stays Idle.
 */
// RETURN_TYPE: the entry's own type, whichever request it has.
export const withAgain = (entry: Entry, again: boolean): Entry =>
  Request.$match(entry.request, {
    Idle: () => entry,
    Running: (running) => ({ ...entry, request: Request.Running({ ...running, again }) }),
  });

/**
 * A settled read's ending.
 */
export const endingOf = (result: CallResult) =>
  CallResult.$match(result, {
    Success: ({ value }) => ReadEnding.Landed({ value }),
    Failure: ({ reason, error }) => ReadEnding.Failed({ reason, error }),
    Unknown: ({ reason, error }) => ReadEnding.Failed({ reason, error }),
    Defect: () => ReadEnding.Defect(),
    Interrupted: () => ReadEnding.Interrupted(),
  });

/**
 * How an Attempt's ending moves its updates: a success settles them, an unknown keeps them and
 * asks again, a failure or a NotSent removes them; so does an ending that says the commit was
 * superseded or ended by the disposal, whatever its channel. An interrupted call's unknown
 * `Cancelled` keeps them: the interrupt ended nothing.
 */
export const movedBy = (channel: Channel, reason: string) =>
  GONE.has(reason) ? "removed" : BY_CHANNEL[channel];

const GONE = new Set(["Superseded", "Disposed"]);

const BY_CHANNEL = {
  success: "success",
  unknown: "unknown",
  failure: "removed",
  notSent: "removed",
} as const satisfies Record<Channel, "success" | "unknown" | "removed">;

/**
 * An update applied to a value: its result, or the value itself when it throws or returns nothing.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a read's value is the lookup's own.
export const applied = (update: Update, value: unknown) =>
  Result.getOrElse(
    Result.try(() => update(value)),
    () => value,
  ) ?? value;

/**
 * What readers see of an entry: its confirmed value with each live update applied in start order.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a read's value is the lookup's own.
export const viewOf = (entry: Entry, confirmed: unknown) =>
  entry.layers.reduce((value, l) => applied(l.update, value), confirmed);

/**
 * What readers see of an entry: its confirmed value with live updates applied, or a replacing
 * optimistic update applied when no confirmed data has landed yet; none while empty.
 */
export const entryView = (entry: Entry) => {
  if (Option.isSome(entry.data)) return Option.some(viewOf(entry, entry.data.value.value));

  const replacedAt = entry.layers.findLastIndex((l) => l.replaces);
  // FLOW_STATE_ALLOW_UNKNOWN: a read entry's value is the contract's own; none until a layer or landing sets it.
  const empty: unknown = undefined;

  return replacedAt < 0
    ? Option.none()
    : Option.some(
        entry.layers.slice(replacedAt).reduce((value, l) => applied(l.update, value), empty),
      );
};

/**
 * Whether an entry's key holds every field of a partial key, by equal values.
 */
export const matches = (key: Values, partial: Values) =>
  Object.entries(partial).every(([field, value]) => Object.is(key[field], value));
