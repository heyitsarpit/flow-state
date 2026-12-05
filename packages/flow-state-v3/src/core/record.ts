import { Option, Predicate, Result, type Schema } from "effect";
import { decodeCanonical, encodeCanonical, reasonOf } from "./codec.ts";
import {
  InternalsId,
  type Compiled,
  Operation,
  Source,
  savesPosition,
  type Values,
} from "./compiled.ts";
import { LOCAL_PREFIX } from "./identity.ts";
import { parseOwner } from "./record-key.ts";
import { FORMAT, type ScheduleMap } from "./record-shape.ts";
import { stampOf } from "./stamp.ts";
import { sameForm, type Selected } from "./slots.ts";
import type { ActorId, ActorRecord } from "./world.ts";
import type { BookmarkLeaf, BookmarkMap } from "./stream-world.ts";
import type { Instance } from "./instances.ts";

/**
 * A record's canonical text in its envelope, stamped with the definition that wrote it, or why it
 * has none.
 */
export const textOf = (body: Values, shape: Option.Option<string>) =>
  Result.mapError(
    encodeCanonical(
      Option.match(shape, {
        onNone: () => ({ body, format: FORMAT }),
        onSome: (stamp) => ({ body, format: FORMAT, shape: stamp }),
      }),
    ),
    reasonOf,
  );

const isLocal = (actor: ActorId) => actor.name.startsWith(LOCAL_PREFIX);

// A memory's fields as canonical text, each kept by its value, without the fields its name holds
// (a fragment's input fields are its own memory, and saved).
const memoryText = (compiled: Compiled, memory: Values, named = true) =>
  Result.map(
    Result.all(
      compiled[InternalsId].fields
        .filter((f) => !(named && Source.$is("Input")(f.source)) && Object.hasOwn(memory, f.name))
        .map((f) =>
          Result.mapBoth(f.walk.text(memory[f.name]), {
            onFailure: (why) => why.replace(" at $", ` at $.body.memory.${f.name}`),
            onSuccess: (text) => [f.name, text] as const,
          }),
        ),
    ),
    (fields) => Object.fromEntries(fields),
  );

// A saved baseline of a reaction: its value, none with no `value`.
const savedOf = (baseline: Option.Option<Selected>) =>
  Option.match(baseline, { onNone: () => ({}), onSome: (b) => ({ value: b.text }) });

// Each slot's entry: its provider (never a local actor, which saves nothing), its last selection,
// and the baselines of its reactions that differ from that selection, by event.
const slotsOf = (compiled: Compiled, record: ActorRecord) => {
  const baselines = new Map<string, Record<string, ReturnType<typeof savedOf>>>();

  for (const [at, reaction] of compiled[InternalsId].reactions.entries()) {
    const baseline = record.baselines[at] ?? Option.none();

    if (!sameForm(baseline, Option.fromUndefinedOr(record.seen.get(reaction.slot))))
      baselines.set(reaction.slot, {
        ...baselines.get(reaction.slot),
        [reaction.event.event]: savedOf(baseline),
      });
  }

  const bound = [...record.context].filter(([, p]) => !isLocal(p));

  const slots = new Set([
    ...bound.map(([slot]) => slot),
    ...record.seen.keys(),
    ...baselines.keys(),
  ]);

  const provider = new Map(bound);

  return Object.fromEntries(
    [...slots].map((slot) => {
      const p = provider.get(slot);
      const seen = record.seen.get(slot);

      return [
        slot,
        {
          ...Option.match(Option.fromUndefinedOr(p), {
            onNone: () => ({}),
            onSome: (bound) => ({ provider: { machine: bound.machine, name: bound.name } }),
          }),
          ...Option.match(Option.fromUndefinedOr(seen), {
            onNone: () => ({}),
            onSome: (selected) => ({ seen: { value: selected.text } }),
          }),
          baselines: baselines.get(slot) ?? {},
        },
      ] as const;
    }),
  );
};

// The wiring of the providers up the graph that keep no record of their own: a persisted provider's
// record holds its own, and a local actor saves nothing.
const graphOf = (machines: ReadonlyMap<string, Compiled>, record: ActorRecord) =>
  Object.fromEntries(
    [...record.graph].flatMap(([owner, wired]) => {
      const provider = Option.getOrUndefined(parseOwner(owner));
      const providers = [...wired].filter(([, p]) => !isLocal(p));

      return provider === undefined ||
        isLocal(provider) ||
        machines.get(provider.machine)?.persist === true ||
        providers.length === 0
        ? []
        : [
            [
              owner,
              Object.fromEntries(
                providers.map(([slot, p]) => [slot, { machine: p.machine, name: p.name }]),
              ),
            ] as const,
          ];
    }),
  );

const toJsonLeaf = (
  // FLOW_STATE_ALLOW_UNKNOWN: bookmark encode codecs erase specific output/position types behind Slot.
  encode: (value: unknown) => Result.Result<unknown, unknown>,
  // FLOW_STATE_ALLOW_UNKNOWN: runtime bookmark value checked via Schema encode and canonical JSON walk.
  value: unknown,
) =>
  Result.flatMap(encode(value), (raw) =>
    Result.flatMap(encodeCanonical(raw), (text) => decodeCanonical(text)),
  );

const encodeAtBookmark = (
  op: Extract<Operation, { readonly _tag: "Stream" }>,
  leaf: BookmarkLeaf,
  leafPath: string,
  omitted: Array<string>,
) => {
  if (Option.isNone(leaf.at)) return Option.none<Schema.Json>();

  if (
    op.delivers !== "every" ||
    Option.isNone(op.positionCodec) ||
    (Predicate.isNumber(leaf.at.value) && !Number.isFinite(leaf.at.value))
  ) {
    omitted.push(`${leafPath}.at`);

    return Option.none<Schema.Json>();
  }

  const atRes = toJsonLeaf(op.positionCodec.value.encode.run, leaf.at.value);

  if (Result.isFailure(atRes)) {
    omitted.push(`${leafPath}.at`);

    return Option.none<Schema.Json>();
  }

  return Option.some(atRes.success);
};

const encodeLastBookmark = (
  op: Extract<Operation, { readonly _tag: "Stream" }>,
  leaf: BookmarkLeaf,
  leafPath: string,
  omitted: Array<string>,
) => {
  if (Option.isNone(leaf.last)) return Option.none<Schema.Json>();

  const valRes = toJsonLeaf(op.outputCodec.encode.run, leaf.last.value.value);
  const atValid = Number.isFinite(leaf.last.value.at);

  if (Result.isFailure(valRes) || !atValid) {
    omitted.push(`${leafPath}.last`);

    return Option.none<Schema.Json>();
  }

  return Option.some<Schema.Json>({ value: valRes.success, at: leaf.last.value.at });
};

const encodeBookmarkLeaf = (
  op: Extract<Operation, { readonly _tag: "Stream" }>,
  leaf: BookmarkLeaf,
  leafPath: string,
  omitted: Array<string>,
) => {
  const encoded: Record<string, Schema.Json> = {};
  const atJson = encodeAtBookmark(op, leaf, leafPath, omitted);

  if (Option.isSome(atJson)) encoded["at"] = atJson.value;

  const lastJson = encodeLastBookmark(op, leaf, leafPath, omitted);

  if (Option.isSome(lastJson)) encoded["last"] = lastJson.value;

  if (leaf.resetPending && op.delivers === "every") encoded["resetPending"] = true;

  Option.map(Option.filter(leaf.dropAt, Number.isFinite), (at) => {
    encoded["dropAt"] = at;
  });

  if (leaf.heard) encoded["heard"] = true;

  if (op.delivers === "every" && (leaf.filled || Object.keys(encoded).length > 0))
    encoded["filled"] = leaf.filled;
  else if (leaf.filled) encoded["filled"] = true;

  return encoded;
};

const encodeBookmarks = (
  compiled: Compiled,
  bookmarks: BookmarkMap,
  prefix: string,
  omitted: Array<string>,
) => {
  const byOp: Record<string, Readonly<Record<string, Schema.Json>>> = {};

  for (const [opName, leaves] of bookmarks) {
    const op = compiled.operations.get(opName);

    if (op === undefined || !savesPosition(op)) continue;

    const byKey: Record<string, Schema.Json> = {};

    for (const [keyText, leaf] of leaves) {
      const encoded = encodeBookmarkLeaf(op, leaf, `${prefix}${opName}.${keyText}`, omitted);

      if (Object.keys(encoded).length > 0) byKey[keyText] = encoded;
    }

    if (Object.keys(byKey).length > 0) byOp[opName] = byKey;
  }

  return byOp;
};

// One instance's saved fields: its status, its reset value's text when it has one, its memory, its
// schedules, a subroutine's state, and its bookmarks when non-empty.
const savedFields = (
  instance: Instance,
  memory: Values,
  schedules: ScheduleMap,
  omitted: Array<string>,
) => {
  const bookmarks = encodeBookmarks(
    instance.slot.fragment,
    instance.bookmarks,
    `instances.${instance.at}.bookmarks.`,
    omitted,
  );

  // FLOW_STATE_ALLOW_UNKNOWN: heterogeneous JSON field entries assembled dynamically per instance.
  const entries: Array<readonly [string, unknown]> = [["status", instance.status]];

  if (Option.isSome(instance.reset)) entries.push(["reset", instance.reset.value]);
  entries.push(["memory", memory], ["schedules", schedules]);

  if (instance.slot.subroutine) entries.push(["state", instance.state]);

  if (Object.keys(bookmarks).length > 0) entries.push(["bookmarks", bookmarks]);

  return entries;
};

// Each instance as its position saves it, by its address text: its status, its reset value's
// text, its memory by its fragment's fields, its schedules and a subroutine's state.
const instancesText = (record: ActorRecord, omitted: Array<string>) =>
  Result.map(
    Result.all(
      [...record.instances.values()].map((instance) =>
        Result.map(
          memoryText(instance.slot.fragment, instance.memory, false),
          (memory) =>
            [
              instance.at,
              Object.fromEntries(
                savedFields(
                  instance,
                  memory,
                  record.instanceSchedules.get(instance.at) ?? {},
                  omitted,
                ),
              ),
            ] as const,
        ),
      ),
    ),
    (entries) => Object.fromEntries(entries),
  );

/**
 * Encodes a position record alongside the paths of any bookmark fields omitted because their
 * runtime values had no canonical JSON encoding.
 */
export const encodePositionWithReport = (
  machines: ReadonlyMap<string, Compiled>,
  compiled: Compiled,
  record: ActorRecord,
  shape: Option.Option<string> = Option.some(stampOf(compiled)),
) => {
  const omitted: Array<string> = [];

  return Result.flatMap(
    Result.all([memoryText(compiled, record.memory), instancesText(record, omitted)]),
    ([memory, instances]) => {
      const bookmarks = encodeBookmarks(compiled, record.bookmarks, "bookmarks.", omitted);

      const base = {
        state: record.state,
        memory,
        schedules: record.schedules,
        slots: slotsOf(compiled, record),
        graph: graphOf(machines, record),
        instances,
      };

      const body = Object.keys(bookmarks).length > 0 ? { ...base, bookmarks } : base;

      return Result.map(textOf(body, shape), (text) => ({
        text,
        omittedBookmarks: omitted,
      }));
    },
  );
};

/**
 * A position as its record's canonical text: its state, its memory without the fields its name
 * holds, its schedules, one entry per slot, the wiring of providers that keep no record of their
 * own, its fragment instances, and non-empty stream bookmarks, stamped with its definition (or
 * the given stamp, as the boot compares a stored text); or why it cannot encode.
 */
export const encodePosition = (
  machines: ReadonlyMap<string, Compiled>,
  compiled: Compiled,
  record: ActorRecord,
  shape: Option.Option<string> = Option.some(stampOf(compiled)),
) => Result.map(encodePositionWithReport(machines, compiled, record, shape), (r) => r.text);
