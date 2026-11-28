import { DomainEntry } from "./entity-meta.ts";
import { nextPageOf } from "./entity-pages.ts";
import { Option } from "effect";
import { Operation, type ReadWrite, type Values } from "./compiled.ts";
import type { EntrySteps } from "./entries.ts";
import type { Member } from "./evidence.ts";
import { type AddressKey, addressOf, slotPathOf } from "./instances.ts";
import type { StreamSteps } from "./streams.ts";
import type { Tx } from "./tx.ts";
import { Resolved } from "./turn.ts";
import type { Turn } from "./walk-types.ts";
import { type Incarnation, type LaneId, OwnedBy, subjectOf } from "./world.ts";

/**
 * Builds the turn-member dispatcher for {@link makeLanes}.
 */
export const makeLaneMembers = (
  tx: Tx,
  entries: EntrySteps,
  streams: StreamSteps,
  ops: {
    readonly commit: (
      incarnation: Incarnation,
      operation: Operation,
      given: Values,
      owner: OwnedBy,
      optimistic: ReadonlyArray<ReadWrite>,
    ) => Member;
    readonly retry: (
      incarnation: Incarnation,
      operation: Operation,
      key: Option.Option<Values>,
      own: Option.Option<LaneId>,
      owner: OwnedBy,
    ) => Member;
    readonly cancel: (
      incarnation: Incarnation,
      operation: Operation,
      key: Option.Option<Values>,
      own: Option.Option<LaneId>,
      subject: Option.Option<AddressKey>,
      attempt: Option.Option<Option.Option<string>>,
    ) => Member;
  },
) => {
  const memberOf = (
    incarnation: Incarnation,
    operation: Operation,
    action: Resolved,
    own: Option.Option<LaneId>,
    owner: OwnedBy,
  ) =>
    Resolved.$match(action, {
      Commit: ({ input, optimistic }) => [
        ops.commit(incarnation, operation, input, owner, optimistic),
      ],
      Retry: ({ key }) => [ops.retry(incarnation, operation, tx.env.admit(key), own, owner)],
      Cancel: ({ key, attempt }) => [
        ops.cancel(incarnation, operation, tx.env.admit(key), own, subjectOf(owner), attempt),
      ],
      Lookup: ({ input }) => {
        // A paged domain read looked up without its cursor asks its chain's next page: `more`.
        const paged = Option.flatMap(operation.domain, (entry) =>
          DomainEntry.$is("Read")(entry) &&
          Option.isSome(entry.read.pagedBy) &&
          !Object.hasOwn(input, entry.read.pagedBy.value.field)
            ? Option.some(entry.read)
            : Option.none(),
        );

        Option.match(paged, {
          onNone: () => entries.lookup(incarnation, operation, input, owner),
          onSome: (read) =>
            Option.map(nextPageOf(tx.world(), tx.machines, read, input), (next) =>
              entries.lookup(incarnation, operation, next, owner),
            ),
        });

        return [];
      },
      Refetch: ({ key }) => {
        if (Operation.$is("Stream")(operation)) streams.refetch(incarnation, operation, owner, key);
        else entries.refetch(incarnation, operation.name, owner);

        return [];
      },
      Bookmark: ({ select }) => {
        if (Operation.$is("Stream")(operation))
          streams.setBookmark(incarnation, operation, owner, select);

        return [];
      },
      Invalidate: ({ key }) => {
        entries.invalidate(operation, key);

        return [];
      },
      Clear: ({ key }) => {
        entries.clear(operation, key);

        return [];
      },
      Send: () => [],
    });

  /**
   * A turn's lane members in walk order, each owned by its part's scope: the activation of the
   * state the turn's move targets when it moves, its part's handler's otherwise, the root's at the
   * root. `own` is the lane an ending's turn acts on. Returns the members it ran, for the turn's
   * record.
   */
  return (incarnation: Incarnation, turn: Turn, own: Option.Option<LaneId>) => {
    const compiled = tx.machines.get(incarnation.actor.machine);
    const ran: Array<Member> = [];

    const ownerOf = (path: string) =>
      Option.match(
        Option.fromUndefinedOr(
          incarnation.activations[(compiled?.states.get(path)?.depth ?? 0) - 1],
        ),
        { onNone: () => OwnedBy.Root(), onSome: (activation) => OwnedBy.State({ activation }) },
      );

    for (const part of turn.parts) {
      // An instance's part names its fragment's operations, which its host holds under the slot's
      // path; its work is owned at its address, by its lane, though the turn ended the instance.
      const scoped = Option.map(
        Option.filter(addressOf(part.address), (address) => address.length > 0),
        (address) => ({
          prefix: `${slotPathOf({ address })}.`,
          owner: OwnedBy.Scope({ at: part.address }),
        }),
      );

      const owner = Option.getOrElse(
        Option.map(scoped, (s) => s.owner),
        () =>
          Option.match(turn.move, {
            onNone: () => (part.handler === "" ? OwnedBy.Root() : ownerOf(part.handler)),
            onSome: (move) => ownerOf(move.target),
          }),
      );

      const prefix = Option.getOrElse(
        Option.map(scoped, (s) => s.prefix),
        () => "",
      );

      for (const action of part.actions) {
        const operation = Resolved.$is("Send")(action)
          ? undefined
          : compiled?.operations.get(`${prefix}${action.operation}`);

        if (operation !== undefined)
          ran.push(...memberOf(incarnation, operation, action, own, owner));
      }
    }

    return ran;
  };
};
