import { Option, Result } from "effect";
import { admitted } from "./boundary.ts";
import {
  type Alternative,
  callSlot,
  type EventEntry,
  type Payload,
  type Values,
} from "./compiled.ts";
import { readsOf } from "./reads.ts";
import { recordFrom } from "./turn.ts";
import type { View } from "./walk-record.ts";
import { refuse, viewOf, type Walking, walkingOn } from "./walk-state.ts";
import type { Asks, Emit } from "./walk-types.ts";

/**
 * Where a part's payloads are read: its scope's view, its site, its before memory with its site's
 * earlier writes, and the payload of the event it heard.
 */
export type PayloadFrom = {
  readonly view: View;
  readonly site: string;
  readonly before: Values;
  readonly heard: Values;
};

// A payload a part hands on: its mapper read on the part's view before its own patch (its scope's
// before memory and its site's earlier writes), checked by the port's or event's Schema (W7, W8).
/**
 * A payload a part hands on, read and checked as below; none once the turn is refused.
 */
export const payloadFor = (
  w: Walking,
  from: PayloadFrom,
  given: Payload,
  check: Option.Option<EventEntry>,
) => {
  const { view, site, before, heard } = from;

  const mapped = Option.match(given, {
    onNone: () => Result.succeed<Values>({}),
    onSome: (map) =>
      recordFrom(
        map,
        readsOf(
          { state: view.state, memory: before, context: {}, props: view.props, copy: view.copy },
          "Payload",
          {
            event: heard,
          },
        ),
      ),
  });

  if (Result.isFailure(mapped)) {
    refuse(w, "Defect", mapped.failure.slot);

    return Option.none<Values>();
  }

  const checked = Option.match(check, {
    onNone: () => Option.some(mapped.success),
    onSome: (c) => admitted(c.walk, c.names, mapped.success),
  });

  if (Option.isNone(checked))
    refuse(w, "InvalidTurn", Option.match(given, { onNone: () => site, onSome: (m) => m.slot }));

  return checked;
};

// A part's emits, in written order, each payload read on the part's view before its own patch and
// checked by its declared codec (W8); a refusal stops the walk.
/**
 * A part's emits, each told by its scope's address.
 */
export const emitsOf = (w: Walking, from: PayloadFrom, alternative: Alternative) =>
  alternative.emits.flatMap((emit) =>
    walkingOn(w)
      ? Option.toArray(
          Option.map(
            payloadFor(
              w,
              from,
              emit.payload,
              Option.fromUndefinedOr(from.view.compiled.emits.get(emit.name)),
            ),
            (payload) => ({ address: from.view.key, name: emit.name, payload }) satisfies Emit,
          ),
        )
      : [],
  );

/**
 * How an instance's guard ports are answered in a walk: its host's filling, read on the host's
 * before view with the payload as its `payload`, after the port's Schema checks the payload; a
 * port the host left unfilled is optional, and allows.
 */
export const asksOf =
  // RETURN_TYPE: the Asks contract a turn input holds.
  (w: Walking, view: View): Asks =>
    (port, payload) => {
      const ports = Option.flatMap(view.slot, (slot) =>
        Option.map(slot.fragment.fragment, (facts) => ({ slot, facts })),
      );

      if (Option.isSome(ports)) {
        const hostOpt = viewOf(w, view.host);

        if (Option.isSome(hostOpt)) {
          const { slot, facts } = ports.value;
          const host = hostOpt.value;
          const filling = slot.guards.get(port);
          const entry = facts.guards.get(port);

          if (filling === undefined || entry === undefined) return Result.succeed(true);

          const checked = admitted(entry.entry.walk, entry.entry.names, payload);

          if (Option.isNone(checked)) return Result.fail({ slot: filling.slot });

          const answer = callSlot(
            filling,
            readsOf(
              {
                state: host.state,
                memory: host.before,
                context: host.context,
                props: host.props,
                copy: host.copy,
              },
              "Guard",
              { event: checked.value },
            ),
          );

          return Result.mapError(answer, (errSlot) => ({ slot: errSlot }));
        }
      }

      return Result.succeed(true);
    };
