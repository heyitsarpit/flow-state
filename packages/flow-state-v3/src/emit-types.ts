import type { Declared, PayloadOf } from "./derive.ts";
import type { SlotOf, SlotsOf } from "./fragment-types.ts";

type Empty = Record<never, never>;

type DeclaredOf<D> = D extends { readonly [Declared]: infer X } ? X : never;

type EmitsOfDefinition<D> = DeclaredOf<D> extends { readonly emits: infer Em } ? Em : Empty;

type SlotsOfDefinition<D> =
  DeclaredOf<D> extends { readonly states: infer S; readonly traits: infer Tr }
    ? SlotsOf<S, Tr>
    : Empty;

type LastOf<K> = K extends readonly [...ReadonlyArray<string>, infer L] ? L : undefined;

// The keys an instance's address holds, one per `.each` slot along it: `K` and, for a copy of
// `Slot`, its own.
type KeysUnder<K extends ReadonlyArray<string>, Slot> = [SlotOf<Slot>["each"]] extends [never]
  ? K
  : readonly [...K, string];

type DefinitionOfSlot<Slot> = SlotOf<Slot>["decl"]["definition"];

/**
 * What a fragment emit's listener hears beside its payload: the innermost copy's key along its
 * address and every key along it, outermost first.
 */
export type EmitHeard<K extends ReadonlyArray<string>> = {
  readonly key: LastOf<K>;
  readonly keys: K;
};

type FragmentHandlers<D, K extends ReadonlyArray<string>> = {
  readonly [E in keyof EmitsOfDefinition<D> & string]?: (
    payload: PayloadOf<EmitsOfDefinition<D>[E]>,
    heard: EmitHeard<K>,
  ) => void;
} & SlotHandlers<SlotsOfDefinition<D>, K>;

type SlotHandlers<Slots, K extends ReadonlyArray<string>> = {
  readonly [S in keyof Slots & string]?: FragmentHandlers<
    DefinitionOfSlot<Slots[S]>,
    KeysUnder<K, Slots[S]>
  >;
};

/**
 * What `actor.onEmit` takes: any of the definition's own emits' handlers, each hearing its
 * payload, and under each slot's name its fragment's, each hearing its payload and its keys.
 */
export type EmitHandlersOf<D> = {
  readonly [E in keyof EmitsOfDefinition<D> & string]?: (
    payload: PayloadOf<EmitsOfDefinition<D>[E]>,
  ) => void;
} & SlotHandlers<SlotsOfDefinition<D>, readonly []>;

// How deep a Story's entries are read: slots nest no deeper in any app Flow types, and a bound
// keeps a generic definition's entries from expanding without end.
type Deeper<N extends ReadonlyArray<0>> = readonly [...N, 0];

type FragmentEntries<D, N extends ReadonlyArray<0>> =
  | {
      readonly [E in keyof EmitsOfDefinition<D> & string]: {
        readonly name: E;
        readonly payload: PayloadOf<EmitsOfDefinition<D>[E]>;
        readonly address: string;
      };
    }[keyof EmitsOfDefinition<D> & string]
  | SlotEntries<SlotsOfDefinition<D>, Deeper<N>>;

type SlotEntries<Slots, N extends ReadonlyArray<0>> = N["length"] extends 8
  ? never
  : {
      readonly [S in keyof Slots & string]: FragmentEntries<DefinitionOfSlot<Slots[S]>, N>;
    }[keyof Slots & string];

/**
 * One emit as a Story's `emits` step lists it: its name and payload, and its instance's address
 * text for a fragment's (none at the root).
 */
export type EmitEntryOf<D> =
  | {
      readonly [E in keyof EmitsOfDefinition<D> & string]: {
        readonly name: E;
        readonly payload: PayloadOf<EmitsOfDefinition<D>[E]>;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a root emit lists no address
        readonly address?: "";
      };
    }[keyof EmitsOfDefinition<D> & string]
  | SlotEntries<SlotsOfDefinition<D>, readonly []>;
