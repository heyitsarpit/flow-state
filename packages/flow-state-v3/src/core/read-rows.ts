import { Option } from "effect";
import { type Compiled, Operation } from "./compiled.ts";
import { type Entry, entryView, Placement, ReadEnding, Request } from "./entry-view.ts";
import { ReadRow } from "./rows.ts";
import { pick, type Machines } from "./tx.ts";
import type { Incarnation, World } from "./world.ts";

// An entry's row: its tag from its request, its data and its last ending, and what readers see.
const rowOf = (entry: Entry, keyFields: ReadonlyArray<string>) => {
  const key = pick(entry.key, keyFields);
  const predicted = entry.layers.length > 0;
  const landed = entryView(entry);

  return Request.$match(entry.request, {
    Running: () =>
      Option.match(landed, {
        onNone: () => ReadRow.Pending({ key, data: undefined, predicted }),
        onSome: (data) => ReadRow.Refreshing({ key, data, predicted }),
      }),
    Idle: () =>
      Option.match(entry.last, {
        onNone: () =>
          Option.match(landed, {
            onNone: () => ReadRow.Pending({ key, data: undefined, predicted }),
            onSome: (data) => ReadRow.Ready({ key, data, predicted }),
          }),
        onSome: ReadEnding.$match({
          Landed: () =>
            Option.match(landed, {
              onNone: () => ReadRow.Pending({ key, data: undefined, predicted }),
              onSome: (data) => ReadRow.Ready({ key, data, predicted }),
            }),
          Failed: ({ error }) =>
            ReadRow.Failure({ key, data: Option.getOrUndefined(landed), predicted, error }),
          Defect: () => ReadRow.Defect({ key, data: Option.getOrUndefined(landed), predicted }),
          Interrupted: () =>
            ReadRow.Interrupted({ key, data: Option.getOrUndefined(landed), predicted }),
        }),
      }),
  });
};

/**
 * The entries an incarnation holds, by its slots and placements, each with the operation that
 * holds it.
 */
export const heldBy = (world: World, incarnation: Incarnation) => [
  ...[...(world.slots.get(incarnation.id)?.values() ?? [])].map(
    ({ holder, value }) => [holder.operation, value.entry] as const,
  ),
  ...[...(world.placements.get(incarnation.id)?.values() ?? [])].flatMap(({ holder, value }) =>
    Placement.$is("Placed")(value) ? [[holder.operation, value.entry] as const] : [],
  ),
];

const putRow = (
  rows: Map<string, Map<string, ReadRow>>,
  operation: string,
  op: Operation,
  entry: Entry,
  overwrite: boolean,
) => {
  const text = op.walk.keyText(pick(entry.key, op.keyFields));

  if (Option.isNone(text)) return;

  const byKey = rows.get(operation) ?? new Map<string, ReadRow>();

  if (overwrite || !byKey.has(text.value)) byKey.set(text.value, rowOf(entry, op.keyFields));

  rows.set(operation, byKey);
};

const addHeldRows = (
  world: World,
  compiled: Option.Option<Compiled>,
  incarnation: Incarnation,
  rows: Map<string, Map<string, ReadRow>>,
) => {
  if (Option.isNone(compiled)) return;

  for (const [operation, key] of heldBy(world, incarnation)) {
    const entry = world.entries.get(key);
    const op = compiled.value.operations.get(operation);

    if (entry !== undefined && op !== undefined) putRow(rows, operation, op, entry, true);
  }
};

const addUnheldEntriesForOp = (
  world: World,
  operation: string,
  op: Operation,
  rows: Map<string, Map<string, ReadRow>>,
) => {
  for (const entry of world.entries.values())
    if (
      entry.contract === op.contract &&
      (entry.layers.some((l) => l.replaces) || Option.isSome(entry.data))
    )
      putRow(rows, operation, op, entry, false);
};

// RETURN_TYPE: recursive slot walk builds one ReadonlySet<string> of scoped read names.
const slotOperationsOf = (compiled: Compiled, prefix = ""): ReadonlySet<string> => {
  const names = new Set<string>();

  for (const slot of compiled.slots) {
    const scope = `${prefix}${slot.name}.`;

    for (const name of slot.fragment.operations.keys()) names.add(`${scope}${name}`);

    for (const nested of slotOperationsOf(slot.fragment, scope)) names.add(nested);
  }

  return names;
};

const addUnheldRootRows = (
  world: World,
  compiled: Option.Option<Compiled>,
  rows: Map<string, Map<string, ReadRow>>,
) => {
  if (Option.isNone(compiled)) return;

  const slotOps =
    compiled.value.slots.length === 0 ? new Set<string>() : slotOperationsOf(compiled.value);

  for (const [operation, op] of compiled.value.operations)
    if (Operation.$is("Read")(op) && !slotOps.has(operation))
      addUnheldEntriesForOp(world, operation, op, rows);
};

/**
 * The read rows an incarnation shows, by operation and key text: one per slot and per placement
 * that holds an entry, each its entry's row.
 */
export const readRowsOf = (world: World, machines: Machines, incarnation: Incarnation) => {
  const rows = new Map<string, Map<string, ReadRow>>();
  const compiled = Option.fromUndefinedOr(machines.get(incarnation.actor.machine));

  addHeldRows(world, compiled, incarnation, rows);
  addUnheldRootRows(world, compiled, rows);

  return rows;
};
