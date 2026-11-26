import { Brand, Data, Option, Predicate, Result, Schema } from "effect";
import {
  callSlot,
  type Compiled,
  type FillInput,
  type FragmentSlot,
  type Values,
} from "./compiled.ts";
import { readsOf } from "./reads.ts";
import { writeCanonical } from "./codec.ts";
import { create } from "./tree.ts";
import type { Scheduled } from "./timers.ts";
import { type ActivationId, OwnedBy } from "./world.ts";

/**
 * One step of an instance's address: the slot it sits in, and its key under `.each`.
 */
export type Segment = { readonly slot: string; readonly key: Option.Option<string> };

/**
 * Where an instance sits: its slots from the root, each with a copy's key; the empty address is
 * the root.
 */
export type Address = ReadonlyArray<Segment>;

/**
 * An address as one text, built by {@link addressKey} and never parsed: each slot from the root,
 * `/`-joined, a copy's key in brackets.
 */
export type AddressKey = string & Brand.Brand<"flow-state/AddressKey">;

const AddressKey = Brand.nominal<AddressKey>();

// A key's text with the address's own marks escaped, so two addresses never share a text.
const escaped = (key: string) => encodeURIComponent(key);

/**
 * The text of an address.
 */
export const addressKey = (address: Address) =>
  AddressKey(
    address
      .map((s) =>
        Option.match(s.key, { onNone: () => s.slot, onSome: (k) => `${s.slot}[${escaped(k)}]` }),
      )
      .join("/"),
  );

const unescaped = (key: string) =>
  Result.getOrElse(
    Result.try(() => decodeURIComponent(key)),
    () => key,
  );

const SEGMENT = /^([^[\]/]+)(?:\[([^[\]/]*)\])?$/u;

/**
 * The path of an instance's slot from the root, as its host holds the fragment's operations
 * (`composer.uploads`).
 */
export const slotPathOf = (instance: Pick<Instance, "address">) =>
  instance.address.map((s) => s.slot).join(".");

/**
 * The Compiled of the scope at an address, through each slot's fragment from the host's; none when
 * a slot on the way is undeclared.
 */
export const scopeAt = (compiled: Compiled, address: Address) =>
  address.reduce<Option.Option<Compiled>>(
    (scope, segment) =>
      Option.flatMap(scope, (c) =>
        Option.map(
          Option.fromUndefinedOr(c.slots.find((s) => s.name === segment.slot)),
          (s) => s.fragment,
        ),
      ),
    Option.some(compiled),
  );

/**
 * The address an address text names, read back as {@link addressKey} wrote it; none for a text it
 * never writes. The writer's codec for a saved instance's place.
 */
export const addressOf = (text: string) => {
  if (text === "") return Option.some<Address>([]);

  const segments: Array<Segment> = [];

  for (const part of text.split("/")) {
    const match = SEGMENT.exec(part);

    if (match === null || match[1] === undefined) return Option.none<Address>();

    segments.push({
      slot: match[1],
      key: Option.map(Option.fromUndefinedOr(match[2]), unescaped),
    });
  }

  return Option.filter(Option.some<Address>(segments), (a) => addressKey(a) === text);
};

/**
 * The root's address text.
 */
export const ROOT: AddressKey = addressKey([]);

/**
 * The subject an owner's work is kept, saved and heard under: an instance's address for an
 * instance's work, the root's otherwise. Every lane, row and saved record of the work names it.
 */
export const subjectKeyOf = (owner: OwnedBy) => (OwnedBy.$is("Scope")(owner) ? owner.at : ROOT);

/**
 * Whether an instance is live or frozen.
 */
export type Status = "Live" | "Frozen";

/**
 * One fragment instance: its id (its scope), its address and slot, its anchor (the activation of
 * the node it sits on, while live, and its reset value's text), its status, its memory, and for a
 * subroutine its own control; its schedules by name.
 */
export type Instance = {
  readonly id: ActivationId;
  readonly address: Address;
  readonly at: AddressKey;
  readonly slot: FragmentSlot;
  readonly place: Option.Option<ActivationId>;
  readonly reset: Option.Option<string>;
  readonly status: Status;
  readonly memory: Values;
  readonly state: string;
  readonly activations: ReadonlyArray<ActivationId>;
  readonly history: ReadonlyMap<string, string>;
  readonly schedules: ReadonlyMap<string, Scheduled>;
};

/**
 * Every instance of an incarnation but the root, by address text, in address order.
 */
export type Instances = ReadonlyMap<AddressKey, Instance>;

/**
 * Why an instance ended, the first that applies: the actor ended, its slot is no longer declared,
 * its host ended, it took its own exit, its node or state was left, its key left its list, or its
 * reset value changed.
 */
export type EndCause =
  | "ActorEnded"
  | "Dropped"
  | "HostEnded"
  | "Exit"
  | "Left"
  | "KeyGone"
  | "Reset";

/**
 * Whether an end by this cause runs the fragment's `whenAbandoned` callbacks (inside a turn).
 */
export const tells = (cause: EndCause) =>
  cause === "Left" || cause === "KeyGone" || cause === "Reset";

/**
 * Whether an end by this cause applies the cancels `whenAbandoned` lists.
 */
export const releases = (cause: EndCause) => cause !== "Exit" && cause !== "Dropped";

/**
 * One change to the instances, as `reconcile` decides it: a start (with its slot, its host, the
 * activation of the node it sits on as the facts give it, none for a node entered this turn, its
 * reset value and its first memory), an end with its cause, a freeze or a thaw.
 */
export type InstanceStep = Data.TaggedEnum<{
  Start: {
    address: Address;
    at: AddressKey;
    slot: FragmentSlot;
    host: AddressKey;
    place: Option.Option<ActivationId>;
    reset: Option.Option<string>;
    first: Values;
  };
  End: { address: Address; at: AddressKey; cause: EndCause };
  Freeze: { address: Address; at: AddressKey };
  Thaw: { address: Address; at: AddressKey };
}>;

/**
 * Constructors and matchers for {@link InstanceStep}.
 */
export const InstanceStep = Data.taggedEnum<InstanceStep>();

/**
 * A list's repair: the slot's address, its host scope and the host field its copies are placed
 * by, and the keys dropped from it (repeated, or past `max`).
 */
export type Repair = {
  readonly address: AddressKey;
  readonly host: AddressKey;
  readonly field: string;
  readonly keys: ReadonlyArray<string>;
};

/**
 * One state of a scope's chain and its activation; none for a state entered by this turn.
 */
export type ChainLink = { readonly path: string; readonly activation: Option.Option<ActivationId> };

/**
 * What `reconcile` reads: each scope's chain (the root's, and a subroutine instance's own), each
 * scope's memory so far, and the subroutine whose own exit the turn took.
 */
export type Facts = {
  readonly chainOf: (scope: AddressKey) => ReadonlyArray<ChainLink>;
  readonly memoryOf: (scope: AddressKey) => Option.Option<Values>;
  readonly exited: Option.Option<AddressKey>;
};

/**
 * What one `reconcile` returns: its steps, ends first (children before hosts), then starts,
 * freezes and thaws in address order; and the lists it repaired.
 */
export type Reconciled = {
  readonly steps: ReadonlyArray<InstanceStep>;
  readonly repairs: ReadonlyArray<Repair>;
};

type Row = { readonly key: Option.Option<string>; readonly item: Values[string] };

type Listed = { readonly rows: ReadonlyArray<Row>; readonly dropped: ReadonlyArray<string> };

// A list entry's key: its `by` field as text, or "" when the entry has none.
const keyIn = (by: Option.Option<string>, item: Values[string]) =>
  Option.match(by, {
    onNone: () => "",
    onSome: (field) => (Predicate.hasProperty(item, field) ? String(item[field]) : ""),
  });

// A host field's entries by key: a list's by its `by` field, a record's by its own keys.
const entriesOf = (by: Option.Option<string>, field: Values[string]) => {
  if (Array.isArray(field)) return field.map((item) => [keyIn(by, item), item] as const);

  return Predicate.isObject(field) ? Object.entries(field) : [];
};

/**
 * The repaired list of an `.each` slot: its entries by key, a repeated key keeping its first
 * position, keys past `max` dropped.
 */
export const rowsOf = (each: Each, memory: Values) => {
  const seen = new Set<string>();
  const rows: Array<Row> = [];
  const dropped: Array<string> = [];

  for (const [key, item] of entriesOf(each.by, memory[each.of])) {
    if (seen.has(key) || rows.length >= each.max) dropped.push(key);
    else rows.push({ key: Option.some(key), item });

    seen.add(key);
  }

  return { rows, dropped } satisfies Listed;
};

type Each = Option.Option.Value<FragmentSlot["each"]>;

const ONE: Listed = { rows: [{ key: Option.none(), item: undefined }], dropped: [] };

// A reset value's canonical text, by its slot's declared Schema when it names one; none for a
// value with no canonical form.
const textOf = (
  codec: Option.Option<Schema.Codec<Values[string], Values[string]>>,
  value: Values[string],
) =>
  Option.flatMap(
    Result.getSuccess(
      Option.match(codec, {
        onNone: () => Result.succeed(value),
        onSome: (c) => Result.try(() => Schema.encodeUnknownSync(c)(value)),
      }),
    ),
    (json) => Result.getSuccess(writeCanonical(json)),
  );

// A slot's reset value: present with its text, or absent (null, undefined, or a value with no
// canonical form). A slot with no `resetOn` is always present, with no text.
const resetOf = (slot: FragmentSlot, input: FillInput) =>
  Option.match(slot.reset, {
    onNone: () => Result.succeed(Option.some(Option.none<string>())),
    onSome: (reset) =>
      Result.map(callSlot(reset.read, input), (value) =>
        value === null || value === undefined
          ? Option.none<Option.Option<string>>()
          : Option.map(textOf(reset.codec, value), Option.some),
      ),
  });

/**
 * What the facts want at one address: absent (by its own exit, a left node or state, or a reset
 * value gone), live with its anchor, or frozen with its reset value.
 */
type Wanted = Data.TaggedEnum<{
  Absent: { cause: "Exit" | "Left" | "Reset" };
  Live: { place: Option.Option<ActivationId>; reset: Option.Option<string> };
  Frozen: { reset: Option.Option<string> };
}>;

const Wanted = Data.taggedEnum<Wanted>();

/**
 * What one address does, the instances table of the Changes Spec: stored against wanted. `Keep`
 * keeps a live instance and looks below it; `Hold` keeps a frozen one and does not.
 */
type Decision = Data.TaggedEnum<{
  Nothing: {};
  Start: {};
  Keep: {};
  Hold: {};
  Thaw: {};
  Freeze: {};
  End: { cause: EndCause };
  Restart: { cause: EndCause };
}>;

const Decision = Data.taggedEnum<Decision>();

// Whether two optional anchors are equal: both none, or both some of one value.
const same = <A>(a: Option.Option<A>, b: Option.Option<A>) =>
  Option.isNone(a) ? Option.isNone(b) : Option.isSome(b) && a.value === b.value;

// A stored live instance wanted live: kept while its anchor holds; a frozen one thaws. A
// resumable slot compares its reset value only, and so does a frozen instance, which has no place.
const liveDecision = (instance: Instance, place: Option.Option<ActivationId>) => {
  if (instance.status === "Frozen") return Decision.Thaw();

  return instance.slot.resumable || same(instance.place, place)
    ? Decision.Keep()
    : Decision.Restart({ cause: "Left" });
};

// The instances table: the one decision of an address's status, by what is stored and wanted.
// RETURN_TYPE: each branch builds one Decision variant; the union is the contract.
const decide = (stored: Option.Option<Instance>, wanted: Wanted): Decision =>
  Option.match(stored, {
    onNone: () =>
      Wanted.$match(wanted, {
        Absent: () => Decision.Nothing(),
        Live: () => Decision.Start(),
        Frozen: () => Decision.Nothing(),
      }),
    onSome: (instance) =>
      Wanted.$match(wanted, {
        Absent: ({ cause }) => Decision.End({ cause }),
        Live: ({ place, reset }) =>
          same(instance.reset, reset)
            ? liveDecision(instance, place)
            : Decision.Restart({ cause: "Reset" }),
        Frozen: ({ reset }) => {
          if (!same(instance.reset, reset)) return Decision.End({ cause: "Reset" });

          return instance.status === "Live" ? Decision.Freeze() : Decision.Hold();
        },
      }),
  });

// What the facts want of a slot's row: its own exit ends it; off its node or state a resumable
// trait freezes and anything else is left; an absent reset value ends it.
const wantedOf = (
  slot: FragmentSlot,
  link: Option.Option<ChainLink>,
  reset: Option.Option<Option.Option<string>>,
  exited: boolean,
) => {
  const onChain = slot.at === "" || Option.isSome(link);

  if (exited) return Wanted.Absent({ cause: "Exit" });

  return Option.match(reset, {
    onNone: () => Wanted.Absent({ cause: onChain ? "Reset" : "Left" }),
    onSome: (text) => {
      if (onChain)
        return Wanted.Live({ place: Option.flatMap(link, (l) => l.activation), reset: text });

      return slot.resumable && !slot.subroutine
        ? Wanted.Frozen({ reset: text })
        : Wanted.Absent({ cause: "Left" });
    },
  });
};

// One scope reconcile visits: its machine, address, memory so far and chain, and whether it is
// starting in this reconcile (it stores nothing yet).
type Scope = {
  readonly compiled: Compiled;
  readonly address: Address;
  readonly memory: Values;
  readonly chain: ReadonlyArray<ChainLink>;
  readonly starting: boolean;
};

// The chain of a fragment's first state, none of its states active yet.
const chainAtStart = (compiled: Compiled) =>
  (compiled.states.get(compiled.initial)?.chain ?? []).map((path) => ({
    path,
    activation: Option.none<ActivationId>(),
  }));

/**
 * Compares the stored instances with the ones the facts want and returns every change as data:
 * the instances table of the Changes Spec, hosts before their children, nothing below a frozen
 * instance. A reset value, list or input filler that throws fails with its slot.
 */
export const reconcile = (root: Compiled, stored: Instances, facts: Facts) => {
  const ends: Array<InstanceStep> = [];
  const others: Array<InstanceStep> = [];
  const repairs: Array<Repair> = [];
  const byScope = new Map<AddressKey, Array<Instance>>();

  for (const instance of stored.values()) {
    const host = addressKey(instance.address.slice(0, -1));

    byScope.set(host, [...(byScope.get(host) ?? []), instance]);
  }

  // Every stored instance below an address, deepest first: what a host's end takes with it.
  // RETURN_TYPE: recursive: a child's own descendants come before it.
  const below = (key: AddressKey): ReadonlyArray<Instance> =>
    (byScope.get(key) ?? []).flatMap((child) => [...below(child.at), child]);

  const end = (instance: Instance, cause: EndCause) => {
    for (const child of below(instance.at))
      ends.push(InstanceStep.End({ address: child.address, at: child.at, cause: "HostEnded" }));

    ends.push(InstanceStep.End({ address: instance.address, at: instance.at, cause }));
  };

  const freeze = (instance: Instance) => {
    others.push(InstanceStep.Freeze({ address: instance.address, at: instance.at }));

    for (const child of below(instance.at).toReversed())
      if (child.status === "Live")
        others.push(InstanceStep.Freeze({ address: child.address, at: child.at }));
  };

  const next: Array<Scope> = [];

  // A new instance: its input filled from its host, its first memory, its own scope visited next.
  const start = (
    slot: FragmentSlot,
    address: Address,
    host: AddressKey,
    input: FillInput,
    anchor: { readonly place: Option.Option<ActivationId>; readonly reset: Option.Option<string> },
  ) =>
    Result.map(
      Option.match(slot.input, {
        onNone: () => Result.succeed<Values>({}),
        onSome: (fill) => callSlot(fill, input),
      }),
      (filled) => {
        const first = create(slot.fragment, filled);

        others.push(
          InstanceStep.Start({
            address,
            at: addressKey(address),
            slot,
            host,
            place: anchor.place,
            reset: anchor.reset,
            first,
          }),
        );
        next.push({
          compiled: slot.fragment,
          address,
          memory: first,
          chain: chainAtStart(slot.fragment),
          starting: true,
        });
      },
    );

  // One row of a slot: what is wanted there, the decision, and its steps.
  const row = (scope: Scope, slot: FragmentSlot, listed: Row) => {
    const host = addressKey(scope.address);
    const address = [...scope.address, { slot: slot.name, key: listed.key }];
    const at = addressKey(address);

    const input = readsOf(
      { state: "", memory: scope.memory, context: {}, props: {}, copy: {} },
      "Fill",
      {
        item: listed.item,
        key: Option.getOrElse(listed.key, () => ""),
      },
    );

    return Result.flatMap(resetOf(slot, input), (reset) => {
      const link = Option.fromUndefinedOr(scope.chain.find((c) => c.path === slot.at));

      const wanted = wantedOf(
        slot,
        link,
        reset,
        Option.exists(facts.exited, (x) => x === at),
      );

      const before = scope.starting
        ? Option.none<Instance>()
        : Option.fromUndefinedOr(stored.get(at));

      const starting = () =>
        start(
          slot,
          address,
          host,
          input,
          Wanted.$is("Live")(wanted) ? wanted : { place: Option.none(), reset: Option.none() },
        );

      const kept = (instance: Instance) =>
        next.push({
          compiled: slot.fragment,
          address,
          memory: Option.getOrElse(facts.memoryOf(at), () => instance.memory),
          chain: facts.chainOf(at),
          starting: false,
        });

      return Decision.$match(decide(before, wanted), {
        Nothing: () => Result.void,
        Start: starting,
        Keep: () => Result.succeed(Option.map(before, kept)),
        Hold: () => Result.void,
        Thaw: () => {
          others.push(InstanceStep.Thaw({ address, at }));

          return Result.succeed(Option.map(before, kept));
        },
        Freeze: () => Result.succeed(Option.map(before, freeze)),
        End: ({ cause }) => Result.succeed(Option.map(before, (i) => end(i, cause))),
        Restart: ({ cause }) => {
          for (const instance of Option.toArray(before)) end(instance, cause);

          return starting();
        },
      });
    });
  };

  // One slot's rows against what the scope stores, with its list's repair; the first row that
  // fails ends the slot.
  const slotOf = (scope: Scope, slot: FragmentSlot, reached: Set<AddressKey>) => {
    const listed = Option.match(slot.each, {
      onNone: () => ONE,
      onSome: (each) => rowsOf(each, scope.memory),
    });

    for (const each of Option.toArray(slot.each))
      if (listed.dropped.length > 0)
        repairs.push({
          address: addressKey([...scope.address, { slot: slot.name, key: Option.none() }]),
          host: addressKey(scope.address),
          field: each.of,
          keys: listed.dropped,
        });

    for (const one of listed.rows) {
      reached.add(addressKey([...scope.address, { slot: slot.name, key: one.key }]));

      const done = row(scope, slot, one);

      if (Result.isFailure(done)) return done;
    }

    return Result.void;
  };

  // One scope's slots against what it stores; its copies whose key left their list end, and an
  // instance of a slot it no longer declares drops.
  const visit = (scope: Scope) => {
    const reached = new Set<AddressKey>();

    for (const slot of scope.compiled.slots) {
      const done = slotOf(scope, slot, reached);

      if (Result.isFailure(done)) return done;
    }

    const declared = new Set(scope.compiled.slots.map((s) => s.name));

    for (const instance of scope.starting ? [] : (byScope.get(addressKey(scope.address)) ?? []))
      if (!reached.has(instance.at))
        end(instance, declared.has(instance.slot.name) ? "KeyGone" : "Dropped");

    return Result.void;
  };

  next.push({
    compiled: root,
    address: [],
    memory: Option.getOrElse(facts.memoryOf(ROOT), () => ({})),
    chain: facts.chainOf(ROOT),
    starting: false,
  });

  for (let scope = next.shift(); scope !== undefined; scope = next.shift()) {
    const visited = visit(scope);

    if (Result.isFailure(visited)) return Result.fail(visited.failure);
  }

  return Result.succeed({ steps: [...ends, ...others], repairs } satisfies Reconciled);
};
