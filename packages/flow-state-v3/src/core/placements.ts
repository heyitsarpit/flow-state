import { Option, Result } from "effect";
import { type Change, PLACES } from "./change.ts";
import { callSlot, type Compiled, Operation, type PlaceInput, type Placement } from "./compiled.ts";
import type { EntrySteps } from "./entries.ts";
import { type Holder, holderName } from "./entry-view.ts";
import { type AddressKey, slotPathOf } from "./instances.ts";
import { type Scope, readsOf, scopeOf } from "./reads.ts";
import { instanceScoped } from "./schedule-plan.ts";
import type { Tx } from "./tx.ts";
import { type Incarnation, OwnedBy } from "./world.ts";

/**
 * The placements' one decision: after a change to an incarnation, each read its active states
 * place is placed at the key its select reads on the committed view, and every other placement of
 * the life leaves.
 *
 * **Details**
 *
 * A state places a read while it is active, owned by that state's activation; when two active
 * states place one read, the deeper one's placement is the read's. An exit, a re-keyed select and
 * an end are all this one comparison: what the states place now against what the life holds.
 */
export const makePlacements = (tx: Tx, entries: EntrySteps) => {
  // One read a scope places: its holder, its placement, its owner, and the view its select and
  // `when` read.
  type Active = {
    readonly holder: Holder;
    readonly placing: Placement;
    readonly owner: OwnedBy;
    readonly view: PlaceInput;
  };

  // Each read one scope's active states place, the deepest state's last: its root level's, then
  // its chain's, each state's owned by `ownerAt` its depth, an instance's under its slot's path.
  const scopeActive = (
    incarnation: Incarnation,
    scope: {
      readonly compiled: Compiled;
      readonly state: string;
      readonly reads: Scope;
      readonly prefix: string;
      readonly subject: Option.Option<AddressKey>;
      readonly ownerAt: (depth: number) => Option.Option<OwnedBy>;
    },
    active: Map<string, Active>,
  ) => {
    const view = readsOf(scope.reads, "Place", {});
    const chain = scope.compiled.states.get(scope.state)?.chain ?? [];

    const levels = [
      { placings: scope.compiled.rootPlacements, owner: scope.ownerAt(0) },
      ...chain.map((path, depth) => ({
        placings: scope.compiled.states.get(path)?.placements ?? [],
        owner: scope.ownerAt(depth + 1),
      })),
    ];

    for (const { placings, owner } of levels)
      for (const placing of placings)
        for (const own of Option.toArray(owner)) {
          if (
            Option.exists(
              placing.when,
              (when) => !Result.getOrElse(callSlot(when, view), () => false),
            )
          )
            continue;

          const holder = {
            life: incarnation.id,
            operation: `${scope.prefix}${placing.operation}`,
            subject: scope.subject,
          };

          // oxlint-disable-next-line lint-bomb/no-allocation-in-loop -- one owner per placed read: the decision's record
          active.set(holderName(holder), { holder, placing, owner: own, view });
        }
  };

  // Each read the incarnation places: its own active states', then each live instance's.
  const activeOf = (incarnation: Incarnation) => {
    const active = new Map<string, Active>();

    for (const compiled of Option.toArray(
      Option.fromUndefinedOr(tx.machines.get(incarnation.actor.machine)),
    ))
      scopeActive(
        incarnation,
        {
          compiled,
          state: incarnation.state,
          reads: scopeOf(incarnation),
          prefix: "",
          subject: Option.none(),
          ownerAt: (depth) =>
            depth === 0
              ? Option.some(OwnedBy.Root())
              : Option.map(
                  Option.fromUndefinedOr(incarnation.activations[depth - 1]),
                  (activation) => OwnedBy.State({ activation }),
                ),
        },
        active,
      );

    for (const instance of incarnation.instances.values())
      if (instance.status === "Live")
        scopeActive(
          incarnation,
          {
            compiled: instance.slot.fragment,
            state: instance.state,
            reads: instanceScoped(incarnation, instance).reads,
            prefix: `${slotPathOf(instance)}.`,
            subject: Option.some(instance.at),
            ownerAt: () => Option.some(OwnedBy.Scope({ at: instance.at })),
          },
          active,
        );

    return active;
  };

  // Places and unplaces the incarnation's reads by its states, its instances and its committed
  // view.
  const placeAll = (incarnation: Incarnation) => {
    const active = activeOf(incarnation);

    for (const holder of entries.placementsOf(incarnation))
      if (!active.has(holderName(holder))) entries.unplace(holder);

    const operations = tx.machines.get(incarnation.actor.machine)?.operations;

    for (const { holder, placing, owner, view } of active.values())
      for (const read of Option.toArray(
        Option.filter(
          Option.fromUndefinedOr(operations?.get(holder.operation)),
          Operation.$is("Read"),
        ),
      ))
        entries.place(incarnation, read, placing, callSlot(placing.select, view), owner);
  };

  /**
   * After a change that moves the state or the committed view, the incarnation's placements
   * follow it; any other change places nothing.
   */
  const decide = (change: Change, written: Option.Option<Incarnation>) => {
    if (PLACES[change._tag])
      for (const incarnation of Option.toArray(written)) placeAll(incarnation);
  };

  return { decide };
};
