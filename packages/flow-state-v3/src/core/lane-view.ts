import { Option } from "effect";
import { operationOf as compiledOperationOf, type Values } from "./compiled.ts";
import { keyTextOf } from "./lane-moves.ts";
import { LaneView } from "./turn.ts";
import type { AddressKey } from "./instances.ts";
import { operationAt } from "./instance-steps.ts";
import { isInFlight, type Machines } from "./tx.ts";
import { type Incarnation, type Lane, laneId, type LaneId, type World } from "./world.ts";

/**
 * A guard or member's view of one write lane from an immutable map of lanes and an incarnation:
 * `Idle`, `InFlight`, or `Held` with its retry count.
 */
export const laneViewFrom =
  (
    lanes: ReadonlyMap<LaneId, Lane>,
    machines: Machines,
    incarnation: Incarnation,
    admit: (value: Values) => Values,
    own: Option.Option<LaneId> = Option.none(),
  ) =>
  (scope: AddressKey, operation: string, key: Option.Option<Values>) =>
    Option.match(
      Option.flatMap(operationAt(scope, operation), (scoped) =>
        Option.flatMap(
          compiledOperationOf(machines, incarnation.actor.machine, scoped.name),
          (op) => {
            const named = Option.isSome(key) || op.keyFields.length === 0;

            const id = named
              ? Option.map(keyTextOf(op, admit(Option.getOrElse(key, () => ({})))), (text) =>
                  laneId(incarnation.actor, op.name, text, scoped.subject),
                )
              : Option.filter(own, (laneKey) => lanes.get(laneKey)?.operation === op.name);

            return Option.flatMap(id, (laneKey) => Option.fromUndefinedOr(lanes.get(laneKey)));
          },
        ),
      ),
      {
        onNone: () => LaneView.Idle(),
        onSome: (l) =>
          isInFlight(l) ? LaneView.InFlight() : LaneView.Held({ retryCount: l.head.retryCount }),
      },
    );

/**
 * A guard or member's view of one write lane from a world and its incarnation: `Idle`, `InFlight`,
 * or `Held` with its retry count.
 */
export const laneViewIn = (
  world: World,
  machines: Machines,
  incarnation: Incarnation,
  admit: (value: Values) => Values,
  own: Option.Option<LaneId> = Option.none(),
) => laneViewFrom(world.lanes, machines, incarnation, admit, own);
