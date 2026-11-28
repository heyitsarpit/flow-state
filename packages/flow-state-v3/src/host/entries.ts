import { type Context, Option } from "effect";
import { compiledOf, compiledOption } from "../compiled-of.ts";
import type { Compiled } from "../core/compiled.ts";
import { appFindings } from "../core/well-formed.ts";
import type { Machine } from "../definition.ts";
import { type Finding, flowError, raise, refuse } from "../error.ts";
import { actorIdOf, type ActorRef, refInternalsOf } from "./refs.ts";
import {
  type App,
  constructionFindings,
  contextOf,
  eagerMachines,
  isLazy,
  lazyEntriesOf,
  machineOf,
  missingServices,
} from "./setup.ts";

/**
 * A lazy entry's state in one Runtime, as inspection shows it.
 */
export type LazyEntryState = "Inactive" | "Adopted";

/**
 * What a holding call holds: the machines it names and the refs it gives, whose providers and
 * context overrides it reaches.
 */
export type Held = {
  readonly machines: ReadonlyArray<Machine>;
  readonly refs: ReadonlyArray<ActorRef>;
};

// RETURN_TYPE: a LazyEntryState, so both states widen to its union.
const stateOf = (adopted: boolean): LazyEntryState => (adopted ? "Adopted" : "Inactive");

const mismatch = (id: string, key: string, other: string) =>
  ({
    code: "EntryMismatch",
    path: ["machines", key],
    details: { name: id, other },
  }) satisfies Finding;

/**
 * The lazy machines a holding call reaches and the table has not bound: each machine it holds,
 * each provider its entries' default wiring names and each ref's context overrides, transitively.
 * A second object for one lazy id, bound or reached, is an `EntryMismatch`.
 */
export const closureOf = (
  app: App,
  held: Held,
  adopted: (id: string) => Option.Option<Machine>,
) => {
  const lazy = new Map(lazyEntriesOf(app).map(({ key, entry }) => [entry.id, { key, entry }]));

  const defaults = new Map(
    Object.values(app.machines).map((entry) => [
      isLazy(entry) ? entry.id : compiledOf(machineOf(entry)).id,
      contextOf(entry),
    ]),
  );

  const closure = new Map<string, Machine>();
  const mismatches: Array<Finding> = [];
  const seen = new Set<Machine>();
  const seenRefs = new Set<ActorRef>();
  const machines = [...held.machines];
  const refs = [...held.refs];

  const reach = (machine: Machine) => {
    if (seen.has(machine)) return;

    seen.add(machine);
    const id = compiledOf(machine).id;
    const row = lazy.get(id);

    if (row !== undefined) {
      const bound = Option.getOrElse(adopted(id), () => closure.get(id) ?? machine);

      if (bound !== machine) return void mismatches.push(mismatch(id, row.key, "another machine"));

      if (Option.isNone(adopted(id))) closure.set(id, machine);
    }

    refs.push(...Object.values(defaults.get(id) ?? {}));
  };

  const follow = (ref: ActorRef) => {
    if (seenRefs.has(ref)) return;

    seenRefs.add(ref);
    const internals = refInternalsOf(ref);
    machines.push(internals.machine);
    refs.push(...Object.values(internals.context));
  };

  while (machines.length > 0 || refs.length > 0) {
    const machine = machines.pop();

    if (machine !== undefined) reach(machine);

    const ref = refs.pop();

    if (ref !== undefined) follow(ref);
  }

  return { closure, mismatches };
};

/**
 * Every finding of a closure's check against the machines a Runtime already runs: a machine not
 * built, and a machine, operation or other identity a running machine holds already.
 */
export const closureFindings = (
  app: App,
  running: ReadonlyMap<string, Machine>,
  closure: ReadonlyMap<string, Machine>,
) => {
  const built = constructionFindings([...closure.values()]);

  if (built.length > 0) return built;

  const keyOf = new Map(
    Object.entries(app.machines).map(([key, entry]) => [
      isLazy(entry) ? entry.id : compiledOf(machineOf(entry)).id,
      key,
    ]),
  );

  const entries = [...running, ...closure].map(
    ([id, machine]) => [keyOf.get(id) ?? id, machine] as const,
  );

  return appFindings({ id: app.id, machines: Object.fromEntries(entries) });
};

/**
 * What a Runtime runs at construction: the findings that refuse its boot, its built eager
 * machines by id, each entry's default wiring (a lazy entry's too), how the core runs a machine
 * (compiled, with its entry's default wiring), and the ids of the lazy entries.
 */
export const catalogOf = (app: App) => {
  const eager = eagerMachines(app);
  const built = eager.filter((m) => Option.isSome(compiledOption(m)));

  const defaults = new Map(
    Object.values(app.machines).flatMap((e) =>
      isLazy(e)
        ? [[e.id, contextOf(e)] as const]
        : Option.toArray(compiledOption(machineOf(e))).map((c) => [c.id, contextOf(e)] as const),
    ),
  );

  // RETURN_TYPE: a Compiled, the type the core's catalog holds.
  const compile = (m: Machine): Compiled => ({
    ...compiledOf(m),
    wiring: new Map(
      Object.entries(defaults.get(compiledOf(m).id) ?? {}).map(([slot, ref]) => [
        slot,
        actorIdOf(ref),
      ]),
    ),
  });

  return {
    refusals: constructionFindings(eager),
    built,
    machines: new Map(built.map((m) => [compiledOf(m).id, m])),
    defaults,
    compile,
    lazy: new Set(lazyEntriesOf(app).map(({ entry }) => entry.id)),
  };
};

/**
 * A Runtime's lazy entries (Host S20): each `Inactive` or `Adopted(machine)`. The table is the only
 * writer of the host's catalog of adopted machines, and the `Adopt` step it offers the only writer
 * of the core's.
 *
 * **Details**
 *
 * `hold` checks a holding call's closure in the calling stack, before anything changes: a refused
 * check throws and binds nothing, and one that passes binds every entry of the closure at once,
 * adds each machine to `running`, then offers the one `Adopt` step. `own` is the call's own
 * admission over the machines it would run.
 */
export const makeEntryTable = (options: {
  readonly app: App;
  readonly running: Map<string, Machine>;
  readonly services: () => Context.Context<never>;
  readonly runs: () => boolean;
  readonly offer: (machines: ReadonlyArray<Compiled>) => void;
  readonly compile: (machine: Machine) => Compiled;
}) => {
  const { app, running } = options;
  const lazy = lazyEntriesOf(app);
  const adopted = new Map<string, Machine>();
  const adoptedOf = (id: string) => Option.fromUndefinedOr(adopted.get(id));

  const bind = (closure: ReadonlyMap<string, Machine>) => {
    for (const [id, machine] of closure) {
      adopted.set(id, machine);
      running.set(id, machine);
    }
  };

  const checked = (held: Held, own: (machines: ReadonlyMap<string, Machine>) => void) => {
    const { closure, mismatches } = closureOf(app, held, adoptedOf);
    const [mismatched, ...more] = mismatches;

    if (mismatched !== undefined) return raise(flowError([mismatched, ...more]));

    if (closure.size === 0) return closure;

    refuse(closureFindings(app, running, closure));

    const missing = missingServices([...closure.values()], options.services());

    if (Option.isSome(missing)) return raise(missing.value);

    own(new Map([...running, ...closure]));

    return closure;
  };

  return {
    /**
     * Whether `id` is a lazy entry's machine id.
     */
    isLazy: (id: string) => lazy.some(({ entry }) => entry.id === id),
    /**
     * The ids of the lazy entries not adopted, whose records wait dormant.
     */
    inactive: () => new Set(lazy.flatMap(({ entry }) => (adopted.has(entry.id) ? [] : [entry.id]))),
    /**
     * Binds the closure eager wiring holds, before the boot admits any record: its machines run
     * as loaded ones.
     */
    bindHeld: (held: Held) => {
      const { closure, mismatches } = closureOf(app, held, adoptedOf);
      refuse([...mismatches, ...closureFindings(app, running, closure)]);
      bind(closure);
    },
    hold: (held: Held, own: (machines: ReadonlyMap<string, Machine>) => void) => {
      if (!options.runs()) return;

      const closure = checked(held, own);

      if (closure.size === 0) return;

      bind(closure);
      options.offer([...closure.values()].map(options.compile));
    },
    /**
     * Each lazy entry's state, in entry order.
     */
    view: () =>
      lazy.map(({ entry }) => ({
        id: entry.id,
        state: stateOf(adopted.has(entry.id)),
      })),
  };
};

/**
 * A Runtime's lazy entry table.
 */
export type EntryTable = ReturnType<typeof makeEntryTable>;
