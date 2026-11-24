import { Option, Predicate, type Schema } from "effect";
import type { Entry, LaneJson, Part } from "./record-work.ts";
import { type Carried, Place } from "./world.ts";

type Json = Schema.Json;

/**
 * A lane's entry as its JSON: its head when it has one, its queue and its displaced Attempts.
 */
export const laneJson = (lane: LaneJson) => ({
  ...Option.match(lane.head, { onNone: () => ({}), onSome: (head) => ({ head }) }),
  queue: lane.queue,
  displaced: lane.displaced,
});

type ByKey = Map<string, Building | Part>;

type Nested = Map<string, Map<string, ByKey>>;

const at = <V>(map: Map<string, V>, key: string, empty: () => V) => {
  const known = map.get(key);

  if (known !== undefined) return known;

  const made = empty();
  map.set(key, made);

  return made;
};

const laneAt = (lanes: Nested, subject: string, contract: string) =>
  at(
    at(lanes, subject, () => new Map<string, ByKey>()),
    contract,
    () => new Map<string, Building | Part>(),
  );

// A lane being written: its head, and the queue and displaced Attempts gathered for it.
type Building = {
  head: Option.Option<Part>;
  readonly queue: Array<Part>;
  readonly displaced: Array<Part>;
};

// RETURN_TYPE: a type guard tells a lane being written from a carried part's JSON.
const isBuilding = (value: Building | Part): value is Building =>
  Predicate.hasProperty(value, "head") && Option.isOption(value.head);

// A lane's entries merged into the one being written: a head with its queue, and displaced
// Attempts beside it, gathered in place.
const merge = (byKey: Map<string, Building | Part>, keyText: string, entry: LaneJson) => {
  const was = byKey.get(keyText);

  const lane: Building =
    was !== undefined && isBuilding(was) ? was : { head: Option.none(), queue: [], displaced: [] };

  lane.head = Option.orElse(lane.head, () => entry.head);
  lane.queue.push(...entry.queue);
  lane.displaced.push(...entry.displaced);
  byKey.set(keyText, lane);
};

/**
 * The body's lanes, with each carried part written back at its place, unchanged: a whole subject,
 * a whole contract's lanes, a lane, or a displaced Attempt beside a lane's own.
 */
export const lanesOf = (entries: ReadonlyArray<Entry>, carried: Carried) => {
  const lanes: Nested = new Map();
  const subjects = new Map<string, Json>();
  const contracts = new Map<string, Map<string, Json>>();

  for (const e of entries) merge(laneAt(lanes, e.subject, e.contract), e.keyText, e.lane);

  for (const part of carried)
    Place.$match(part.place, {
      Subject: ({ subject }) => void subjects.set(subject, part.json),
      Contract: ({ subject, contract }) =>
        void at(contracts, subject, () => new Map<string, Json>()).set(contract, part.json),
      Lane: ({ subject, contract, keyText }) =>
        void laneAt(lanes, subject, contract).set(keyText, part.json),
      Displaced: ({ subject, contract, keyText }) =>
        merge(laneAt(lanes, subject, contract), keyText, {
          head: Option.none(),
          queue: [],
          displaced: [part.json],
        }),
      Row: () => undefined,
    });

  const keyed = (byKey: ReadonlyMap<string, Building | Part>) =>
    Object.fromEntries(
      [...byKey].map(([text, lane]) => [text, isBuilding(lane) ? laneJson(lane) : lane]),
    );

  const subjectOf = (subject: string) => {
    const whole = contracts.get(subject) ?? new Map<string, Json>();
    const byContract = lanes.get(subject) ?? new Map<string, ByKey>();
    const names = new Set([...byContract.keys(), ...whole.keys()]);

    return Object.fromEntries(
      [...names].map((contract) => [
        contract,
        whole.get(contract) ??
          keyed(byContract.get(contract) ?? new Map<string, Building | Part>()),
      ]),
    );
  };

  return Object.fromEntries(
    [...new Set([...lanes.keys(), ...contracts.keys(), ...subjects.keys()])].map((subject) => [
      subject,
      subjects.get(subject) ?? subjectOf(subject),
    ]),
  );
};

/**
 * The rows, with each carried row written back after the count of rows read before it.
 */
export const rowsOf = (rows: ReadonlyArray<Part>, carried: Carried) =>
  carried.reduce<ReadonlyArray<Part>>(
    (placed, part, n) =>
      Place.$match(part.place, {
        Row: ({ after }) => placed.toSpliced(Math.min(after + n, placed.length), 0, part.json),
        Subject: () => placed,
        Contract: () => placed,
        Lane: () => placed,
        Displaced: () => placed,
      }),
    rows,
  );
