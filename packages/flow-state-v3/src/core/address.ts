import { Brand, Equal, Option, Result } from "effect";
import type { Compiled } from "./compiled.ts";
import { OwnedBy } from "./world.ts";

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
export const slotPathOf = (instance: { readonly address: Address }) =>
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
 * Whether `at` names `scope` itself or an instance nested below it in the instance tree.
 */
export const withinAddress = (scope: Address, at: AddressKey) =>
  Option.exists(
    addressOf(at),
    (candidate) =>
      scope.length <= candidate.length &&
      scope.every((segment, index) => {
        const at = candidate.at(index);

        return at !== undefined && at.slot === segment.slot && Equal.equals(at.key, segment.key);
      }),
  );

/**
 * The subject an owner's work is kept, saved and heard under: an instance's address for an
 * instance's work, the root's otherwise. Every lane, row and saved record of the work names it.
 */
export const subjectKeyOf = (owner: OwnedBy) => (OwnedBy.$is("Scope")(owner) ? owner.at : ROOT);
