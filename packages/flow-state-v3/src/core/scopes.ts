import { Data, Option } from "effect";
import { Change } from "./change.ts";
import type { Firing } from "./schedule-decision.ts";
import { instanceWithId } from "./schedule-plan.ts";
import { type AddressKey, ROOT } from "./instances.ts";
import { routeOf } from "./trigger.ts";
import type { Incarnation } from "./world.ts";

/**
 * The scopes of an actor a change touched, by address key, the root's included: `All` when every
 * scope is new or gone, or the actor's wakefulness moved.
 */
export type Scopes = Data.TaggedEnum<{
  All: {};
  Some: { scopes: ReadonlySet<AddressKey> };
}>;

/**
 * Constructors and matchers for {@link Scopes}.
 */
export const Scopes = Data.taggedEnum<Scopes>();

const NONE: ReadonlySet<AddressKey> = new Set();

const ROOT_ONLY: ReadonlySet<AddressKey> = new Set([ROOT]);

// The scope a firing's timer is in: the root's, or its instance's while it is there.
const firedIn = (firing: Firing, before: Option.Option<Incarnation>) =>
  Option.match(firing.scope, {
    onNone: () => [ROOT],
    onSome: (id) =>
      Option.toArray(
        Option.map(
          Option.flatMap(before, (b) => instanceWithId(b, id)),
          (instance) => instance.at,
        ),
      ),
  });

/**
 * The scopes one change touched, derived once before the applier's rows: a turn's from its walk
 * (`Turn.touched`) and its firing; the root alone for an input or lane change, whose occasions
 * reach no instance; a settled firing's scope; a bookmark move's own scope; nothing for a
 * refusal, an unturned ending or a publication; every scope for a start, an end or a use.
 */
export const scopesOf = (change: Change, before: Option.Option<Incarnation>) =>
  Change.$match(change, {
    Begin: () => Scopes.All(),
    End: () => Scopes.All(),
    Use: () => Scopes.All(),
    Turn: ({ turn, trigger }) =>
      Scopes.Some({
        scopes: new Set([
          ...turn.touched,
          ...Option.toArray(routeOf(trigger).firing).flatMap((f) => firedIn(f, before)),
        ]),
      }),
    Inputs: () =>
      Option.match(before, {
        onNone: () => Scopes.All(),
        onSome: (b) =>
          b.instances.size === 0
            ? Scopes.Some({ scopes: ROOT_ONLY })
            : Scopes.Some({ scopes: new Set([ROOT, ...b.instances.keys()]) }),
      }),
    Lanes: () =>
      Option.match(before, {
        onNone: () => Scopes.All(),
        onSome: (b) =>
          b.instances.size === 0
            ? Scopes.Some({ scopes: ROOT_ONLY })
            : Scopes.Some({ scopes: new Set([ROOT, ...b.instances.keys()]) }),
      }),
    Settled: ({ firing }) => Scopes.Some({ scopes: new Set(firedIn(firing, before)) }),
    Refused: () => Scopes.Some({ scopes: NONE }),
    Unturned: () => Scopes.Some({ scopes: NONE }),
    Shown: () => Scopes.Some({ scopes: NONE }),
    Bookmarks: ({ subject }) =>
      Option.match(subject, {
        onNone: () => Scopes.Some({ scopes: ROOT_ONLY }),
        onSome: (at) => Scopes.Some({ scopes: new Set([at]) }),
      }),
  });

/**
 * The scopes two changes of one actor touched together: every scope when either touched all.
 */
export const joinScopes = (a: Scopes, b: Scopes) =>
  Scopes.$is("Some")(a) && Scopes.$is("Some")(b)
    ? Scopes.Some({ scopes: new Set([...a.scopes, ...b.scopes]) })
    : Scopes.All();
