import { Equivalence, Option, Result } from "effect";
import { writeCanonical } from "./codec.ts";
import type { Compiled, Operation } from "./compiled.ts";
import { type Owed, rowsOf } from "./ledger.ts";
import {
  displacedOf,
  encodeWork,
  laneJson,
  type RowSaved,
  type Saved,
  savedRow,
  type WorkParts,
} from "./record-work.ts";
import { type ActorId, actorKey, type Displaced, type World } from "./world.ts";

/**
 * What an identity's work record is written from, read from the World: its lanes, the displaced
 * Attempts it owes, the rows owed to it and the parts it carries.
 */
export const workPartsOf = (world: World, actor: ActorId) =>
  ({
    actor,
    lanes: [...(world.lanesOfActor.get(actorKey(actor)) ?? [])].flatMap((id) => {
      const lane = world.lanes.get(id);

      return lane === undefined ? [] : [[id, lane] as const];
    }),
    displaced: [...world.displaced.values()].filter((d) => actorKey(d.actor) === actorKey(actor)),
    rows: rowsOf(world.owed, actor),
    carried: world.carried.get(actorKey(actor)) ?? [],
  }) satisfies WorkParts;

type Work = ReturnType<typeof encodeWork>;

// Whether two writes of a work record agree: the same text and counts, or the same reason.
const sameWork = (a: Work, b: Work) =>
  Result.isSuccess(a) && Result.isSuccess(b)
    ? Option.makeEquivalence(Equivalence.String)(a.success.text, b.success.text) &&
      a.success.unsaved === b.success.unsaved &&
      a.success.lost === b.success.lost
    : Result.isFailure(a) && Result.isFailure(b) && a.failure === b.failure;

/**
 * The identities whose work record, written from the parts kept since earlier captures, differs
 * from one written fresh from every part; empty when each kept part matches its fresh form.
 *
 * **When to use**
 *
 * In test tooling, beside the world's index and alarm checks, at every cut.
 */
export const workDrift = (world: World, machines: ReadonlyMap<string, Compiled>) =>
  [...workHolders(world).values()].flatMap((actor) => {
    const parts = workPartsOf(world, actor);

    return sameWork(encodeWork(machines, parts), encodeWork(machines, parts, false))
      ? []
      : [actorKey(actor)];
  });

/**
 * The identities that hold work entries, by key: a lane, a displaced Attempt or an owed row.
 */
export const workHolders = (world: World) => {
  const actors = new Map<string, ActorId>();

  for (const lane of world.lanes.values()) actors.set(actorKey(lane.actor), lane.actor);

  for (const d of world.displaced.values()) actors.set(actorKey(d.actor), d.actor);

  for (const rows of world.owed.values())
    for (const row of rows) actors.set(actorKey(row.actor), row.actor);

  return actors;
};

/**
 * An entry a work record is written from and checked one by one: a displaced Attempt or an owed
 * row.
 */
export type WorkEntry = Displaced | Owed;

// A kept entry's form as one comparable text: its place, its lane's written text and its check.
const savedText = (saved: Saved) =>
  Result.match(saved.entry, {
    onFailure: (reason) => `failure ${reason}`,
    onSuccess: (e) =>
      `${e.subject}|${e.contract}|${e.keyText}|${Result.getOrElse(writeCanonical(laneJson(e.lane)), () => "unwritten")}|${String(Result.isSuccess(saved.checked))}`,
  });

// A kept row's form as one comparable text.
const rowText = (saved: Result.Result<RowSaved, string>) =>
  Result.match(saved, {
    onFailure: (reason) => `failure ${reason}`,
    onSuccess: (r) =>
      `${Option.match(r.json, { onNone: () => "none", onSome: (json) => Result.getOrElse(writeCanonical(json), () => "unwritten") })}|${String(r.unsaved)}`,
  });

// The entries of one identity's parts that `made` names whose kept saved form differs from one
// made fresh: each displaced Attempt and row, by id. A lane is left to the whole check at cuts: it
// is replaced at every move of its queue, so a fresh form per step would cost its queue per step.
const entryDrift = (
  machines: ReadonlyMap<string, Compiled>,
  parts: WorkParts,
  made: (entry: WorkEntry) => boolean,
) => {
  const operations = machines.get(parts.actor.machine)?.operations ?? new Map<string, Operation>();

  const displaced = parts.displaced.flatMap((d) =>
    Option.match(
      Option.filter(Option.fromUndefinedOr(operations.get(d.operation)), () => made(d)),
      {
        onNone: () => [],
        onSome: (operation) =>
          savedText(displacedOf(operation, d, true)) === savedText(displacedOf(operation, d, false))
            ? []
            : [d.head.id],
      },
    ),
  );

  const rows = parts.rows.filter(made).flatMap((row) => {
    const operation = Option.fromUndefinedOr(operations.get(row.operation));

    return rowText(savedRow(operation, row, true)) === rowText(savedRow(operation, row, false))
      ? []
      : [row.id];
  });

  return [...displaced, ...rows];
};

/**
 * The entries one identity's work record is written from, by its key: its lanes, the rows owed to
 * it and its displaced Attempts.
 */
export const workEntriesOf = (world: World, key: string) =>
  [
    ...(world.owed.get(key) ?? []),
    ...[...world.displaced.values()].filter((d) => actorKey(d.actor) === key),
  ] satisfies ReadonlyArray<WorkEntry>;

/**
 * The kept work entries of the given identities that differ from their fresh form, among the
 * entries `made` names (a displaced Attempt or row no earlier check saw), each named by its
 * identity and id.
 *
 * **When to use**
 *
 * In test tooling after each step, over the actors the step touched (`Out.touched`): a kept entry
 * is written once, by its immutable object, so a check of each new entry covers every later write;
 * {@link workDrift} compares whole records at cuts.
 */
export const madeEntryDrift = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  actors: Iterable<string>,
  made: (entry: WorkEntry) => boolean,
) =>
  [...actors].flatMap((key) => {
    const holder = workEntriesOf(world, key).find(made);

    return holder === undefined
      ? []
      : entryDrift(machines, workPartsOf(world, holder.actor), made).map((id) => `${key} ${id}`);
  });
