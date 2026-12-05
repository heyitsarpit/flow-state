import { Brand, Option, Result, Schema } from "effect";
import {
  InternalsId,
  type Compiled,
  type ContextSlot,
  Operation,
  savesPosition,
  Source,
  type Values,
} from "./compiled.ts";
import { actorNamed, namedOf, namesOf, providerOf } from "./record-names.ts";
import { parseOwner } from "./record-key.ts";
import { type Position, type ScheduleMap, strictly } from "./record-shape.ts";
import { declaredIn } from "./schedule-plan.ts";
import { readSelected, type Selected } from "./slots.ts";
import { create } from "./tree.ts";
import { Fate } from "./fate.ts";
import { type ActivationId, type ActorId, type ActorRecord, actorKey } from "./world.ts";
import type { BookmarkLeaf } from "./stream-world.ts";
import {
  type Address,
  type AddressKey,
  addressKey,
  addressOf,
  type Instance,
} from "./instances.ts";

type Slot = Position["slots"][string];

// A reference map's resolution: what reads, and the names of the leaves it dropped.
type Resolved<A> = { readonly value: A; readonly dropped: ReadonlyArray<string> };

// The saved memory fields the machine reads, without the fields its name holds; a field the machine
// no longer declares is dropped, and one that does not read resets the position.
const memoryOf = (compiled: Compiled, memory: Position["memory"]) => {
  const fields = new Map(compiled[InternalsId].fields.map((f) => [f.name, f]));
  // FLOW_STATE_ALLOW_UNKNOWN: each field holds its own Schema's type, typed at the definition.
  const read: Record<string, unknown> = {};
  const dropped: Array<string> = [];

  for (const [name, json] of Object.entries(memory)) {
    const field = fields.get(name);

    if (field === undefined) dropped.push(`memory.${name}`);
    else if (!Source.$is("Input")(field.source)) {
      const value = field.walk.decode(json);

      if (Result.isFailure(value))
        return Result.fail(Fate.Reset({ why: "Memory", detail: `memory.${name}` }));
      read[name] = value.success;
    }
  }

  return Result.succeed<Resolved<Values>>({ value: read, dropped });
};

// A saved instance's slot, through the slots of its read host: none for an address the machine no
// longer declares, or a copy's key where the slot places one instance (or the reverse).
const slotAt = (compiled: Compiled, read: ReadonlyMap<AddressKey, Instance>, segments: Address) => {
  const host = segments.slice(0, -1);
  const last = segments.at(-1);

  const scope =
    host.length === 0
      ? Option.some(compiled)
      : Option.map(Option.fromUndefinedOr(read.get(addressKey(host))), (h) => h.slot.fragment);

  return Option.flatMap(scope, (c) =>
    Option.filter(
      Option.fromUndefinedOr(c.slots.find((s) => s.name === last?.slot)),
      (slot) => Option.isSome(slot.each) === Option.isSome(last?.key ?? Option.none()),
    ),
  );
};

// A saved instance's memory by its fragment's fields: none when a field is undeclared or does not
// read.
const savedMemoryOf = (fragment: Compiled, saved: Readonly<Record<string, Schema.Json>>) => {
  const fields = new Map(fragment[InternalsId].fields.map((f) => [f.name, f]));

  const decoded = Object.entries(saved).map(([name, json]) =>
    Option.flatMap(Option.fromUndefinedOr(fields.get(name)), (f) =>
      Option.map(Result.getSuccess(f.walk.decode(json)), (value) => [name, value] as const),
    ),
  );

  return Option.map(Option.all(decoded), (entries) => ({
    ...create(fragment, {}),
    ...Object.fromEntries(entries),
  }));
};

const SavedBookmarkLeafSchema = Schema.Struct({
  at: Schema.optionalKey(Schema.Json),
  filled: Schema.optionalKey(Schema.Boolean),
  last: Schema.optionalKey(Schema.Struct({ value: Schema.Json, at: Schema.Finite })),
  resetPending: Schema.optionalKey(Schema.Boolean),
  dropAt: Schema.optionalKey(Schema.Finite),
  heard: Schema.optionalKey(Schema.Boolean),
});

const decodeSavedBookmarks = strictly(SavedBookmarkLeafSchema);

type SavedBookmarkFields = Schema.Schema.Type<typeof SavedBookmarkLeafSchema>;

// FLOW_STATE_ALLOW_UNKNOWN: decoded cursor value typed by contract position Schema.
type DecodedAtOption = Option.Option<unknown>;

const decodeBookmarkAt = (
  op: Extract<Operation, { readonly _tag: "Stream" }>,
  parsed: SavedBookmarkFields,
) => {
  if (parsed.at === undefined) return Result.succeed<DecodedAtOption>(Option.none());

  if (op.delivers !== "every" || Option.isNone(op.positionCodec)) return Result.fail("corrupt");

  const atRes = op.positionCodec.value.decode.run(parsed.at);

  return Result.isFailure(atRes)
    ? Result.fail("corrupt")
    : Result.succeed<DecodedAtOption>(Option.some(atRes.success));
};

type DecodedLastBookmark = {
  // FLOW_STATE_ALLOW_UNKNOWN: decoded last value typed by contract output Schema.
  readonly value: unknown;
  readonly at: number;
};

const decodeBookmarkLast = (
  op: Extract<Operation, { readonly _tag: "Stream" }>,
  parsed: SavedBookmarkFields,
) => {
  if (parsed.last === undefined) return Result.succeed(Option.none<DecodedLastBookmark>());

  const lastRes = op.outputCodec.decode.run(parsed.last.value);

  return Result.isFailure(lastRes)
    ? Result.fail("corrupt")
    : Result.succeed(
        Option.some<DecodedLastBookmark>({ value: lastRes.success, at: parsed.last.at }),
      );
};

const decodeBookmarkLeafFields = (
  op: Extract<Operation, { readonly _tag: "Stream" }>,
  parsed: SavedBookmarkFields,
) => {
  const atRes = decodeBookmarkAt(op, parsed);
  const lastRes = Result.isSuccess(atRes) ? decodeBookmarkLast(op, parsed) : Result.fail("corrupt");

  if (Result.isFailure(atRes) || Result.isFailure(lastRes))
    return Result.fail<BookmarkLeaf>({
      at: Option.none(),
      filled: false,
      last: Option.none(),
      resetPending: op.delivers === "every",
      dropAt: op.delivers === "latest" ? Option.fromUndefinedOr(parsed.dropAt) : Option.none(),
      heard: false,
    });

  return Result.succeed<BookmarkLeaf>({
    at: atRes.success,
    filled: parsed.filled ?? false,
    last: lastRes.success,
    resetPending: op.delivers === "every" ? (parsed.resetPending ?? false) : false,
    dropAt: Option.fromUndefinedOr(parsed.dropAt),
    heard: parsed.heard ?? false,
  });
};

const isNonEmptyBookmark = (leaf: BookmarkLeaf) =>
  Option.isSome(leaf.at) ||
  leaf.filled ||
  Option.isSome(leaf.last) ||
  leaf.resetPending ||
  Option.isSome(leaf.dropAt) ||
  leaf.heard;

const decodeOperationBookmarks = (
  op: Extract<Operation, { readonly _tag: "Stream" }>,
  // FLOW_STATE_ALLOW_UNKNOWN: raw JSON bookmark entries validated against SavedBookmarkLeafSchema.
  byKey: Readonly<Record<string, unknown>>,
  pathPrefix: string,
  corruptBookmarks: Array<string>,
) => {
  const opMap = new Map<string, BookmarkLeaf>();

  for (const [keyText, rawLeaf] of Object.entries(byKey)) {
    const leafRes = decodeSavedBookmarks(rawLeaf);

    if (Result.isFailure(leafRes)) {
      corruptBookmarks.push(`${pathPrefix}.${keyText}`);
      opMap.set(keyText, {
        at: Option.none(),
        filled: false,
        last: Option.none(),
        resetPending: op.delivers === "every",
        dropAt: Option.none(),
        heard: false,
      });
      continue;
    }

    const leaf = decodeBookmarkLeafFields(op, leafRes.success);

    if (Result.isFailure(leaf)) {
      corruptBookmarks.push(`${pathPrefix}.${keyText}`);
      opMap.set(keyText, leaf.failure);
    } else if (isNonEmptyBookmark(leaf.success)) opMap.set(keyText, leaf.success);
  }

  return opMap;
};

const bookmarksOf = (compiled: Compiled, raw: Position["bookmarks"], prefix: string) => {
  const writable = new Map<string, Map<string, BookmarkLeaf>>();
  const dropped: Array<string> = [];
  const corruptBookmarks: Array<string> = [];

  if (raw === undefined) return { value: writable, dropped, corruptBookmarks };

  for (const [opName, byKey] of Object.entries(raw)) {
    const op = compiled.operations.get(opName);

    if (op === undefined || !savesPosition(op)) {
      dropped.push(`${prefix}.${opName}`);
      continue;
    }

    const opMap = decodeOperationBookmarks(op, byKey, `${prefix}.${opName}`, corruptBookmarks);

    if (opMap.size > 0) writable.set(opName, opMap);
  }

  return { value: writable, dropped, corruptBookmarks };
};

// The saved fragment instances the machine still declares, each read against its slot, hosts
// before their children: an instance whose address, host or memory does not read is dropped with
// its descendants; a subroutine keeps its saved state if it still has it. Ids are minted at the
// start.
const instancesOf = (compiled: Compiled, saved: Position["instances"]) => {
  const read = new Map<AddressKey, Instance>();
  const schedules = new Map<string, ScheduleMap>();
  const dropped: Array<string> = [];
  const missing: Array<string> = [];
  const corruptBookmarks: Array<string> = [];

  const depthOf = (address: Option.Option<Address>) =>
    Option.getOrElse(
      Option.map(address, (a) => a.length),
      () => 0,
    );

  const ordered = Object.entries(saved)
    .map(([text, body]) => ({ text, body, address: addressOf(text) }))
    .toSorted((a, b) => depthOf(a.address) - depthOf(b.address));

  for (const { text, body, address } of ordered) {
    const slotted = Option.flatMap(address, (segments) =>
      Option.map(slotAt(compiled, read, segments), (slot) => ({ slot, segments })),
    );

    const lacking = Option.match(slotted, {
      onNone: () => [],
      onSome: ({ slot }) =>
        slot.fragment[InternalsId].fields.flatMap((f) =>
          Source.$is("Input")(f.source) && !(f.name in body.memory) ? [f.name] : [],
        ),
    });

    if (lacking.length > 0) {
      missing.push(`${text} lacks ${lacking.join(", ")}`);
      continue;
    }

    const saved = Option.flatMap(slotted, ({ slot }) => savedMemoryOf(slot.fragment, body.memory));

    if (Option.isNone(slotted) || Option.isNone(saved)) {
      dropped.push(`instances.${text}`);
      continue;
    }

    const { slot, segments } = slotted.value;
    const memory = saved.value;

    const leaf =
      body.state !== undefined && slot.fragment.states.get(body.state)?.children.length === 0;

    const state = leaf ? body.state : slot.fragment.initial;
    const declared = new Set(declaredIn(slot.fragment, state).map((d) => d.name));

    schedules.set(
      addressKey(segments),
      Object.fromEntries(Object.entries(body.schedules).filter(([name]) => declared.has(name))),
    );

    const bm = bookmarksOf(slot.fragment, body.bookmarks, `instances.${text}.bookmarks`);
    dropped.push(...bm.dropped);
    corruptBookmarks.push(...bm.corruptBookmarks);

    read.set(addressKey(segments), {
      id: UNREAD,
      address: segments,
      at: addressKey(segments),
      slot,
      place: Option.none(),
      reset: Option.fromUndefinedOr(body.reset),
      status: body.status,
      memory,
      state,
      activations: [],
      history: new Map(),
      schedules: new Map(),
      bookmarks: bm.value,
    });
  }

  return { value: read, schedules, dropped, missing, corruptBookmarks };
};

// The id a read instance holds until its start mints one.
const UNREAD = Brand.nominal<ActivationId>()(0);

// The saved schedules under the states the machine declares, each by a name its state declares.
const schedulesOf = (compiled: Compiled, schedules: Position["schedules"]) => {
  const kept: Record<string, Position["schedules"][string]> = {};
  const dropped: Array<string> = [];

  for (const [path, byName] of Object.entries(schedules)) {
    const declared = new Set((compiled.states.get(path)?.schedules ?? []).map((s) => s.name));
    const names = Object.entries(byName);

    if (!compiled.states.has(path)) dropped.push(`schedules.${path}`);
    else {
      dropped.push(
        ...names.filter(([name]) => !declared.has(name)).map(([n]) => `schedules.${path}.${n}`),
      );
      const read = names.filter(([name]) => declared.has(name));

      if (read.length > 0) kept[path] = Object.fromEntries(read);
    }
  }

  return { value: kept, dropped };
};

// A saved selection read by its slot's Schema, or none saved.
const selectionOf = (declared: ContextSlot, entry: Slot) =>
  Option.match(Option.fromUndefinedOr(entry.seen), {
    onNone: () => Result.succeed(Option.none<Selected>()),
    onSome: (s) => Result.map(readSelected(declared.walk, s.value), Option.some),
  });

// A saved provider read by its slot's provider machine's name codec, or none saved.
type Slots = {
  readonly context: Map<string, ActorId>;
  readonly seen: Map<string, Selected>;
  readonly own: Map<number, Option.Option<Selected>>;
};

// One slot's reactions' saved baselines, each by its reaction's event; one the machine no longer
// declares, or that does not read, is dropped.
const baselinesOf = (
  compiled: Compiled,
  slot: string,
  declared: ContextSlot,
  entry: Slot,
  into: Slots,
) =>
  Object.entries(entry.baselines).flatMap(([event, baseline]) => {
    const at = compiled[InternalsId].reactions.findIndex(
      (r) => r.slot === slot && r.event.event === event,
    );

    const read = Option.match(Option.fromUndefinedOr(baseline.value), {
      onNone: () => Result.succeed(Option.none<Selected>()),
      onSome: (value) => Result.map(readSelected(declared.walk, value), Option.some),
    });

    if (at < 0 || Result.isFailure(read)) return [`slots.${slot}.baselines.${event}`];

    into.own.set(at, read.success);

    return [];
  });

// The saved slots the machine declares, each whole or dropped whole when its provider or its
// selection does not read.
const slotsOf = (
  machines: ReadonlyMap<string, Compiled>,
  lazy: ReadonlySet<string>,
  compiled: Compiled,
  slots: Position["slots"],
) => {
  const into: Slots = { context: new Map(), seen: new Map(), own: new Map() };

  const dropped = Object.entries(slots).flatMap(([slot, entry]) => {
    const declared = compiled.context.get(slot);

    if (declared === undefined) return [`slots.${slot}`];

    const provider = providerOf(machines, lazy, declared, entry);
    const selection = selectionOf(declared, entry);

    if (Result.isFailure(provider) || Result.isFailure(selection)) return [`slots.${slot}`];

    if (Option.isSome(provider.success)) into.context.set(slot, provider.success.value);

    if (Option.isSome(selection.success)) into.seen.set(slot, selection.success.value);

    return baselinesOf(compiled, slot, declared, entry, into);
  });

  return { value: into, dropped };
};

// One provider's saved wiring, each slot read by the provider machine's slot and its provider's
// name codec.
const wiringOf = (
  machines: ReadonlyMap<string, Compiled>,
  lazy: ReadonlySet<string>,
  owned: string,
  owner: ActorId,
  wired: Position["graph"][string],
) => {
  const declaring = machines.get(owner.machine);
  const bound = new Map<string, ActorId>();

  const dropped = Object.entries(wired).flatMap(([slot, p]) => {
    const read = Option.filter(
      namedOf(machines, lazy, p.machine, p.name),
      () => declaring?.context.get(slot)?.provider === p.machine,
    );

    if (Option.isNone(read)) return [`graph.${owned}.${slot}`];

    bound.set(slot, read.value.actor);

    return [];
  });

  return { bound, dropped };
};

// The saved wiring of providers that keep no record of their own, each owner read as an identity.
const graphOf = (
  machines: ReadonlyMap<string, Compiled>,
  lazy: ReadonlySet<string>,
  graph: Position["graph"],
) => {
  const read = new Map<string, ReadonlyMap<string, ActorId>>();

  const dropped = Object.entries(graph).flatMap(([owned, wired]) => {
    const owner = Option.filter(
      Option.flatMap(parseOwner(owned), (o) => actorNamed(machines, o.machine, o.name)),
      (a) => actorKey(a.actor) === owned,
    );

    // The writer saves no wiring of a provider that keeps its own record.
    if (Option.isNone(owner) || machines.get(owner.value.actor.machine)?.persist === true)
      return [`graph.${owned}`];

    const wiring = wiringOf(machines, lazy, owned, owner.value.actor, wired);
    read.set(owned, wiring.bound);

    return wiring.dropped;
  });

  return { value: read, dropped };
};

/**
 * A position read against its machine through the reference table: Live, with the leaves it
 * dropped (a name the machine lacks or one that does not read), or Reset by a state the machine
 * lacks or a memory field that does not read. A memory field the name holds is not read: the name
 * gives it. Instances no machine declares yet are dropped.
 */
export const resolvePosition = (
  machines: ReadonlyMap<string, Compiled>,
  compiled: Compiled,
  actor: ActorId,
  input: Values,
  body: Position,
  lazy: ReadonlySet<string>,
) =>
  Option.match(namesOf(compiled).state(body.state), {
    onNone: () => Result.fail(Fate.Reset({ why: "State", detail: `state ${body.state}` })),
    onSome: (state) =>
      Result.map(memoryOf(compiled, body.memory), (memory) => {
        const schedules = schedulesOf(compiled, body.schedules);
        const slots = slotsOf(machines, lazy, compiled, body.slots);
        const graph = graphOf(machines, lazy, body.graph);
        const instances = instancesOf(compiled, body.instances);
        const rootBookmarks = bookmarksOf(compiled, body.bookmarks, "bookmarks");

        const record: ActorRecord = {
          actor,
          state,
          memory: { ...create(compiled, input), ...memory.value },
          instances: instances.value,
          instanceSchedules: instances.schedules,
          schedules: schedules.value,
          bookmarks: rootBookmarks.value,
          context: slots.value.context,
          seen: slots.value.seen,
          baselines: compiled[InternalsId].reactions.map(
            (r, at) =>
              slots.value.own.get(at) ?? Option.fromUndefinedOr(slots.value.seen.get(r.slot)),
          ),
          graph: graph.value,
        };

        return {
          record,
          dropped: [
            ...memory.dropped,
            ...schedules.dropped,
            ...slots.dropped,
            ...graph.dropped,
            ...instances.dropped,
            ...rootBookmarks.dropped,
          ],
          corruptBookmarks: [...rootBookmarks.corruptBookmarks, ...instances.corruptBookmarks],
          missing: instances.missing,
        };
      }),
  });
