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
  entryIdOf,
  isLazy,
  lazyEntriesOf,
  machineOf,
  missingServices,
  ownFindingsOf,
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
    Object.values(app.machines).map((entry) => [entryIdOf(entry), contextOf(entry)]),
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
    const id = machine.definition.id;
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
    Object.entries(app.machines).map(([key, entry]) => [entryIdOf(entry), key]),
  );

  const entries = [...running, ...closure].map(
    ([id, machine]) => [keyOf.get(id) ?? id, machine] as const,
  );

  return appFindings({ id: app.id, machines: Object.fromEntries(entries) });
};

/**
 * The lazy machines an app's eager wiring holds, and every finding of checking them beside the
 * eager machines, as an adoption checks its closure. `loaded` adds lazy machines to check beside
 * them, as `flow check` loads every entry.
 */
export const heldOf = (app: App, loaded: ReadonlyMap<string, Machine> = new Map()) => {
  const eager = eagerMachines(app);
  const running = new Map(eager.map((m) => [m.definition.id, m]));
  const { closure, mismatches } = closureOf(app, { machines: eager, refs: [] }, Option.none);
  const checked = new Map([...closure, ...loaded]);

  return {
    held: closure,
    findings: [
      ...mismatches,
      ...(checked.size === 0 ? [] : closureFindings(app, running, checked)),
    ],
  };
};

/**
 * What a Runtime runs at construction: the findings that refuse its boot, its built eager
 * machines by id, each entry's default wiring (a lazy entry's too), and how the core runs a
 * machine: compiled, with its entry's default wiring.
 */
export const catalogOf = (app: App) => {
  const eager = eagerMachines(app);
  const built = eager.filter((m) => Option.isSome(compiledOption(m)));

  const defaults = new Map(
    Object.values(app.machines).flatMap((e) =>
      isLazy(e) || Option.isSome(compiledOption(machineOf(e)))
        ? [[entryIdOf(e), contextOf(e)] as const]
        : [],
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
    refusals: [...ownFindingsOf(app), ...constructionFindings(eager)],
    built,
    machines: new Map(built.map((m) => [compiledOf(m).id, m])),
    defaults,
    compile,
  };
};

/**
 * A Runtime's lazy entries: each `Inactive`, or `Adopted` with the one machine object bound to its
 * id. The table binds an entry in `running`, the host's catalog, and the `Adopt` step it offers
 * adds the machine to the core's; inspection reads the core's, so an entry reads `Adopted` from
 * the step that installed it.
 *
 * **Details**
 *
 * `hold` checks a holding call's closure in the calling stack, before anything changes: a refused
 * check throws and binds nothing, and one that passes binds every entry of the closure at once,
 * then offers the one `Adopt` step. `own` is the call's own admission over the machines it would
 * run. A call the Runtime's life refuses holds nothing.
 */
export const makeEntryTable = (options: {
  readonly app: App;
  readonly running: Map<string, Machine>;
  readonly catalog: () => ReadonlyMap<string, Compiled>;
  readonly services: () => Context.Context<never>;
  readonly runs: () => boolean;
  readonly offer: (machines: ReadonlyArray<Compiled>) => void;
  readonly compile: (machine: Machine) => Compiled;
}) => {
  const { app, running } = options;
  const ids = lazyEntriesOf(app).map(({ entry }) => entry.id);
  const lazy = new Set(ids);

  const boundOf = (id: string) =>
    lazy.has(id) ? Option.fromUndefinedOr(running.get(id)) : Option.none<Machine>();

  const bind = (closure: ReadonlyMap<string, Machine>) => {
    for (const [id, machine] of closure) running.set(id, machine);
  };

  const checked = (held: Held, own: (machines: ReadonlyMap<string, Machine>) => void) => {
    const { closure, mismatches } = closureOf(app, held, boundOf);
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
    isLazy: (id: string) => lazy.has(id),
    /**
     * The compiled machine bound to a lazy entry's id, its `Adopt` step run or still queued.
     */
    bound: (id: string) => Option.map(boundOf(id), compiledOf),
    /**
     * The ids of the lazy entries no machine is bound to, whose records wait dormant.
     */
    inactive: () => new Set(ids.filter((id) => Option.isNone(boundOf(id)))),
    /**
     * Binds the closure eager wiring holds, before the boot admits any record: its machines run
     * as loaded ones.
     */
    bindHeld: () => bind(heldOf(app).held),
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
    view: () => ids.map((id) => ({ id, state: stateOf(options.catalog().has(id)) })),
  };
};

/**
 * A Runtime's lazy entry table.
 */
export type EntryTable = ReturnType<typeof makeEntryTable>;
