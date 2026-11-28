import { Effect, Option, Predicate, Result, Schema } from "effect";
import { InternalsId } from "./core/compiled.ts";
import { defect } from "./core/defect.ts";
import { refuseWrite, writesOf } from "./core/frozen.ts";
import { type Finding, invalid } from "./error.ts";

/**
 * The brand of a value Flow made, on the one shared prototype every such value has: a registered
 * symbol, so a second loaded copy of Flow reads the first copy's values as made, and a spread or
 * a JSON round trip, which drop the prototype, reads as a copy.
 */
export const MadeTypeId: unique symbol = Symbol.for("flow-state/Made");

/**
 * A made value's kind, as its type states it: a phantom key no value holds at run time.
 */
export declare const KindOf: unique symbol;

/**
 * Every kind of value Flow makes.
 */
export type Kind =
  | "definition"
  | "machine"
  | "app"
  | "ref"
  | "contract"
  | "bound"
  | "state"
  | "history"
  | "event"
  | "mapping"
  | "action"
  | "activity"
  | "guard"
  | "send"
  | "change"
  | "initial"
  | "input"
  | "private"
  | "uncertain"
  | "entry"
  | "context"
  | "memory"
  | "stateName"
  | "fragment"
  | "placement"
  | "placed"
  | "exit"
  | "callback"
  | "raise"
  | "notify"
  | "exitTo"
  | "emit"
  | "guardPort"
  | "optional"
  | "ignore"
  | "rule"
  | "rules"
  | "entity"
  | "domain"
  | "domainEntry"
  | "domainBinding"
  | "fieldRef"
  | "inputRef"
  | "orderTerm"
  | "entityOrder"
  | "instruction"
  | "where";

/**
 * A type's kind of made value, as a phantom key: what tells one kind from another in the types.
 */
export type Branded<K extends Kind> = { readonly [KindOf]: K };

/**
 * What Flow keeps of a made value under the internals key: its kind, the owner whose tokens it
 * belongs to (a definition's, a contract's, or its own), and what the core calls.
 */
export type Card<I> = { readonly kind: Kind; readonly owner: symbol; readonly internals: I };

// A value a face holds.
// FLOW_STATE_ALLOW_UNKNOWN: whatever a face holds, sealed or read as it is.
type Held = unknown;

/**
 * An object or a function Flow makes or meets: a made value's identity, prototype and fields are
 * what this module reads, whatever its own type.
 */
// oxlint-disable-next-line lint-bomb/no-object-type -- a made value is any object or function; each value's own type names its fields
export type Container = object;

// A container whose own fields are read before they are trusted.
type Readable = Container & Readonly<Record<PropertyKey, Held>>;

const brand = { [MadeTypeId]: { value: MadeTypeId } };

// A container given a prototype, keeping its own type.
const withPrototype = <A extends Container>(value: A, proto: Container) => {
  Object.setPrototypeOf(value, proto);

  return value;
};

// The prototype every made object shares, and the one every made function shares, which is a
// function itself so a made function keeps its methods. Both carry the brand and are frozen.
// oxlint-disable-next-line lint-bomb/no-object-freeze -- the shared prototype is the brand a copy cannot carry; frozen so no value changes it
const madeObject = Object.freeze(Object.defineProperties({}, brand));

// oxlint-disable-next-line lint-bomb/no-object-freeze -- as above, for callable values
const madeFunction = Object.freeze(Object.defineProperties(() => undefined, brand));

// RETURN_TYPE: a type guard states the container it narrows to.
const isContainer = (value: Held): value is Readable =>
  Predicate.isObjectOrArray(value) || Predicate.isFunction(value);

// The prototype a frozen Map, Set or Date of a face takes: its own kind's, with every method that
// would change it throwing, so the value holds no function of its own and still refuses a write.
const sealedOf = (proto: Container, sample: Held) =>
  // oxlint-disable-next-line lint-bomb/no-object-freeze -- a sealed prototype refuses every write of the values that take it
  Object.freeze(
    withPrototype(
      Object.defineProperties(
        {},
        Object.fromEntries(writesOf(sample).map((name) => [name, { value: refuseWrite(name) }])),
      ),
      proto,
    ),
  );

const sealedProtos = new WeakSet<Container>();
const sealedByProto = new WeakMap<Container, Container>();

const sealedProtoFor = (value: Container) => {
  if (!(value instanceof Map || value instanceof Set || Predicate.isDate(value)))
    return Option.none<Container>();

  const proto: Held = Object.getPrototypeOf(value);

  if (!isContainer(proto) || sealedProtos.has(proto)) return Option.none<Container>();

  const cached = sealedByProto.get(proto);

  if (cached !== undefined) return Option.some(cached);

  const built = sealedOf(proto, value);
  sealedProtos.add(built);
  sealedByProto.set(proto, built);

  return Option.some(built);
};

// Freezes one container of a face: a Map, a Set or a Date first takes the sealed prototype of its
// kind.
const sealOne = (value: Container) => {
  const sealed = sealedProtoFor(value);

  if (Option.isSome(sealed) && Object.isExtensible(value)) withPrototype(value, sealed.value);

  // oxlint-disable-next-line lint-bomb/no-object-freeze -- a made value's face is immutable data by contract
  Object.freeze(value);
};

const unsealedCollection = (value: Held) => {
  if (!(Predicate.isObject(value) && !Object.isExtensible(value))) return Option.none<Container>();

  const sealed = sealedProtoFor(value);

  if (Option.isNone(sealed)) return Option.none<Container>();

  if (value instanceof Map)
    return Option.some(withPrototype(new Map(value.entries()), sealed.value));

  if (value instanceof Set)
    return Option.some(withPrototype(new Set(value.values()), sealed.value));

  if (Predicate.isDate(value))
    return Option.some(
      withPrototype(
        // oxlint-disable-next-line flow-state/no-clock -- clones a caller's pre-frozen Date by timestamp; no clock is read
        new Date(value.getTime()),
        sealed.value,
      ),
    );

  return Option.none<Container>();
};

const hardenOneProp = (at: Readable, prop: PropertyKey, dataOnly: boolean) => {
  if (prop === InternalsId) return;

  const desc = Object.getOwnPropertyDescriptor(at, prop);

  if (desc === undefined || desc.writable !== true || (dataOnly && !("value" in desc))) return;

  const cloned = unsealedCollection(desc.value);

  if (Option.isSome(cloned)) Reflect.set(at, prop, cloned.value);
};

const hardenCollectionEntries = (at: Container) => {
  if (at instanceof Map) {
    const items: ReadonlyArray<readonly [Held, Held]> = [...at.entries()];

    const hasUnsealed = items.some(
      ([k, v]) => Option.isSome(unsealedCollection(k)) || Option.isSome(unsealedCollection(v)),
    );

    if (!hasUnsealed) return;

    const nextEntries = items.map(
      ([k, v]) =>
        [
          Option.getOrElse(unsealedCollection(k), () => k),
          Option.getOrElse(unsealedCollection(v), () => v),
        ] as const,
    );

    at.clear();

    for (const [k, v] of nextEntries) at.set(k, v);

    return;
  }

  if (at instanceof Set) {
    const items: ReadonlyArray<Held> = [...at.values()];

    if (!items.some((v) => Option.isSome(unsealedCollection(v)))) return;

    const nextValues = items.map((v) => Option.getOrElse(unsealedCollection(v), () => v));

    at.clear();

    for (const v of nextValues) at.add(v);
  }
};

const hardenWritableCollections = (at: Readable, dataOnly: boolean) => {
  for (const prop of Reflect.ownKeys(at)) hardenOneProp(at, prop, dataOnly);

  if (Object.isExtensible(at)) hardenCollectionEntries(at);
};

// What one container of a face holds, once it is frozen; nothing for Effect's own values and for
// a made value other than the root, which froze itself.
// RETURN_TYPE: every branch is a list of what the container holds.
const heldBy = (root: Container, at: Readable, dataOnly: boolean): ReadonlyArray<Held> => {
  if (Schema.isSchema(at) || Effect.isEffect(at) || (at !== root && MadeTypeId in at)) return [];

  hardenWritableCollections(at, dataOnly);
  sealOne(at);

  const entries: Array<Held> = [];

  if (at instanceof Map) entries.push(...at.keys(), ...at.values());

  if (at instanceof Set) entries.push(...at);

  return [
    ...entries,
    ...Reflect.ownKeys(at).flatMap((key) => {
      if (key === InternalsId) return [];

      if (!dataOnly) return [at[key]];

      const desc = Object.getOwnPropertyDescriptor(at, key);

      if (desc === undefined || !("value" in desc)) return [];

      const value: Held = desc.value;

      return [value];
    }),
  ];
};

// Freezes a made value's face deeply: every object, array and function reachable through its own
// data properties and through what its Maps and Sets hold, the internals key excepted. Schemas and Effects are Effect's own values, and a
// made value it meets froze itself when it was made.
const seal = (root: Container, dataOnly = false) => {
  const stack: Array<Held> = [root];
  const done = new Set<Container>();

  for (let at = stack.pop(); at !== undefined || stack.length > 0; at = stack.pop())
    if (isContainer(at) && !done.has(at)) {
      done.add(at);
      // A value whose read throws is left as it is: the door that reads it refuses it.
      const held = Result.try(() => heldBy(root, at, dataOnly));

      if (Result.isSuccess(held)) stack.push(...held.success);
    }
};

/**
 * A value frozen deeply, as a made value's face is: for what Flow keeps off a face and must not
 * change, such as a definition's declaration.
 */
// RETURN_TYPE: preserves the caller's frozen container type while sealing pre-frozen root collections.
export function frozen<A extends Container>(value: A): A;
export function frozen(value: Container) {
  const safe = Option.getOrElse(unsealedCollection(value), () => value);
  seal(safe);

  return safe;
}

/**
 * Freezes reachable plain objects/arrays/Maps/Sets via own data properties only, never invoking
 * user accessor getters a second time.
 */
// RETURN_TYPE: preserves the caller's frozen container type while sealing pre-frozen root collections.
export function freezeData<A extends Container>(value: A): A;
export function freezeData(value: Container) {
  const safe = Option.getOrElse(unsealedCollection(value), () => value);
  seal(safe, true);

  return safe;
}

// A made value, carded and frozen, typed as what it now is: its face and its kind's brand.
// RETURN_TYPE: the made value's type, which its face and kind fix.
const describe = <T, I>(value: Container, kind: Kind, owner: symbol, internals: I): T => {
  Object.defineProperty(value, InternalsId, {
    // oxlint-disable-next-line lint-bomb/no-object-freeze -- the card is read by every door and changed by none
    value: Object.freeze({ kind, owner, internals } satisfies Card<I>),
  });
  seal(value);

  // SAFETY: the value now carries the face's fields and the card of its kind, which the brand names.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a made value's kind brand is a phantom key, and a function given fields has no static type of both until it is named
  return value as T;
};

/**
 * The one constructor of a value Flow hands out: its face, copied onto the shared prototype and
 * frozen deeply, with its kind, owner and internals under the internals key, off the face.
 *
 * **When to use**
 *
 * For every object Flow hands out: a definition, machine, app, ref, contract, bound contract or
 * token. A face holds data and doors only; what the core calls goes in `internals`.
 */
// RETURN_TYPE: the face, branded with its kind.
export const made = <K extends Kind, A extends Container, I>(
  kind: K,
  owner: symbol,
  face: A,
  internals: I,
): A & Branded<K> =>
  describe(
    withPrototype(
      Object.defineProperties({ ...face }, Object.getOwnPropertyDescriptors(face)),
      madeObject,
    ),
    kind,
    owner,
    internals,
  );

// RETURN_TYPE: the marker's type carries its kind brand and internal record.
export const madeMarker = <K extends Kind, A extends Container>(
  kind: K,
  owner: symbol,
  internals: A,
): A & Branded<K> =>
  describe<A & Branded<K>, A>(withPrototype({}, madeObject), kind, owner, internals);

/**
 * `made` for a callable value: the door `call`, given the shared function prototype, with the
 * face's fields beside it.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a door of any signature.
// RETURN_TYPE: the door with the face's fields, branded with its kind.
export const madeCallable = <
  K extends Kind,
  F extends (...args: ReadonlyArray<never>) => unknown,
  A extends WeakKey,
  I,
>(
  kind: K,
  owner: symbol,
  call: F,
  face: A,
  internals: I,
): F & A & Branded<K> => {
  Object.defineProperties(
    withPrototype(call, madeFunction),
    Object.getOwnPropertyDescriptors(face),
  );

  return describe(call, kind, owner, internals);
};

// The card a branded value holds, read before it is trusted.
const cardOf = (value: Readable) =>
  Object.hasOwn(value, InternalsId) ? value[InternalsId] : undefined;

// RETURN_TYPE: a type guard states the card it narrows to.
const isCard = (card: Held): card is Card<Held> =>
  Predicate.hasProperty(card, "kind") &&
  Predicate.hasProperty(card, "owner") &&
  Predicate.hasProperty(card, "internals");

const defectAt = (path: ReadonlyArray<string | number>) =>
  ({
    code: "Defect",
    path,
    details: { reason: "ReadThrew" },
  }) satisfies Finding;

/**
 * How a door reads a value it was given: as a made value of one kind and, when the door names
 * one, of one owner; a copy, another kind or a value with no internals is `WrongKind`, another
 * owner's token `ForeignToken`, and a value whose read throws one `Defect` at its path.
 *
 * **When to use**
 *
 * At every door, on each argument that must be a value Flow made.
 */
export const madeOf =
  <I>(kind: Kind, owner: Option.Option<symbol> = Option.none()) =>
  // RETURN_TYPE: the value's card, or the one finding that refuses it.
  (value: Held, path: ReadonlyArray<string | number>): Result.Result<Card<I>, Finding> => {
    const read = Result.try(() => {
      if (!(isContainer(value) && MadeTypeId in value && Object.isFrozen(value)))
        return Option.none<Card<Held>>();

      const card = cardOf(value);

      return isCard(card) && Predicate.isString(card.kind) && Predicate.isSymbol(card.owner)
        ? Option.some(card)
        : Option.none<Card<Held>>();
    });

    if (Result.isFailure(read)) return Result.fail(defectAt(path));

    if (Option.isNone(read.success))
      return Result.fail(invalid(path, "WrongKind", { about: kind }));

    const card = read.success.value;

    if (card.kind !== kind) return Result.fail(invalid(path, "WrongKind", { about: kind }));

    if (Option.exists(owner, (own) => card.owner !== own))
      return Result.fail(invalid(path, "ForeignToken"));

    // SAFETY: a card of this kind was made with this kind's internals.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a card's internals type is fixed by its kind, which was checked
    return Result.succeed(card as Card<I>);
  };

/**
 * Whether a value is a made value of one kind, by the same read as `madeOf`; a value whose read
 * throws is not.
 */
export const isMade = (kind: Kind) => (value: Held) => Result.isSuccess(madeOf(kind)(value, []));

/**
 * The internals of a value a door already read as made: for code past the door.
 */
export const internalsOf = <I>(kind: Kind, value: Container) =>
  Result.getOrElse(madeOf<I>(kind)(value, []), (finding) =>
    defect(`${kind} internals refused: ${finding.code}`),
  ).internals;

/**
 * The owner of a value a door already read as made.
 */
export const ownerOf = (kind: Kind, value: Container) =>
  Result.getOrElse(madeOf(kind)(value, []), (finding) =>
    defect(`${kind} owner refused: ${finding.code}`),
  ).owner;
