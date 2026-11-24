import { Option } from "effect";
import { ROOT } from "./instances.ts";
import { Scopes } from "./scopes.ts";
import type { Incarnation } from "./world.ts";

// The scopes whose objects differ between an actor's incarnation on two sides of its changes: the
// root when its state, activations, memory, context, props or schedules were replaced, and each
// instance replaced, added or removed.
const changedScopes = (before: Incarnation, after: Incarnation) => {
  const root =
    before.state !== after.state ||
    before.activations !== after.activations ||
    before.memory !== after.memory ||
    before.context !== after.context ||
    before.props !== after.props ||
    before.schedules !== after.schedules
      ? [ROOT]
      : [];

  const instances =
    before.instances === after.instances
      ? []
      : [...new Set([...before.instances.keys(), ...after.instances.keys()])].filter(
          (key) => before.instances.get(key) !== after.instances.get(key),
        );

  return [...root, ...instances];
};

/**
 * The scopes an actor's changes replaced that their `Scopes` leave out; none when every replaced
 * scope was named, when the changes touched every scope, or when the actor was missing on either
 * side.
 *
 * **When to use**
 *
 * In test tooling after each step, with the actor's incarnation before the step (an immutable
 * object, kept from the last step) and after it, and the scopes the step's changes touched
 * (`Out.touched`): every row of the applier that visits only the touched scopes trusts this set,
 * so a scope a change replaced and left out would keep stale schedules, alarms or placings.
 */
export const scopeDrift = (
  before: Option.Option<Incarnation>,
  after: Option.Option<Incarnation>,
  scopes: Scopes,
) =>
  Scopes.$match(scopes, {
    All: () => [],
    Some: ({ scopes: touched }) =>
      Option.match(Option.all({ b: before, a: after }), {
        onNone: () => [],
        onSome: ({ b, a }) =>
          b.id === a.id ? changedScopes(b, a).filter((key) => !touched.has(key)) : [],
      }),
  });
