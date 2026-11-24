import { Option } from "effect";
import { addressKey } from "./instances.ts";
import { itemIn, scannedItemIn } from "./walk-state.ts";
import type { Incarnation } from "./world.ts";

/**
 * The copies of the given incarnations whose item read through their host list's index differs
 * from the one a scan of the list finds; empty when every index matches its list.
 *
 * **When to use**
 *
 * In test tooling, beside the world's index, alarm and work record checks.
 */
export const copyIndexDrift = (incarnations: Iterable<Incarnation>) =>
  [...incarnations].flatMap((incarnation) =>
    [...incarnation.instances.values()].flatMap((instance) => {
      const host = addressKey(instance.address.slice(0, -1));
      const memory = incarnation.instances.get(host)?.memory ?? incarnation.memory;

      return Option.exists(
        instance.address.at(-1)?.key ?? Option.none(),
        (key) =>
          Option.getOrUndefined(itemIn(instance.slot, memory, key)) !==
          Option.getOrUndefined(scannedItemIn(instance.slot, memory, key)),
      )
        ? [instance.at]
        : [];
    }),
  );
