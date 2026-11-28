import { Option } from "effect";
import { compiledOf } from "../../compiled-of.ts";
import { closureOf } from "../entries.ts";
import type { Machine } from "../../definition.ts";
import { type App, eagerMachines } from "../setup.ts";

// The lazy machines a Story's words named, by app and machine id: a ref carries its machine's
// code, so a Story's holding words adopt the machines its refs named.
const lazyNamed = new WeakMap<App, Map<string, Machine>>();

/**
 * Records that a Story's word named `machine`, a lazy entry's of `app`.
 */
export const nameLazy = (app: App, machine: Machine) => {
  const named = lazyNamed.get(app) ?? new Map<string, Machine>();
  named.set(compiledOf(machine).id, machine);
  lazyNamed.set(app, named);
};

/**
 * The lazy machines Story words named for `app`, by machine id.
 */
// RETURN_TYPE: read only, so a caller never writes the registry it reads.
export const lazyNamedOf = (app: App): ReadonlyMap<string, Machine> =>
  lazyNamed.get(app) ?? new Map();

/**
 * The machines a Story of `app` may run: its eager ones, every lazy one its words named, and every
 * lazy one their wiring reaches.
 */
export const storyMachinesOf = (app: App) => {
  const eager = eagerMachines(app);
  const named = [...lazyNamedOf(app).values()];
  const { closure } = closureOf(app, { machines: [...eager, ...named], refs: [] }, Option.none);

  return [...eager, ...named, ...[...closure.values()].filter((m) => !named.includes(m))];
};
