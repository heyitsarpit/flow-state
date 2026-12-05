import { Option } from "effect";
import { type Compiled, Operation, type Values } from "./compiled.ts";
import {
  type Entry,
  type EntryKey,
  entryKeyOf,
  entryView,
  type Holder,
  Placement,
  ReadEnding,
  Request,
} from "./entry-view.ts";
import { type Address, withinAddress } from "./instances.ts";
import { ReadRow } from "./rows.ts";
import { pick, type Machines } from "./tx.ts";
import type { Incarnation, IncarnationId, World } from "./world.ts";

const entryKeyTextCache = new WeakMap<Operation, WeakMap<Values, Option.Option<string>>>();
const entryRowCache = new WeakMap<Operation, WeakMap<Entry, ReadRow>>();

const unheldCache = new WeakMap<
  ReadonlyMap<EntryKey, Entry>,
  WeakMap<Operation, ReadonlyMap<string, ReadRow>>
>();

/**
 * Drops any memoized unheld-entry snapshot computed over a mutable draft `entries` map before it
 * is mutated again inside the same transaction.
 */
export const invalidateUnheldCache = (entries: ReadonlyMap<EntryKey, Entry>) => {
  unheldCache.delete(entries);
};

const cachedKeyText = (op: Operation, entry: Entry) => {
  let byKey = entryKeyTextCache.get(op);

  if (byKey === undefined) {
    byKey = new WeakMap();
    entryKeyTextCache.set(op, byKey);
  }

  const cached = byKey.get(entry.key);

  if (cached !== undefined) return cached;

  const computed = op.walk.keyText(pick(entry.key, op.keyFields));
  byKey.set(entry.key, computed);

  return computed;
};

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
 * The row a read contract's entry shows at a world, by its key's text: none when the world's
 * store has no entry for it. A passive read: nothing is created, held or asked.
 */
export const entryRowAt = (world: World, machines: Machines, contract: string, keyText: string) =>
  Option.flatMap(
    Option.fromUndefinedOr(world.entries.get(entryKeyOf(contract, keyText))),
    (entry) =>
      Option.map(
        Option.fromUndefinedOr(
          machines.get(entry.read.machine)?.operations.get(entry.read.operation),
        ),
        (op) => cachedRowOf(op, entry),
      ),
  );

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

const cachedRowOf = (op: Operation, entry: Entry) => {
  let byEntry = entryRowCache.get(op);

  if (byEntry === undefined) {
    byEntry = new WeakMap();
    entryRowCache.set(op, byEntry);
  }

  const cached = byEntry.get(entry);

  if (cached !== undefined) return cached;

  const computed = rowOf(entry, op.keyFields);
  byEntry.set(entry, computed);

  return computed;
};

const putRow = (
  rows: Map<string, Map<string, ReadRow>>,
  operation: string,
  op: Operation,
  entry: Entry,
  overwrite: boolean,
) => {
  const text = cachedKeyText(op, entry);

  if (Option.isNone(text)) return;

  const byKey = rows.get(operation) ?? new Map<string, ReadRow>();

  if (overwrite || !byKey.has(text.value)) byKey.set(text.value, cachedRowOf(op, entry));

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

const unheldEntryMatches = (entry: Entry, op: Operation) =>
  entry.contract === op.contract &&
  (entry.layers.some((l) => l.replaces) || Option.isSome(entry.data));

const unheldRowsForOp = (world: World, op: Operation) => {
  let byOp = unheldCache.get(world.entries);

  if (byOp === undefined) {
    byOp = new WeakMap();
    unheldCache.set(world.entries, byOp);
  }

  const cached = byOp.get(op);

  if (cached !== undefined) return cached;

  const unheld = new Map<string, ReadRow>();

  for (const entry of world.entries.values()) {
    if (!unheldEntryMatches(entry, op)) continue;

    const text = cachedKeyText(op, entry);

    if (Option.isSome(text) && !unheld.has(text.value)) {
      unheld.set(text.value, cachedRowOf(op, entry));
    }
  }

  byOp.set(op, unheld);

  return unheld;
};

const addUnheldEntriesForOp = (
  world: World,
  operation: string,
  op: Operation,
  rows: Map<string, Map<string, ReadRow>>,
) => {
  const unheld = unheldRowsForOp(world, op);

  if (unheld.size === 0) return;

  const existing = rows.get(operation);

  if (existing === undefined) {
    rows.set(operation, new Map(unheld));

    return;
  }

  for (const [text, row] of unheld) {
    if (!existing.has(text)) existing.set(text, row);
  }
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

const putScopedEntry = (
  world: World,
  compiled: Compiled,
  prefix: string,
  scopeAddress: Address,
  rows: Map<string, Map<string, ReadRow>>,
  holder: Holder,
  entryKey: string,
) => {
  if (
    !holder.operation.startsWith(prefix) ||
    !Option.exists(holder.subject, (at) => withinAddress(scopeAddress, at))
  )
    return;

  const entry = world.entries.get(entryKey);
  const op = compiled.operations.get(holder.operation);

  if (entry !== undefined && op !== undefined)
    putRow(rows, holder.operation.slice(prefix.length), op, entry, true);
};

/**
 * The read rows held within one fragment instance scope, keyed by unprefixed operation name.
 */
export const readRowsForScope = (
  world: World,
  machines: Machines,
  incarnation: Incarnation,
  prefix: string,
  scopeAddress: Address,
) => {
  const rows = new Map<string, Map<string, ReadRow>>();
  const compiled = machines.get(incarnation.actor.machine);

  if (compiled === undefined) return rows;

  for (const { holder, value } of world.slots.get(incarnation.id)?.values() ?? [])
    putScopedEntry(world, compiled, prefix, scopeAddress, rows, holder, value.entry);

  for (const { holder, value } of world.placements.get(incarnation.id)?.values() ?? []) {
    if (Placement.$is("Placed")(value))
      putScopedEntry(world, compiled, prefix, scopeAddress, rows, holder, value.entry);
  }

  return rows;
};

const readersByMachines = new WeakMap<Machines, ReadonlyMap<string, ReadonlySet<string>>>();

const contractReaders = (machines: Machines) => {
  const cached = readersByMachines.get(machines);

  if (cached !== undefined) return cached;

  const byContract = new Map<string, Set<string>>();

  for (const [id, compiled] of machines)
    for (const op of compiled.operations.values()) {
      if (!Operation.$is("Read")(op)) continue;

      let set = byContract.get(op.contract);

      if (set === undefined) {
        set = new Set();
        byContract.set(op.contract, set);
      }

      set.add(id);
    }

  readersByMachines.set(machines, byContract);

  return byContract;
};

/**
 * Adds every live actor whose slots/placements (`touchedLives`) or read-entry contracts
 * (`touchedContracts`) changed during a step into `into`.
 */
export const addTouchedReaders = (
  world: World,
  machines: Machines,
  touchedLives: ReadonlySet<IncarnationId>,
  touchedContracts: ReadonlySet<string>,
  into: Set<string>,
) => {
  if (touchedLives.size === 0 && touchedContracts.size === 0) return;

  const readers = contractReaders(machines);
  const readingMachines = new Set<string>();

  for (const contract of touchedContracts)
    for (const machineId of readers.get(contract) ?? []) readingMachines.add(machineId);

  for (const [key, incarnation] of world.incarnations)
    if (touchedLives.has(incarnation.id) || readingMachines.has(incarnation.actor.machine))
      into.add(key);
};
