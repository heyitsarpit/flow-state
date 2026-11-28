import { Option } from "effect";
import { invalid } from "../error.ts";
import {
  Action,
  type Alternative,
  type Compiled,
  Guard,
  type Level,
  type Mapping,
  Operation,
} from "./compiled.ts";

// An alternative's place as path segments: `on.Go[1]` reads `on`, `Go`, 1.
const segmentsOf = (at: string) =>
  at
    .split(/[.[\]]/u)
    .filter((part) => part !== "")
    .map((part) => (/^\d+$/u.test(part) ? Number(part) : part));

// A state's place in the body: `OPEN.LIST` is `states.OPEN.states.LIST`.
const statePath = (path: string) => path.split(".").flatMap((name) => ["states", name]);

// Every mapping an operation gives an ending, on each of its channels.
// RETURN_TYPE: one list type for every operation kind, so each case's tuple widens to it.
const mappingsOf = (operation: Operation): ReadonlyArray<Option.Option<Mapping>> =>
  Operation.$match(operation, {
    Write: (w) => [
      w.success,
      w.notSent,
      w.unknown.otherwise,
      ...w.unknown.tags.values(),
      ...w.failure.values(),
    ],
    Read: (r) => [r.success, ...r.failure.values()],
    Stream: (s) => [s.value, s.pages, ...s.missed.values(), ...s.failure.values()],
  });

// The operations that map each event.
const mappersOf = (compiled: Compiled) => {
  const by = new Map<string, Set<string>>();

  for (const [name, operation] of compiled.operations)
    for (const mapping of mappingsOf(operation))
      if (Option.isSome(mapping)) {
        const names = by.get(mapping.value.event) ?? new Set<string>();
        names.add(name);
        by.set(mapping.value.event, names);
      }

  return by;
};

const operationIn = (compiled: Compiled, name: string) =>
  Option.fromUndefinedOr(compiled.operations.get(name));

const keyedWrite = (compiled: Compiled, name: string) =>
  Option.exists(
    operationIn(compiled, name),
    (o) => Operation.$is("Write")(o) && o.keyFields.length > 0,
  );

// A resource read's verb; a domain read's data is not a verb.
const resourceVerb = (compiled: Compiled, name: string) =>
  Option.flatMap(operationIn(compiled, name), (o) =>
    Operation.$is("Read")(o) && Option.isNone(o.domain) ? Option.some(o.verb) : Option.none(),
  );

// One operation placed twice where both can be active together: in one state's list, or in a
// state's and an ancestor's. Each placement is checked against the ones above and before it.
const duplicatePlacements = (compiled: Compiled) => {
  const placedAt = (path: string) =>
    (compiled.states.get(path)?.placements ?? []).map((p) => p.operation);

  const twice = (
    placements: ReadonlyArray<{ readonly operation: string }>,
    above: ReadonlyArray<string>,
    at: ReadonlyArray<string>,
  ) =>
    placements.flatMap((placement, i) =>
      above.includes(placement.operation) ||
      placements.slice(0, i).some((p) => p.operation === placement.operation)
        ? [invalid([...at, "activities", i], "DuplicatePlacement", { name: placement.operation })]
        : [],
    );

  const atRoot = compiled.rootPlacements.map((p) => p.operation);

  return [
    ...twice(compiled.rootPlacements, [], []),
    ...[...compiled.states.values()].flatMap((node) =>
      twice(
        node.placements,
        [...atRoot, ...node.chain.filter((path) => path !== node.path).flatMap(placedAt)],
        statePath(node.path),
      ),
    ),
  ];
};

const everyAlternative = (levels: ReadonlyArray<Level>) =>
  levels.flatMap((level) => [...level.values()].flat());

// A resource read mapped by `success` placed, or mapped by `value` looked up.
const verbMismatches = (compiled: Compiled, levels: ReadonlyArray<Level>) => {
  const placements = [
    ...compiled.rootPlacements.map((p, i) => ({ p, at: ["activities", i] })),
    ...[...compiled.states.values()].flatMap((node) =>
      node.placements.map((p, i) => ({ p, at: [...statePath(node.path), "activities", i] })),
    ),
  ];

  const placed = placements.flatMap(({ p, at }) =>
    Option.contains(resourceVerb(compiled, p.operation), "lookup")
      ? [invalid(at, "VerbMismatch", { name: p.operation, other: "subscribe" })]
      : [],
  );

  const looked = everyAlternative(levels).flatMap((alternative) =>
    alternative.actions.flatMap((action, i) =>
      Action.$is("Lookup")(action) &&
      Option.contains(resourceVerb(compiled, action.operation), "subscribe")
        ? [
            invalid([...segmentsOf(alternative.at), "actions", i], "VerbMismatch", {
              name: action.operation,
              other: "lookup",
            }),
          ]
        : [],
    ),
  );

  return [...placed, ...looked];
};

const none = () => Option.none<string>();

// The operation a key-less retry or cancel names.
const keylessMember = (action: Action) =>
  Action.$match(action, {
    Retry: ({ operation, key }) => (Option.isNone(key) ? Option.some(operation) : Option.none()),
    Cancel: ({ operation, key }) => (Option.isNone(key) ? Option.some(operation) : Option.none()),
    Commit: none,
    Lookup: none,
    Refetch: none,
    Bookmark: none,
    Invalidate: none,
    Clear: none,
    Send: none,
  });

// The operation a key-less guard names, and whether it needs its key in every handler (`idle`)
// or only outside its operation's own endings (`retryable`).
const keylessGuard = (guard: Guard) =>
  Guard.$match(guard, {
    Retryable: ({ operation, key }) =>
      Option.isNone(key) ? Option.some({ operation, anywhere: false }) : Option.none(),
    Idle: ({ operation, key }) =>
      Option.isNone(key) ? Option.some({ operation, anywhere: true }) : Option.none(),
    InState: () => Option.none(),
    Check: () => Option.none(),
    Port: () => Option.none(),
  });

// A key-less retry, cancel or retryable of a keyed write outside a handler of an event that
// operation alone maps, and a key-less idle of a keyed write anywhere.
const keysRequired = (compiled: Compiled, levels: ReadonlyArray<Level>) => {
  const mappers = mappersOf(compiled);

  const ownEnding = (tag: string, operation: string) => {
    const names = mappers.get(tag);

    return names !== undefined && names.size === 1 && names.has(operation);
  };

  const needsKey = (tag: string, operation: string, anywhere: boolean) =>
    keyedWrite(compiled, operation) && (anywhere || !ownEnding(tag, operation));

  const required = (at: ReadonlyArray<string | number>, operation: string) =>
    invalid(at, "KeyRequired", { name: operation });

  const ofAlternative = (tag: string, alternative: Alternative) => [
    ...alternative.actions.flatMap((action, i) =>
      Option.toArray(
        Option.map(
          Option.filter(keylessMember(action), (operation) => needsKey(tag, operation, false)),
          (operation) => required([...segmentsOf(alternative.at), "actions", i], operation),
        ),
      ),
    ),
    ...alternative.guards.flatMap((guard, i) =>
      Option.toArray(
        Option.map(
          Option.filter(keylessGuard(guard), (g) => needsKey(tag, g.operation, g.anywhere)),
          (g) => required([...segmentsOf(alternative.at), "guard", i], g.operation),
        ),
      ),
    ),
  ];

  return levels.flatMap((level) =>
    [...level].flatMap(([tag, alternatives]) =>
      alternatives.flatMap((alternative) => ofAlternative(tag, alternative)),
    ),
  );
};

/**
 * The errors a machine's or fragment's operation uses give, read from its Compiled alone: an
 * operation placed twice where both can be active (`DuplicatePlacement`), a resource read placed
 * or looked up against the verb it is mapped by (`VerbMismatch`), and a key-less member of a keyed
 * write where its lane cannot be named (`KeyRequired`).
 */
export const operationUseFindings = (compiled: Compiled) => {
  const levels = [compiled.root, ...[...compiled.states.values()].map((node) => node.on)];

  return [
    ...duplicatePlacements(compiled),
    ...verbMismatches(compiled, levels),
    ...keysRequired(compiled, levels),
  ];
};
