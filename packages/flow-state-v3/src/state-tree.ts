import type { Declared } from "./derive.ts";
import type { PlacedState } from "./flow.ts";
import type { Branded } from "./made.ts";

/**
 * A state tree: leaf names, and single-key compounds holding their children's list.
 */
export type StateTree = ReadonlyArray<
  string | { readonly [name: string]: StateTree | Branded<"placed"> | Branded<"fragment"> }
>;

type NameOf<X> = X extends string ? X : keyof X & string;

type ChildOf<X, N extends string> = X extends { readonly [K in N]: infer C } ? C : never;

/**
 * The names of a list's direct children.
 */
export type NamesOf<L> = L extends ReadonlyArray<infer X> ? NameOf<X> : never;

/**
 * What a states list holds under the name `N` as written: a child list, a `Flow.state` or a
 * subroutine; `never` for a leaf.
 */
export type WrittenOf<L, N extends string> =
  L extends ReadonlyArray<infer X> ? ChildOf<X, N> : never;

type ListOf<C> =
  C extends PlacedState<infer K> ? ListOf<K> : C extends ReadonlyArray<unknown> ? C : never;

/**
 * The child list of a compound named `N` in list `L`, through a `Flow.state`; `never` for a leaf,
 * a subroutine included.
 */
export type ChildrenOf<L, N extends string> = ListOf<WrittenOf<L, N>>;

/**
 * Every state path of a tree, compounds included (`ON`, `ON.PLAYING`).
 */
export type PathsOf<L, P extends string = ""> =
  string extends NamesOf<L> ? string : PathsOfLiteral<L, P>;

type PathsOfLiteral<L, P extends string> = {
  readonly [N in NamesOf<L>]: `${P}${N}` | PathsOfLiteral<ChildrenOf<L, N>, `${P}${N}.`>;
}[NamesOf<L>];

/**
 * Every leaf path of a tree.
 */
export type LeavesOf<L, P extends string = ""> =
  string extends NamesOf<L> ? string : LeavesOfLiteral<L, P>;

type LeavesOfLiteral<L, P extends string> = {
  readonly [N in NamesOf<L>]: [ChildrenOf<L, N>] extends [never]
    ? [WrittenOf<L, N>] extends [never]
      ? `${P}${N}`
      : WrittenOf<L, N> extends { readonly [Declared]: { readonly states: infer T } }
        ? `${P}${N}.${LeavesOf<T>}`
        : `${P}${N}`
    : LeavesOfLiteral<ChildrenOf<L, N>, `${P}${N}.`>;
}[NamesOf<L>];

// What a states list may not hold, by sibling list: a name twice, or a compound with no children.
type ListFault<L, Seen = never> = L extends readonly [infer H, ...infer T]
  ? | (NameOf<H> extends Seen ? "a duplicate state name" : never)
    | (H extends string ? never : ChildFault<WrittenOf<readonly [H], NameOf<H>>>)
    | ListFault<T, Seen | NameOf<H>>
  : never;

type ChildFault<C> =
  C extends PlacedState<infer K>
    ? K extends ReadonlyArray<unknown>
      ? ChildFault<K>
      : never
    : C extends readonly []
      ? "a compound with no children"
      : C extends ReadonlyArray<unknown>
        ? ListFault<C>
        : never;

// A definition's literal checks: its states list kept literal and well formed, and a non-empty id.
export type DefinitionCheck<States, Id extends string> = (string extends NamesOf<States>
  ? { readonly states: "a states list widened to string[]: write it inline" }
  : [ListFault<States>] extends [never]
    ? Record<never, never>
    : { readonly states: ListFault<States> }) &
  (Id extends "" ? { readonly id: "a non-empty id" } : Record<never, never>);
