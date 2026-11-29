import { Option } from "effect";
import type { Compiled } from "../core/compiled.ts";
import { Verdict } from "../core/life.ts";
import { dependentsOf, Input } from "../core/step.ts";
import { type ActorId, actorKey, sameActor, type Use, type Wiring } from "../core/world.ts";
import type { Machine } from "../definition.ts";
import { type Finding, flowError, foreignActorRef, raise } from "../error.ts";
import { type Actor, bridgeOf, isHandle, linkOf } from "./actor-handle.ts";
import type { Driver } from "./driver.ts";
import type { EntryTable } from "./entries.ts";
import { actorIdOf, type ActorRef, refInternalsOf } from "./refs.ts";
import { compiledOf } from "../compiled-of.ts";

// An ensure a holding word makes: its identity and the context overrides it gives.
type EnsureArgs = { readonly actor: ActorId; readonly overrides: Wiring };

// A context graph admission refuses: thrown before any work.
const refused = (finding: Finding) => flowError([finding]);

/**
 * The context overrides a ref gives, its providers' refs' own included, by identity key, each
 * provider named by `identity`.
 */
// RETURN_TYPE: recursive: a provider ref's own overrides are read on the way up.
export const overridesBy = (
  ref: ActorRef,
  identity: (slot: string, provider: ActorRef) => ActorId,
): Wiring => {
  const entries = Object.entries(refInternalsOf(ref).context);
  const own = new Map(entries.map(([slot, p]) => [slot, identity(slot, p)] as const));

  const graph = new Map(entries.flatMap(([, p]) => [...overridesBy(p, identity)]));

  if (own.size > 0) graph.set(actorKey(actorIdOf(ref)), own);

  return graph;
};

/**
 * Context wiring at admission: the providers each identity of a consumer's graph binds to are its
 * machine entry's wiring with the overrides its refs gave, each slot wired to an actor of the
 * machine it declares, and no actor reached again on the way up.
 *
 * **Details**
 *
 * `overridesOf` names the overrides a ref gives, its providers' refs' own included, by identity,
 * refusing a ref of a machine the app does not run. `wiringOf` returns the whole graph's wiring;
 * it throws MissingContextProvider for a slot with no provider in the app, ForeignActorRef for a
 * provider ref of a machine the app does not run, InvalidConfiguration for a provider of another
 * machine, and ContextCycle for a provider graph that reaches an actor twice; `path` holds the
 * identities already on the way up.
 */
export const makeWiring = (
  machines: ReadonlyMap<string, Machine>,
  defaults: ReadonlyMap<string, Readonly<Record<string, ActorRef>>>,
) => {
  const missing = (consumer: string, slot: string) =>
    refused({
      code: "MissingContextProvider",
      path: [consumer, "context", slot],
      details: { name: slot, other: consumer },
    });

  // The identity a provider ref names, once its machine is one this app runs.
  const providerOf = (consumer: string, slot: string, ref: ActorRef) => {
    const providerMachine = refInternalsOf(ref).machine;
    const providerId = compiledOf(providerMachine).id;

    if (!machines.has(providerId)) return raise(missing(consumer, slot));

    if (machines.get(providerId) !== providerMachine)
      return raise(
        refused({
          code: "ForeignActorRef",
          path: [consumer, "context", slot],
          details: { reason: "ProviderNotInApp", name: providerId },
        }),
      );

    return actorIdOf(ref);
  };

  const overridesOf = (ref: ActorRef) => {
    const consumerId = compiledOf(refInternalsOf(ref).machine).id;

    return overridesBy(ref, (slot, provider) => providerOf(consumerId, slot, provider));
  };

  // The provider one slot binds to: the ref's override, else the entry's default, of the machine
  // the slot declares; with the overrides the default's ref gives.
  const slotProvider = (compiled: Compiled, own: ReadonlyMap<string, ActorId>, slot: string) => {
    const declared = compiled.context.get(slot)?.provider;
    const slotDefaults = defaults.get(compiled.id);

    const ref =
      slotDefaults !== undefined && Object.hasOwn(slotDefaults, slot)
        ? slotDefaults[slot]
        : undefined;

    const given = own.get(slot);

    const provider = given ?? (ref === undefined ? undefined : providerOf(compiled.id, slot, ref));

    const providing = provider === undefined ? undefined : machines.get(provider.machine);

    if (provider === undefined || providing === undefined) return raise(missing(compiled.id, slot));

    if (provider.machine !== declared)
      return raise(
        refused({
          code: "InvalidConfiguration",
          path: [compiled.id, "context", slot],
          details: { reason: "WrongProvider", name: declared ?? "", other: provider.machine },
        }),
      );

    const inherited = given === undefined && ref !== undefined ? overridesOf(ref) : new Map();

    return { provider, providing, inherited };
  };

  // RETURN_TYPE: recursive: each provider's own wiring is checked on the way up.
  const wiringOf = (actor: ActorId, overrides: Wiring, path: ReadonlyArray<string>): Wiring => {
    const machine = machines.get(actor.machine);
    const compiled = machine === undefined ? undefined : compiledOf(machine);

    if (compiled === undefined) return new Map();

    const own = overrides.get(actorKey(actor)) ?? new Map<string, ActorId>();
    const wiring = new Map<string, ActorId>();
    const graph = new Map<string, ReadonlyMap<string, ActorId>>();

    for (const slot of compiled.context.keys()) {
      const { provider, inherited } = slotProvider(compiled, own, slot);
      const key = actorKey(provider);

      if (path.includes(key))
        return raise(
          refused({
            code: "ContextCycle",
            path: [...path, key],
            details: { name: compiled.id, other: key },
          }),
        );

      for (const [k, w] of wiringOf(provider, new Map([...inherited, ...overrides]), [
        ...path,
        key,
      ]))
        graph.set(k, w);
      wiring.set(slot, provider);
    }

    graph.set(actorKey(actor), wiring);

    return graph;
  };

  return { wiringOf, overridesOf, refused };
};

/**
 * Runtime admission checks for refs, handles, context graphs, and dependent guards shared across
 * Runtime and React hooks.
 */
export const makeAdmission = (
  machines: ReadonlyMap<string, Machine>,
  defaults: ReadonlyMap<string, Readonly<Record<string, ActorRef>>>,
  driver: Driver,
  entries: EntryTable,
) => {
  const { wiringOf, overridesOf, refused } = makeWiring(machines, defaults);

  const ownRef = (ref: ActorRef) => {
    const targetMachine = refInternalsOf(ref).machine;
    const targetId = compiledOf(targetMachine).id;

    if (machines.get(targetId) === targetMachine) return actorIdOf(ref);

    return foreignActorRef([targetId], targetId, "Runtime");
  };

  const ownsMachine = (machine: Machine) => machines.get(compiledOf(machine).id) === machine;

  // A holding call of a ref adopts the lazy machines it reaches, checked with `own`, then names
  // its identity. A ref of a machine the app declares nowhere is refused before anything is held;
  // a lazy machine a refused life left unadopted is named by its ref, and the life refuses the
  // call's word.
  const heldRef = (ref: ActorRef, own: (running: ReadonlyMap<string, Machine>) => void) => {
    const machine = refInternalsOf(ref).machine;
    const lazy = entries.isLazy(compiledOf(machine).id);

    if (!lazy) ownRef(ref);

    entries.hold({ machines: [], refs: [ref] }, own);

    return lazy && !ownsMachine(machine) ? actorIdOf(ref) : ownRef(ref);
  };

  const otherRuntime = (path: ReadonlyArray<string>) =>
    raise(flowError([{ code: "ForeignActorRef", path, details: { reason: "OtherRuntime" } }]));

  // The identity a word names: a ref's, a handle's, or the actor a React bridge handle attached;
  // none for a bridge whose component has not attached yet.
  const identityOf = (target: Actor | ActorRef) =>
    Option.match(bridgeOf(target), {
      onSome: (bridge) =>
        bridge.runtime === driver
          ? bridge.identity()
          : otherRuntime([compiledOf(target.machine).id]),
      onNone: () => {
        if (!isHandle(target)) return Option.some(heldRef(target, () => undefined));

        const link = linkOf(target);

        return link.runtime === driver
          ? Option.some(link.actor)
          : otherRuntime([link.actor.machine, link.actor.name]);
      },
    });

  // The identity a hook names without holding it: a lazy entry's ref is named before its
  // adoption, which only a holding call makes.
  const namedRef = (ref: ActorRef) =>
    entries.isLazy(compiledOf(refInternalsOf(ref).machine).id) ? actorIdOf(ref) : ownRef(ref);

  // The graph an ensure binds, refused when a live identity of it is bound otherwise.
  const ensureIn = (graphOf: typeof wiringOf, actor: ActorId, overrides: Wiring) => {
    const graph = graphOf(actor, overrides, [actorKey(actor)]);

    const conflicting = [...graph].find(([key, wiring]) =>
      Option.exists(
        Option.fromUndefinedOr(driver.world().incarnations.get(key)),
        ({ bound }) =>
          bound.size !== wiring.size ||
          [...wiring].some(([slot, p]) => !sameActor(p, bound.get(slot) ?? actor)),
      ),
    );

    if (conflicting !== undefined) {
      const live = driver.world().incarnations.get(conflicting[0])?.actor ?? actor;

      return raise(
        refused({
          code: "ConflictingActorRef",
          path: [live.machine, live.name],
          details: { name: live.name },
        }),
      );
    }

    return graph;
  };

  const ensure = (actor: ActorId, overrides: Wiring) => ensureIn(wiringOf, actor, overrides);

  // A Story's holding word: the lazy machines its refs named, checked with the ensure it makes.
  const holdNamed = (held: ReadonlyArray<Machine>, ensured: Option.Option<EnsureArgs>) =>
    entries.hold({ machines: held, refs: [] }, (running) =>
      Option.map(ensured, ({ actor, overrides }) =>
        ensureIn(makeWiring(running, defaults).wiringOf, actor, overrides),
      ),
    );

  const dispose = (actor: ActorId) => {
    const dependents = dependentsOf(driver.world(), actor);

    if (dependents.length > 0 && Verdict.$is("Run")(driver.verdict(Input.DisposeActor({ actor }))))
      return raise(
        refused({
          code: "BlockedByDependents",
          path: [actor.machine, actor.name, ...dependents.map(actorKey)],
          details: { name: actor.name, other: dependents.map(actorKey).join(", ") },
        }),
      );
  };

  const ensureRef = (ref: ActorRef, use: Option.Option<Use>) => {
    const actor = heldRef(ref, (running) => {
      const candidate = makeWiring(running, defaults);
      ensureIn(candidate.wiringOf, actorIdOf(ref), candidate.overridesOf(ref));
    });

    const what = `ensureActor ${actor.name}`;

    const probe = Input.Ensure({
      actor,
      use,
      start: "create",
      wiring: Option.none(),
    });

    if (!Verdict.$is("Run")(driver.verdict(probe))) driver.offer(probe, what);

    const graph = ensure(actor, overridesOf(ref));
    driver.offer(Input.Ensure({ ...probe, wiring: Option.some(graph) }), what);

    return actor;
  };

  return {
    ownRef,
    namedRef,
    identityOf,
    ownsMachine,
    ensure,
    dispose,
    ensureRef,
    holdNamed,
  };
};
