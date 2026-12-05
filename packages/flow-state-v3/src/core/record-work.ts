import { savedClaimOf } from "./entity-record.ts";
import { Option, Predicate, Result, type Schema } from "effect";
import { Canonical, toCanonicalJson, writeCanonical } from "./codec.ts";
import type { Compiled, Operation, Values } from "./compiled.ts";
import { Delivery, Origin, type Owed, toIdentity } from "./ledger.ts";
import { keyTextOfLane } from "./record-key.ts";
import { laneJson, lanesOf, rowsOf } from "./record-work-body.ts";
import { textOf } from "./record.ts";
import { stampOf } from "./stamp.ts";
import { encodedBy, Lane as LaneCodec, Row } from "./record-shape.ts";
import {
  type ActorId,
  type Carried,
  type Displaced,
  type Lane,
  type LaneId,
  laneOperation,
  Phase,
  type Queued,
  subjectOf,
} from "./world.ts";
import { subjectKeyOf } from "./instances.ts";

type Json = Schema.Json;

// A part of a work body as it is written: JSON, an input's encoded form, which is JSON, or a part's
// canonical text written once.
export type Part = Json | Values | Canonical;

// A part as its canonical text, copied by the writer; a part with no canonical form stays as it is,
// so the record's own write reports it.
const written = (part: Part) =>
  Result.match(writeCanonical(part), {
    onFailure: () => part,
    onSuccess: (text) => new Canonical({ text }),
  });

export type LaneJson = {
  readonly head: Option.Option<Part>;
  readonly queue: ReadonlyArray<Part>;
  readonly displaced: ReadonlyArray<Part>;
};

/**
 * What an identity's work record is written from: its lanes, the displaced Attempts it owes, the
 * rows owed to it in order, and the parts it carries.
 */
export type WorkParts = {
  readonly actor: ActorId;
  readonly lanes: ReadonlyArray<readonly [LaneId, Lane]>;
  readonly displaced: ReadonlyArray<Displaced>;
  readonly rows: ReadonlyArray<Owed>;
  readonly carried: Carried;
};

/**
 * Whether a row is a decline of a commit whose input has no encoded form: no Attempt, NotSent
 * Unencodable. Its saved row has no key and no rest.
 */
export const isUnencodableDecline = (row: {
  readonly attempt: Option.Option<string>;
  readonly channel: string;
  readonly reason: string;
}) => Option.isNone(row.attempt) && row.channel === "notSent" && row.reason === "Unencodable";

// An input as its operation's encoded JSON without its key fields.
const restOf = (operation: Operation, input: Values) =>
  Result.map(operation.walk.input.encode(input), (encoded) =>
    Object.fromEntries(Object.entries(encoded).filter(([f]) => !operation.keyFields.includes(f))),
  );

const valueOf = (value: Option.Option<Json>) =>
  Option.match(value, { onNone: () => ({}), onSome: (v) => ({ value: v }) });

const endingOriginOf = (row: Pick<Owed, "channel" | "origin">) =>
  row.channel === "unknown"
    ? Origin.$match(row.origin, {
        Outcome: () => ({ origin: "outcome" as const }),
        Decided: () => ({ origin: "decided" as const }),
        ReadBack: () => ({}),
        Placeholder: () => ({}),
      })
    : {};

// An ending as a row saves it; a value with no canonical form is saved as the ending a crash before
// its save would have restored: its Attempt's unknown Restored.
const endingJson = (row: Pick<Owed, "channel" | "reason" | "origin" | "value">) =>
  Option.match(
    row.value === undefined
      ? Option.some(Option.none<Json>())
      : Option.map(Result.getSuccess(toCanonicalJson(row.value)), Option.some),
    {
      onNone: () => ({ ending: { channel: "unknown", reason: "Restored" }, lost: true }),
      onSome: (value) => ({
        ending: {
          channel: row.channel,
          reason: row.reason,
          ...endingOriginOf(row),
          ...valueOf(value),
        },
        lost: false,
      }),
    },
  );

export type Entry = {
  readonly subject: string;
  readonly contract: string;
  readonly keyText: string;
  readonly lane: LaneJson;
};

// Each queued input's saved rest and its written form, by its operation. A Queued is immutable and
// its rest reads only its input, so a lane that moves its queue encodes only the inputs queued
// since its last write.
const queuedSaved = new WeakMap<Operation, WeakMap<Queued, ReturnType<typeof restOf>>>();

const restsWritten = new WeakMap<WeakKey, Part>();

// A queued input's saved rest, kept by the Queued.
const queuedRestOf = (operation: Operation, q: Queued) => {
  const byQueued = byOperation(queuedSaved, operation);
  const known = byQueued.get(q);

  if (known !== undefined) return known;

  const made = restOf(operation, q.input);
  byQueued.set(q, made);

  return made;
};

// A queued rest as it is written, kept by the rest.
const writtenRest = (rest: Part) => {
  if (!Predicate.isObject(rest) || rest instanceof Canonical) return written(rest);

  const known = restsWritten.get(rest);

  if (known !== undefined) return known;

  const made = written(rest);
  restsWritten.set(rest, made);

  return made;
};

// A lane as its work record saves it, with its head's one unknown: the first unknown row owed for
// its Attempt.
const laneEntry = (operation: Operation, lane: Lane, unknown: Option.Option<Owed>) =>
  Result.gen(function* () {
    const text = yield* Result.fromNullishOr(
      Option.getOrUndefined(operation.walk.keyText(lane.head.input)),
      () => "key",
    );

    const rest = yield* Result.mapError(restOf(operation, lane.head.input), () => "input");

    const queue = yield* Result.mapError(
      Result.all(lane.queue.map((q) => queuedRestOf(operation, q))),
      () => "input",
    );

    const head = {
      attempt: lane.head.id,
      rest,
      retryCount: lane.head.retryCount + (Phase.$is("Recapturing")(lane.head.phase) ? 1 : 0),
      hold: Phase.$is("Held")(lane.head.phase) ? "Held" : "Out",
      claims: lane.head.claims.map(savedClaimOf),
      ...Option.match(unknown, {
        onNone: () => ({}),
        onSome: (u) => ({
          unknown: { ending: endingJson(u).ending, kept: Delivery.$is("Kept")(u.delivery) },
        }),
      }),
    };

    // A domain write waiting on a record was never sent: it is saved as the first queued commit.
    const waiting = Phase.$is("WaitRecord")(lane.head.phase);

    return {
      subject: subjectKeyOf(lane.head.owner),
      contract: operation.contract,
      keyText: text,
      lane: waiting
        ? { head: Option.none(), queue: [rest, ...queue], displaced: [] }
        : { head: Option.some(head), queue, displaced: [] },
    } satisfies Entry;
  });

// Each Attempt's first unknown row, in the rows' order.
const firstUnknowns = (rows: ReadonlyArray<Owed>) => {
  const first = new Map<string, Owed>();

  for (const row of rows)
    if (Option.isSome(row.attempt) && row.channel === "unknown" && !first.has(row.attempt.value))
      first.set(row.attempt.value, row);

  return first;
};

// A displaced Attempt as its lane's work entry saves it, with its rest.
const displacedEntry = (operation: Operation, d: Displaced) =>
  Option.match(
    Option.all({
      text: keyTextOfLane(d.actor, laneOperation(d.operation, subjectOf(d.head.owner)), d.lane),
      rest: Result.getSuccess(restOf(operation, d.head.input)),
    }),
    {
      onNone: () => Result.fail("displaced"),
      onSome: ({ text, rest }) =>
        Result.succeed({
          subject: subjectKeyOf(d.head.owner),
          contract: operation.contract,
          keyText: text,
          lane: { head: Option.none(), queue: [], displaced: [{ attempt: d.head.id, rest }] },
        } satisfies Entry),
    },
  );

// The rows saved apart from the heads: a head's one unknown sits in its slot, and an unknown a later
// row of the same Attempt answers is replaced by it (Records, Lanes and rows).
const savedRows = (rows: ReadonlyArray<Owed>, heads: ReadonlySet<string>) => {
  const last = new Map<string, number>();
  const firstFinal = new Map<string, number>();

  for (const [at, row] of rows.entries())
    if (Option.isSome(row.attempt)) {
      const attempt = row.attempt.value;
      last.set(attempt, at);

      if (row.channel !== "unknown" && !firstFinal.has(attempt)) firstFinal.set(attempt, at);
    }

  return rows.filter((row, at) =>
    Option.match(row.attempt, {
      onNone: () => true,
      onSome: (attempt) =>
        !heads.has(attempt) &&
        (firstFinal.get(attempt) ?? at) >= at &&
        (row.channel !== "unknown" || last.get(attempt) === at),
    }),
  );
};

// What one row saves: its JSON, or nothing when its input has no key (counted lost), with whether
// its value was saved as unknown Restored.
export type RowSaved = { readonly json: Option.Option<Part>; readonly unsaved: boolean };

// Each row's saved form, kept by the row: an owed row is immutable, so a capture encodes only the
// rows owed since the last one, not every row the identity still owes.
const rowsSaved = new WeakMap<Owed, Result.Result<RowSaved, "shape">>();

// A row's saved form, encoded by the row codec.
export const savedRow = (operation: Option.Option<Operation>, row: Owed, kept: boolean) => {
  const known = kept ? rowsSaved.get(row) : undefined;

  if (known !== undefined) return known;

  const made = rowJson(operation, row);

  const saved = Option.match(made.json, {
    onNone: () => Result.succeed(made),
    onSome: (json) =>
      Result.map(encodedBy(Row)(json), (encoded) => ({
        ...made,
        json: Option.some(written(encoded)),
      })),
  });

  if (kept) rowsSaved.set(row, saved);

  return saved;
};

// RETURN_TYPE: a RowSaved, so its JSON branches are one Part option.
const rowJson = (operation: Option.Option<Operation>, row: Owed): RowSaved => {
  const { ending, lost } = endingJson(row);
  const kept = Delivery.$is("Kept")(row.delivery);

  const keyed = Option.flatMap(operation, (op) =>
    Option.flatMap(row.input, (input) =>
      Option.all({
        contract: Option.some(op.contract),
        keyText: op.walk.keyText(input),
        rest: Result.getSuccess(restOf(op, input)),
      }),
    ),
  );

  return Option.match(keyed, {
    // A decline whose input has no encoded form has no key: it is saved without one, and read
    // without one, since it has no lane and its mapper takes no input.
    onNone: () => ({
      json: Option.filter(
        Option.map(operation, (op) => ({
          subject: row.scope,
          contract: op.contract,
          ending,
          kept,
        })),
        () => isUnencodableDecline(row),
      ),
      unsaved: false,
    }),
    onSome: ({ contract, keyText, rest }) => ({
      json: Option.some({
        subject: row.scope,
        contract,
        keyText,
        ...Option.match(row.attempt, { onNone: () => ({}), onSome: (attempt) => ({ attempt }) }),
        rest,
        ending,
        kept,
      }),
      unsaved: lost,
    }),
  });
};

// An entry as a write joins it: its head, queue and displaced parts written once, and its lane
// codec check.
export type Saved = {
  readonly entry: Result.Result<Entry, string>;
  readonly checked: Result.Result<true, string>;
};

const savedOf = (entry: Result.Result<Entry, string>) =>
  ({
    entry: Result.map(entry, (e) => ({
      ...e,
      lane: {
        head: Option.map(e.lane.head, written),
        queue: e.lane.queue.map(writtenRest),
        displaced: e.lane.displaced.map(written),
      },
    })),
    checked: Result.isSuccess(entry)
      ? Result.map(encodedBy(LaneCodec)(laneJson(entry.success.lane)), () => true as const)
      : Result.succeed(true as const),
  }) satisfies Saved;

// Each displaced Attempt's saved entry, by its operation. A Displaced is immutable and its entry
// reads nothing else, so a write encodes only the Attempts displaced since the last one.
const displacedSaved = new WeakMap<Operation, WeakMap<Displaced, Saved>>();

// Each lane's saved entry, by its operation, with the unknown row it was saved with. A Lane is
// immutable and its entry reads only it and its head's unknown, so a write encodes only the lanes
// that moved or whose head's unknown changed since the last one.
const lanesSaved = new WeakMap<
  Operation,
  WeakMap<Lane, { readonly unknown: Option.Option<Owed>; readonly saved: Saved }>
>();

const byOperation = <K extends WeakKey, V>(
  kept: WeakMap<Operation, WeakMap<K, V>>,
  operation: Operation,
) => {
  const known = kept.get(operation);

  if (known !== undefined) return known;

  const made = new WeakMap<K, V>();
  kept.set(operation, made);

  return made;
};

// A displaced Attempt's saved entry, kept unless `kept` is false.
export const displacedOf = (operation: Operation, d: Displaced, kept: boolean) => {
  if (!kept) return savedOf(displacedEntry(operation, d));

  const byDisplaced = byOperation(displacedSaved, operation);
  const known = byDisplaced.get(d);

  if (known !== undefined) return known;

  const made = savedOf(displacedEntry(operation, d));
  byDisplaced.set(d, made);

  return made;
};

/**
 * A lane's kept saved entry, if a write made one: the head's unknown it was made with and the
 * entry; none when no write has written this lane.
 *
 * **When to use**
 *
 * In test tooling, to compare each kept entry with {@link freshLaneOf} the same lane and unknown.
 */
export const keptLaneOf = (operation: Operation, lane: Lane) =>
  Option.fromUndefinedOr(lanesSaved.get(operation)?.get(lane));

/**
 * A lane's saved entry made fresh from the lane and its head's unknown, keeping nothing.
 */
export const freshLaneOf = (operation: Operation, lane: Lane, unknown: Option.Option<Owed>) =>
  savedOf(laneEntry(operation, lane, unknown));

// A lane's saved entry with its head's unknown, kept unless `kept` is false.
const laneOf = (operation: Operation, lane: Lane, unknown: Option.Option<Owed>, kept: boolean) => {
  if (!kept) return savedOf(laneEntry(operation, lane, unknown));

  const byLane = byOperation(lanesSaved, operation);
  const known = byLane.get(lane);

  if (
    known !== undefined &&
    Option.getOrUndefined(known.unknown) === Option.getOrUndefined(unknown)
  )
    return known.saved;

  const saved = savedOf(laneEntry(operation, lane, unknown));
  byLane.set(lane, { unknown, saved });

  return saved;
};

/**
 * An identity's work record as canonical text, or `None` when it holds nothing: each lane at the
 * root subject by its contract and key text, a head's input saved as its rest and its one unknown
 * in its slot, the rows owed to the identity in order, and each carried part written back at its
 * place. Counts the rows saved as unknown Restored because their value has no canonical form, and
 * the rows left out because their input has none.
 */
export const encodeWork = (
  machines: ReadonlyMap<string, Compiled>,
  parts: WorkParts,
  kept = true,
) =>
  Result.gen(function* () {
    const compiled = yield* Result.fromNullishOr(
      machines.get(parts.actor.machine),
      () => "machine",
    );

    const operationOf = (name: string) => Option.fromUndefinedOr(compiled.operations.get(name));
    // An identity's work record holds every row owed to the identity, whatever its delivery.
    const owed = parts.rows.filter(toIdentity);

    const unknowns = firstUnknowns(owed);

    const lanesKept = yield* Result.all(
      parts.lanes.map(([, lane]) =>
        Option.match(operationOf(lane.operation), {
          onNone: () => Result.fail("operation"),
          onSome: (operation) =>
            Result.succeed(
              laneOf(operation, lane, Option.fromUndefinedOr(unknowns.get(lane.head.id)), kept),
            ),
        }),
      ),
    );

    const lanes = yield* Result.all(lanesKept.map((l) => l.entry));

    const saved = yield* Result.all(
      parts.displaced.map((d) =>
        Option.match(operationOf(d.operation), {
          onNone: () => Result.fail("operation"),
          onSome: (operation) => Result.succeed(displacedOf(operation, d, kept)),
        }),
      ),
    );

    const displaced = yield* Result.all(saved.map((s) => s.entry));

    yield* Result.all(lanesKept.map((l) => l.checked));
    yield* Result.all(saved.map((s) => s.checked));

    const heads = new Set<string>(parts.lanes.map(([, lane]) => lane.head.id));

    const rows = yield* Result.all(
      savedRows(owed, heads).map((row) => savedRow(operationOf(row.operation), row, kept)),
    );

    const body = {
      lanes: lanesOf([...lanes, ...displaced], parts.carried),
      rows: rowsOf(
        rows.flatMap((r) => Option.toArray(r.json)),
        parts.carried,
      ),
    };

    return {
      text:
        Object.keys(body.lanes).length === 0 && body.rows.length === 0
          ? Option.none<string>()
          : Option.some(yield* textOf(body, Option.some(stampOf(compiled)))),
      unsaved: rows.filter((r) => r.unsaved).length,
      lost: rows.filter((r) => Option.isNone(r.json)).length,
    };
  });
