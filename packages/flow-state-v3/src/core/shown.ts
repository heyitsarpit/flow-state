import { Option } from "effect";
import type { Compiled, Values } from "./compiled.ts";
import { type Address, addressKey, type Instance, type Instances, rowsOf } from "./instances.ts";
import { sameValue } from "./same.ts";

/**
 * A scope's memory as a snapshot and a publication show it: its own fields, and each of its slots
 * under the slot's name: a plain slot's instance as its memory with its own slots nested (no field
 * while it is absent), an `.each` slot's copies as a list in list order, each its memory beside its
 * `key`.
 */
// RETURN_TYPE: recursive: each slice is a scope's shown memory, as Values.
export const shownMemory = (
  compiled: Compiled,
  memory: Values,
  instances: Instances,
  scope: Address = [],
): Values => {
  if (compiled.slots.length === 0) return memory;

  const slices = compiled.slots.flatMap((slot) => {
    const at = (key: Option.Option<string>) => addressKey([...scope, { slot: slot.name, key }]);

    const sliceOf = (instance: Instance) =>
      shownMemory(slot.fragment, instance.memory, instances, instance.address);

    return Option.toArray(
      Option.match(slot.each, {
        onNone: () =>
          Option.map(Option.fromUndefinedOr(instances.get(at(Option.none()))), (instance) =>
            Option.some<readonly [string, Values[string]]>([slot.name, sliceOf(instance)]),
          ).pipe(Option.flatten),
        onSome: (each) =>
          Option.some<readonly [string, Values[string]]>([
            slot.name,
            rowsOf(each, memory).rows.flatMap((row) =>
              Option.toArray(
                Option.map(Option.fromUndefinedOr(instances.get(at(row.key))), (instance) => ({
                  key: Option.getOrElse(row.key, () => ""),
                  ...sliceOf(instance),
                })),
              ),
            ),
          ]),
      }),
    );
  });

  return { ...memory, ...Object.fromEntries(slices) };
};

// Each incarnation's shown memory, computed once: an incarnation is immutable.
const shown = new WeakMap<{ readonly memory: Values; readonly instances: Instances }, Values>();

/**
 * An incarnation's shown memory ({@link shownMemory}), each field that equals its value in the
 * shown memory of `before` kept as that same value, so an unchanged slot stays the same object
 * from one publication to the next.
 */
// RETURN_TYPE: recursive: the shown memory of `before` is read the same way.
export const shownOf = (
  compiled: Compiled,
  incarnation: { readonly memory: Values; readonly instances: Instances },
  before: Option.Option<{ readonly memory: Values; readonly instances: Instances }>,
): Values => {
  const known = shown.get(incarnation);

  if (known !== undefined) return known;

  const fresh = shownMemory(compiled, incarnation.memory, incarnation.instances);
  const previous = Option.map(before, (b) => shownOf(compiled, b, Option.none()));

  const kept = Option.match(previous, {
    onNone: () => fresh,
    onSome: (prior) => {
      if (fresh === incarnation.memory) return fresh;

      const merged = Object.fromEntries(
        Object.entries(fresh).map(([k, v]) => [
          k,
          Object.hasOwn(prior, k) && sameValue(prior[k], v) ? prior[k] : v,
        ]),
      );

      const same =
        Object.keys(prior).length === Object.keys(merged).length &&
        Object.entries(merged).every(([k, v]) => prior[k] === v);

      return same ? prior : merged;
    },
  });

  shown.set(incarnation, kept);

  return kept;
};

/**
 * The memory a publication of an incarnation shows, by its machine: its slots' instances under
 * their names, each unchanged slot kept as the value `before` showed.
 */
export const shownIn = (
  machines: ReadonlyMap<string, Compiled>,
  incarnation: {
    readonly actor: { readonly machine: string };
    readonly memory: Values;
    readonly instances: Instances;
  },
  before: Option.Option<{ readonly memory: Values; readonly instances: Instances }>,
) =>
  Option.match(Option.fromUndefinedOr(machines.get(incarnation.actor.machine)), {
    onNone: () => incarnation.memory,
    onSome: (compiled) => shownOf(compiled, incarnation, before),
  });

/**
 * A scope's state as a snapshot shows it: its leaf, and below it the leaf of the live subroutine
 * sliced there, so a host's public state holds its subroutine's states.
 */
// RETURN_TYPE: recursive: a subroutine's own slice extends its state the same way.
export const shownState = (state: string, instances: Instances, scope: Address = []): string => {
  const host = addressKey(scope);

  const slice = [...instances.values()].find(
    (i) =>
      i.slot.subroutine &&
      i.slot.at === state &&
      i.address.length === scope.length + 1 &&
      addressKey(i.address.slice(0, -1)) === host,
  );

  if (slice === undefined || slice.state === "") return state;

  return `${state}.${shownState(slice.state, instances, slice.address)}`;
};
